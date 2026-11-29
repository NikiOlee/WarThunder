import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getAccountSnapshot,
  initAccountStore,
  subscribeAccount,
  type AccountSnapshot,
} from '../firebase/accountStore';
import { getSelectedTankId } from '../game/tanks';
import { ChatOverlay } from './ChatOverlay';
import { getNetBattle, type NetBattleSnapshot } from '../net/battleNet';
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
  NET_MODE_LABEL,
  type NetMode,
  type PartyDoc,
  type PartyInvite,
  type PartyMember,
  type QueueDoc,
} from '../net/types';

type Tab = 'friends' | 'party' | 'battle';

const MAP_OPTIONS = [
  { id: 'hills', name: 'Холмы' },
  { id: 'city', name: 'Город' },
  { id: 'london', name: 'Лондон' },
];

const EMPTY_SOCIAL: SocialSnapshot = { friends: [], incoming: [], outgoing: [] };

function mapName(id: string): string {
  return MAP_OPTIONS.find((m) => m.id === id)?.name || 'Холмы';
}

function statusText(battle: NetBattleSnapshot | null): string {
  if (!battle || battle.status === 'idle') return 'Не в сети';
  switch (battle.status) {
    case 'signaling':
      return 'Обмен данными подключения…';
    case 'waiting':
      return 'Ждём остальных игроков…';
    case 'starting':
      return 'Бой начинается…';
    case 'live':
      return `В бою · ${battle.latencyMs} мс`;
    case 'ended':
      return 'Матч завершён';
    case 'failed':
      return battle.message || 'Ошибка подключения';
    default:
      return '';
  }
}

