import * as crypto from 'node:crypto';
import { SERVER_MODE_REWARDS } from './tanksCatalog';

export type UserRole = 'owner' | 'admin' | 'player';

export const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
export const OTP_RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
export const OTP_MAX_SENDS_PER_WINDOW = 5;
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_LOCKOUT_MS = 5 * 60 * 1000; // 5 minutes lockout on brute force

export const NICKNAME_MIN_LEN = 3;
export const NICKNAME_MAX_LEN = 20;
export const NICKNAME_REGEX = /^[a-zA-Z0-9а-яА-ЯёЁ_\-]{3,20}$/;

export function validateNicknameServer(raw: unknown): { ok: boolean; nickname: string; nicknameLower: string; error?: string } {
  if (typeof raw !== 'string') {
    return { ok: false, nickname: '', nicknameLower: '', error: 'Никнейм должен быть строкой.' };
  }
  const nickname = raw.trim();
  if (nickname.length < NICKNAME_MIN_LEN || nickname.length > NICKNAME_MAX_LEN) {
    return {
      ok: false,
      nickname: '',
      nicknameLower: '',
      error: `Длина никнейма должна быть от ${NICKNAME_MIN_LEN} до ${NICKNAME_MAX_LEN} символов.`,
    };
  }
  if (!NICKNAME_REGEX.test(nickname)) {
    return {
      ok: false,
      nickname: '',
      nicknameLower: '',
      error: 'Никнейм может содержать только буквы (латиница/кириллица), цифры, _ и -.',
    };
  }
  return { ok: true, nickname, nicknameLower: nickname.toLowerCase() };
}

export function generateSixDigitCode(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
}

export function generateSalt(): string {
  return crypto.randomBytes(16).toString('hex');
}

export function hashVerificationCode(code: string, salt: string, uid: string, pepper = ''): string {
  return crypto.scryptSync(`${code}:${pepper}`, `${uid}:${salt}`, 32).toString('hex');
}

