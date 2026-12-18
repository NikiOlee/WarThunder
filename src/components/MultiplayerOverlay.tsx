import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getAccountSnapshot,
  initAccountStore,
  logoutAccount,
  subscribeAccount,
  type AccountSnapshot,
} from '../firebase/accountStore';
import { getIpBanSnapshot, refreshCurrentIpBan } from '../firebase/ipBanStore';
import { getSelectedTankId } from '../game/tanks';
import { getLanguage, t } from '../game/i18n';
import { onSettings } from '../game/settings';
import { ChatOverlay } from './ChatOverlay';
import { VoiceChatHud } from './VoiceChatHud';
import { getNetBattle, type NetBattleSnapshot } from '../net/battleNet';
import {
  shouldAutoJoinPartyMatch,
  shouldAutoJoinQueueMatch,
  shouldEnqueuePartyMember,
} from '../net/matchGuard';
import {
  cancelQueue,
  createParty,
  deletePartyInvite,
  enqueuePlayer,
  inviteToParty,
  joinParty,
  leaveParty,
  lookupNickname,
  removeFriend,
  respondFriendRequest,
  sendFriendRequest,
  setPartyStatus,
  startPresence,
  subscribeOwnQueue,
  subscribeParty,
  subscribePartyInvites,
  subscribeSocial,
  tryFormMatch,
  updatePartyMembers,
  updatePartySettings,
  type PresenceHandle,
  type SocialSnapshot,
} from '../net/social';
import {
  type NetMode,
  type PartyDoc,
  type PartyInvite,
  type PartyMember,
  type QueueDoc,
} from '../net/types';

type Tab = 'friends' | 'party';

const MAP_IDS = ['hills', 'city', 'london'] as const;

const EMPTY_SOCIAL: SocialSnapshot = { friends: [], incoming: [], outgoing: [] };

