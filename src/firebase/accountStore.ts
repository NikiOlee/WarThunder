import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  type Unsubscribe,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { httpsCallable } from 'firebase/functions';
import {
  auth,
  db,
  functions,
  handleFirestoreError,
  OperationType,
} from './client';
import {
  mapFirebaseErrorMessage,
  validateEmail,
  validateNickname,
  validatePassword,
  validateRegistrationInput,
  validateVerificationCode,
} from './accountValidation';
import {
  clearPrivateEconomyState,
  hydrateEconomyFromAccount,
} from '../game/economy';
import {
  clearMatchHistory,
  hydrateMatchHistoryFromAccount,
  type MatchHistoryEntry,
} from '../game/matchHistory';
import {
  clearPrivatePlayerSkill,
  hydratePlayerSkillFromAccount,
} from '../game/playerSkill';
import {
  getSerializableSettings,
  hydrateSettingsFromAccount,
  onSettings,
  settings,
  type GameSettings,
} from '../game/settings';
import {
  clearPrivateSelectedTank,
  hydrateSelectedTankFromAccount,
} from '../game/tanks';

export type AccountRole = 'owner' | 'admin' | 'player';

export type AuthStatus =
  | 'loading'
  | 'unauthenticated'
  | 'needs_profile'
  | 'needs_verification'
  | 'authenticated'
  | 'banned';

export interface PlayerStats {
  shots: number;
  hits: number;
  pens: number;
  kills: number;
  deaths: number;
  damageDealt: number;
  matches: number;
  wins: number;
}

export interface PlayerProfile {
  uid: string;
  nickname: string;
  nicknameLower: string;
  role: AccountRole;
  money: number;
  level: number;
  xp: number;
  emailVerified: boolean;
  banned: boolean;
  selectedTankId: string;
  ownedTanks: string[];
  stats: PlayerStats;
  settings?: Partial<GameSettings>;
}

export interface AdminListEntry {
  uid: string;
  nickname: string;
  role: 'owner' | 'admin';
  assignedBy: string;
  assignedAtMs: number;
}

export interface AdminTargetSummary {
  uid: string;
  nickname: string;
  role: AccountRole;
  money: number;
  level: number;
  banned: boolean;
  emailVerified: boolean;
  ownedTanks: string[];
  stats: PlayerStats;
}

export interface AccountSnapshot {
  status: AuthStatus;
  user: User | null;
  email: string;
  profile: PlayerProfile | null;
}

type AccountListener = (snapshot: AccountSnapshot) => void;

const listeners = new Set<AccountListener>();

let currentUser: User | null = null;
let currentStatus: AuthStatus = 'loading';
let currentProfile: PlayerProfile | null = null;
let profileUnsub: Unsubscribe | null = null;
let hydratingFromCloud = false;
let settingsSaveTimer: ReturnType<typeof setTimeout> | null = null;
let initialized = false;

function emit(): void {
  const snap: AccountSnapshot = {
    status: currentStatus,
    user: currentUser,
    email: currentUser?.email || '',
    profile: currentProfile,
  };
  listeners.forEach((fn) => fn(snap));
}

export function getAccountSnapshot(): AccountSnapshot {
  return {
    status: currentStatus,
    user: currentUser,
    email: currentUser?.email || '',
    profile: currentProfile,
  };
}

export function subscribeAccount(fn: AccountListener): () => void {
  listeners.add(fn);
  fn(getAccountSnapshot());
  return () => {
    listeners.delete(fn);
  };
}

export function clearPrivateSessionData(): void {
  currentProfile = null;
  if (settingsSaveTimer) {
    clearTimeout(settingsSaveTimer);
    settingsSaveTimer = null;
  }
  clearPrivateEconomyState();
  clearPrivateSelectedTank();
  clearPrivatePlayerSkill();
  clearMatchHistory();
}

function detachProfileListener(): void {
  if (profileUnsub) {
    profileUnsub();
    profileUnsub = null;
  }
}

