export const ALL_ROLES = [
  'player',
  'tester',
  'jr_helper',
  'helper',
  'sr_helper',
  'jr_admin',
  'admin',
  'sr_admin',
  'jr_administrator',
  'administrator',
  'sr_administrator',
  'deputy_chief_admin',
  'chief_admin',
  'owner',
] as const;

export type AccountRole = (typeof ALL_ROLES)[number];

export const ROLE_RANKS: Record<AccountRole, number> = {
  player: 0,
  tester: 1,
  jr_helper: 2,
  helper: 3,
  sr_helper: 4,
  jr_admin: 5,
  admin: 6,
  sr_admin: 7,
  jr_administrator: 8,
  administrator: 9,
  sr_administrator: 10,
  deputy_chief_admin: 11,
  chief_admin: 12,
  owner: 13,
};

export interface RoleVisualStyle {
  text: string;
  border: string;
  bg: string;
}

export const ROLE_STYLES: Record<AccountRole, RoleVisualStyle> = {
  player: { text: '#8fe36a', border: '#5c8c4a', bg: 'rgba(24, 38, 20, 0.9)' },
  tester: { text: '#2dd4bf', border: '#14b8a6', bg: 'rgba(14, 46, 44, 0.9)' },
  jr_helper: { text: '#22d3ee', border: '#06b6d4', bg: 'rgba(14, 44, 54, 0.9)' },
  helper: { text: '#38bdf8', border: '#0ea5e9', bg: 'rgba(14, 42, 62, 0.9)' },
  sr_helper: { text: '#60a5fa', border: '#3b82f6', bg: 'rgba(18, 40, 68, 0.9)' },
  jr_admin: { text: '#818cf8', border: '#6366f1', bg: 'rgba(28, 30, 68, 0.9)' },
  admin: { text: '#72c4ff', border: '#3b82f6', bg: 'rgba(16, 46, 68, 0.9)' },
  sr_admin: { text: '#93c5fd', border: '#2563eb', bg: 'rgba(18, 38, 76, 0.9)' },
  jr_administrator: { text: '#c084fc', border: '#a855f7', bg: 'rgba(46, 22, 68, 0.9)' },
  administrator: { text: '#d8b4fe', border: '#9333ea', bg: 'rgba(54, 20, 74, 0.9)' },
  sr_administrator: { text: '#f0abfc', border: '#d946ef', bg: 'rgba(62, 18, 66, 0.9)' },
  deputy_chief_admin: { text: '#fb923c', border: '#f97316', bg: 'rgba(68, 32, 14, 0.9)' },
  chief_admin: { text: '#f87171', border: '#ef4444', bg: 'rgba(72, 18, 18, 0.92)' },
  owner: { text: '#ffd27a', border: '#ffd27a', bg: 'rgba(84, 54, 14, 0.92)' },
};

const ROLE_SET = new Set<string>(ALL_ROLES);

export function isValidAccountRole(raw: unknown): raw is AccountRole {
  return typeof raw === 'string' && ROLE_SET.has(raw);
}

export function normalizeRole(raw: unknown): AccountRole {
  return isValidAccountRole(raw) ? raw : 'player';
}

export function getRoleRank(role: AccountRole): number {
  return ROLE_RANKS[role] ?? 0;
}

export function isStaffRole(role: AccountRole): boolean {
  return getRoleRank(role) >= 1;
}

export function roleI18nSuffix(role: AccountRole): string {
  switch (role) {
    case 'player': return 'Player';
    case 'tester': return 'Tester';
    case 'jr_helper': return 'JrHelper';
    case 'helper': return 'Helper';
    case 'sr_helper': return 'SrHelper';
    case 'jr_admin': return 'JrAdmin';
    case 'admin': return 'Admin';
    case 'sr_admin': return 'SrAdmin';
    case 'jr_administrator': return 'JrAdministrator';
    case 'administrator': return 'Administrator';
    case 'sr_administrator': return 'SrAdministrator';
    case 'deputy_chief_admin': return 'DeputyChiefAdmin';
    case 'chief_admin': return 'ChiefAdmin';
    case 'owner': return 'Owner';
  }
}

export function canMuteTarget(actor: AccountRole, target: AccountRole, isSelf = false): boolean {
  if (isSelf) return false;
  const ar = getRoleRank(actor);
  const tr = getRoleRank(target);
  if (ar === 13) return tr < 13;
  if (ar === 12) return tr <= 10;
  if (ar === 11) return tr <= 4;
  if (ar >= 5) return tr === 0;
  return false;
}

export function canBanTarget(actor: AccountRole, target: AccountRole, isSelf = false): boolean {
  if (isSelf) return false;
  const ar = getRoleRank(actor);
  const tr = getRoleRank(target);
  if (ar === 13) return tr < 13;
  if (ar === 12) return tr <= 10;
  if (ar === 11) return tr <= 4;
  if (ar >= 8) return tr === 0;
  return false;
}

export function canAssignTaskTo(assigner: AccountRole, assignee: AccountRole): boolean {
  const ar = getRoleRank(assigner);
  const tr = getRoleRank(assignee);
  if (ar < 5) return false;
  if (assignee === 'player' || assignee === 'tester') return false;
  return tr >= 2 && tr < ar;
}

