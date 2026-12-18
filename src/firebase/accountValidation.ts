import { t } from '../game/i18n';

export const NICKNAME_MIN_LEN = 3;
export const NICKNAME_MAX_LEN = 20;
export const NICKNAME_REGEX = /^[a-zA-Z0-9а-яА-ЯёЁ_\-]{3,20}$/;
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const PASSWORD_MIN_LEN = 6;
export const PASSWORD_MAX_LEN = 128;
export const OWNER_DEVELOPER_EMAIL = 'nikitakorch08@gmail.com';
export const OWNER_DEVELOPER_UID = 'HIoxoK04rpRZkL7NLXwU1kzftMU2';

export interface ValidationResult {
  ok: boolean;
  error?: string;
}

export function normalizeNickname(nick: string): string {
  return nick.trim().toLowerCase();
}

export function validateNickname(raw: string): ValidationResult {
  const nick = raw.trim();
  if (!nick) {
    return { ok: false, error: t('valNickEmpty') };
  }
  if (nick.length < NICKNAME_MIN_LEN || nick.length > NICKNAME_MAX_LEN) {
    return {
      ok: false,
      error: t('valNickLen', { min: NICKNAME_MIN_LEN, max: NICKNAME_MAX_LEN }),
    };
  }
  if (!NICKNAME_REGEX.test(nick)) {
    return {
      ok: false,
      error: t('valNickChars'),
    };
  }
  return { ok: true };
}

export function validateEmail(raw: string): ValidationResult {
  const email = raw.trim();
  if (!email) {
    return { ok: false, error: t('valEmailEmpty') };
  }
  if (email.length > 254 || !EMAIL_REGEX.test(email)) {
    return { ok: false, error: t('valEmailInvalid') };
  }
  return { ok: true };
}

export function validatePassword(raw: string): ValidationResult {
  if (!raw) {
    return { ok: false, error: t('valPassEmpty') };
  }
  if (raw.length < PASSWORD_MIN_LEN) {
    return { ok: false, error: t('valPassMin', { min: PASSWORD_MIN_LEN }) };
  }
  if (raw.length > PASSWORD_MAX_LEN) {
    return { ok: false, error: t('valPassMax', { max: PASSWORD_MAX_LEN }) };
  }
  return { ok: true };
}

export function validateLoginIdentifier(raw: string): { ok: boolean; kind?: 'email' | 'nickname'; error?: string } {
  const value = raw.trim();
  if (!value) {
    return { ok: false, error: t('valLoginIdEmpty') };
  }
  if (value.includes('@')) {
    const emailRes = validateEmail(value);
    if (!emailRes.ok) return { ok: false, error: emailRes.error };
    return { ok: true, kind: 'email' };
  }
  const nickRes = validateNickname(value);
  if (!nickRes.ok) return { ok: false, error: nickRes.error };
  return { ok: true, kind: 'nickname' };
}

export function buildPlusAliasEmail(baseEmailRaw: string, aliasSuffixRaw: string): string | null {
  const baseEmail = baseEmailRaw.trim();
  const atIdx = baseEmail.indexOf('@');
  if (atIdx <= 0) return null;
  const localRaw = baseEmail.slice(0, atIdx);
  const domain = baseEmail.slice(atIdx + 1);
  if (!domain || !EMAIL_REGEX.test(baseEmail)) return null;
  const plusIdx = localRaw.indexOf('+');
  const rootLocal = plusIdx > 0 ? localRaw.slice(0, plusIdx) : localRaw;
  const slug = aliasSuffixRaw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '')
    .slice(0, 20);
  const safeTag = slug || 'alt' + Math.floor(100 + Math.random() * 900);
  const candidate = `${rootLocal}+${safeTag}@${domain}`;
  return EMAIL_REGEX.test(candidate) ? candidate : null;
}