function normalizeProfileData(uid: string, raw: Record<string, unknown>): PlayerProfile {
  const roleRaw = raw.role;
  const role: AccountRole = roleRaw === 'owner' || roleRaw === 'admin' ? roleRaw : 'player';
  const rawStats = (raw.stats || {}) as Record<string, unknown>;
  return {
    uid: String(raw.uid || uid),
    nickname: String(raw.nickname || 'Player'),
    nicknameLower: String(raw.nicknameLower || String(raw.nickname || 'player').toLowerCase()),
    role,
    money: Math.max(0, Math.floor(Number(raw.money) || 0)),
    level: Math.max(1, Math.floor(Number(raw.level) || 1)),
    xp: Math.max(0, Math.floor(Number(raw.xp) || 0)),
    emailVerified: Boolean(raw.emailVerified),
    banned: Boolean(raw.banned),
    selectedTankId: String(raw.selectedTankId || 't55'),
    ownedTanks: Array.isArray(raw.ownedTanks)
      ? raw.ownedTanks.filter((x): x is string => typeof x === 'string')
      : ['t55'],
    stats: {
      shots: Math.max(0, Math.floor(Number(rawStats.shots) || 0)),
      hits: Math.max(0, Math.floor(Number(rawStats.hits) || 0)),
      pens: Math.max(0, Math.floor(Number(rawStats.pens) || 0)),
      kills: Math.max(0, Math.floor(Number(rawStats.kills) || 0)),
      deaths: Math.max(0, Math.floor(Number(rawStats.deaths) || 0)),
      damageDealt: Math.max(0, Math.floor(Number(rawStats.damageDealt) || 0)),
      matches: Math.max(0, Math.floor(Number(rawStats.matches) || 0)),
      wins: Math.max(0, Math.floor(Number(rawStats.wins) || 0)),
    },
    settings: (raw.settings || undefined) as Partial<GameSettings> | undefined,
  };
}

function hydrateGameFromProfile(profile: PlayerProfile, shouldHydrateSettings: boolean): void {
  hydratingFromCloud = true;
  try {
    hydrateEconomyFromAccount(profile.money, profile.ownedTanks);
    hydrateSelectedTankFromAccount(profile.selectedTankId);
    hydratePlayerSkillFromAccount(profile.stats);
    if (shouldHydrateSettings && profile.settings) {
      hydrateSettingsFromAccount(profile.settings);
    }
  } finally {
    hydratingFromCloud = false;
  }
}

async function loadCloudMatchHistory(uid: string): Promise<void> {
  const path = `users/${uid}/matchHistory`;
  try {
    const q = query(collection(db, path), orderBy('timestamp', 'desc'), limit(20));
    const snap = await getDocs(q);
    const items: MatchHistoryEntry[] = snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id || d.id),
        timestamp: Number(data.timestamp) || Date.now(),
        modeId: String(data.modeId || 'tdm100'),
        modeName: String(data.modeName || ''),
        mapId: typeof data.mapId === 'string' ? data.mapId : undefined,
        mapName: typeof data.mapName === 'string' ? data.mapName : undefined,
        won: Boolean(data.won),
        tankId: String(data.tankId || 't55'),
        tankName: String(data.tankName || 'Т-55'),
        scoreText: String(data.scoreText || '0 : 0'),
        playerKills: Number(data.playerKills) || 0,
        playerDeaths: Number(data.playerDeaths) || 0,
        silverEarned: Number(data.silverEarned) || 0,
      };
    });
    hydrateMatchHistoryFromAccount(items);
  } catch (err) {
    if (err instanceof Error && err.message.includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  }
}

async function syncUserDocument(user: User, isInitialLoad: boolean): Promise<void> {
  detachProfileListener();
  const userPath = `users/${user.uid}`;
  const userRef = doc(db, 'users', user.uid);

  let initialSnap;
  try {
    initialSnap = await getDoc(userRef);
  } catch (err) {
    if (err instanceof Error && err.message.includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.GET, userPath);
    }
    throw err;
  }

  if (!initialSnap.exists()) {
    currentProfile = null;
    currentStatus = 'needs_profile';
    emit();
    return;
  }

  const profile = normalizeProfileData(user.uid, initialSnap.data() as Record<string, unknown>);
  currentProfile = profile;

  if (!user.emailVerified || !profile.emailVerified) {
    currentStatus = 'needs_verification';
    emit();
    return;
  }

  if (profile.banned) {
    currentStatus = 'banned';
    emit();
    return;
  }

  hydrateGameFromProfile(profile, isInitialLoad);
  await loadCloudMatchHistory(user.uid);
  currentStatus = 'authenticated';
  emit();

  let firstSnapshot = true;
  profileUnsub = onSnapshot(
    userRef,
    (snap) => {
      if (!snap.exists()) return;
      const next = normalizeProfileData(user.uid, snap.data() as Record<string, unknown>);
      currentProfile = next;
      if (next.banned) {
        currentStatus = 'banned';
        clearPrivateSessionData();
        emit();
        return;
      }
      hydrateGameFromProfile(next, firstSnapshot);
      firstSnapshot = false;
      emit();
    },
    (err) => {
      handleFirestoreError(err, OperationType.GET, userPath);
    },
  );
}

