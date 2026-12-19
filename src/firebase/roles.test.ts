import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_ROLES,
  canAccessModerationActions,
  canAssignRole,
  canAssignTaskTo,
  canBanTarget,
  canCreateAnnouncement,
  canCreateContest,
  canDeleteAccount,
  canGrantEconomyTo,
  canMuteTarget,
  canReviewApplications,
  canReviewHighReports,
  canReviewStandardReports,
  canReviewTesterReports,
  canSubmitTesterReport,
  canViewAllAuditLogs,
  canViewAllPlayers,
  getModerationTabsForRole,
  getRoleRank,
  hasPriorityReports,
  normalizeRole,
} from './roles';
import { OWNER_DEVELOPER_UID } from './accountValidation';
import { sortContestStandings, type ContestEntryItem, type ContestItem } from './moderationStore';

describe('14-tier Roles & Permissions Matrix', () => {
  it('assigns strictly increasing ranks 0..13 across ALL_ROLES and falls back to player', () => {
    assert.equal(ALL_ROLES.length, 14);
    ALL_ROLES.forEach((role, index) => {
      assert.equal(getRoleRank(role), index);
      assert.equal(normalizeRole(role), role);
    });
    assert.equal(normalizeRole('unknown_role'), 'player');
    assert.equal(normalizeRole(null), 'player');
    assert.equal(normalizeRole(123), 'player');
  });

  it('enforces mute hierarchy across all 14 tiers and blocks self-mutes', () => {
    // Player, tester, helpers cannot mute anyone
    for (const actor of ['player', 'tester', 'jr_helper', 'helper', 'sr_helper'] as const) {
      assert.equal(canMuteTarget(actor, 'player'), false);
      assert.equal(canMuteTarget(actor, 'tester'), false);
    }

    // Jr Admin .. Sr Admin can mute ONLY player
    for (const actor of ['jr_admin', 'admin', 'sr_admin'] as const) {
      assert.equal(canMuteTarget(actor, 'player'), true);
      assert.equal(canMuteTarget(actor, 'tester'), false);
      assert.equal(canMuteTarget(actor, 'jr_helper'), false);
      assert.equal(canMuteTarget(actor, 'jr_admin'), false);
      assert.equal(canMuteTarget(actor, 'player', true), false);
    }

    // Jr Administrator .. Sr Administrator can mute ONLY player
    for (const actor of ['jr_administrator', 'administrator', 'sr_administrator'] as const) {
      assert.equal(canMuteTarget(actor, 'player'), true);
      assert.equal(canMuteTarget(actor, 'tester'), false);
      assert.equal(canMuteTarget(actor, 'sr_helper'), false);
    }

    // Deputy Chief Admin can mute player, tester, helpers (rank <= 4)
    assert.equal(canMuteTarget('deputy_chief_admin', 'player'), true);
    assert.equal(canMuteTarget('deputy_chief_admin', 'tester'), true);
    assert.equal(canMuteTarget('deputy_chief_admin', 'sr_helper'), true);
    assert.equal(canMuteTarget('deputy_chief_admin', 'jr_admin'), false);

    // Chief Admin can mute ranks <= 10 (through sr_administrator), not deputy/chief/owner
    assert.equal(canMuteTarget('chief_admin', 'sr_administrator'), true);
    assert.equal(canMuteTarget('chief_admin', 'deputy_chief_admin'), false);
    assert.equal(canMuteTarget('chief_admin', 'owner'), false);

    // Owner can mute ranks < 13, never self or owner
    assert.equal(canMuteTarget('owner', 'chief_admin'), true);
    assert.equal(canMuteTarget('owner', 'owner'), false);
    assert.equal(canMuteTarget('owner', 'player', true), false);
  });

  it('enforces ban hierarchy starting at jr_administrator and blocks self-bans', () => {
    for (const actor of ['player', 'tester', 'jr_helper', 'helper', 'sr_helper', 'jr_admin', 'admin', 'sr_admin'] as const) {
      assert.equal(canBanTarget(actor, 'player'), false);
    }

    for (const actor of ['jr_administrator', 'administrator', 'sr_administrator'] as const) {
      assert.equal(canBanTarget(actor, 'player'), true);
      assert.equal(canBanTarget(actor, 'tester'), false);
      assert.equal(canBanTarget(actor, 'jr_helper'), false);
      assert.equal(canBanTarget(actor, 'player', true), false);
    }

    assert.equal(canBanTarget('deputy_chief_admin', 'sr_helper'), true);
    assert.equal(canBanTarget('deputy_chief_admin', 'jr_admin'), false);
    assert.equal(canBanTarget('chief_admin', 'sr_administrator'), true);
    assert.equal(canBanTarget('chief_admin', 'deputy_chief_admin'), false);
    assert.equal(canBanTarget('owner', 'chief_admin'), true);
    assert.equal(canBanTarget('owner', 'owner'), false);
  });

  it('forbids commanding players or testers and only allows commanding strictly lower staff', () => {
    assert.equal(canAssignTaskTo('sr_admin', 'player'), false);
    assert.equal(canAssignTaskTo('owner', 'player'), false);
    assert.equal(canAssignTaskTo('owner', 'tester'), false);
    assert.equal(canAssignTaskTo('sr_helper', 'helper'), false);

    assert.equal(canAssignTaskTo('jr_admin', 'sr_helper'), true);
    assert.equal(canAssignTaskTo('jr_admin', 'jr_admin'), false);
    assert.equal(canAssignTaskTo('sr_admin', 'admin'), true);
    assert.equal(canAssignTaskTo('administrator', 'sr_admin'), true);
    assert.equal(canAssignTaskTo('chief_admin', 'deputy_chief_admin'), true);
    assert.equal(canAssignTaskTo('owner', 'chief_admin'), true);
  });

  it('enforces role assignment rules for chief_admin (0..11) and owner (0..12)', () => {
    assert.equal(canAssignRole('deputy_chief_admin', 'player', 'tester'), false);
    assert.equal(canAssignRole('chief_admin', 'player', 'deputy_chief_admin'), true);
    assert.equal(canAssignRole('chief_admin', 'player', 'chief_admin'), false);
    assert.equal(canAssignRole('chief_admin', 'deputy_chief_admin', 'player'), true);
    assert.equal(canAssignRole('chief_admin', 'chief_admin', 'player'), false);
    assert.equal(canAssignRole('chief_admin', 'player', 'tester', true), false);

    assert.equal(canAssignRole('owner', 'player', 'chief_admin'), true);
    assert.equal(canAssignRole('owner', 'chief_admin', 'owner'), false);
    assert.equal(canAssignRole('owner', 'owner', 'player'), false);
    assert.equal(canAssignRole('owner', 'player', 'tester', true), false);
  });

  it('enforces economy grants, deputy player reason category requirement, and administrator tester support', () => {
    assert.deepEqual(canGrantEconomyTo('sr_admin', 'player', false, 'grant_silver'), {
      ok: false,
      requiresPlayerReasonCategory: false,
    });
    assert.deepEqual(canGrantEconomyTo('sr_admin', 'player', false, 'lookup_player'), {
      ok: true,
      requiresPlayerReasonCategory: false,
    });

    // Administrator+ can fund testers and reset regular players' stats
    assert.deepEqual(canGrantEconomyTo('administrator', 'tester', false, 'grant_silver'), {
      ok: true,
      requiresPlayerReasonCategory: false,
    });
    assert.deepEqual(canGrantEconomyTo('administrator', 'player', false, 'reset_stats'), {
      ok: true,
      requiresPlayerReasonCategory: false,
    });
    assert.deepEqual(canGrantEconomyTo('administrator', 'player', false, 'grant_silver'), {
      ok: false,
      requiresPlayerReasonCategory: false,
    });

    // Deputy must pick a reason category when rewarding a regular player, blocked on chief_admin/owner
    assert.deepEqual(canGrantEconomyTo('deputy_chief_admin', 'player', false, 'grant_silver'), {
      ok: true,
      requiresPlayerReasonCategory: true,
    });
    assert.deepEqual(canGrantEconomyTo('deputy_chief_admin', 'player', false, 'reset_stats'), {
      ok: true,
      requiresPlayerReasonCategory: false,
    });
    assert.deepEqual(canGrantEconomyTo('deputy_chief_admin', 'tester', false, 'grant_tank'), {
      ok: true,
      requiresPlayerReasonCategory: false,
    });
    assert.deepEqual(canGrantEconomyTo('deputy_chief_admin', 'chief_admin', false, 'grant_silver'), {
      ok: false,
      requiresPlayerReasonCategory: false,
    });
    assert.deepEqual(canGrantEconomyTo('deputy_chief_admin', 'deputy_chief_admin', true, 'grant_silver'), {
      ok: true,
      requiresPlayerReasonCategory: false,
    });

    assert.deepEqual(canGrantEconomyTo('owner', 'chief_admin', false, 'set_level'), {
      ok: true,
      requiresPlayerReasonCategory: false,
    });
  });

  it('exposes accurate capability predicates and Moderation Center tabs per role', () => {
    assert.equal(canCreateAnnouncement('admin'), false);
    assert.equal(canCreateAnnouncement('sr_admin'), true);
    assert.equal(canReviewStandardReports('sr_admin'), false);
    assert.equal(canReviewStandardReports('jr_administrator'), true);
    assert.equal(canReviewHighReports('sr_administrator'), false);
    assert.equal(canReviewHighReports('deputy_chief_admin'), true);
    assert.equal(hasPriorityReports('administrator'), false);
    assert.equal(hasPriorityReports('sr_administrator'), true);
    assert.equal(canSubmitTesterReport('tester'), true);
    assert.equal(canReviewTesterReports('jr_administrator'), false);
    assert.equal(canReviewTesterReports('administrator'), true);
    assert.equal(canReviewApplications('deputy_chief_admin'), false);
    assert.equal(canReviewApplications('chief_admin'), true);
    assert.equal(canCreateContest('chief_admin'), false);
    assert.equal(canCreateContest('owner'), true);
    assert.equal(canViewAllAuditLogs('sr_administrator'), false);
    assert.equal(canViewAllAuditLogs('deputy_chief_admin'), true);
    assert.equal(canViewAllPlayers('jr_administrator'), false);
    assert.equal(canViewAllPlayers('administrator'), true);
    assert.equal(canViewAllPlayers('owner'), true);
    assert.equal(canDeleteAccount('chief_admin', 'uid-chief', 'player', 'uid-p1', OWNER_DEVELOPER_UID), false);
    assert.equal(canDeleteAccount('owner', 'uid-fake-owner', 'player', 'uid-p1', OWNER_DEVELOPER_UID), false);
    assert.equal(canDeleteAccount('owner', OWNER_DEVELOPER_UID, 'owner', OWNER_DEVELOPER_UID, OWNER_DEVELOPER_UID), false);
    assert.equal(canDeleteAccount('owner', OWNER_DEVELOPER_UID, 'owner', 'uid-other-owner', OWNER_DEVELOPER_UID), false);
    assert.equal(canDeleteAccount('owner', OWNER_DEVELOPER_UID, 'chief_admin', 'uid-chief', OWNER_DEVELOPER_UID), true);
    assert.equal(canDeleteAccount('owner', OWNER_DEVELOPER_UID, 'player', 'uid-p1', OWNER_DEVELOPER_UID), true);
    assert.equal(canAccessModerationActions('sr_helper'), false);
    assert.equal(canAccessModerationActions('jr_admin'), true);

    assert.deepEqual(getModerationTabsForRole('player'), ['contests', 'reports', 'applications']);
    assert.deepEqual(getModerationTabsForRole('tester'), ['contests', 'reports', 'applications', 'tester']);
    assert.equal(getModerationTabsForRole('owner').includes('contest_creator'), true);
    assert.equal(getModerationTabsForRole('chief_admin').includes('contest_creator'), false);
  });
});

