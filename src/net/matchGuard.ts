import type { MatchDoc, PartyDoc, QueueDoc } from './types';

export const MAX_FORMING_MATCH_AGE_MS = 120_000;
export const MAX_MATCHED_QUEUE_AGE_MS = 120_000;

export function isMatchJoinable(
  match: Pick<MatchDoc, 'status' | 'createdAt' | 'memberUids'> | null | undefined,
  localUid: string,
  nowMs: number,
  maxFormingAgeMs = MAX_FORMING_MATCH_AGE_MS,
): boolean {
  if (!match) return false;
  if (match.status !== 'forming') return false;
  if (nowMs - match.createdAt > maxFormingAgeMs) return false;
  if (localUid && Array.isArray(match.memberUids) && !match.memberUids.includes(localUid)) {
    return false;
  }
  return true;
}

export function shouldAutoJoinQueueMatch(params: {
  queue: Pick<QueueDoc, 'status' | 'matchId' | 'joinedAt' | 'updatedAt'> | null;
  searching: boolean;
  partyStatus: PartyDoc['status'] | null;
  dismissedMatchIds: ReadonlySet<string>;
  nowMs: number;
  maxQueueAgeMs?: number;
}): string | null {
  const { queue, searching, partyStatus, dismissedMatchIds, nowMs } = params;
  const maxAge = params.maxQueueAgeMs ?? MAX_MATCHED_QUEUE_AGE_MS;
  if (!queue || queue.status !== 'matched' || !queue.matchId) return null;
  if (dismissedMatchIds.has(queue.matchId)) return null;
  // Require active search intent or an active queued/matched party so stale
  // Firestore queue documents never auto-launch a battle after reload or end.
  if (!searching && partyStatus !== 'queued' && partyStatus !== 'matched') return null;
  const ts = queue.updatedAt || queue.joinedAt || 0;
  if (nowMs - ts > maxAge) return null;
  return queue.matchId;
}

export function shouldAutoJoinPartyMatch(params: {
  party: Pick<PartyDoc, 'status' | 'matchId' | 'createdAt' | 'updatedAt'> | null;
  dismissedMatchIds: ReadonlySet<string>;
  nowMs: number;
  maxPartyMatchAgeMs?: number;
}): string | null {
  const { party, dismissedMatchIds, nowMs } = params;
  const maxAge = params.maxPartyMatchAgeMs ?? MAX_MATCHED_QUEUE_AGE_MS;
  if (!party || party.status !== 'matched' || !party.matchId) return null;
  if (dismissedMatchIds.has(party.matchId)) return null;
  const ts = party.updatedAt || party.createdAt || 0;
  if (nowMs - ts > maxAge) return null;
  return party.matchId;
}

export function shouldEnqueuePartyMember(params: {
  party: Pick<PartyDoc, 'status' | 'matchId'> | null;
  queue: Pick<QueueDoc, 'status'> | null;
  dismissedMatchIds: ReadonlySet<string>;
}): boolean {
  const { party, queue, dismissedMatchIds } = params;
  if (!party || party.status !== 'queued') return false;
  if (party.matchId && dismissedMatchIds.has(party.matchId)) return false;
  if (queue && (queue.status === 'waiting' || queue.status === 'matched')) return false;
  return true;
}