export function initAccountStore(): void {
  if (initialized) return;
  initialized = true;

  onSettings(() => {
    if (hydratingFromCloud) return;
    if (currentStatus !== 'authenticated' || !currentUser || !currentProfile) return;
    if (settingsSaveTimer) clearTimeout(settingsSaveTimer);
    const uid = currentUser.uid;
    settingsSaveTimer = setTimeout(() => {
      if (currentStatus !== 'authenticated' || currentUser?.uid !== uid) return;
      const path = `users/${uid}`;
      void updateDoc(doc(db, 'users', uid), {
        settings: getSerializableSettings(),
        updatedAt: serverTimestamp(),
      }).catch((err) => {
        if (err instanceof Error && err.message.includes('Missing or insufficient permissions')) {
          handleFirestoreError(err, OperationType.UPDATE, path);
        }
      });
    }, 900);
  });

  onAuthStateChanged(auth, (user) => {
    currentUser = user;
    if (!user) {
      detachProfileListener();
      clearPrivateSessionData();
      currentStatus = 'unauthenticated';
      emit();
      return;
    }

    currentStatus = 'loading';
    emit();
    void syncUserDocument(user, true).catch((err) => {
      console.error('Failed to load player profile:', err);
      currentStatus = 'unauthenticated';
      emit();
    });
  });
}

export async function loginWithEmail(email: string, password: string): Promise<void> {
  const eCheck = validateEmail(email);
  if (!eCheck.ok) throw new Error(eCheck.error);
  const pCheck = validatePassword(password);
  if (!pCheck.ok) throw new Error(pCheck.error);

  try {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    await cred.user.reload();
    await syncUserDocument(cred.user, true);
  } catch (err) {
    throw new Error(mapFirebaseErrorMessage(err));
  }
}

export async function registerAccount(input: {
  nickname: string;
  email: string;
  password: string;
  confirmPassword: string;
}): Promise<{ verificationEmailSent: boolean; warning?: string }> {
  const check = validateRegistrationInput(input);
  if (!check.ok) throw new Error(check.error);

  const nickname = input.nickname.trim();
  const email = input.email.trim();

  try {
    const checkNickFn = httpsCallable<{ nickname: string }, { available: boolean; reason?: string }>(
      functions,
      'checkNicknameAvailability',
    );
    const nickRes = await checkNickFn({ nickname });
    if (!nickRes.data.available) {
      throw new Error(nickRes.data.reason || 'Этот никнейм уже занят.');
    }
  } catch (err) {
    if (err instanceof Error && err.message && !err.message.includes('functions/')) {
      throw err;
    }
    throw new Error(mapFirebaseErrorMessage(err));
  }

  let createdUser: User | null = null;
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, input.password);
    createdUser = cred.user;

    const registerProfileFn = httpsCallable<{ nickname: string }, { ok: boolean }>(functions, 'registerProfile');
    await registerProfileFn({ nickname });
  } catch (err) {
    if (createdUser) {
      try {
        await createdUser.delete();
      } catch {
        await signOut(auth).catch(() => undefined);
      }
    }
    throw new Error(mapFirebaseErrorMessage(err));
  }

  let warning: string | undefined;
  let verificationEmailSent = false;
  try {
    const sendCodeFn = httpsCallable<Record<string, never>, { ok: boolean }>(functions, 'sendVerificationCode');
    await sendCodeFn({});
    verificationEmailSent = true;
  } catch (err) {
    warning = mapFirebaseErrorMessage(err);
  }

  if (auth.currentUser) {
    await auth.currentUser.reload();
    await syncUserDocument(auth.currentUser, true);
  }
  return { verificationEmailSent, warning };
}

