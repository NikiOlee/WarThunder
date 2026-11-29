import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase/client';
import {
  NET_MAX_PLAYERS,
  NET_TARGET_KILLS,
  type FriendEntry,
  type FriendRequestEntry,
  type MatchDoc,
  type NetMode,
  type NetPlayerInfo,
  type PartyDoc,
  type PartyInvite,
  type PartyMember,
  type PresenceDoc,
  type QueueDoc,
} from './types';

/* ------------------------------------------------------------------ */
/* Helpers                                                             */
/* ------------------------------------------------------------------ */

const now = () => Date.now();

function fail(message: string): never {
  throw new Error(message);
}

export function normalizeNicknameInput(raw: string): string {
  return raw.trim().toLowerCase();
}

export function requestId(from: string, to: string): string {
  return `${from}_${to}`;
}

function randomSeed(): number {
  return Math.floor(Math.random() * 0x7fffffff);
}

/* ------------------------------------------------------------------ */
/* Presence                                                            */
/* ------------------------------------------------------------------ */

export interface PresenceHandle {
  setContext(partyId: string, matchId: string): void;
  stop(): void;
}

export function startPresence(uid: string, nickname: string): PresenceHandle {
  let partyId = '';
  let matchId = '';
  let stopped = false;

  const write = (online: boolean) => {
    if (stopped) return;
    const data: PresenceDoc = {
      uid,
      nickname,
      online,
      partyId,
      matchId,
      lastSeen: now(),
    };
    void setDoc(doc(db, 'presence', uid), data, { merge: true }).catch(() => {
      /* presence is best-effort */
    });
  };

  write(true);
  const timer = setInterval(() => write(true), 20_000);

  const onVisibility = () => {
    if (document.visibilityState === 'hidden') write(false);
    else write(true);
  };
  document.addEventListener('visibilitychange', onVisibility);

  const onUnload = () => {
    // Best effort: mark offline synchronously (the request may be dropped).
    write(false);
  };
  window.addEventListener('beforeunload', onUnload);

  return {
    setContext(nextPartyId: string, nextMatchId: string) {
      partyId = nextPartyId;
      matchId = nextMatchId;
      write(true);
    },
    stop() {
      stopped = true;
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('beforeunload', onUnload);
      write(false);
    },
  };
}