describe('Owner Contest Winner Detection', () => {
  const baseContest = (goalType: ContestItem['goalType'], goalTarget = 0): ContestItem => ({
    id: 'c1',
    title: 'Test Contest',
    topic: 'Topic',
    goalType,
    goalLabel: 'Goal',
    goalTarget,
    prizeSilver: 5000,
    status: 'active',
    startsAtMs: 1000,
    endsAtMs: 999999,
    createdByUid: 'owner1',
    createdAtMs: 1000,
  });

  const makeEntry = (overrides: Partial<ContestEntryItem>): ContestEntryItem => ({
    uid: 'u1',
    nickname: 'Alpha',
    contestKills: 0,
    contestWins: 0,
    contestDamage: 0,
    contestMatches: 1,
    goalProgress: 0,
    goalReachedAtMs: 0,
    awarded: false,
    joinedAtMs: 1500,
    ...overrides,
  });

  it('ranks most_kills by highest goalProgress then wins then damage', () => {
    const contest = baseContest('most_kills');
    const res = sortContestStandings(contest, [
      makeEntry({ uid: 'u1', nickname: 'Low', goalProgress: 4, contestKills: 4, contestDamage: 1000 }),
      makeEntry({ uid: 'u2', nickname: 'TieBetterDmg', goalProgress: 10, contestKills: 10, contestWins: 2, contestDamage: 3200 }),
      makeEntry({ uid: 'u3', nickname: 'TieLessDmg', goalProgress: 10, contestKills: 10, contestWins: 2, contestDamage: 1800 }),
    ]);
    assert.equal(res.recommendedWinner?.uid, 'u2');
    assert.equal(res.goalReached, true);
    assert.deepEqual(
      res.sorted.map((e) => e.uid),
      ['u2', 'u3', 'u1'],
    );
  });

  it('picks earliest goalReachedAtMs finisher for target_kills even if another later gets more kills', () => {
    const contest = baseContest('target_kills', 10);
    const res = sortContestStandings(contest, [
      makeEntry({ uid: 'u1', nickname: 'LateHigh', goalProgress: 18, contestKills: 18, goalReachedAtMs: 5000 }),
      makeEntry({ uid: 'u2', nickname: 'FirstFinisher', goalProgress: 10, contestKills: 10, goalReachedAtMs: 2500 }),
      makeEntry({ uid: 'u3', nickname: 'NotYet', goalProgress: 9, contestKills: 9, goalReachedAtMs: 0 }),
    ]);
    assert.equal(res.recommendedWinner?.uid, 'u2');
    assert.equal(res.goalReached, true);
    assert.deepEqual(
      res.sorted.map((e) => e.uid),
      ['u2', 'u1', 'u3'],
    );
  });

  it('marks goalReached false when target_wins threshold has not been met yet', () => {
    const contest = baseContest('target_wins', 5);
    const res = sortContestStandings(contest, [
      makeEntry({ uid: 'u1', nickname: 'Lead', goalProgress: 3, contestWins: 3, goalReachedAtMs: 0 }),
    ]);
    assert.equal(res.recommendedWinner?.uid, 'u1');
    assert.equal(res.goalReached, false);
  });
});