export async function completeMissingProfile(nicknameRaw: string): Promise<{ verificationEmailSent: boolean; warning?: string }> {
  const check = validateNickname(nicknameRaw);
  if (!check.ok) throw new Error(check.error);
  if (!auth.currentUser) throw new Error('Требуется вход в аккаунт.');

  try {
    const registerProfileFn = httpsCallable<{ nickname: string }, { ok: boolean }>(functions, 'registerProfile');
    await registerProfileFn({ nickname: nicknameRaw.trim() });
  } catch (err) {
    throw new Error(mapFirebaseErrorMessage(err));
  }

  let warning: string | undefined;
  let verificationEmailSent = false;
  try {
    const sendCodeFn = httpsCallable<Record<string, never>, { ok: boolean }>(functions, 'sendVerificationCode');
    await sendCodeFn({});
    verificationEmailSent = true;
  } catch (err) {
    warning = mapFirebaseErrorMessage(err);
  }

  await auth.currentUser.reload();
  await syncUserDocument(auth.currentUser, true);
  return { verificationEmailSent, warning };
}

export async function resendVerificationCode(): Promise<{ cooldownSeconds: number }> {
  if (!auth.currentUser) throw new Error('Требуется вход в аккаунт.');
  try {
    const sendCodeFn = httpsCallable<Record<string, never>, { ok: boolean; cooldownSeconds?: number }>(
      functions,
      'sendVerificationCode',
    );
    const res = await sendCodeFn({});
    return { cooldownSeconds: res.data.cooldownSeconds ?? 60 };
  } catch (err) {
    throw new Error(mapFirebaseErrorMessage(err));
  }
}

export async function submitVerificationCode(codeRaw: string): Promise<void> {
  const check = validateVerificationCode(codeRaw);
  if (!check.ok) throw new Error(check.error);
  if (!auth.currentUser) throw new Error('Требуется вход в аккаунт.');

  try {
    const verifyFn = httpsCallable<{ code: string }, { ok: boolean }>(functions, 'verifyEmailCode');
    await verifyFn({ code: codeRaw.trim() });
    await auth.currentUser.getIdToken(true);
    await auth.currentUser.reload();
    await syncUserDocument(auth.currentUser, true);
  } catch (err) {
    throw new Error(mapFirebaseErrorMessage(err));
  }
}

export async function requestPasswordReset(emailRaw: string): Promise<void> {
  const check = validateEmail(emailRaw);
  if (!check.ok) throw new Error(check.error);
  try {
    auth.languageCode = settings.language || 'ru';
    await sendPasswordResetEmail(auth, emailRaw.trim());
  } catch (err) {
    throw new Error(mapFirebaseErrorMessage(err));
  }
}

export async function logoutAccount(): Promise<void> {
  detachProfileListener();
  clearPrivateSessionData();
  await signOut(auth);
  currentUser = null;
  currentStatus = 'unauthenticated';
  emit();
}