export function MultiplayerOverlay() {
  const [snap, setSnap] = useState<AccountSnapshot>(() => getAccountSnapshot());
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
  const presenceRef = useRef<PresenceHandle | null>(null);

  const uid = snap.profile?.uid || '';
  const nickname = snap.profile?.nickname || '';
  const tankId = getSelectedTankId();

  /* ---------------- account + open button ---------------- */

  useEffect(() => {
    initAccountStore();
    return subscribeAccount(setSnap);
  }, []);

  useEffect(() => {
    const btn = document.getElementById('bNet');
    if (!btn) return;
    const onClick = () => setOpen(true);
    btn.addEventListener('click', onClick);
    return () => btn.removeEventListener('click', onClick);
  }, []);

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
        if (p.matchId) setMatchId(p.matchId);
      }
    });
  }, [partyId, uid]);

  useEffect(() => {
    if (!uid) return;
    return subscribeOwnQueue(uid, (q) => {
      setQueue(q);
      if (q?.matchId) setMatchId(q.matchId);
    });
  }, [uid]);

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
    if (party.status !== 'queued' && party.status !== 'matched') return;
    if (queue && (queue.status === 'waiting' || queue.status === 'matched')) return;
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
    if (party.matchId === matchId) return;
    void setPartyStatus(party.id, 'matched', matchId).catch(() => undefined);
  }, [party, matchId, uid]);

  // Join the net battle once a match id is known.
  useEffect(() => {
    if (!matchId || !uid) return;
    if (joinedRef.current === matchId) return;
    joinedRef.current = matchId;
    getNetBattle().joinMatch(matchId, uid);
  }, [matchId, uid]);

  // Reset transient state when the battle ends.
  useEffect(() => {
    if (!battle || battle.status !== 'ended') return;
    setSearching(false);
    setMatchId(null);
    joinedRef.current = null;
    if (party && party.leaderUid === uid) {
      void setPartyStatus(party.id, 'lobby', null).catch(() => undefined);
    }
  }, [battle, party, uid]);

  // Leaving the battle through the game's own menu must also end the net session,
  // otherwise the engine stays in online mode for the next offline battle.
  useEffect(() => {
    let previous = document.body.dataset.state;
    const obs = new MutationObserver(() => {
      const next = document.body.dataset.state;
      const leftBattle = next === 'title' && (previous === 'playing' || previous === 'paused');
      previous = next;
      if (!leftBattle || getNetBattle().snapshot().status === 'idle') return;
      getNetBattle().leave();
      void cancelQueue(uid);
      if (party && party.leaderUid === uid) {
        void setPartyStatus(party.id, 'lobby', null).catch(() => undefined);
      }
      setSearching(false);
      setMatchId(null);
      joinedRef.current = null;
    });
    obs.observe(document.body, { attributes: true, attributeFilter: ['data-state'] });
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
      const text = err instanceof Error ? err.message : 'Не удалось выполнить действие.';
      setNotice({ type: 'err', text });
    } finally {
      setBusy(false);
    }
  }, []);

  const handleAddFriend = () => {
    const raw = nickInput.trim();
    if (!raw) return;
    void run(async () => {
      const target = await lookupNickname(raw);
      if (!target) throw new Error('Игрок с таким никнеймом не найден.');
      await sendFriendRequest({ uid, nickname }, target);
      setNickInput('');
    }, 'Заявка в друзья отправлена.');
  };

  const handleCreateParty = () => {
    void run(async () => {
      const id = await createParty({ uid, nickname, tankId }, mode, mapId);
      setPartyId(id);
      setTab('party');
    }, 'Отряд создан.');
  };

  const handleInvite = (toUid: string, toNick: string) => {
    if (!partyId) {
      setNotice({ type: 'err', text: 'Сначала создайте отряд.' });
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
      `Приглашение отправлено: ${toNick}`,
    );
  };

  const handleAcceptInvite = (invite: PartyInvite) => {
    void run(async () => {
      if (partyId) await leaveParty(partyId, uid).catch(() => undefined);
      await joinParty(invite.partyId, { uid, nickname, tankId, ready: false });
      await deletePartyInvite(invite.id);
      setPartyId(invite.partyId);
      setTab('party');
    }, 'Вы вступили в отряд.');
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
        await enqueuePlayer({ uid, nickname, mode, partyId: '', tankId, mapId });
        setSearching(true);
        setTab('battle');
      }, 'Поиск боя запущен.');
      return;
    }
    if (party.leaderUid !== uid) {
      setNotice({ type: 'err', text: 'Бой ищет лидер отряда.' });
      return;
    }
    const notReady = party.members.filter((m) => !m.ready && m.uid !== party.leaderUid);
    if (notReady.length > 0) {
      setNotice({ type: 'err', text: 'Не все участники отряда готовы.' });
      return;
    }
    void run(async () => {
      await setPartyStatus(party.id, 'queued', null);
      await enqueuePlayer({ uid, nickname, mode: party.mode, partyId: party.id, tankId, mapId: party.mapId });
      setSearching(true);
      setTab('battle');
    }, 'Отряд встал в очередь.');
  };

  const cancelSearch = () => {
    void run(async () => {
      await cancelQueue(uid);
      if (party && party.leaderUid === uid && party.status !== 'lobby') {
        await setPartyStatus(party.id, 'lobby', null);
      }
      setSearching(false);
      setMatchId(null);
      joinedRef.current = null;
      getNetBattle().leave();
    }, 'Поиск отменён.');
  };

  const leaveMatch = () => {
    void run(async () => {
      getNetBattle().leave();
      await cancelQueue(uid);
      if (party && party.leaderUid === uid) await setPartyStatus(party.id, 'lobby', null);
      setSearching(false);
      setMatchId(null);
      joinedRef.current = null;
      setTab('party');
    }, 'Вы вышли из матча.');
  };

  const handleLeaveParty = () => {
    if (!partyId) return;
    void run(async () => {
      await leaveParty(partyId, uid);
      setPartyId(null);
      setParty(null);
      if (searching) {
        await cancelQueue(uid);
        setSearching(false);
      }
    }, 'Вы покинули отряд.');
  };

  const isLeader = !!party && party.leaderUid === uid;
  const canStart = useMemo(() => {
    if (!party) return true;
    return party.members.filter((m) => !m.ready && m.uid !== party.leaderUid).length === 0;
  }, [party]);

  /* ---------------- render ---------------- */

  if (!snap.profile || snap.status !== 'authenticated') {
    return (
      <>
        <NetBadge battle={battle} onOpen={() => setOpen(true)} />
        {open && (
          <div className="net-backdrop" onClick={() => setOpen(false)}>
            <div className="net-modal" onClick={(e) => e.stopPropagation()}>
              <div className="net-head">
                <h2>СЕТЕВАЯ ИГРА</h2>
                <button type="button" className="net-close" onClick={() => setOpen(false)}>
                  ✕
                </button>
              </div>
              <div className="net-empty">
                Войдите в аккаунт, чтобы играть с друзьями и находить матчи онлайн.
              </div>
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
        lobbyPartyId={party && party.members.length >= 2 && party.memberUids.includes(uid) ? party.id : null}
        battleMatchId={battle?.status === 'live' ? battle.matchId : null}
        team={battle?.localTeam ?? null}
      />
      <NetBadge battle={battle} onOpen={() => setOpen(true)} />
      {open && (
        <div className="net-backdrop" onClick={() => setOpen(false)}>
          <div className="net-modal" onClick={(e) => e.stopPropagation()}>
            <div className="net-head">
              <div>
                <h2>СЕТЬ</h2>
                <div className="net-sub">
                  {nickname} · {statusText(battle)}
                </div>
              </div>
              <button type="button" className="net-close" onClick={() => setOpen(false)}>
                ✕
              </button>
            </div>

            <div className="net-tabs">
              <button type="button" className={tab === 'friends' ? 'active' : ''} onClick={() => setTab('friends')}>
                ДРУЗЬЯ
                {social.incoming.length > 0 && <span className="net-dot">{social.incoming.length}</span>}
              </button>
              <button type="button" className={tab === 'party' ? 'active' : ''} onClick={() => setTab('party')}>
                ОТРЯД
                {party && <span className="net-count">{party.members.length}</span>}
              </button>
              <button type="button" className={tab === 'battle' ? 'active' : ''} onClick={() => setTab('battle')}>
                БОЙ
                {searching && <span className="net-pulse" />}
              </button>
            </div>

            {notice && <div className={`net-notice ${notice.type}`}>{notice.text}</div>}

            {tab === 'friends' && (
              <div className="net-body">
                <div className="net-row">
                  <input
                    className="net-input"
                    placeholder="Никнейм игрока"
                    value={nickInput}
                    onChange={(e) => setNickInput(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddFriend()}
                  />
                  <button type="button" className="net-btn" disabled={busy} onClick={handleAddFriend}>
                    ДОБАВИТЬ
                  </button>
                </div>

                {social.incoming.length > 0 && (
                  <div className="net-section">
                    <div className="net-section-title">ВХОДЯЩИЕ ЗАЯВКИ</div>
                    {social.incoming.map((r) => (
                      <div className="net-item" key={r.id}>
                        <div className="net-item-main">
                          <b>{r.fromNick}</b>
                          <span className="net-muted">хочет добавить вас в друзья</span>
                        </div>
                        <div className="net-item-actions">
                          <button
                            type="button"
                            className="net-btn small"
                            disabled={busy}
                            onClick={() => void run(() => respondFriendRequest(r.id, true), 'Заявка принята.')}
                          >
                            ПРИНЯТЬ
                          </button>
                          <button
                            type="button"
                            className="net-btn small ghost"
                            disabled={busy}
                            onClick={() => void run(() => respondFriendRequest(r.id, false))}
                          >
                            ОТКЛОНИТЬ
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {invites.length > 0 && (
                  <div className="net-section">
                    <div className="net-section-title">ПРИГЛАШЕНИЯ В ОТРЯД</div>
                    {invites.map((inv) => (
                      <div className="net-item" key={inv.id}>
                        <div className="net-item-main">
                          <b>{inv.fromNick}</b>
                          <span className="net-muted">зовёт в отряд</span>
                        </div>
                        <div className="net-item-actions">
                          <button type="button" className="net-btn small" onClick={() => handleAcceptInvite(inv)}>
                            ВСТУПИТЬ
                          </button>
                          <button
                            type="button"
                            className="net-btn small ghost"
                            onClick={() => void run(() => deletePartyInvite(inv.id))}
                          >
                            ОТКАЗ
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="net-section">
                  <div className="net-section-title">ДРУЗЬЯ · {social.friends.length}</div>
                  {social.friends.length === 0 && <div className="net-empty small">Пока никого. Добавьте друга по никнейму.</div>}
                  {social.friends.map((f) => (
                    <div className="net-item" key={f.uid}>
                      <div className="net-item-main">
                        <b>
                          <span className={`net-status-dot ${f.online ? 'on' : 'off'}`} />
                          {f.nickname}
                        </b>
                        <span className="net-muted">
                          {f.inMatch ? 'в бою' : f.partyId ? 'в отряде' : f.online ? 'в сети' : 'не в сети'}
                        </span>
                      </div>
                      <div className="net-item-actions">
                        <button
                          type="button"
                          className="net-btn small"
                          disabled={busy || !f.online}
                          onClick={() => handleInvite(f.uid, f.nickname)}
                        >
                          В ОТРЯД
                        </button>
                        <button
                          type="button"
                          className="net-btn small ghost"
                          disabled={busy}
                          onClick={() => void run(() => removeFriend(f.requestId), 'Игрок удалён из друзей.')}
                        >
                          УДАЛИТЬ
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {social.outgoing.length > 0 && (
                  <div className="net-section">
                    <div className="net-section-title">ОТПРАВЛЕННЫЕ ЗАЯВКИ</div>
                    {social.outgoing.map((r) => (
                      <div className="net-item" key={r.id}>
                        <div className="net-item-main">
                          <b>{r.toNick}</b>
                          <span className="net-muted">ожидает ответа</span>
                        </div>
                        <button
                          type="button"
                          className="net-btn small ghost"
                          disabled={busy}
                          onClick={() => void run(() => removeFriend(r.id))}
                        >
                          ОТМЕНИТЬ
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
                      Создайте отряд, пригласите друзей и найдите бой вместе. Можно играть и одному — матчмейкинг
                      подберёт команду.
                    </div>
                    <div className="net-grid2">
                      <label className="net-field">
                        <span>РЕЖИМ</span>
                        <select
                          value={mode}
                          disabled={!!party && (!isLeader || party.status !== 'lobby')}
                          onChange={(e) => changePartySettings(e.target.value as NetMode, mapId)}
                        >
                          <option value="pvp">PvP · игроки против игроков</option>
                          <option value="coop">Кооп · против ботов</option>
                        </select>
                      </label>
                      <label className="net-field">
                        <span>КАРТА</span>
                        <select
                          value={mapId}
                          disabled={!!party && (!isLeader || party.status !== 'lobby')}
                          onChange={(e) => changePartySettings(mode, e.target.value)}
                        >
                          {MAP_OPTIONS.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <button type="button" className="net-btn wide" disabled={busy} onClick={handleCreateParty}>
                      СОЗДАТЬ ОТРЯД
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
                        }, 'Поиск боя запущен.');
                      }}
                    >
                      НАЙТИ БОЙ ОДНОМУ
                    </button>
                  </>
                )}

                {party && (
                  <>
                    <div className="net-party-head">
                      <div>
                        <div className="net-section-title">ОТРЯД · {party.members.length}/{party.maxPlayers}</div>
                        <div className="net-muted">
                          {NET_MODE_LABEL[party.mode]} · {mapName(party.mapId)}
                          {party.status === 'queued' ? ' · в очереди' : party.status === 'matched' ? ' · матч найден' : ''}
                        </div>
                      </div>
                      <button type="button" className="net-btn small ghost" disabled={busy} onClick={handleLeaveParty}>
                        {isLeader ? 'РАСПУСТИТЬ' : 'ВЫЙТИ'}
                      </button>
                    </div>

                    {party.members.map((m) => (
                      <div className="net-item" key={m.uid}>
                        <div className="net-item-main">
                          <b>
                            {m.uid === party.leaderUid && <span className="net-crown">★</span>}
                            {m.nickname}
                            {m.uid === uid && <span className="net-muted"> (вы)</span>}
                          </b>
                          <span className={`net-ready ${m.ready ? 'yes' : 'no'}`}>{m.ready ? 'ГОТОВ' : 'НЕ ГОТОВ'}</span>
                        </div>
                        <div className="net-item-actions">
                          {m.uid === uid && m.uid !== party.leaderUid && (
                            <button type="button" className="net-btn small" disabled={busy} onClick={toggleReady}>
                              {m.ready ? 'НЕ ГОТОВ' : 'ГОТОВ'}
                            </button>
                          )}
                          {isLeader && m.uid !== uid && (
                            <button
                              type="button"
                              className="net-btn small ghost"
                              disabled={busy}
                              onClick={() => kickMember(m)}
                            >
                              ИСКЛЮЧИТЬ
                            </button>
                          )}
                        </div>
                      </div>
                    ))}

                    {isLeader && (
                      <div className="net-grid2">
                        <label className="net-field">
                          <span>РЕЖИМ</span>
                          <select
                            value={party.mode}
                            disabled={party.status !== 'lobby'}
                            onChange={(e) => changePartySettings(e.target.value as NetMode, party.mapId)}
                          >
                            <option value="pvp">PvP · игроки против игроков</option>
                            <option value="coop">Кооп · против ботов</option>
                          </select>
                        </label>
                        <label className="net-field">
                          <span>КАРТА</span>
                          <select
                            value={party.mapId}
                            disabled={party.status !== 'lobby'}
                            onChange={(e) => changePartySettings(party.mode, e.target.value)}
                          >
                            {MAP_OPTIONS.map((m) => (
                              <option key={m.id} value={m.id}>
                                {m.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    )}

                    <div className="net-hint">
                      Приглашайте друзей во вкладке «Друзья». Максимум игроков: {NET_MAX_PLAYERS[party.mode]}.
                    </div>

                    {party.status === 'lobby' && (
                      <button type="button" className="net-btn wide" disabled={busy || !canStart} onClick={startSearch}>
                        {isLeader ? (canStart ? 'НАЙТИ БОЙ' : 'ЖДЁМ ГОТОВНОСТИ') : 'ЖДЁМ ЛИДЕРА'}
                      </button>
                    )}
                    {(party.status === 'queued' || party.status === 'matched' || searching) && (
                      <button type="button" className="net-btn wide danger" disabled={busy} onClick={cancelSearch}>
                        ОТМЕНИТЬ ПОИСК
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
                      Выберите режим и карту, затем найдите бой. Для игры с друзьями создайте отряд.
                    </div>
                    <div className="net-grid2">
                      <label className="net-field">
                        <span>РЕЖИМ</span>
                        <select
                          value={mode}
                          disabled={!!party && (!isLeader || party.status !== 'lobby')}
                          onChange={(e) => changePartySettings(e.target.value as NetMode, mapId)}
                        >
                          <option value="pvp">PvP · игроки против игроков</option>
                          <option value="coop">Кооп · против ботов</option>
                        </select>
                      </label>
                      <label className="net-field">
                        <span>КАРТА</span>
                        <select
                          value={mapId}
                          disabled={!!party && (!isLeader || party.status !== 'lobby')}
                          onChange={(e) => changePartySettings(mode, e.target.value)}
                        >
                          {MAP_OPTIONS.map((m) => (
                            <option key={m.id} value={m.id}>
                              {m.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <button
                      type="button"
                      className="net-btn wide"
                      disabled={busy}
                      onClick={() => {
                        if (party && party.leaderUid === uid) startSearch();
                        else if (party) setNotice({ type: 'err', text: 'Бой ищет лидер отряда.' });
                        else
                          void run(async () => {
                            await enqueuePlayer({ uid, nickname, mode, partyId: '', tankId, mapId });
                            setSearching(true);
                          }, 'Поиск боя запущен.');
                      }}
                    >
                      НАЙТИ БОЙ
                    </button>
                  </>
                ) : (
                  <>
                    <div className="net-battle-status">
                      <div className="net-battle-line">{statusText(battle)}</div>
                      <div className="net-muted">
                        {battle.isHost ? 'Вы хост матча' : 'Хост: другой игрок'} ·{' '}
                        {battle.players.length} игрок(ов) · {battle.connected.length} подключено
                      </div>
                    </div>

                    <div className="net-section">
                      <div className="net-section-title">СОСТАВ МАТЧА</div>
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
                                  ? 'ВАША КОМАНДА'
                                  : 'ПРОТИВНИК'
                                : p.team === 'A'
                                  ? 'КОМАНДА A'
                                  : 'КОМАНДА B'}
                            </span>
                          </div>
                          <span className={`net-status-dot ${battle.connected.includes(p.uid) || p.uid === uid ? 'on' : 'off'}`} />
                        </div>
                      ))}
                    </div>

                    {battle.status === 'failed' && <div className="net-notice err">{battle.message}</div>}

                    <button type="button" className="net-btn wide danger" disabled={busy} onClick={leaveMatch}>
                      ВЫЙТИ ИЗ МАТЧА
                    </button>
                  </>
                )}
              </div>
            )}

            <div className="net-foot">
              <span>Серебро в сетевых боях не начисляется · только статистика и опыт</span>
              {queue?.status === 'waiting' && <span className="net-muted">В очереди…</span>}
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
          ОТКРЫТЬ
        </button>
      )}
    </div>
  );
}