export function verifyCodeHash(
  code: string,
  salt: string,
  uid: string,
  expectedHexHash: string,
  pepper = '',
): boolean {
  if (!/^\d{6}$/.test(code) || !expectedHexHash || expectedHexHash.length !== 64) {
    return false;
  }
  const actualBuf = Buffer.from(hashVerificationCode(code, salt, uid, pepper), 'hex');
  const expectedBuf = Buffer.from(expectedHexHash, 'hex');
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function safeEqualStrings(a: string, b: string): boolean {
  const bufA = crypto.createHash('sha256').update(a).digest();
  const bufB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
}

export interface SendRateInput {
  nowMs: number;
  lastSentAtMs: number;
  windowStartMs: number;
  sendCountInWindow: number;
  lockedUntilMs: number;
}

export interface SendRateDecision {
  allowed: boolean;
  reason?: 'locked' | 'cooldown' | 'rate_limit';
  waitSeconds: number;
  nextWindowStartMs: number;
  nextSendCount: number;
}

export function evaluateSendRateLimit(input: SendRateInput): SendRateDecision {
  const { nowMs, lastSentAtMs, windowStartMs, sendCountInWindow, lockedUntilMs } = input;
  if (lockedUntilMs > nowMs) {
    return {
      allowed: false,
      reason: 'locked',
      waitSeconds: Math.ceil((lockedUntilMs - nowMs) / 1000),
      nextWindowStartMs: windowStartMs,
      nextSendCount: sendCountInWindow,
    };
  }
  if (lastSentAtMs > 0 && nowMs - lastSentAtMs < OTP_RESEND_COOLDOWN_MS) {
    return {
      allowed: false,
      reason: 'cooldown',
      waitSeconds: Math.ceil((OTP_RESEND_COOLDOWN_MS - (nowMs - lastSentAtMs)) / 1000),
      nextWindowStartMs: windowStartMs,
      nextSendCount: sendCountInWindow,
    };
  }

  const windowExpired = windowStartMs <= 0 || nowMs - windowStartMs >= OTP_RATE_WINDOW_MS;
  const activeCount = windowExpired ? 0 : sendCountInWindow;
  const nextWindowStartMs = windowExpired ? nowMs : windowStartMs;

  if (activeCount >= OTP_MAX_SENDS_PER_WINDOW) {
    return {
      allowed: false,
      reason: 'rate_limit',
      waitSeconds: Math.ceil((OTP_RATE_WINDOW_MS - (nowMs - nextWindowStartMs)) / 1000),
      nextWindowStartMs,
      nextSendCount: activeCount,
    };
  }

  return {
    allowed: true,
    waitSeconds: 0,
    nextWindowStartMs,
    nextSendCount: activeCount + 1,
  };
}

export interface VerifyAttemptInput {
  nowMs: number;
  expiresAtMs: number;
  attempts: number;
  maxAttempts: number;
  lockedUntilMs: number;
  hasActiveHash: boolean;
}

export interface VerifyAttemptDecision {
  allowed: boolean;
  reason?: 'locked' | 'no_code' | 'expired' | 'too_many_attempts';
  waitSeconds?: number;
}

export function evaluateVerifyAttempt(input: VerifyAttemptInput): VerifyAttemptDecision {
  if (input.lockedUntilMs > input.nowMs) {
    return {
      allowed: false,
      reason: 'locked',
      waitSeconds: Math.ceil((input.lockedUntilMs - input.nowMs) / 1000),
    };
  }
  if (!input.hasActiveHash) {
    return { allowed: false, reason: 'no_code' };
  }
  if (input.expiresAtMs <= input.nowMs) {
    return { allowed: false, reason: 'expired' };
  }
  if (input.attempts >= input.maxAttempts) {
    return { allowed: false, reason: 'too_many_attempts' };
  }
  return { allowed: true };
}

export type AdminActionType =
  | 'promote_admin'
  | 'demote_admin'
  | 'list_admins'
  | 'lookup_player'
  | 'grant_silver'
  | 'set_level'
  | 'grant_tank'
  | 'reset_stats'
  | 'set_ban';

export function validateRoleAction(params: {
  actorUid: string;
  actorRole: UserRole;
  targetUid?: string;
  targetRole?: UserRole;
  action: AdminActionType;
}): { allowed: boolean; reason?: string } {
  const { actorUid, actorRole, targetUid, targetRole, action } = params;

  if (actorRole === 'player') {
    return { allowed: false, reason: 'Недостаточно прав: требуется роль администратора.' };
  }

  if (action === 'list_admins') {
    return { allowed: true };
  }

  if (action === 'promote_admin' || action === 'demote_admin') {
    if (actorRole !== 'owner') {
      return { allowed: false, reason: 'Только главный администратор (owner) может назначать или снимать админов.' };
    }
    if (targetUid && targetUid === actorUid) {
      return { allowed: false, reason: 'Владелец не может изменить собственную роль.' };
    }
    if (targetRole === 'owner') {
      return { allowed: false, reason: 'Нельзя изменить права главного администратора.' };
    }
    return { allowed: true };
  }

  // Allowed admin commands
  if (actorRole === 'admin') {
    if (targetRole === 'owner') {
      return { allowed: false, reason: 'Администратор не может воздействовать на главного администратора.' };
    }
    if (action !== 'lookup_player' && targetRole === 'admin' && targetUid !== actorUid) {
      return { allowed: false, reason: 'Обычный администратор не может изменять других администраторов.' };
    }
    if (action === 'set_ban' && targetUid === actorUid) {
      return { allowed: false, reason: 'Нельзя заблокировать самого себя.' };
    }
  }

  if (actorRole === 'owner' && action === 'set_ban' && targetUid === actorUid) {
    return { allowed: false, reason: 'Владелец не может заблокировать самого себя.' };
  }

  return { allowed: true };
}

export function computeLevelFromXp(xp: number): number {
  const safeXp = Math.max(0, Math.floor(Number.isFinite(xp) ? xp : 0));
  let level = 1;
  let remaining = safeXp;
  while (level < 100) {
    const needed = 250 * level;
    if (remaining < needed) break;
    remaining -= needed;
    level += 1;
  }
  return level;
}

export function computeValidatedMatchReward(params: {
  modeId: string;
  won: boolean;
  playerKills: number;
  abandoned?: boolean;
}): { silverEarned: number; xpEarned: number; cappedKills: number } {
  const cap = SERVER_MODE_REWARDS[params.modeId];
  if (!cap || !cap.silverRewards) {
    return { silverEarned: 0, xpEarned: 0, cappedKills: 0 };
  }

  const rawKills = Math.max(0, Math.floor(Number.isFinite(params.playerKills) ? params.playerKills : 0));
  const cappedKills = Math.min(rawKills, cap.maxKillsPerMatch);

  let silverEarned = cappedKills * 50;
  if (params.modeId === 'tdm100') {
    if (cappedKills >= 10) silverEarned += 150;
    if (cappedKills >= 20) silverEarned += 300;
  }
  if (params.won && !params.abandoned) {
    silverEarned += cap.victoryReward;
  }

  const xpEarned = cappedKills * 30 + (params.won && !params.abandoned ? 120 : 25);
  return { silverEarned, xpEarned, cappedKills };
}