export async function saveSelectedTankToCloud(tankId: string): Promise<void> {
  if (currentStatus !== 'authenticated' || !currentUser) return;
  const path = `users/${currentUser.uid}`;
  try {
    await updateDoc(doc(db, 'users', currentUser.uid), {
      selectedTankId: tankId,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (err instanceof Error && err.message.includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }
}

export async function purchaseTankViaServer(tankId: string): Promise<{
  money: number;
  ownedTanks: string[];
  selectedTankId: string;
}> {
  if (currentStatus !== 'authenticated' || !currentUser) {
    throw new Error('Требуется авторизация.');
  }
  try {
    const fn = httpsCallable<{ tankId: string }, { ok: boolean; money: number; ownedTanks: string[]; selectedTankId: string }>(
      functions,
      'purchaseTank',
    );
    const res = await fn({ tankId });
    hydrateEconomyFromAccount(res.data.money, res.data.ownedTanks);
    hydrateSelectedTankFromAccount(res.data.selectedTankId);
    if (currentProfile) {
      currentProfile = {
        ...currentProfile,
        money: res.data.money,
        ownedTanks: res.data.ownedTanks,
        selectedTankId: res.data.selectedTankId,
      };
      emit();
    }
    return res.data;
  } catch (err) {
    throw new Error(mapFirebaseErrorMessage(err));
  }
}

export async function recordMatchViaServer(payload: {
  modeId: string;
  modeName: string;
  mapId: string;
  mapName: string;
  won: boolean;
  abandoned?: boolean;
  tankId: string;
  tankName: string;
  scoreText: string;
  playerKills: number;
  playerDeaths: number;
  shotsDelta: number;
  hitsDelta: number;
  pensDelta: number;
  damageDelta: number;
}): Promise<void> {
  if (currentStatus !== 'authenticated' || !currentUser) return;
  try {
    const fn = httpsCallable<
      typeof payload,
      { ok: boolean; money: number; xp: number; level: number; stats: PlayerStats; silverEarned: number }
    >(functions, 'recordMatchResult');
    const res = await fn(payload);
    if (currentProfile) {
      currentProfile = {
        ...currentProfile,
        money: res.data.money,
        xp: res.data.xp,
        level: res.data.level,
        stats: res.data.stats,
      };
      hydrateEconomyFromAccount(res.data.money, currentProfile.ownedTanks);
      hydratePlayerSkillFromAccount(res.data.stats);
      emit();
    }
    await loadCloudMatchHistory(currentUser.uid);
  } catch (err) {
    console.warn('Cloud match sync failed:', err);
  }
}

export async function clearMatchHistoryInCloud(): Promise<void> {
  clearMatchHistory();
  if (currentStatus !== 'authenticated' || !currentUser) return;
  const path = `users/${currentUser.uid}/matchHistory`;
  try {
    const snap = await getDocs(collection(db, path));
    if (snap.empty) return;
    const batch = writeBatch(db);
    snap.docs.forEach((d) => batch.delete(d.ref));
    await batch.commit();
  } catch (err) {
    if (err instanceof Error && err.message.includes('Missing or insufficient permissions')) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  }
}

export async function fetchAdminsList(): Promise<AdminListEntry[]> {
  try {
    const fn = httpsCallable<Record<string, never>, { ok: boolean; admins: AdminListEntry[] }>(
      functions,
      'listAdmins',
    );
    const res = await fn({});
    return res.data.admins;
  } catch (err) {
    throw new Error(mapFirebaseErrorMessage(err));
  }
}

export async function promoteAdminByNickname(nickname: string): Promise<{ nickname: string }> {
  try {
    const fn = httpsCallable<{ nickname: string }, { ok: boolean; nickname: string }>(
      functions,
      'promoteAdminByNickname',
    );
    const res = await fn({ nickname: nickname.trim() });
    return { nickname: res.data.nickname };
  } catch (err) {
    throw new Error(mapFirebaseErrorMessage(err));
  }
}

export async function demoteAdminByNickname(nickname: string): Promise<{ nickname: string }> {
  try {
    const fn = httpsCallable<{ nickname: string }, { ok: boolean; nickname: string }>(
      functions,
      'demoteAdminByNickname',
    );
    const res = await fn({ nickname: nickname.trim() });
    return { nickname: res.data.nickname };
  } catch (err) {
    throw new Error(mapFirebaseErrorMessage(err));
  }
}

export async function runAdminCommand(payload: {
  action: 'lookup_player' | 'grant_silver' | 'set_level' | 'grant_tank' | 'reset_stats' | 'set_ban';
  targetNickname: string;
  amount?: number;
  level?: number;
  tankId?: string;
  banned?: boolean;
}): Promise<AdminTargetSummary> {
  try {
    const fn = httpsCallable<typeof payload, { ok: boolean; target: AdminTargetSummary }>(
      functions,
      'adminExecuteCommand',
    );
    const res = await fn(payload);
    return res.data.target;
  } catch (err) {
    throw new Error(mapFirebaseErrorMessage(err));
  }
}

export async function claimInitialOwner(bootstrapSecret: string): Promise<{ role: AccountRole; nickname: string }> {
  if (!auth.currentUser) throw new Error('Требуется вход в аккаунт.');
  try {
    const fn = httpsCallable<{ bootstrapSecret: string }, { ok: boolean; role: AccountRole; nickname: string }>(
      functions,
      'claimInitialOwner',
    );
    const res = await fn({ bootstrapSecret: bootstrapSecret.trim() });
    await auth.currentUser.getIdToken(true);
    await syncUserDocument(auth.currentUser, false);
    return { role: res.data.role, nickname: res.data.nickname };
  } catch (err) {
    throw new Error(mapFirebaseErrorMessage(err));
  }
}
