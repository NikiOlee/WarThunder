import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isMatchJoinable,
  shouldAutoJoinPartyMatch,
  shouldAutoJoinQueueMatch,
  shouldEnqueuePartyMember,
} from './matchGuard';

test('isMatchJoinable accepts fresh forming match containing localUid', () => {
  const now = 1_000_000;
  assert.equal(
    isMatchJoinable(
      { status: 'forming', createdAt: now - 5_000, memberUids: ['u1', 'u2'] },
      'u1',
      now,
    ),
    true,
  );
});

test('isMatchJoinable rejects ended, live, stale, missing, or foreign matches', () => {
  const now = 1_000_000;
  assert.equal(isMatchJoinable(null, 'u1', now), false);
  assert.equal(
    isMatchJoinable({ status: 'ended', createdAt: now - 5_000, memberUids: ['u1'] }, 'u1', now),
    false,
  );
  assert.equal(
    isMatchJoinable({ status: 'live', createdAt: now - 5_000, memberUids: ['u1'] }, 'u1', now),
    false,
  );
  assert.equal(
    isMatchJoinable({ status: 'forming', createdAt: now - 150_000, memberUids: ['u1'] }, 'u1', now),
    false,
  );
  assert.equal(
    isMatchJoinable({ status: 'forming', createdAt: now - 5_000, memberUids: ['u2'] }, 'u1', now),
    false,
  );
});

test('shouldAutoJoinQueueMatch rejects stale queue docs when not searching and not in party', () => {
  const now = 1_000_000;
  const freshQueue = {
    status: 'matched' as const,
    matchId: 'm-london-1',
    joinedAt: now - 10_000,
    updatedAt: now - 5_000,
  };
  assert.equal(
    shouldAutoJoinQueueMatch({
      queue: freshQueue,
      searching: false,
      partyStatus: null,
      dismissedMatchIds: new Set(),
      nowMs: now,
    }),
    null,
  );
  assert.equal(
    shouldAutoJoinQueueMatch({
      queue: freshQueue,
      searching: true,
      partyStatus: null,
      dismissedMatchIds: new Set(),
      nowMs: now,
    }),
    'm-london-1',
  );
  assert.equal(
    shouldAutoJoinQueueMatch({
      queue: freshQueue,
      searching: true,
      partyStatus: null,
      dismissedMatchIds: new Set(['m-london-1']),
      nowMs: now,
    }),
    null,
  );
  assert.equal(
    shouldAutoJoinQueueMatch({
      queue: { ...freshQueue, updatedAt: now - 180_000 },
      searching: true,
      partyStatus: null,
      dismissedMatchIds: new Set(),
      nowMs: now,
    }),
    null,
  );
});

test('shouldAutoJoinPartyMatch blocks already dismissed or stale party matches', () => {
  const now = 1_000_000;
  assert.equal(
    shouldAutoJoinPartyMatch({
      party: { status: 'matched', matchId: 'm1', createdAt: now - 10_000, updatedAt: now - 2_000 },
      dismissedMatchIds: new Set(),
      nowMs: now,
    }),
    'm1',
  );
  assert.equal(
    shouldAutoJoinPartyMatch({
      party: { status: 'matched', matchId: 'm1', createdAt: now - 10_000, updatedAt: now - 2_000 },
      dismissedMatchIds: new Set(['m1']),
      nowMs: now,
    }),
    null,
  );
  assert.equal(
    shouldAutoJoinPartyMatch({
      party: { status: 'matched', matchId: 'm1', createdAt: now - 200_000, updatedAt: now - 200_000 },
      dismissedMatchIds: new Set(),
      nowMs: now,
    }),
    null,
  );
});

test('shouldEnqueuePartyMember only enqueues when party is actively queued and not already matched', () => {
  assert.equal(
    shouldEnqueuePartyMember({
      party: { status: 'queued', matchId: null },
      queue: null,
      dismissedMatchIds: new Set(),
    }),
    true,
  );
  assert.equal(
    shouldEnqueuePartyMember({
      party: { status: 'matched', matchId: 'm1' },
      queue: null,
      dismissedMatchIds: new Set(),
    }),
    false,
  );
  assert.equal(
    shouldEnqueuePartyMember({
      party: { status: 'queued', matchId: null },
      queue: { status: 'waiting' },
      dismissedMatchIds: new Set(),
    }),
    false,
  );
});