async function readPresence(uids: string[]): Promise<Map<string, PresenceDoc>> {
  const out = new Map<string, PresenceDoc>();
  if (uids.length === 0) return out;
  const chunk = uids.slice(0, 30);
  try {
    const snap = await getDocs(query(collection(db, 'presence'), where('uid', 'in', chunk)));
    snap.forEach((d) => {
      const data = d.data() as PresenceDoc;
      if (data && data.uid) out.set(data.uid, data);
    });
  } catch {
    /* ignore presence read errors */
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Friends                                                             */
/* ------------------------------------------------------------------ */

export interface SocialSnapshot {
  friends: FriendEntry[];
  incoming: FriendRequestEntry[];
  outgoing: FriendRequestEntry[];
}

export function subscribeSocial(uid: string, cb: (snap: SocialSnapshot) => void): Unsubscribe {
  let fromDocs: FriendRequestEntry[] = [];
  let toDocs: FriendRequestEntry[] = [];
  let presence = new Map<string, PresenceDoc>();
  let disposed = false;
  let presenceTimer: ReturnType<typeof setInterval> | null = null;

  const emit = () => {
    if (disposed) return;
    const byId = new Map<string, FriendRequestEntry>();
    for (const r of fromDocs) byId.set(r.id, r);
    for (const r of toDocs) byId.set(r.id, r);
    const all = [...byId.values()];
    const accepted = all.filter((r) => r.status === 'accepted');
    const friends: FriendEntry[] = accepted.map((r) => {
      const otherUid = r.from === uid ? r.to : r.from;
      const otherNick = r.from === uid ? r.toNick : r.fromNick;
      const p = presence.get(otherUid);
      return {
        requestId: r.id,
        uid: otherUid,
        nickname: otherNick,
        online: !!p?.online && now() - (p?.lastSeen || 0) < 70_000,
        inMatch: !!p?.matchId,
        partyId: p?.partyId || '',
        lastSeen: p?.lastSeen || 0,
      };
    });
    friends.sort((a, b) => Number(b.online) - Number(a.online) || a.nickname.localeCompare(b.nickname, 'ru'));
    cb({
      friends,
      incoming: all.filter((r) => r.status === 'pending' && r.to === uid),
      outgoing: all.filter((r) => r.status === 'pending' && r.from === uid),
    });
  };

  const refreshPresence = async () => {
    const ids = new Set<string>();
    for (const r of fromDocs) if (r.from === uid) ids.add(r.to);
    for (const r of toDocs) if (r.to === uid) ids.add(r.from);
    presence = await readPresence([...ids]);
    emit();
  };

  const onReq = (snap: { docs: Array<{ id: string; data(): unknown }> }) => {
    fromDocs = snap.docs.map((d) => ({ ...(d.data() as FriendRequestEntry), id: d.id }));
    emit();
  };
  const onReqTo = (snap: { docs: Array<{ id: string; data(): unknown }> }) => {
    toDocs = snap.docs.map((d) => ({ ...(d.data() as FriendRequestEntry), id: d.id }));
    emit();
  };

  const unsubFrom = onSnapshot(
    query(collection(db, 'friendRequests'), where('from', '==', uid)),
    (snap) => {
      onReq(snap as never);
      void refreshPresence();
    },
    () => undefined,
  );
  const unsubTo = onSnapshot(
    query(collection(db, 'friendRequests'), where('to', '==', uid)),
    (snap) => {
      onReqTo(snap as never);
      void refreshPresence();
    },
    () => undefined,
  );

  presenceTimer = setInterval(() => void refreshPresence(), 15_000);

  return () => {
    disposed = true;
    if (presenceTimer) clearInterval(presenceTimer);
    unsubFrom();
    unsubTo();
  };
}

export async function lookupNickname(rawNick: string): Promise<{ uid: string; nickname: string } | null> {
  const lower = normalizeNicknameInput(rawNick);
  if (lower.length < 3) fail('Никнейм слишком короткий.');
  const snap = await getDoc(doc(db, 'nicknames', lower));
  if (!snap.exists()) return null;
  const data = snap.data() as { uid?: string; nickname?: string };
  if (!data.uid || !data.nickname) return null;
  return { uid: data.uid, nickname: data.nickname };
}

export async function sendFriendRequest(
  from: { uid: string; nickname: string },
  target: { uid: string; nickname: string },
): Promise<void> {
  if (from.uid === target.uid) fail('Нельзя добавить себя в друзья.');
  const forward = doc(db, 'friendRequests', requestId(from.uid, target.uid));
  const backward = doc(db, 'friendRequests', requestId(target.uid, from.uid));
  const [a, b] = await Promise.all([getDoc(forward), getDoc(backward)]);
  if (a.exists()) {
    const data = a.data() as FriendRequestEntry;
    if (data.status === 'accepted') fail('Этот игрок уже у вас в друзьях.');
    if (data.status === 'pending') fail('Заявка уже отправлена.');
    fail('Заявка уже была отклонена. Попросите игрока добавить вас.');
  }
  if (b.exists()) {
    const data = b.data() as FriendRequestEntry;
    if (data.status === 'pending') {
      await respondFriendRequest(b.id, true);
      return;
    }
    if (data.status === 'accepted') fail('Этот игрок уже у вас в друзьях.');
  }
  const ts = now();
  const payload: FriendRequestEntry = {
    id: requestId(from.uid, target.uid),
    from: from.uid,
    fromNick: from.nickname,
    to: target.uid,
    toNick: target.nickname,
    status: 'pending',
    createdAt: ts,
    updatedAt: ts,
  };
  await setDoc(forward, payload);
}

export async function respondFriendRequest(reqId: string, accept: boolean): Promise<void> {
  await updateDoc(doc(db, 'friendRequests', reqId), {
    status: accept ? 'accepted' : 'declined',
    updatedAt: now(),
  });
}

export async function removeFriend(reqId: string): Promise<void> {
  await deleteDoc(doc(db, 'friendRequests', reqId));
}

/* ------------------------------------------------------------------ */
/* Parties                                                             */
/* ------------------------------------------------------------------ */

export async function createParty(
  leader: { uid: string; nickname: string; tankId: string },
  mode: NetMode,
  mapId: string,
): Promise<string> {
  const ref = doc(collection(db, 'parties'));
  const ts = now();
  const member: PartyMember = {
    uid: leader.uid,
    nickname: leader.nickname,
    tankId: leader.tankId,
    ready: true,
  };
  const party: PartyDoc = {
    id: ref.id,
    leaderUid: leader.uid,
    members: [member],
    memberUids: [leader.uid],
    mode,
    mapId,
    maxPlayers: NET_MAX_PLAYERS[mode],
    status: 'lobby',
    matchId: null,
    createdAt: ts,
    updatedAt: ts,
  };
  await setDoc(ref, party);
  return ref.id;
}

export function subscribeParty(partyId: string, cb: (party: PartyDoc | null) => void): Unsubscribe {
  return onSnapshot(
    doc(db, 'parties', partyId),
    (snap) => {
      cb(snap.exists() ? ({ ...(snap.data() as PartyDoc), id: snap.id }) : null);
    },
    () => cb(null),
  );
}

export async function joinParty(partyId: string, member: PartyMember): Promise<void> {
  await runTransaction(db, async (tx) => {
    const ref = doc(db, 'parties', partyId);
    const snap = await tx.get(ref);
    if (!snap.exists()) fail('Отряд больше не существует.');
    const party = snap.data() as PartyDoc;
    if (party.memberUids.includes(member.uid)) return;
    if (party.members.length >= party.maxPlayers) fail('Отряд заполнен.');
    if (party.status !== 'lobby') fail('Отряд уже в бою или в очереди.');
    const members = [...party.members, member];
    tx.update(ref, {
      members,
      memberUids: members.map((m) => m.uid),
      updatedAt: now(),
    });
  });
}

export async function leaveParty(partyId: string, uid: string): Promise<void> {
  const ref = doc(db, 'parties', partyId);
  const snap = await getDoc(ref);
  if (!snap.exists()) return;
  const party = snap.data() as PartyDoc;
  if (party.leaderUid === uid) {
    await deleteDoc(ref);
    return;
  }
  const members = party.members.filter((m) => m.uid !== uid);
  await updateDoc(ref, {
    members,
    memberUids: members.map((m) => m.uid),
    updatedAt: now(),
  });
}

export async function updatePartyMembers(partyId: string, members: PartyMember[]): Promise<void> {
  await updateDoc(doc(db, 'parties', partyId), {
    members,
    memberUids: members.map((m) => m.uid),
    updatedAt: now(),
  });
}

export async function updatePartySettings(partyId: string, mode: NetMode, mapId: string): Promise<void> {
  await updateDoc(doc(db, 'parties', partyId), {
    mode,
    mapId,
    maxPlayers: NET_MAX_PLAYERS[mode],
    updatedAt: now(),
  });
}

export async function setPartyStatus(partyId: string, status: PartyDoc['status'], matchId: string | null): Promise<void> {
  await updateDoc(doc(db, 'parties', partyId), { status, matchId, updatedAt: now() });
}

export async function inviteToParty(invite: Omit<PartyInvite, 'id' | 'createdAt'>): Promise<void> {
  const id = `${invite.partyId}_${invite.toUid}`;
  const payload: PartyInvite = { ...invite, id, createdAt: now() };
  await setDoc(doc(db, 'partyInvites', id), payload);
}

export function subscribePartyInvites(uid: string, cb: (invites: PartyInvite[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'partyInvites'), where('toUid', '==', uid)),
    (snap) => {
      cb(snap.docs.map((d) => ({ ...(d.data() as PartyInvite), id: d.id })));
    },
    () => cb([]),
  );
}

export async function deletePartyInvite(id: string): Promise<void> {
  await deleteDoc(doc(db, 'partyInvites', id));
}

/* ------------------------------------------------------------------ */
/* Matchmaking                                                         */
/* ------------------------------------------------------------------ */

export async function enqueuePlayer(params: {
  uid: string;
  nickname: string;
  mode: NetMode;
  partyId: string;
  tankId: string;
  mapId: string;
}): Promise<void> {
  const ts = now();
  const payload: QueueDoc = {
    uid: params.uid,
    nickname: params.nickname,
    mode: params.mode,
    partyId: params.partyId || params.uid,
    tankId: params.tankId,
    mapId: params.mapId || 'hills',
    joinedAt: ts,
    status: 'waiting',
    matchId: null,
    updatedAt: ts,
  };
  await setDoc(doc(db, 'matchmaking', params.uid), payload);
}

export async function cancelQueue(uid: string): Promise<void> {
  await deleteDoc(doc(db, 'matchmaking', uid)).catch(() => undefined);
}

export function subscribeOwnQueue(uid: string, cb: (queue: QueueDoc | null) => void): Unsubscribe {
  return onSnapshot(
    doc(db, 'matchmaking', uid),
    (snap) => cb(snap.exists() ? (snap.data() as QueueDoc) : null),
    () => cb(null),
  );
}

interface QueueGroup {
  key: string;
  docs: QueueDoc[];
  joinedAt: number;
}

const QUEUE_STALE_MS = 90_000;
const SOLO_FALLBACK_MS = 15_000;

/**
 * Client-side matchmaker. Every waiting player periodically attempts to build
 * a match from the waiting pool. Firestore transactions make the race safe:
 * once a queue document is claimed by one matcher it can never be claimed by
 * another, so a player can only ever land in one match.
 */
export async function tryFormMatch(uid: string, mode: NetMode): Promise<string | null> {
  const mySnap = await getDoc(doc(db, 'matchmaking', uid));
  if (!mySnap.exists()) return null;
  const me = mySnap.data() as QueueDoc;
  if (me.status !== 'waiting' || me.mode !== mode) return null;

  const poolSnap = await getDocs(query(collection(db, 'matchmaking'), where('mode', '==', mode)));
  const t = now();
  const waiting: QueueDoc[] = [];
  poolSnap.forEach((d) => {
    const q = d.data() as QueueDoc;
    if (!q || q.status !== 'waiting') return;
    if (t - q.joinedAt > QUEUE_STALE_MS) return;
    waiting.push(q);
  });

  const groups = new Map<string, QueueGroup>();
  for (const q of waiting) {
    const key = q.partyId || q.uid;
    const g = groups.get(key);
    if (g) {
      g.docs.push(q);
      g.joinedAt = Math.min(g.joinedAt, q.joinedAt);
    } else {
      groups.set(key, { key, docs: [q], joinedAt: q.joinedAt });
    }
  }

  const myKey = me.partyId || me.uid;
  const mine = groups.get(myKey);
  if (!mine) return null;

  const maxPlayers = NET_MAX_PLAYERS[mode];
  const others = [...groups.values()]
    .filter((g) => g.key !== myKey)
    .sort((a, b) => a.joinedAt - b.joinedAt);

  const chosen: QueueGroup[] = [mine];
  let total = mine.docs.length;
  for (const g of others) {
    if (total + g.docs.length > maxPlayers) continue;
    chosen.push(g);
    total += g.docs.length;
    if (total >= maxPlayers) break;
  }

  const waitedMs = t - me.joinedAt;
  const minPlayers = mode === 'pvp' ? 2 : 1;
  if (total < minPlayers && waitedMs < SOLO_FALLBACK_MS) return null;
  if (total < 2 && waitedMs < SOLO_FALLBACK_MS) return null;

  const matchId = doc(collection(db, 'matches')).id;
  const claimedDocs = chosen.flatMap((g) => g.docs);

  try {
    await runTransaction(db, async (tx) => {
      for (const q of claimedDocs) {
        const ref = doc(db, 'matchmaking', q.uid);
        const snap = await tx.get(ref);
        if (!snap.exists()) throw new Error('queue-gone');
        const data = snap.data() as QueueDoc;
        if (data.status !== 'waiting' || data.matchId) throw new Error('queue-claimed');
      }
      // Create the match atomically with the claim, so nobody who sees
      // matchId in their queue document can find the match missing.
      tx.set(doc(db, 'matches', matchId), buildMatch());
      for (const q of claimedDocs) {
        tx.update(doc(db, 'matchmaking', q.uid), {
          status: 'matched',
          matchId,
          updatedAt: now(),
        });
      }
    });
  } catch {
    return null;
  }
  return matchId;

  function buildMatch(): MatchDoc {
  const ordered = [...chosen].sort((a, b) => a.joinedAt - b.joinedAt);
  const players: NetPlayerInfo[] = [];
  let slot = 0;
  // PvP: parties stay together when there are several groups. A lone party is
  // split between the teams, otherwise it would have no opponents.
  const size = { A: 0, B: 0 };
  ordered.forEach((group) => {
    const groupTeam = size.A <= size.B ? 'A' : 'B';
    for (const q of group.docs) {
      const team = mode === 'coop' ? 'A' : ordered.length > 1 ? groupTeam : size.A <= size.B ? 'A' : 'B';
      size[team]++;
      players.push({
        uid: q.uid,
        nickname: q.nickname,
        tankId: q.tankId,
        team,
        slot: slot++,
      });
    }
  });

  const hostUid = chosen[0].docs.find((q) => q.uid === uid) ? uid : chosen[0].docs[0].uid;
  const ts = now();
  const mapId = mine?.docs[0]?.mapId || 'hills';
  const match: MatchDoc = {
    id: matchId,
    hostUid,
    mode,
    mapId,
    players,
    memberUids: players.map((p) => p.uid),
    teamA: players.filter((p) => p.team === 'A').map((p) => p.uid),
    status: 'forming',
    createdAt: ts,
    updatedAt: ts,
    seed: randomSeed(),
    targetKills: NET_TARGET_KILLS[mode],
  };
  return match;
  }
}

export async function setMatchMap(matchId: string, mapId: string): Promise<void> {
  await updateDoc(doc(db, 'matches', matchId), { mapId, updatedAt: now() }).catch(() => undefined);
}

export async function setMatchStatus(matchId: string, status: MatchDoc['status']): Promise<void> {
  await updateDoc(doc(db, 'matches', matchId), { status, updatedAt: now() }).catch(() => undefined);
}

export function subscribeMatch(matchId: string, cb: (match: MatchDoc | null) => void): Unsubscribe {
  return onSnapshot(
    doc(db, 'matches', matchId),
    (snap) => cb(snap.exists() ? ({ ...(snap.data() as MatchDoc), id: snap.id }) : null),
    () => cb(null),
  );
}

export async function leaveMatchCleanup(matchId: string, uid: string): Promise<void> {
  await cancelQueue(uid);
  await deleteDoc(doc(db, 'matches', matchId, 'signals', uid)).catch(() => undefined);
}

/* ------------------------------------------------------------------ */
/* Match invites (play with friends directly)                          */
/* ------------------------------------------------------------------ */

export interface MatchInvite {
  id: string;
  matchId: string;
  partyId: string;
  fromUid: string;
  fromNick: string;
  toUid: string;
  toNick: string;
  mode: NetMode;
  createdAt: number;
}

export async function sendMatchInvite(invite: Omit<MatchInvite, 'id' | 'createdAt'>): Promise<void> {
  const id = `${invite.matchId}_${invite.toUid}`;
  await setDoc(doc(db, 'matchInvites', id), { ...invite, id, createdAt: now() });
}

export function subscribeMatchInvites(uid: string, cb: (invites: MatchInvite[]) => void): Unsubscribe {
  return onSnapshot(
    query(collection(db, 'matchInvites'), where('toUid', '==', uid)),
    (snap) => cb(snap.docs.map((d) => ({ ...(d.data() as MatchInvite), id: d.id }))),
    () => cb([]),
  );
}

export async function deleteMatchInvite(id: string): Promise<void> {
  await deleteDoc(doc(db, 'matchInvites', id)).catch(() => undefined);
}

/** Mark a whole party as matched in one batch (leader only). */
export async function markPartyMatched(partyId: string, matchId: string): Promise<void> {
  await setPartyStatus(partyId, 'matched', matchId);
}