export function canCreateAnnouncement(role: AccountRole): boolean {
  return getRoleRank(role) >= 7;
}

export function canReviewStandardReports(role: AccountRole): boolean {
  return getRoleRank(role) >= 8;
}

export function canReviewHighReports(role: AccountRole): boolean {
  return getRoleRank(role) >= 11;
}

export function hasPriorityReports(role: AccountRole): boolean {
  return getRoleRank(role) >= 10;
}

export function canSubmitTesterReport(role: AccountRole): boolean {
  return role === 'tester' || getRoleRank(role) >= 9;
}

export function canReviewTesterReports(role: AccountRole): boolean {
  return getRoleRank(role) >= 9;
}

export function canReviewApplications(role: AccountRole): boolean {
  return getRoleRank(role) >= 12;
}

export function canCreateContest(role: AccountRole): boolean {
  return role === 'owner';
}

export function canViewAllAuditLogs(role: AccountRole): boolean {
  return getRoleRank(role) >= 11;
}

export function canViewAllPlayers(role: AccountRole): boolean {
  return getRoleRank(role) >= 9;
}

export function canDeleteAccount(
  actorRole: AccountRole,
  actorUid: string,
  targetRole: AccountRole,
  targetUid: string,
  ownerUid: string,
): boolean {
  if (actorRole !== 'owner') return false;
  if (!ownerUid || actorUid !== ownerUid) return false;
  if (!targetUid || targetUid === actorUid || targetUid === ownerUid) return false;
  if (targetRole === 'owner') return false;
  return true;
}

export function canAccessModerationActions(role: AccountRole): boolean {
  return getRoleRank(role) >= 5;
}

export function canAssignRole(
  actor: AccountRole,
  currentTargetRole: AccountRole,
  newTargetRole: AccountRole,
  isSelf = false,
): boolean {
  if (isSelf) return false;
  const ar = getRoleRank(actor);
  if (ar === 13) {
    return currentTargetRole !== 'owner' && newTargetRole !== 'owner';
  }
  if (ar === 12) {
    return getRoleRank(currentTargetRole) <= 11 && getRoleRank(newTargetRole) <= 11;
  }
  return false;
}

export function canGrantEconomyTo(
  actor: AccountRole,
  target: AccountRole,
  isSelf: boolean,
  action: 'lookup_player' | 'grant_silver' | 'set_level' | 'grant_tank' | 'reset_stats',
): { ok: boolean; requiresPlayerReasonCategory: boolean } {
  if (action === 'lookup_player') {
    return { ok: getRoleRank(actor) >= 5, requiresPlayerReasonCategory: false };
  }
  const ar = getRoleRank(actor);
  const tr = getRoleRank(target);
  if (ar === 13) {
    return { ok: isSelf || target !== 'owner', requiresPlayerReasonCategory: false };
  }
  if (ar === 12) {
    return { ok: isSelf || tr <= 11, requiresPlayerReasonCategory: false };
  }
  if (ar === 11) {
    if (!isSelf && tr > 10) return { ok: false, requiresPlayerReasonCategory: false };
    return {
      ok: true,
      requiresPlayerReasonCategory: target === 'player' && action !== 'reset_stats',
    };
  }
  if (ar >= 9) {
    if (target === 'tester') return { ok: true, requiresPlayerReasonCategory: false };
    if (target === 'player' && action === 'reset_stats') {
      return { ok: true, requiresPlayerReasonCategory: false };
    }
    return { ok: false, requiresPlayerReasonCategory: false };
  }
  return { ok: false, requiresPlayerReasonCategory: false };
}

export type ModerationTabId =
  | 'contests'
  | 'reports'
  | 'applications'
  | 'tester'
  | 'tasks'
  | 'moderation'
  | 'announcements'
  | 'roster'
  | 'contest_creator';

export function getModerationTabsForRole(role: AccountRole): ModerationTabId[] {
  const rank = getRoleRank(role);
  const tabs: ModerationTabId[] = ['contests', 'reports', 'applications'];
  if (role === 'tester' || rank >= 9) tabs.push('tester');
  if (rank >= 2) tabs.push('tasks');
  if (rank >= 5) tabs.push('moderation');
  if (rank >= 7) tabs.push('announcements');
  if (rank >= 5) tabs.push('roster');
  if (role === 'owner') tabs.push('contest_creator');
  return tabs;
}

export const MUTE_DURATIONS = [
  { id: '15m', minutes: 15 },
  { id: '1h', minutes: 60 },
  { id: '24h', minutes: 60 * 24 },
  { id: '7d', minutes: 60 * 24 * 7 },
  { id: 'perm', minutes: -1 },
  { id: 'unmute', minutes: 0 },
] as const;

export type MuteDurationId = (typeof MUTE_DURATIONS)[number]['id'];

export const DEPUTY_PLAYER_REASON_CATEGORIES = [
  'contest_reward',
  'bug_compensation',
  'event_prize',
  'test_support',
] as const;

export type DeputyReasonCategory = (typeof DEPUTY_PLAYER_REASON_CATEGORIES)[number];
