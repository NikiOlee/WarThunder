import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getAccountSnapshot,
  initAccountStore,
  logoutAccount,
  subscribeAccount,
  type AccountSnapshot,
} from '../firebase/accountStore';
import { getIpBanSnapshot, refreshCurrentIpBan } from '../firebase/ipBanStore';
import { getSelectedTankId } from '../game/tanks';
import { getLanguage, getMapText, t } from '../game/i18n';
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
  NET_MAX_PLAYERS,
  type NetMode,
  type PartyDoc,
  type PartyInvite,
  type PartyMember,
  type QueueDoc,
} from '../net/types';

type Tab = 'friends' | 'party' | 'battle';

const MAP_IDS = ['hills', 'city', 'london'] as const;

const EMPTY_SOCIAL: SocialSnapshot = { friends: [], incoming: [], outgoing: [] };

function mapName(id: string): string {
  return getMapText(id).name;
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
  const [queue, setQueue] = useState<QueueDoc | null>(null);
  const [battle, setBattle] = useState<NetBattleSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [nickInput, setNickInput] = useState('');
  const [mode, setMode] = useState<NetMode>('pvp');
  const [mapId, setMapId] = useState('hills');
  const [searching, setSearching] = useState(false);
  const [matchId, setMatchId] = useState<string | null>(null);
  const joinedRef = useRef<string | null>(null);
  const dismissedMatchesRef = useRef<Set<string>>(new Set());
  const searchingRef = useRef(false);
  const partyRef = useRef<PartyDoc | null>(null);
  const matchIdRef = useRef<string | null>(null);
  const presenceRef = useRef<PresenceHandle | null>(null);

  searchingRef.current = searching;
  partyRef.current = party;
  matchIdRef.current = matchId;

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

  const pendingLaunchRef = useRef<{ mode: NetMode; mapId: string; autoSearch: boolean } | null>(null);

  useEffect(() => {
    const onOpenMp = (ev: Event) => {
      const detail = (ev as CustomEvent<{
        mode?: NetMode;
        mapId?: string;
        tab?: Tab;
        autoSearch?: boolean;
      }>).detail || {};
      const nextMode: NetMode = detail.mode === 'coop' ? 'coop' : 'pvp';
      const nextMapId = detail.mapId && MAP_IDS.includes(detail.mapId as (typeof MAP_IDS)[number]) ? detail.mapId : 'hills';
      if (getAccountSnapshot().status !== 'authenticated') {
        setOpen(true);
        return;
      }
      setMode(nextMode);
      setMapId(nextMapId);
      if (partyRef.current && partyRef.current.leaderUid === uid && partyRef.current.status === 'lobby') {
        void updatePartySettings(partyRef.current.id, nextMode, nextMapId).catch(() => undefined);
      }
      if (detail.tab) setTab(detail.tab);
      if (detail.autoSearch) {
        pendingLaunchRef.current = { mode: nextMode, mapId: nextMapId, autoSearch: true };
        setTab('battle');
      }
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
    setQueue(null);
    joinedRef.current = null;
    if (!uid) return;
    void cancelQueue(uid);
    const onUnload = () => {
      if (searchingRef.current) void cancelQueue(uid);
    };
    window.addEventListener('pagehide', onUnload);
    window.addEventListener('beforeunload', onUnload);
    const unsubQueue = subscribeOwnQueue(uid, (q) => setQueue(q));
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
      queue,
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
    if (queue?.status === 'matched' && queue.matchId && !nextMatchId) {
      // Clean up stale leftover matched queue document so it cannot linger in Firestore.
      void cancelQueue(uid);
    }
  }, [uid, party, queue, searching, matchId]);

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
        queue,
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
  }, [party, uid, snap.profile, queue, nickname, tankId]);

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
    try {
      await fn();
      if (okText) setNotice({ type: 'ok', text: okText });
    } catch (err) {
      const text = err instanceof Error ? err.message : t('netErrActionFailed');
      setNotice({ type: 'err', text });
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

  const changePartySettings = (nextMode: NetMode, nextMap: string) => {
    setMode(nextMode);
    setMapId(nextMap);
    if (party && party.leaderUid === uid) {
      void run(() => updatePartySettings(party.id, nextMode, nextMap));
    }
  };

  const startSearch = () => {
    if (!party) {
      void run(async () => {
        await assertNotIpBanned();
        await enqueuePlayer({ uid, nickname, mode, partyId: '', tankId, mapId });
        setSearching(true);
        setTab('battle');
      }, t('netOkSearchStarted'));
      return;
    }
    if (party.leaderUid !== uid) {
      setNotice({ type: 'err', text: t('netErrLeaderSearches') });
      return;
    }
    const notReady = party.members.filter((m) => !m.ready && m.uid !== party.leaderUid);
    if (notReady.length > 0) {
      setNotice({ type: 'err', text: t('netErrNotAllReady') });
      return;
    }
    void run(async () => {
      await assertNotIpBanned();
      await setPartyStatus(party.id, 'queued', null);
      await enqueuePlayer({ uid, nickname, mode: party.mode, partyId: party.id, tankId, mapId: party.mapId });
      setSearching(true);
      setTab('battle');
    }, t('netOkPartyQueued'));
  };

  useEffect(() => {
    const pending = pendingLaunchRef.current;
    if (!pending || !open || !uid || snap.status !== 'authenticated') return;
    pendingLaunchRef.current = null;
    if (!pending.autoSearch || searchingRef.current || matchIdRef.current) return;
    if (partyRef.current) {
      if (partyRef.current.leaderUid !== uid) {
        setNotice({ type: 'err', text: t('netErrLeaderSearches') });
        return;
      }
      const notReady = partyRef.current.members.filter((m) => !m.ready && m.uid !== partyRef.current!.leaderUid);
      if (notReady.length > 0) {
        setNotice({ type: 'err', text: t('netErrNotAllReady') });
        return;
      }
      void run(async () => {
        await assertNotIpBanned();
        await updatePartySettings(partyRef.current!.id, pending.mode, pending.mapId);
        await setPartyStatus(partyRef.current!.id, 'queued', null);
        await enqueuePlayer({
          uid,
          nickname,
          mode: pending.mode,
          partyId: partyRef.current!.id,
          tankId,
          mapId: pending.mapId,
        });
        setSearching(true);
        setTab('battle');
      }, t('netOkPartyQueued'));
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
        setTab('battle');
      }, t('netOkSearchStarted'));
    }
  }, [open, uid, snap.status, nickname, tankId, run]);

  const closeOverlay = useCallback(() => {
    setOpen(false);
    if (searchingRef.current && !partyRef.current && !matchIdRef.current) {
      setSearching(false);
      if (uid) void cancelQueue(uid);
    }
  }, [uid]);

  const cancelSearch = () => {
    void run(async () => {
      if (matchIdRef.current) dismissedMatchesRef.current.add(matchIdRef.current);
      const activeId = getNetBattle().snapshot().matchId;
      if (activeId) dismissedMatchesRef.current.add(activeId);
      await cancelQueue(uid);
      if (party && party.leaderUid === uid && party.status !== 'lobby') {
        await setPartyStatus(party.id, 'lobby', null);
      }
      setSearching(false);
      setMatchId(null);
      joinedRef.current = null;
      getNetBattle().leave();
    }, t('netOkSearchCancelled'));
  };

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

  const isLeader = !!party && party.leaderUid === uid;
  const canStart = useMemo(() => {
    if (!party) return true;
    return party.members.filter((m) => !m.ready && m.uid !== party.leaderUid).length === 0;
  }, [party]);

  /* ---------------- render ---------------- */

  if (!snap.profile || snap.status !== 'authenticated') {
    const isGuest = snap.status === 'guest';
    return (
      <>
        {!isGuest && <NetBadge battle={battle} onOpen={() => setOpen(true)} />}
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
      <NetBadge battle={battle} onOpen={() => setOpen(true)} />
      {open && (
        <div className="net-backdrop" onClick={closeOverlay}>
          <div className="net-modal" onClick={(e) => e.stopPropagation()}>
            <div className="net-head">
              <div>
                <h2>{t('netTitle')}</h2>
                <div className="net-sub">
                  {nickname} · {statusText(battle)}
                </div>
              </div>
              <button type="button" className="net-close" onClick={closeOverlay}>
                ✕
              </button>
            </div>

            <div className="net-tabs">
              <button type="button" className={tab === 'friends' ? 'active' : ''} onClick={() => setTab('friends')}>
                {t('netTabFriends')}
                {social.incoming.length > 0 && <span className="net-dot">{social.incoming.length}</span>}
              </button>
              <button type="button" className={tab === 'party' ? 'active' : ''} onClick={() => setTab('party')}>
                {t('netTabParty')}
                {party && <span className="net-count">{party.members.length}</span>}
              </button>
              <button type="button" className={tab === 'battle' ? 'active' : ''} onClick={() => setTab('battle')}>
                {t('netTabBattle')}
                {searching && <span className="net-pulse" />}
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
              <div className="net-body">
                {!party && (
                  <>
                    <div className="net-empty">
                      {t('netPartyIntro')}
                    </div>
                    <div className="net-grid2">
                      <label className="net-field">
                        <span>{t('netFieldMode')}</span>
                        <select
                          value={mode}
                          disabled={busy}
                          onChange={(e) => changePartySettings(e.target.value as NetMode, mapId)}
                        >
                          <option value="pvp">{t('netModePvp')}</option>
                          <option value="coop">{t('netModeCoopShort')}</option>
                        </select>
                      </label>
                      <label className="net-field">
                        <span>{t('netFieldMap')}</span>
                        <select
                          value={mapId}
                          disabled={busy}
                          onChange={(e) => changePartySettings(mode, e.target.value)}
                        >
                          {MAP_IDS.map((id) => (
                            <option key={id} value={id}>
                              {mapName(id)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <button type="button" className="net-btn wide" disabled={busy} onClick={handleCreateParty}>
                      {t('netBtnCreateParty')}
                    </button>
                    <button
                      type="button"
                      className="net-btn wide ghost"
                      disabled={busy}
                      onClick={() => {
                        void run(async () => {
                          await enqueuePlayer({ uid, nickname, mode, partyId: '', tankId, mapId });
                          setSearching(true);
                          setTab('battle');
                        }, t('netOkSearchStarted'));
                      }}
                    >
                      {t('netBtnSoloSearch')}
                    </button>
                  </>
                )}

                {party && (
                  <>
                    <div className="net-party-head">
                      <div>
                        <div className="net-section-title">{t('netPartyCount', { cur: party.members.length, max: party.maxPlayers })}</div>
                        <div className="net-muted">
                          {party.mode === 'pvp' ? t('netModePvp') : t('netModeCoop')} · {mapName(party.mapId)}
                          {party.status === 'queued' ? t('netPartyQueued') : party.status === 'matched' ? t('netPartyMatched') : ''}
                        </div>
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

                    {isLeader && (
                      <div className="net-grid2">
                        <label className="net-field">
                          <span>{t('netFieldMode')}</span>
                          <select
                            value={party.mode}
                            disabled={busy || party.status !== 'lobby'}
                            onChange={(e) => changePartySettings(e.target.value as NetMode, party.mapId)}
                          >
                            <option value="pvp">{t('netModePvp')}</option>
                            <option value="coop">{t('netModeCoopShort')}</option>
                          </select>
                        </label>
                        <label className="net-field">
                          <span>{t('netFieldMap')}</span>
                          <select
                            value={party.mapId}
                            disabled={busy || party.status !== 'lobby'}
                            onChange={(e) => changePartySettings(party.mode, e.target.value)}
                          >
                            {MAP_IDS.map((id) => (
                              <option key={id} value={id}>
                                {mapName(id)}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    )}

                    <div className="net-hint">
                      {party.mapId === 'london'
                        ? t(party.mode === 'coop' ? 'netLondonCoopHint' : 'netLondonPvpHint')
                        : t('netPartyHint', { max: NET_MAX_PLAYERS[party.mode] })}
                    </div>

                    {party.status === 'lobby' && (
                      <button type="button" className="net-btn wide" disabled={busy || !canStart} onClick={startSearch}>
                        {isLeader ? (canStart ? t('netBtnFindBattle') : t('netBtnWaitReady')) : t('netBtnWaitLeader')}
                      </button>
                    )}
                    {(party.status === 'queued' || party.status === 'matched' || searching) && (
                      <button type="button" className="net-btn wide danger" disabled={busy} onClick={cancelSearch}>
                        {t('netBtnCancelSearch')}
                      </button>
                    )}
                  </>
                )}
              </div>
            )}

            {tab === 'battle' && (
              <div className="net-body">
                {!battle || battle.status === 'idle' ? (
                  <>
                    <div className="net-empty">
                      {t('netBattleIntro')}
                    </div>
                    <div className="net-grid2">
                      <label className="net-field">
                        <span>{t('netFieldMode')}</span>
                        <select
                          value={mode}
                          disabled={busy || searching || (!!party && (!isLeader || party.status !== 'lobby'))}
                          onChange={(e) => changePartySettings(e.target.value as NetMode, mapId)}
                        >
                          <option value="pvp">{t('netModePvp')}</option>
                          <option value="coop">{t('netModeCoopShort')}</option>
                        </select>
                      </label>
                      <label className="net-field">
                        <span>{t('netFieldMap')}</span>
                        <select
                          value={mapId}
                          disabled={busy || searching || (!!party && (!isLeader || party.status !== 'lobby'))}
                          onChange={(e) => changePartySettings(mode, e.target.value)}
                        >
                          {MAP_IDS.map((id) => (
                            <option key={id} value={id}>
                              {mapName(id)}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    {mapId === 'london' && (
                      <div className="net-hint">
                        {t(mode === 'coop' ? 'netLondonCoopHint' : 'netLondonPvpHint')}
                      </div>
                    )}
                    {searching || (party && (party.status === 'queued' || party.status === 'matched')) ? (
                      <button type="button" className="net-btn wide danger" disabled={busy} onClick={cancelSearch}>
                        {t('netBtnCancelSearch')}
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="net-btn wide"
                        disabled={busy}
                        onClick={() => {
                          if (party && party.leaderUid === uid) startSearch();
                          else if (party) setNotice({ type: 'err', text: t('netErrLeaderSearches') });
                          else
                            void run(async () => {
                              await enqueuePlayer({ uid, nickname, mode, partyId: '', tankId, mapId });
                              setSearching(true);
                            }, t('netOkSearchStarted'));
                        }}
                      >
                        {t('netBtnFindBattle')}
                      </button>
                    )}
                  </>
                ) : (
                  <>
                    <div className="net-battle-status">
                      <div className="net-battle-line">{statusText(battle)}</div>
                      <div className="net-muted">
                        {battle.isHost ? t('netHostYou') : t('netHostOther')} ·{' '}
                        {t('netBattlePlayersMeta', { total: battle.players.length, conn: battle.connected.length })}
                      </div>
                    </div>

                    <div className="net-section">
                      <div className="net-section-title">{t('netMatchRoster')}</div>
                      {battle.players.map((p) => (
                        <div className="net-item" key={p.uid}>
                          <div className="net-item-main">
                            <b>
                              {p.uid === uid && <span className="net-crown">★</span>}
                              {p.nickname}
                            </b>
                            <span className={`net-team ${p.team === 'A' ? 'a' : 'b'}`}>
                              {battle.localTeam
                                ? p.team === battle.localTeam
                                  ? t('netTeamAlly')
                                  : t('netTeamEnemy')
                                : p.team === 'A'
                                  ? t('netTeamA')
                                  : t('netTeamB')}
                            </span>
                          </div>
                          <span className={`net-status-dot ${battle.connected.includes(p.uid) || p.uid === uid ? 'on' : 'off'}`} />
                        </div>
                      ))}
                    </div>

                    {battle.status === 'failed' && <div className="net-notice err">{battle.message}</div>}

                    <button type="button" className="net-btn wide danger" disabled={busy} onClick={leaveMatch}>
                      {t('netBtnLeaveMatch')}
                    </button>
                  </>
                )}
              </div>
            )}

            <div className="net-foot">
              <span>{t('netFootNote')}</span>
              {queue?.status === 'waiting' && <span className="net-muted">{t('netFootQueue')}</span>}
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function NetBadge({ battle, onOpen }: { battle: NetBattleSnapshot | null; onOpen: () => void }) {
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const sync = () => setVisible(document.body.dataset.state === 'playing' || document.body.dataset.state === 'paused');
    sync();
    const obs = new MutationObserver(sync);
    obs.observe(document.body, { attributes: true, attributeFilter: ['data-state'] });
    return () => obs.disconnect();
  }, []);
  if (!battle || battle.status === 'idle' || !visible) return null;
  const live = battle.status === 'live';
  return (
    <div className={`net-badge ${live ? 'live' : ''}`}>
      <span className="net-badge-dot" />
      <span>{statusText(battle)}</span>
      {battle.status === 'failed' && (
        <button type="button" className="net-badge-btn" onClick={onOpen}>
          {t('netBadgeOpen')}
        </button>
      )}
    </div>
  );
}
