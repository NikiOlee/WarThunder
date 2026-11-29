export const NICKNAME_MIN_LEN = 3;
export const NICKNAME_MAX_LEN = 20;
export const NICKNAME_REGEX = /^[a-zA-Z0-9а-яА-ЯёЁ_\-]{3,20}$/;
export const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const PASSWORD_MIN_LEN = 6;
export const PASSWORD_MAX_LEN = 128;
export const OWNER_DEVELOPER_EMAIL = 'nikitakorch08@gmail.com';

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
    return { ok: false, error: 'Введите никнейм.' };
  }
  if (nick.length < NICKNAME_MIN_LEN || nick.length > NICKNAME_MAX_LEN) {
    return {
      ok: false,
      error: `Длина никнейма должна быть от ${NICKNAME_MIN_LEN} до ${NICKNAME_MAX_LEN} символов.`,
    };
  }
  if (!NICKNAME_REGEX.test(nick)) {
    return {
      ok: false,
      error: 'Никнейм может содержать только буквы (рус/лат), цифры, _ и -.',
    };
  }
  return { ok: true };
}

export function validateEmail(raw: string): ValidationResult {
  const email = raw.trim();
  if (!email) {
    return { ok: false, error: 'Введите электронную почту.' };
  }
  if (email.length > 254 || !EMAIL_REGEX.test(email)) {
    return { ok: false, error: 'Введите корректный адрес электронной почты.' };
  }
  return { ok: true };
}

export function validatePassword(raw: string): ValidationResult {
  if (!raw) {
    return { ok: false, error: 'Введите пароль.' };
  }
  if (raw.length < PASSWORD_MIN_LEN) {
    return { ok: false, error: `Пароль должен содержать минимум ${PASSWORD_MIN_LEN} символов.` };
  }
  if (raw.length > PASSWORD_MAX_LEN) {
    return { ok: false, error: `Пароль не должен превышать ${PASSWORD_MAX_LEN} символов.` };
  }
  return { ok: true };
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
    return { ok: false, error: 'Пароли не совпадают.' };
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
  { silverRewards: boolean; victoryReward: number; maxKillsPerMatch: number }
> = {
  tdm100: { silverRewards: true, victoryReward: 500, maxKillsPerMatch: 100 },
  rounds5v5: { silverRewards: true, victoryReward: 500, maxKillsPerMatch: 60 },
  juggernaut: { silverRewards: true, victoryReward: 1500, maxKillsPerMatch: 10 },
  dead: { silverRewards: true, victoryReward: 1500, maxKillsPerMatch: 120 },
  bombardment: { silverRewards: true, victoryReward: 1000, maxKillsPerMatch: 0 },
  training: { silverRewards: false, victoryReward: 0, maxKillsPerMatch: 200 },
};

export function computeMatchReward(params: {
  modeId: string;
  won: boolean;
  playerKills: number;
  abandoned?: boolean;
}): { silverEarned: number; xpEarned: number; cappedKills: number } {
  const cap = MODE_REWARD_CAPS[params.modeId];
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

export function mapFirebaseErrorMessage(err: unknown): string {
  if (!err || typeof err !== 'object') {
    return 'Произошла неизвестная ошибка. Попробуйте снова.';
  }
  const anyErr = err as { code?: string; message?: string };
  const code = String(anyErr.code || '').toLowerCase();
  const msg = String(anyErr.message || '');

  switch (code) {
    case 'auth/email-already-in-use':
      return 'Эта электронная почта уже зарегистрирована.';
    case 'auth/invalid-email':
      return 'Некорректный формат электронной почты.';
    case 'auth/weak-password':
      return 'Пароль слишком слабый (минимум 6 символов).';
    case 'auth/user-not-found':
    case 'auth/wrong-password':
    case 'auth/invalid-credential':
      return 'Неверная электронная почта или пароль.';
    case 'auth/user-disabled':
      return 'Этот аккаунт заблокирован администратором.';
    case 'auth/too-many-requests':
      return 'Слишком много попыток. Подождите немного и попробуйте снова.';
    case 'auth/network-request-failed':
      return 'Ошибка сети. Проверьте подключение к интернету.';
    case 'auth/operation-not-allowed':
      return 'Вход по Email/Паролю не включён в Firebase Console (Authentication → Sign-in method).';
    case 'auth/requires-recent-login':
      return 'Требуется повторный вход в аккаунт для выполнения этой операции.';
    case 'permission-denied':
      return 'Недостаточно прав доступа или данные не прошли проверку правил безопасности.';
    case 'already-exists':
      return 'Запись с такими данными уже существует.';
    case 'unavailable':
      return 'База данных временно недоступна. Попробуйте повторить через пару секунд.';
    default:
      if (msg.includes('FirebaseError:')) {
        return msg.replace(/^Firebase:\s*/i, '').trim();
      }
      return msg || 'Произошла ошибка при обращении к серверу.';
  }
}