function formatSearchTimer(totalSec: number): string {
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function statusText(battle: NetBattleSnapshot | null): string {
  if (!battle || battle.status === 'idle') return t('netStatusOffline');
  switch (battle.status) {
    case 'signaling':
      return t('netStatusSignaling');
    case 'waiting':
      return t('netStatusWaiting');
    case 'starting':
      return t('netStatusStarting');
    case 'live':
      return t('netStatusLive', { ms: battle.latencyMs });
    case 'ended':
      return t('netStatusEnded');
    case 'failed':
      return battle.message || t('netStatusFailed');
    default:
      return '';
  }
}

export function MultiplayerOverlay() {
  const [snap, setSnap] = useState<AccountSnapshot>(() => getAccountSnapshot());
  const [, setLang] = useState(() => getLanguage());
  const [tankId, setTankId] = useState(() => getSelectedTankId());
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState<Tab>('friends');
  const [social, setSocial] = useState<SocialSnapshot>(EMPTY_SOCIAL);
  const [partyId, setPartyId] = useState<string | null>(null);
  const [party, setParty] = useState<PartyDoc | null>(null);
  const [invites, setInvites] = useState<PartyInvite[]>([]);
  const [queueDoc, setQueueDoc] = useState<QueueDoc | null>(null);
  const [battle, setBattle] = useState<NetBattleSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [topNotice, setTopNotice] = useState<{ text: string } | null>(null);
  const [nickInput, setNickInput] = useState('');
  const [mode, setMode] = useState<NetMode>('pvp');
  const [mapId, setMapId] = useState('hills');
  const [searching, setSearching] = useState(false);
  const [searchStartedAt, setSearchStartedAt] = useState<number | null>(null);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [launchReq, setLaunchReq] = useState<{ mode: NetMode; mapId: string; seq: number } | null>(null);
  const [matchId, setMatchId] = useState<string | null>(null);
  const joinedRef = useRef<string | null>(null);
  const dismissedMatchesRef = useRef<Set<string>>(new Set());
  const searchingRef = useRef(false);
  const partyRef = useRef<PartyDoc | null>(null);
  const matchIdRef = useRef<string | null>(null);
  const openRef = useRef(false);
  const presenceRef = useRef<PresenceHandle | null>(null);

  searchingRef.current = searching;
  partyRef.current = party;
  matchIdRef.current = matchId;
  openRef.current = open;

  const uid = snap.profile?.uid || '';
  const nickname = snap.profile?.nickname || '';

  /* ---------------- account + open button ---------------- */

  useEffect(() => {
    initAccountStore();
    return subscribeAccount((next) => {
      setSnap(next);
      setTankId(getSelectedTankId());
      if (next.status !== 'authenticated') {
        setOpen(false);
      }
    });
  }, []);

  useEffect(() => {
    return onSettings((k) => {
      if (k === 'language' || k === '*') setLang(getLanguage());
    });
  }, []);

  useEffect(() => {
    const syncTank = () => setTankId(getSelectedTankId());
    syncTank();
    const obs = new MutationObserver(syncTank);
    obs.observe(document.body, { attributes: true, attributeFilter: ['data-screen'] });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const onOpenMp = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        mode?: NetMode;
        mapId?: string;
        tab?: Tab | 'battle';
        autoSearch?: boolean;
        socialOnly?: boolean;
      }>).detail || {};
      const nextMode: NetMode = detail.mode === 'coop' ? 'coop' : 'pvp';
      const nextMapId = detail.mapId && MAP_IDS.includes(detail.mapId as (typeof MAP_IDS)[number]) ? detail.mapId : 'hills';
      if (detail.autoSearch) {
        setOpen(false);
        if (getAccountSnapshot().status !== 'authenticated') {
          setTopNotice({ text: t('netNeedAuth') });
          return;
        }
        setTopNotice(null);
        setMode(nextMode);
        setMapId(nextMapId);
        setLaunchReq((prev) => ({ mode: nextMode, mapId: nextMapId, seq: (prev?.seq ?? 0) + 1 }));
        return;
      }
      if (getAccountSnapshot().status !== 'authenticated') {
        setOpen(true);
        return;
      }
      setMode(nextMode);
      setMapId(nextMapId);
      setTab(detail.tab === 'party' ? 'party' : 'friends');
      setOpen(true);
    };
    window.addEventListener('ironsky:open-multiplayer', onOpenMp);
    return () => window.removeEventListener('ironsky:open-multiplayer', onOpenMp);
  }, [uid]);

  useEffect(() => {
    const net = getNetBattle();
    net.setListener((s) => setBattle(s));
    setBattle(net.snapshot());
    return () => net.setListener(null);
  }, []);

  /* ---------------- presence ---------------- */

  useEffect(() => {
    if (!uid || !nickname) return;
    const presence = startPresence(uid, nickname);
    presenceRef.current = presence;
    return () => {
      presence.stop();
      presenceRef.current = null;
    };
  }, [uid, nickname]);

  useEffect(() => {
    presenceRef.current?.setContext(partyId || '', matchId || '');
  }, [partyId, matchId]);

  /* ---------------- social subscriptions ---------------- */

  useEffect(() => {
    if (!uid) {
      setSocial(EMPTY_SOCIAL);
      return;
    }
    return subscribeSocial(uid, setSocial);
  }, [uid]);

  useEffect(() => {
    if (!uid) return;
    const un1 = subscribePartyInvites(uid, setInvites);
    return () => {
      un1();
    };
  }, [uid]);

  useEffect(() => {
    if (!partyId) {
      setParty(null);
      return;
    }
    return subscribeParty(partyId, (p) => {
      setParty(p);
      // A kicked player can still read the party document: drop it locally.
      if (p && !p.memberUids.includes(uid)) {
        setParty(null);
        setPartyId(null);
        return;
      }
      if (!p) setPartyId(null);
      if (p) {
        setMode(p.mode);
        setMapId(p.mapId);
      }
    });
  }, [partyId, uid]);

  // Clear any leftover matchmaking document from an earlier closed/reloaded tab
  // and ensure page unload cancels an active solo/party queue entry.
  useEffect(() => {
    setSearching(false);
    setMatchId(null);
    setQueueDoc(null);
    joinedRef.current = null;
    if (!uid) return;
    void cancelQueue(uid);
    const onUnload = () => {
      if (searchingRef.current) void cancelQueue(uid);
    };
    window.addEventListener('pagehide', onUnload);
    window.addEventListener('beforeunload', onUnload);
    const unsubQueue = subscribeOwnQueue(uid, (q) => setQueueDoc(q));
    return () => {
      window.removeEventListener('pagehide', onUnload);
      window.removeEventListener('beforeunload', onUnload);
      unsubQueue();
    };
  }, [uid]);

  // Only accept a matched id when the user is actively searching or in a queued/matched
  // party, and never re-join a match already dismissed or ended in this session.
  useEffect(() => {
    if (!uid) return;
    const nowMs = Date.now();
    const fromParty = shouldAutoJoinPartyMatch({
      party,
      dismissedMatchIds: dismissedMatchesRef.current,
      nowMs,
    });
    const fromQueue = shouldAutoJoinQueueMatch({
      queue: queueDoc,
      searching,
      partyStatus: party?.status ?? null,
      dismissedMatchIds: dismissedMatchesRef.current,
      nowMs,
    });
    const nextMatchId = fromParty || fromQueue;
    if (nextMatchId && nextMatchId !== matchId) {
      setMatchId(nextMatchId);
      return;
    }
    if (queueDoc?.status === 'matched' && queueDoc.matchId && !nextMatchId) {
      // Clean up stale leftover matched queue document so it cannot linger in Firestore.
      void cancelQueue(uid);
    }
  }, [uid, party, queueDoc, searching, matchId]);

  /* ---------------- presence context ---------------- */

  /* ---------------- matchmaking ---------------- */

  useEffect(() => {
    if (!searching || !uid || !snap.profile || matchId) return;
    if (party && party.leaderUid !== uid) return;
    let stopped = false;
    const tick = async () => {
      try {
        const found = await tryFormMatch(uid, mode);
        if (!stopped && found) setMatchId(found);
      } catch {
        /* transient errors are ignored; the next tick retries */
      }
    };
    void tick();
    const timer = setInterval(() => void tick(), 2500);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [searching, uid, snap.profile, matchId, mode, party]);

  // Party members enqueue themselves as soon as the leader opens the queue.
  useEffect(() => {
    if (!party || !uid || !snap.profile) return;
    if (
      !shouldEnqueuePartyMember({
        party,
        queue: queueDoc,
        dismissedMatchIds: dismissedMatchesRef.current,
      })
    ) {
      return;
    }
    void enqueuePlayer({
      uid,
      nickname,
      mode: party.mode,
      partyId: party.id,
      tankId,
      mapId: party.mapId,
    }).catch(() => undefined);
  }, [party, uid, snap.profile, queueDoc, nickname, tankId]);

  // Leader mirrors a found match onto the party document.
  useEffect(() => {
    if (!party || !matchId || !uid) return;
    if (party.leaderUid !== uid) return;
    if (dismissedMatchesRef.current.has(matchId)) return;
    if (party.matchId === matchId) return;
    void setPartyStatus(party.id, 'matched', matchId).catch(() => undefined);
  }, [party, matchId, uid]);

  // Join the net battle once a match id is known.
  useEffect(() => {
    if (!matchId || !uid) return;
    if (dismissedMatchesRef.current.has(matchId)) return;
    if (joinedRef.current === matchId) return;
    joinedRef.current = matchId;
    getNetBattle().joinMatch(matchId, uid);
  }, [matchId, uid]);

  // Reset transient state when the battle ends or fails during handshake.
  useEffect(() => {
    if (!battle) return;
    if (battle.status === 'ended') {
      if (battle.matchId) dismissedMatchesRef.current.add(battle.matchId);
      if (matchIdRef.current) dismissedMatchesRef.current.add(matchIdRef.current);
      if (uid) void cancelQueue(uid);
      setSearching(false);
      setMatchId(null);
      joinedRef.current = null;
      if (party && party.leaderUid === uid) {
        void setPartyStatus(party.id, 'lobby', null).catch(() => undefined);
      }
    }
  }, [battle, party, uid]);

  // Keep party member tank selection in sync while in lobby.
  useEffect(() => {
    if (!party || !uid || party.status !== 'lobby') return;
    const me = party.members.find((m) => m.uid === uid);
    if (!me || me.tankId === tankId) return;
    const nextMembers = party.members.map((m) => (m.uid === uid ? { ...m, tankId } : m));
    void updatePartyMembers(party.id, nextMembers).catch(() => undefined);
  }, [party, uid, tankId]);

  // Leaving the battle through the game's own menu must also end the net session,
  // and starting an offline battle must cancel any lingering queue search.
  useEffect(() => {
    let previous = document.body.dataset.state;
    const obs = new MutationObserver(() => {
      const next = document.body.dataset.state;
      const startedOffline = next === 'playing' && document.body.dataset.net !== '1';
      if (startedOffline && searchingRef.current && !matchIdRef.current) {
        setSearching(false);
        if (uid) void cancelQueue(uid);
        if (party && party.leaderUid === uid && party.status !== 'lobby') {
          void setPartyStatus(party.id, 'lobby', null).catch(() => undefined);
        }
      }
      const leftBattle =
        next === 'title' && (previous === 'playing' || previous === 'paused' || previous === 'matchEnd');
      previous = next;
      if (!leftBattle || getNetBattle().snapshot().status === 'idle') return;
      if (matchIdRef.current) dismissedMatchesRef.current.add(matchIdRef.current);
      const activeId = getNetBattle().snapshot().matchId;
      if (activeId) dismissedMatchesRef.current.add(activeId);
      getNetBattle().leave();
      if (uid) void cancelQueue(uid);
      if (party && party.leaderUid === uid) {
        void setPartyStatus(party.id, 'lobby', null).catch(() => undefined);
      }
      setSearching(false);
      setMatchId(null);
      joinedRef.current = null;
    });
    obs.observe(document.body, { attributes: true, attributeFilter: ['data-state', 'data-net'] });
    return () => obs.disconnect();
  }, [uid, party]);

  // Close the network window as soon as a battle starts. A focused field or
  // select would also swallow the game's keyboard input, so drop focus.
  const battleStatus = battle?.status;
  useEffect(() => {
    if (battleStatus !== 'starting' && battleStatus !== 'live') return;
    setOpen(false);
    setNotice(null);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }, [battleStatus]);

  /* ---------------- actions ---------------- */

  const run = useCallback(async (fn: () => Promise<void>, okText?: string) => {
    setBusy(true);
    setNotice(null);
    setTopNotice(null);
    try {
      await fn();
      if (okText && openRef.current) setNotice({ type: 'ok', text: okText });
    } catch (err) {
      const text = err instanceof Error ? err.message : t('netErrActionFailed');
      if (openRef.current) setNotice({ type: 'err', text });
      else setTopNotice({ text });
    } finally {
      setBusy(false);
    }
  }, []);

  const assertNotIpBanned = async () => {
    const ipBan = getIpBanSnapshot().ready ? getIpBanSnapshot() : await refreshCurrentIpBan();
    if (ipBan.active) {
      throw new Error(t('ipBanBlockedMsg', { reason: ipBan.reason || '-' }));
    }
  };

  const handleAddFriend = () => {
    const raw = nickInput.trim();
    if (!raw) return;
    void run(async () => {
      await assertNotIpBanned();
      const target = await lookupNickname(raw);
      if (!target) throw new Error(t('netErrPlayerNotFound'));
      await sendFriendRequest({ uid, nickname }, target);
      setNickInput('');
    }, t('netOkFriendSent'));
  };

  const handleCreateParty = () => {
    void run(async () => {
      await assertNotIpBanned();
      const id = await createParty({ uid, nickname, tankId }, mode, mapId);
      setPartyId(id);
      setTab('party');
    }, t('netOkPartyCreated'));
  };

  const handleInvite = (toUid: string, toNick: string) => {
    if (!partyId) {
      setNotice({ type: 'err', text: t('netErrNeedPartyFirst') });
      return;
    }
    void run(
      () =>
        inviteToParty({
          partyId,
          fromUid: uid,
          fromNick: nickname,
          toUid,
          toNick,
        }),
      t('netOkInviteSent', { nick: toNick }),
    );
  };

  const handleAcceptInvite = (invite: PartyInvite) => {
    void run(async () => {
      await assertNotIpBanned();
      if (partyId) await leaveParty(partyId, uid).catch(() => undefined);
      await joinParty(invite.partyId, { uid, nickname, tankId, ready: false });
      await deletePartyInvite(invite.id);
      setPartyId(invite.partyId);
      setTab('party');
    }, t('netOkPartyJoined'));
  };

  const toggleReady = () => {
    if (!party) return;
    const members = party.members.map((m) => (m.uid === uid ? { ...m, ready: !m.ready } : m));
    void run(() => updatePartyMembers(party.id, members));
  };

  const kickMember = (member: PartyMember) => {
    if (!party || party.leaderUid !== uid || member.uid === uid) return;
    void run(() => updatePartyMembers(party.id, party.members.filter((m) => m.uid !== member.uid)));
  };

  useEffect(() => {
    if (!launchReq || !uid || snap.status !== 'authenticated') return;
    const pending = launchReq;
    setLaunchReq(null);
    if (matchIdRef.current) return;
    if (partyRef.current) {
      if (partyRef.current.leaderUid !== uid) {
        setTopNotice({ text: t('netErrLeaderSearches') });
        return;
      }
      const notReady = partyRef.current.members.filter((m) => !m.ready && m.uid !== partyRef.current!.leaderUid);
      if (notReady.length > 0) {
        setTopNotice({ text: t('netErrNotAllReady') });
        return;
      }
      const targetPartyId = partyRef.current.id;
      void run(async () => {
        await assertNotIpBanned();
        await updatePartySettings(targetPartyId, pending.mode, pending.mapId);
        await setPartyStatus(targetPartyId, 'queued', null);
        await enqueuePlayer({
          uid,
          nickname,
          mode: pending.mode,
          partyId: targetPartyId,
          tankId,
          mapId: pending.mapId,
        });
        setSearching(true);
      });
    } else {
      void run(async () => {
        await assertNotIpBanned();
        await enqueuePlayer({
          uid,
          nickname,
          mode: pending.mode,
          partyId: '',
          tankId,
          mapId: pending.mapId,
        });
        setSearching(true);
      });
    }
  }, [launchReq, uid, snap.status, nickname, tankId, run]);

  const isQueueActive =
    searching ||
    party?.status === 'queued' ||
    party?.status === 'matched' ||
    (battle != null && (battle.status === 'signaling' || battle.status === 'waiting' || battle.status === 'starting'));

  useEffect(() => {
    if (!isQueueActive) {
      setSearchStartedAt(null);
      setElapsedSec(0);
      return;
    }
    setSearchStartedAt((prev) => prev ?? Date.now());
  }, [isQueueActive]);

  useEffect(() => {
    if (!searchStartedAt) return;
    const syncTimer = () => setElapsedSec(Math.max(0, Math.floor((Date.now() - searchStartedAt) / 1000)));
    syncTimer();
    const id = window.setInterval(syncTimer, 1000);
    return () => window.clearInterval(id);
  }, [searchStartedAt]);

  useEffect(() => {
    if (!topNotice) return;
    const id = window.setTimeout(() => setTopNotice(null), 5000);
    return () => window.clearTimeout(id);
  }, [topNotice]);

  const closeOverlay = useCallback(() => {
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closeOverlay();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, closeOverlay]);

  const isLeader = !!party && party.leaderUid === uid;
  const canCancelSearch = !party || isLeader;

  const cancelSearch = useCallback(() => {
    void run(async () => {
      if (matchIdRef.current) dismissedMatchesRef.current.add(matchIdRef.current);
      const activeId = getNetBattle().snapshot().matchId;
      if (activeId) dismissedMatchesRef.current.add(activeId);
      await cancelQueue(uid);
      const curParty = partyRef.current;
      if (curParty && curParty.leaderUid === uid && curParty.status !== 'lobby') {
        await setPartyStatus(curParty.id, 'lobby', null);
      }
      setSearching(false);
      setMatchId(null);
      joinedRef.current = null;
      getNetBattle().leave();
    }, t('netOkSearchCancelled'));
  }, [run, uid]);

  useEffect(() => {
    document.body.dataset.netSearching = isQueueActive ? '1' : '0';
    document.body.dataset.netCanCancel = canCancelSearch ? '1' : '0';
    window.dispatchEvent(
      new CustomEvent('ironsky:net-search-state', {
        detail: { searching: isQueueActive, canCancel: canCancelSearch },
      }),
    );
  }, [isQueueActive, canCancelSearch]);

  useEffect(() => {
    const onCancel = () => {
      if (!canCancelSearch) return;
      cancelSearch();
    };
    window.addEventListener('ironsky:cancel-matchmaking', onCancel);
    return () => window.removeEventListener('ironsky:cancel-matchmaking', onCancel);
  }, [canCancelSearch, cancelSearch]);

  const leaveMatch = () => {
    void run(async () => {
      if (matchIdRef.current) dismissedMatchesRef.current.add(matchIdRef.current);
      const activeId = getNetBattle().snapshot().matchId;
      if (activeId) dismissedMatchesRef.current.add(activeId);
      getNetBattle().leave();
      await cancelQueue(uid);
      if (party && party.leaderUid === uid) await setPartyStatus(party.id, 'lobby', null);
      setSearching(false);
      setMatchId(null);
      joinedRef.current = null;
      setTab('party');
    }, t('netOkMatchLeft'));
  };

  const handleLeaveParty = () => {
    if (!partyId) return;
    void run(async () => {
      if (matchIdRef.current) dismissedMatchesRef.current.add(matchIdRef.current);
      const activeId = getNetBattle().snapshot().matchId;
      if (activeId) dismissedMatchesRef.current.add(activeId);
      await leaveParty(partyId, uid);
      setPartyId(null);
      setParty(null);
      await cancelQueue(uid);
      setSearching(false);
      setMatchId(null);
      joinedRef.current = null;
      getNetBattle().leave();
    }, t('netOkPartyLeft'));
  };

  /* ---------------- render ---------------- */

  if (!snap.profile || snap.status !== 'authenticated') {
    const isGuest = snap.status === 'guest';
    return (
      <>
        {!isGuest && (
          <NetBadge
            searching={false}
            elapsedSec={0}
            battle={battle}
            topNotice={topNotice}
            canCancel={false}
            busy={busy}
            onCancelSearch={() => undefined}
            onLeaveMatch={() => undefined}
            onDismissNotice={() => setTopNotice(null)}
          />
        )}
        {open && (
          <div className="net-backdrop" onClick={closeOverlay}>
            <div className="net-modal" onClick={(e) => e.stopPropagation()}>
              <div className="net-head">
                <h2>{t('netTitleAuth')}</h2>
                <button type="button" className="net-close" onClick={closeOverlay}>
                  ✕
                </button>
              </div>
              <div className="net-empty">
                {isGuest ? t('netGuestDisabled') : t('netNeedAuth')}
              </div>
              {isGuest && (
                <button
                  type="button"
                  className="net-btn wide"
                  onClick={() => {
                    closeOverlay();
                    void logoutAccount();
                  }}
                >
                  {t('authGuestSignInBtn')}
                </button>
              )}
            </div>
          </div>
        )}
      </>
    );
  }

  return (
    <>
      <ChatOverlay
        uid={uid}
        nickname={nickname}
        role={snap.profile.role}
        mutedPermanent={snap.profile.mutedPermanent}
        mutedUntilMs={snap.profile.mutedUntilMs}
        muteReason={snap.profile.muteReason}
        lobbyPartyId={party && party.members.length >= 2 && party.memberUids.includes(uid) ? party.id : null}
        battleMatchId={battle?.status === 'live' ? battle.matchId : null}
        team={battle?.localTeam ?? null}
      />
      <VoiceChatHud
        uid={uid}
        party={party}
        battle={battle}
        mutedPermanent={snap.profile.mutedPermanent}
        mutedUntilMs={snap.profile.mutedUntilMs}
        inBattle={battle?.status === 'live'}
      />
      <NetBadge
        searching={searching || party?.status === 'queued' || party?.status === 'matched'}
        elapsedSec={elapsedSec}
        battle={battle}
        topNotice={topNotice}
        canCancel={!party || isLeader}
        busy={busy}
        onCancelSearch={cancelSearch}
        onLeaveMatch={leaveMatch}
        onDismissNotice={() => setTopNotice(null)}
      />
      {open && (
        <div className="net-backdrop" onClick={closeOverlay} data-testid="net-modal-backdrop">
          <div className="net-modal" onClick={(e) => e.stopPropagation()} data-testid="net-modal">
            <div className="net-head">
              <div>
                <h2>{t('msFriendsPartyBtn')}</h2>
                <div className="net-sub">{nickname}</div>
              </div>
              <button type="button" className="net-close" onClick={closeOverlay} data-testid="btn-net-close">
                ✕
              </button>
            </div>

            <div className="net-tabs">
              <button
                type="button"
                className={tab === 'friends' ? 'active' : ''}
                onClick={() => setTab('friends')}
                data-testid="net-tab-friends"
              >
                {t('netTabFriends')}
                {social.incoming.length > 0 && <span className="net-dot">{social.incoming.length}</span>}
              </button>
              <button
                type="button"
                className={tab === 'party' ? 'active' : ''}
                onClick={() => setTab('party')}
                data-testid="net-tab-party"
              >
                {t('netTabParty')}
                {party && <span className="net-count">{party.members.length}</span>}
              </button>
            </div>

            {notice && <div className={`net-notice ${notice.type}`}>{notice.text}</div>}

            {tab === 'friends' && (
              <div className="net-body">
                <div className="net-row">
                  <input
                    className="net-input"
                    placeholder={t('netNickPlaceholder')}
                    value={nickInput}
                    onChange={(e) => setNickInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddFriend()}
                  />
                  <button type="button" className="net-btn" disabled={busy} onClick={handleAddFriend}>
                    {t('netBtnAdd')}
                  </button>
                </div>

                {social.incoming.length > 0 && (
                  <div className="net-section">
                    <div className="net-section-title">{t('netIncomingTitle')}</div>
                    {social.incoming.map((r) => (
                      <div className="net-item" key={r.id}>
                        <div className="net-item-main">
                          <b>{r.fromNick}</b>
                          <span className="net-muted">{t('netWantsFriend')}</span>
                        </div>
                        <div className="net-item-actions">
                          <button
                            type="button"
                            className="net-btn small"
                            disabled={busy}
                            onClick={() => void run(() => respondFriendRequest(r.id, true), t('netOkFriendAccepted'))}
                          >
                            {t('netBtnAccept')}
                          </button>
                          <button
                            type="button"
                            className="net-btn small ghost"
                            disabled={busy}
                            onClick={() => void run(() => respondFriendRequest(r.id, false))}
                          >
                            {t('netBtnDecline')}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {invites.length > 0 && (
                  <div className="net-section">
                    <div className="net-section-title">{t('netInvitesTitle')}</div>
                    {invites.map((inv) => (
                      <div className="net-item" key={inv.id}>
                        <div className="net-item-main">
                          <b>{inv.fromNick}</b>
                          <span className="net-muted">{t('netInvitesYou')}</span>
                        </div>
                        <div className="net-item-actions">
                          <button type="button" className="net-btn small" onClick={() => handleAcceptInvite(inv)}>
                            {t('netBtnJoin')}
                          </button>
                          <button
                            type="button"
                            className="net-btn small ghost"
                            onClick={() => void run(() => deletePartyInvite(inv.id))}
                          >
                            {t('netBtnRefuse')}
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="net-section">
                  <div className="net-section-title">{t('netFriendsCount', { n: social.friends.length })}</div>
                  {social.friends.length === 0 && <div className="net-empty small">{t('netFriendsEmpty')}</div>}
                  {social.friends.map((f) => (
                    <div className="net-item" key={f.uid}>
                      <div className="net-item-main">
                        <b>
                          <span className={`net-status-dot ${f.online ? 'on' : 'off'}`} />
                          {f.nickname}
                        </b>
                        <span className="net-muted">
                          {f.inMatch
                            ? t('netFriendInMatch')
                            : f.partyId
                              ? t('netFriendInParty')
                              : f.online
                                ? t('netFriendOnline')
                                : t('netFriendOffline')}
                        </span>
                      </div>
                      <div className="net-item-actions">
                        <button
                          type="button"
                          className="net-btn small"
                          disabled={busy || !f.online}
                          onClick={() => handleInvite(f.uid, f.nickname)}
                        >
                          {t('netBtnToParty')}
                        </button>
                        <button
                          type="button"
                          className="net-btn small ghost"
                          disabled={busy}
                          onClick={() => void run(() => removeFriend(f.requestId), t('netOkFriendRemoved'))}
                        >
                          {t('netBtnRemove')}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {social.outgoing.length > 0 && (
                  <div className="net-section">
                    <div className="net-section-title">{t('netOutgoingTitle')}</div>
                    {social.outgoing.map((r) => (
                      <div className="net-item" key={r.id}>
                        <div className="net-item-main">
                          <b>{r.toNick}</b>
                          <span className="net-muted">{t('netPendingReply')}</span>
                        </div>
                        <button
                          type="button"
                          className="net-btn small ghost"
                          disabled={busy}
                          onClick={() => void run(() => removeFriend(r.id))}
                        >
                          {t('netBtnCancel')}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {tab === 'party' && (
              <div className="net-body" data-testid="net-party-body">
                {!party && (
                  <>
                    <div className="net-empty">
                      {t('netSocialPartyIntro')}
                    </div>
                    <button
                      type="button"
                      className="net-btn wide"
                      disabled={busy}
                      onClick={handleCreateParty}
                      data-testid="btn-create-party"
                    >
                      {t('netBtnCreateParty')}
                    </button>
                  </>
                )}

                {party && (
                  <>
                    <div className="net-party-head">
                      <div>
                        <div className="net-section-title">{t('netPartyCount', { cur: party.members.length, max: party.maxPlayers })}</div>
                      </div>
                      <button type="button" className="net-btn small ghost" disabled={busy} onClick={handleLeaveParty}>
                        {isLeader ? t('netBtnDisband') : t('netBtnLeave')}
                      </button>
                    </div>

                    {party.members.map((m) => (
                      <div className="net-item" key={m.uid}>
                        <div className="net-item-main">
                          <b>
                            {m.uid === party.leaderUid && <span className="net-crown">★</span>}
                            {m.nickname}
                            {m.uid === uid && <span className="net-muted">{t('netYouTag')}</span>}
                          </b>
                          <span className={`net-ready ${m.ready ? 'yes' : 'no'}`}>{m.ready ? t('netReadyYes') : t('netReadyNo')}</span>
                        </div>
                        <div className="net-item-actions">
                          {m.uid === uid && m.uid !== party.leaderUid && (
                            <button type="button" className="net-btn small" disabled={busy} onClick={toggleReady}>
                              {m.ready ? t('netReadyNo') : t('netReadyYes')}
                            </button>
                          )}
                          {isLeader && m.uid !== uid && (
                            <button
                              type="button"
                              className="net-btn small ghost"
                              disabled={busy}
                              onClick={() => kickMember(m)}
                            >
                              {t('netBtnKick')}
                            </button>
                          )}
                        </div>
                      </div>
                    ))}

                    <div className="net-hint">
                      {t('netPartyHint')}
                    </div>
                    <div className="net-hint">
                      {t('netSocialPartyReadyHint')}
                    </div>
                  </>
                )}
              </div>
            )}

          </div>
        </div>
      )}
    </>
  );
}

interface NetBadgeProps {
  searching: boolean;
  elapsedSec: number;
  battle: NetBattleSnapshot | null;
  topNotice: { text: string } | null;
  canCancel: boolean;
  busy: boolean;
  onCancelSearch: () => void;
  onLeaveMatch: () => void;
  onDismissNotice: () => void;
}

function NetBadge({
  searching,
  elapsedSec,
  battle,
  topNotice,
  canCancel,
  busy,
  onCancelSearch,
  onLeaveMatch,
  onDismissNotice,
}: NetBadgeProps) {
  const [inBattleState, setInBattleState] = useState(false);

  useEffect(() => {
    const sync = () =>
      setInBattleState(document.body.dataset.state === 'playing' || document.body.dataset.state === 'paused');
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(document.body, { attributes: true, attributeFilter: ['data-state'] });
    return () => obs.disconnect();
  }, []);

  const hasActiveBattle = !!battle && battle.status !== 'idle' && battle.status !== 'ended';
  const showLiveOnly = hasActiveBattle && battle.status === 'live';
  const showPreBattle =
    searching ||
    (hasActiveBattle &&
      (battle.status === 'signaling' ||
        battle.status === 'waiting' ||
        battle.status === 'starting' ||
        battle.status === 'failed'));

  const visible = Boolean(topNotice) || (showLiveOnly ? inBattleState : showPreBattle);

  useEffect(() => {
    if (visible && !inBattleState) {
      document.body.dataset.netBanner = '1';
    } else {
      delete document.body.dataset.netBanner;
    }
    return () => {
      delete document.body.dataset.netBanner;
    };
  }, [visible, inBattleState]);

  if (!visible) return null;

  if (topNotice && !showPreBattle && !showLiveOnly) {
    return (
      <div className="net-badge err" data-testid="net-top-notice">
        <span className="net-badge-dot err" />
        <span className="net-badge-label">{topNotice.text}</span>
        <button
          type="button"
          className="net-badge-btn"
          onClick={onDismissNotice}
          aria-label={t('btnClose')}
        >
          ✕
        </button>
      </div>
    );
  }

  if (hasActiveBattle && battle.status === 'failed') {
    return (
      <div className="net-badge err" data-testid="net-search-banner">
        <span className="net-badge-dot err" />
        <span className="net-badge-label">{statusText(battle)}</span>
        <button
          type="button"
          className="net-badge-btn"
          disabled={busy}
          onClick={onLeaveMatch}
          data-testid="btn-net-cancel-search"
        >
          {t('netBtnCancel')}
        </button>
      </div>
    );
  }

  if (showLiveOnly && battle) {
    return (
      <div className="net-badge live" data-testid="net-search-banner">
        <span className="net-badge-dot" />
        <span className="net-badge-label">{statusText(battle)}</span>
      </div>
    );
  }

  const label =
    hasActiveBattle && battle && battle.status !== 'idle' ? statusText(battle) : t('netTopSearching');
  const allowCancel = canCancel && (!hasActiveBattle || battle?.status !== 'starting');

  return (
    <div className="net-badge searching" data-testid="net-search-banner">
      <span className="net-badge-dot searching" />
      <span className="net-badge-label">{label}</span>
      <span className="net-badge-time" data-testid="net-search-timer">
        {formatSearchTimer(elapsedSec)}
      </span>
      {allowCancel && (
        <button
          type="button"
          className="net-badge-btn"
          disabled={busy}
          onClick={onCancelSearch}
          data-testid="btn-net-cancel-search"
        >
          {t('netBtnCancel')}
        </button>
      )}
    </div>
  );
}