export function validateRegistrationInput(input: {
  nickname: string;
  email: string;
  password: string;
  confirmPassword: string;
}): ValidationResult {
  const nickRes = validateNickname(input.nickname);
  if (!nickRes.ok) return nickRes;

  const emailRes = validateEmail(input.email);
  if (!emailRes.ok) return emailRes;

  const passRes = validatePassword(input.password);
  if (!passRes.ok) return passRes;

  if (input.password !== input.confirmPassword) {
    return { ok: false, error: t('valPassMismatch') };
  }
  return { ok: true };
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

const MODE_REWARD_CAPS: Record<
  string,
  { silverRewards: boolean; xpRewards?: boolean; victoryReward: number; maxKillsPerMatch: number }
> = {
  tdm100: { silverRewards: true, victoryReward: 500, maxKillsPerMatch: 100 },
  rounds5v5: { silverRewards: true, victoryReward: 500, maxKillsPerMatch: 60 },
  juggernaut: { silverRewards: true, victoryReward: 1500, maxKillsPerMatch: 10 },
  dead: { silverRewards: true, victoryReward: 1500, maxKillsPerMatch: 120 },
  bombardment: { silverRewards: true, victoryReward: 1000, maxKillsPerMatch: 0 },
  training: { silverRewards: false, victoryReward: 0, maxKillsPerMatch: 200 },
  tutorial_range: { silverRewards: false, victoryReward: 0, maxKillsPerMatch: 0 },
  netpvp: { silverRewards: false, xpRewards: true, victoryReward: 0, maxKillsPerMatch: 60 },
  netcoop: { silverRewards: false, xpRewards: true, victoryReward: 0, maxKillsPerMatch: 100 },
};

export function computeMatchReward(params: {
  modeId: string;
  won: boolean;
  playerKills: number;
  abandoned?: boolean;
}): { silverEarned: number; xpEarned: number; cappedKills: number } {
  const cap = MODE_REWARD_CAPS[params.modeId];
  if (!cap || (!cap.silverRewards && !cap.xpRewards)) {
    return { silverEarned: 0, xpEarned: 0, cappedKills: 0 };
  }

  const rawKills = Math.max(0, Math.floor(Number.isFinite(params.playerKills) ? params.playerKills : 0));
  const cappedKills = Math.min(rawKills, cap.maxKillsPerMatch);

  let silverEarned = 0;
  if (cap.silverRewards) {
    silverEarned = cappedKills * 50;
    if (params.modeId === 'tdm100') {
      if (cappedKills >= 10) silverEarned += 150;
      if (cappedKills >= 20) silverEarned += 300;
    }
    if (params.won && !params.abandoned) {
      silverEarned += cap.victoryReward;
    }
  }

  const xpEarned = cappedKills * 30 + (params.won && !params.abandoned ? 120 : 25);
  return { silverEarned, xpEarned, cappedKills };
}

export function mapFirebaseErrorMessage(err: unknown): string {
  if (!err || typeof err !== 'object') {
    return t('fbErrUnknown');
  }
  const anyErr = err as { code?: string; message?: string };
  const code = String(anyErr.code || '').toLowerCase();
  const msg = String(anyErr.message || '');

  switch (code) {
    case 'auth/email-already-in-use':
      return t('fbErrEmailInUse');
    case 'auth/invalid-email':
      return t('fbErrInvalidEmail');
    case 'auth/weak-password':
      return t('fbErrWeakPass');
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return t('fbErrInvalidCred');
    case 'auth/user-disabled':
      return t('fbErrUserDisabled');
    case 'auth/too-many-requests':
      return t('fbErrTooMany');
    case 'auth/network-request-failed':
      return t('fbErrNetwork');
    case 'auth/operation-not-allowed':
      return t('fbErrOpNotAllowed');
    case 'auth/requires-recent-login':
      return t('fbErrRecentLogin');
    case 'permission-denied':
      return t('fbErrPermDenied');
    case 'already-exists':
      return t('fbErrAlreadyExists');
    case 'unavailable':
      return t('fbErrUnavailable');
    default:
      if (msg.includes('FirebaseError:')) {
        return msg.replace(/^Firebase:\s*/i, '').trim();
      }
      return msg || t('fbErrServer');
  }
}
