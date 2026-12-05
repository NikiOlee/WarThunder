import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signOut,
  updateProfile,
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
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from './client';
import {
  computeLevelFromXp,
  computeMatchReward,
  mapFirebaseErrorMessage,
  normalizeNickname,
  OWNER_DEVELOPER_EMAIL,
  validateEmail,
  validateLoginIdentifier,
  validateNickname,
  validatePassword,
  validateRegistrationInput,
} from './accountValidation';
import {
  clearPrivateEconomyState,
  hydrateEconomyFromAccount,
  setEconomyPersistence,
} from '../game/economy';
import {
  clearMatchHistory,
  hydrateMatchHistoryFromAccount,
  setMatchHistoryPersistence,
  type MatchHistoryEntry,
} from '../game/matchHistory';
import {
  clearPrivatePlayerSkill,
  hydratePlayerSkillFromAccount,
  setPlayerSkillPersistence,
} from '../game/playerSkill';
import {
  getSerializableSettings,
  hydrateSettingsFromAccount,
  onSettings,
  setSettingsPersistence,
  settings,
  type GameSettings,
} from '../game/settings';
import {
  clearPrivateSelectedTank,
  getTankSpec,
  hydrateSelectedTankFromAccount,
  setSelectedTankPersistence,
  TANK_CATALOG,
} from '../game/tanks';
import { getLanguage, t } from '../game/i18n';

export type AccountRole = 'owner' | 'admin' | 'player';

export type AuthStatus =
  | 'loading'
  | 'unauthenticated'
  | 'guest'
  | 'needs_profile'
  | 'needs_verification'
  | 'authenticated'
  | 'banned';

export interface SavedAccountEntry {
  uid: string;
  nickname: string;
  nicknameLower: string;
  email: string;
  role: AccountRole;
  lastUsedAt: number;
}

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

const SAVED_ACCOUNTS_KEY = 'ironsky.savedAccounts.v1';

let currentUser: User | null = null;
let currentStatus: AuthStatus = 'loading';
let currentProfile: PlayerProfile | null = null;
let profileUnsub: Unsubscribe | null = null;
let hydratingFromCloud = false;
let settingsSaveTimer: ReturnType<typeof setTimeout> | null = null;
let initialized = false;
let registrationInFlight = false;
let guestModeActive = false;

function setAllPersistence(enabled: boolean): void {
  setEconomyPersistence(enabled);
  setSelectedTankPersistence(enabled);
  setMatchHistoryPersistence(enabled);
  setPlayerSkillPersistence(enabled);
  setSettingsPersistence(enabled);
}

function readSavedAccountsRaw(): SavedAccountEntry[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(SAVED_ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const clean: SavedAccountEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const r = item as Record<string, unknown>;
      const uid = typeof r.uid === 'string' ? r.uid.trim() : '';
      const nickname = typeof r.nickname === 'string' ? r.nickname.trim() : '';
      const email = typeof r.email === 'string' ? r.email.trim() : '';
      if (!uid || !nickname || !email) continue;
      const role: AccountRole = r.role === 'owner' || r.role === 'admin' ? r.role : 'player';
      clean.push({
        uid,
        nickname,
        nicknameLower: normalizeNickname(typeof r.nicknameLower === 'string' ? r.nicknameLower : nickname),
        email,
        role,
        lastUsedAt: Number(r.lastUsedAt) || 0,
      });
    }
    clean.sort((a, b) => b.lastUsedAt - a.lastUsedAt);
    return clean.slice(0, 12);
  } catch {
    return [];
  }
}

function writeSavedAccounts(list: SavedAccountEntry[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(list.slice(0, 12)));
    }
  } catch {
    // ignore storage errors
  }
}

export function getSavedAccounts(): SavedAccountEntry[] {
  return readSavedAccountsRaw();
}

export function removeSavedAccount(uid: string): SavedAccountEntry[] {
  const next = readSavedAccountsRaw().filter((a) => a.uid !== uid);
  writeSavedAccounts(next);
  return next;
}

function rememberAccount(entry: { uid: string; nickname: string; email: string; role?: AccountRole }): void {
  const email = entry.email.trim();
  const nickname = entry.nickname.trim();
  if (!entry.uid || !email || !nickname) return;
  const existing = readSavedAccountsRaw().filter((a) => a.uid !== entry.uid);
  const next: SavedAccountEntry[] = [
    {
      uid: entry.uid,
      nickname,
      nicknameLower: normalizeNickname(nickname),
      email,
      role: entry.role || 'player',
      lastUsedAt: Date.now(),
    },
    ...existing,
  ];
  writeSavedAccounts(next);
}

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

function isPermissionError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as { code?: string; message?: string };
  return (
    String(anyErr.code || '').toLowerCase() === 'permission-denied' ||
    String(anyErr.message || '').includes('Missing or insufficient permissions')
  );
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
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
  }
}

async function createProfileDocsAtomically(user: User, nickname: string): Promise<void> {
  const nickLower = normalizeNickname(nickname);
  const emailLower = (user.email || '').trim().toLowerCase();
  if (nickLower === 'thetrueadmin' && emailLower !== OWNER_DEVELOPER_EMAIL) {
    throw new Error(t('storeErrReservedNick'));
  }

  const nickPath = `nicknames/${nickLower}`;
  const nickRef = doc(db, 'nicknames', nickLower);
  const userRef = doc(db, 'users', user.uid);

  let nickSnap;
  try {
    nickSnap = await getDoc(nickRef);
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.GET, nickPath);
    }
    throw err;
  }

  if (nickSnap.exists()) {
    throw new Error(t('storeErrNickTaken'));
  }

  const batch = writeBatch(db);
  batch.set(nickRef, {
    uid: user.uid,
    nickname,
    createdAt: serverTimestamp(),
  });
  batch.set(userRef, {
    uid: user.uid,
    nickname,
    nicknameLower: nickLower,
    role: 'player',
    money: 0,
    level: 1,
    xp: 0,
    emailVerified: Boolean(user.emailVerified),
    banned: false,
    selectedTankId: 't55',
    ownedTanks: ['t55'],
    stats: {
      shots: 0,
      hits: 0,
      pens: 0,
      kills: 0,
      deaths: 0,
      damageDealt: 0,
      matches: 0,
      wins: 0,
    },
    settings: getSerializableSettings(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    if (isPermissionError(err)) {
      throw new Error(t('storeErrNickOrProfile'));
    }
    throw err;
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
    if (isPermissionError(err)) {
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

  let profile = normalizeProfileData(user.uid, initialSnap.data() as Record<string, unknown>);

  // Sync Firebase Auth email verification status into Firestore profile automatically
  if (user.emailVerified && !profile.emailVerified) {
    await user.getIdToken(true);
    try {
      await updateDoc(userRef, {
        emailVerified: true,
        updatedAt: serverTimestamp(),
      });
      profile = { ...profile, emailVerified: true };
    } catch (err) {
      if (isPermissionError(err)) {
        handleFirestoreError(err, OperationType.UPDATE, userPath);
      }
      throw err;
    }
  }

  currentProfile = profile;
  if (user.email) {
    rememberAccount({
      uid: user.uid,
      nickname: profile.nickname,
      email: user.email,
      role: profile.role,
    });
  }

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

  guestModeActive = false;
  setAllPersistence(true);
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
      if (user.email) {
        rememberAccount({
          uid: user.uid,
          nickname: next.nickname,
          email: user.email,
          role: next.role,
        });
      }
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
        if (isPermissionError(err)) {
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
      if (guestModeActive) {
        setAllPersistence(false);
        currentStatus = 'guest';
      } else {
        setAllPersistence(true);
        currentStatus = 'unauthenticated';
      }
      emit();
      return;
    }

    guestModeActive = false;
    setAllPersistence(true);
    currentStatus = 'loading';
    emit();
    if (registrationInFlight) return;
    void syncUserDocument(user, true).catch((err) => {
      console.error('Failed to load player profile:', err);
      currentStatus = 'unauthenticated';
      emit();
    });
  });
}

export async function loginWithIdentifier(identifierRaw: string, password: string): Promise<void> {
  const idCheck = validateLoginIdentifier(identifierRaw);
  if (!idCheck.ok) throw new Error(idCheck.error);
  const pCheck = validatePassword(password);
  if (!pCheck.ok) throw new Error(pCheck.error);

  const trimmed = identifierRaw.trim();
  let emailToUse = trimmed;
  if (idCheck.kind === 'nickname') {
    const norm = normalizeNickname(trimmed);
    const match = readSavedAccountsRaw().find((a) => a.nicknameLower === norm);
    if (!match) {
      throw new Error(t('storeErrNickLoginFirstUse'));
    }
    emailToUse = match.email;
  }

  guestModeActive = false;
  setAllPersistence(true);
  try {
    const cred = await signInWithEmailAndPassword(auth, emailToUse, password);
    await cred.user.reload();
    if (cred.user.emailVerified) {
      await cred.user.getIdToken(true);
    }
    await syncUserDocument(cred.user, true);
  } catch (err) {
    throw new Error(mapFirebaseErrorMessage(err));
  }
}

export async function loginWithEmail(email: string, password: string): Promise<void> {
  return loginWithIdentifier(email, password);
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
  const nickLower = normalizeNickname(nickname);
  if (nickLower === 'thetrueadmin' && email.toLowerCase() !== OWNER_DEVELOPER_EMAIL) {
    throw new Error(t('storeErrReservedNick'));
  }

  guestModeActive = false;
  setAllPersistence(true);

  let createdUser: User | null = null;
  registrationInFlight = true;
  try {
    const cred = await createUserWithEmailAndPassword(auth, email, input.password);
    createdUser = cred.user;
    await updateProfile(createdUser, { displayName: nickname }).catch(() => undefined);
    await createProfileDocsAtomically(createdUser, nickname);
    rememberAccount({ uid: createdUser.uid, nickname, email, role: 'player' });
  } catch (err) {
    if (createdUser) {
      try {
        await createdUser.delete();
      } catch {
        await signOut(auth).catch(() => undefined);
      }
    }
    registrationInFlight = false;
    throw new Error(mapFirebaseErrorMessage(err));
  }
  registrationInFlight = false;

  let warning: string | undefined;
  let verificationEmailSent = false;
  try {
    auth.languageCode = settings.language || 'ru';
    await sendEmailVerification(createdUser);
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

export async function completeMissingProfile(
  nicknameRaw: string,
): Promise<{ verificationEmailSent: boolean; warning?: string }> {
  const check = validateNickname(nicknameRaw);
  if (!check.ok) throw new Error(check.error);
  const user = auth.currentUser;
  if (!user) throw new Error(t('storeErrLoginReq'));

  try {
    await createProfileDocsAtomically(user, nicknameRaw.trim());
    await updateProfile(user, { displayName: nicknameRaw.trim() }).catch(() => undefined);
  } catch (err) {
    throw new Error(mapFirebaseErrorMessage(err));
  }

  let warning: string | undefined;
  let verificationEmailSent = false;
  if (!user.emailVerified) {
    try {
      auth.languageCode = settings.language || 'ru';
      await sendEmailVerification(user);
      verificationEmailSent = true;
    } catch (err) {
      warning = mapFirebaseErrorMessage(err);
    }
  }

  await user.reload();
  if (user.emailVerified) {
    await user.getIdToken(true);
  }
  await syncUserDocument(user, true);
  return { verificationEmailSent, warning };
}

export async function resendVerificationEmail(): Promise<{ cooldownSeconds: number }> {
  if (!auth.currentUser) throw new Error(t('storeErrLoginReq'));
  try {
    auth.languageCode = settings.language || 'ru';
    await sendEmailVerification(auth.currentUser);
    return { cooldownSeconds: 60 };
  } catch (err) {
    throw new Error(mapFirebaseErrorMessage(err));
  }
}

export async function checkEmailVerificationStatus(): Promise<{ verified: boolean }> {
  const user = auth.currentUser;
  if (!user) throw new Error(t('storeErrLoginReq'));

  try {
    await user.reload();
    if (!user.emailVerified) {
      return { verified: false };
    }
    await user.getIdToken(true);
    await syncUserDocument(user, true);
    return { verified: true };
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

export async function enterGuestMode(): Promise<void> {
  guestModeActive = true;
  detachProfileListener();
  setAllPersistence(false);
  clearPrivateSessionData();
  if (auth.currentUser) {
    await signOut(auth).catch(() => undefined);
  }
  currentUser = null;
  currentProfile = null;
  currentStatus = 'guest';
  emit();
}

export async function logoutAccount(): Promise<void> {
  guestModeActive = false;
  detachProfileListener();
  setAllPersistence(true);
  clearPrivateSessionData();
  if (auth.currentUser) {
    await signOut(auth);
  }
  currentUser = null;
  currentStatus = 'unauthenticated';
  emit();
}

export async function deleteUnfinishedAccount(): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error(t('storeErrLoginReq'));
  try {
    removeSavedAccount(user.uid);
    await user.delete();
    currentUser = null;
    currentProfile = null;
    currentStatus = 'unauthenticated';
    emit();
  } catch (err) {
    throw new Error(mapFirebaseErrorMessage(err));
  }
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
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.UPDATE, path);
    }
  }
}

export async function purchaseTankViaServer(tankId: string): Promise<{
  money: number;
  ownedTanks: string[];
  selectedTankId: string;
}> {
  if (currentStatus !== 'authenticated' || !currentUser || !currentProfile) {
    throw new Error(t('storeErrAuthReq'));
  }
  const spec = getTankSpec(tankId);
  if (spec.id !== tankId || !(tankId in TANK_CATALOG)) {
    throw new Error(t('storeErrUnknownTank'));
  }

  const userPath = `users/${currentUser.uid}`;
  const userRef = doc(db, 'users', currentUser.uid);

  let snap;
  try {
    snap = await getDoc(userRef);
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.GET, userPath);
    }
    throw new Error(mapFirebaseErrorMessage(err));
  }

  if (!snap.exists()) {
    throw new Error(t('storeErrProfileMissing'));
  }

  const fresh = normalizeProfileData(currentUser.uid, snap.data() as Record<string, unknown>);
  if (fresh.ownedTanks.includes(tankId)) {
    throw new Error(t('storeErrAlreadyOwned'));
  }
  if (fresh.money < spec.priceSilver) {
    throw new Error(t('storeErrNoSilver'));
  }

  const nextMoney = fresh.money - spec.priceSilver;
  const nextOwned = [...fresh.ownedTanks, tankId];

  try {
    await updateDoc(userRef, {
      money: nextMoney,
      ownedTanks: nextOwned,
      selectedTankId: tankId,
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.UPDATE, userPath);
    }
    throw new Error(mapFirebaseErrorMessage(err));
  }

  hydrateEconomyFromAccount(nextMoney, nextOwned);
  hydrateSelectedTankFromAccount(tankId);
  currentProfile = {
    ...fresh,
    money: nextMoney,
    ownedTanks: nextOwned,
    selectedTankId: tankId,
  };
  emit();
  return { money: nextMoney, ownedTanks: nextOwned, selectedTankId: tankId };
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
  if (currentStatus !== 'authenticated' || !currentUser || !currentProfile) return;

  const uid = currentUser.uid;
  const userPath = `users/${uid}`;
  const userRef = doc(db, 'users', uid);

  const shotsDelta = Math.max(0, Math.min(1000, Math.floor(Number(payload.shotsDelta) || 0)));
  const hitsDelta = Math.max(0, Math.min(shotsDelta, Math.floor(Number(payload.hitsDelta) || 0)));
  const pensDelta = Math.max(0, Math.min(hitsDelta, Math.floor(Number(payload.pensDelta) || 0)));
  const damageDelta = Math.max(0, Math.min(150_000, Math.floor(Number(payload.damageDelta) || 0)));
  const playerDeaths = Math.max(0, Math.min(200, Math.floor(Number(payload.playerDeaths) || 0)));

  const reward = computeMatchReward({
    modeId: payload.modeId,
    won: Boolean(payload.won),
    playerKills: payload.playerKills,
    abandoned: payload.abandoned,
  });

  try {
    const snap = await getDoc(userRef);
    if (!snap.exists()) return;
    const fresh = normalizeProfileData(uid, snap.data() as Record<string, unknown>);

    const nextMoney = fresh.money + reward.silverEarned;
    const nextXp = fresh.xp + reward.xpEarned;
    const nextLevel = Math.max(fresh.level, computeLevelFromXp(nextXp));
    const nextStats: PlayerStats = {
      shots: fresh.stats.shots + shotsDelta,
      hits: fresh.stats.hits + hitsDelta,
      pens: fresh.stats.pens + pensDelta,
      kills: fresh.stats.kills + reward.cappedKills,
      deaths: fresh.stats.deaths + playerDeaths,
      damageDealt: fresh.stats.damageDealt + damageDelta,
      matches: fresh.stats.matches + 1,
      wins: fresh.stats.wins + (payload.won && !payload.abandoned ? 1 : 0),
    };

    const batch = writeBatch(db);
    batch.update(userRef, {
      money: nextMoney,
      xp: nextXp,
      level: nextLevel,
      stats: nextStats,
      updatedAt: serverTimestamp(),
    });

    if (!payload.abandoned) {
      const historyRef = doc(collection(db, `users/${uid}/matchHistory`));
      const modeId = (payload.modeId || 'tdm100').trim().slice(0, 40) || 'tdm100';
      const modeName = (payload.modeName || modeId).trim().slice(0, 80) || modeId;
      const tankId = (payload.tankId || 't55').trim().slice(0, 40) || 't55';
      const tankName = (payload.tankName || 'Т-55').trim().slice(0, 60) || 'Т-55';
      const scoreText = (payload.scoreText || '0 : 0').trim().slice(0, 80) || '0 : 0';
      batch.set(historyRef, {
        id: historyRef.id,
        uid,
        timestamp: Math.floor(Date.now()),
        modeId,
        modeName,
        mapId: (payload.mapId || 'hills').trim().slice(0, 40),
        mapName: (payload.mapName || '').trim().slice(0, 80),
        won: Boolean(payload.won),
        tankId,
        tankName,
        scoreText,
        playerKills: reward.cappedKills,
        playerDeaths,
        silverEarned: reward.silverEarned,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();

    currentProfile = {
      ...fresh,
      money: nextMoney,
      xp: nextXp,
      level: nextLevel,
      stats: nextStats,
    };
    hydrateEconomyFromAccount(nextMoney, currentProfile.ownedTanks);
    hydratePlayerSkillFromAccount(nextStats);
    emit();
    await loadCloudMatchHistory(uid);
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.WRITE, userPath);
    }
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
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  }
}

function normalizeRosterEntries(raw: unknown): AdminListEntry[] {
  if (!Array.isArray(raw)) return [];
  const dedup = new Map<string, AdminListEntry>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const uid = String(rec.uid || '').trim();
    const nickname = String(rec.nickname || '').trim();
    if (!uid || !nickname) continue;
    dedup.set(uid, {
      uid,
      nickname,
      role: rec.role === 'owner' ? 'owner' : 'admin',
      assignedBy: String(rec.assignedBy || 'system'),
      assignedAtMs: Math.max(0, Math.floor(Number(rec.assignedAtMs) || 0)),
    });
  }
  return Array.from(dedup.values()).sort((a, b) => {
    if (a.role !== b.role) return a.role === 'owner' ? -1 : 1;
    return a.nickname.localeCompare(b.nickname, getLanguage());
  });
}

export async function claimInitialOwner(): Promise<{ role: AccountRole; nickname: string }> {
  const user = auth.currentUser;
  if (!user || !currentProfile) {
    throw new Error(t('storeErrLoginReq'));
  }
  if ((user.email || '').trim().toLowerCase() !== OWNER_DEVELOPER_EMAIL) {
    throw new Error(t('storeErrOwnerEmailOnly'));
  }
  if (!user.emailVerified || !currentProfile.emailVerified) {
    throw new Error(t('storeErrVerifyFirst'));
  }

  await user.getIdToken(true);

  const bootRef = doc(db, 'system', 'adminBootstrap');
  const bootSnap = await getDoc(bootRef);
  if (bootSnap.exists() && bootSnap.data()?.ownerClaimed === true) {
    throw new Error(t('storeErrOwnerClaimed'));
  }

  const nowMs = Date.now();
  const batch = writeBatch(db);
  batch.set(bootRef, {
    ownerClaimed: true,
    ownerUid: user.uid,
    claimedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'admins', user.uid), {
    uid: user.uid,
    nickname: currentProfile.nickname,
    role: 'owner',
    assignedBy: 'system-bootstrap',
    assignedAt: serverTimestamp(),
  });
  batch.update(doc(db, 'users', user.uid), {
    role: 'owner',
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'system', 'adminRoster'), {
    entries: [
      {
        uid: user.uid,
        nickname: currentProfile.nickname,
        role: 'owner',
        assignedBy: 'system-bootstrap',
        assignedAtMs: nowMs,
      },
    ],
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.WRITE, 'system/adminBootstrap');
    }
    throw new Error(mapFirebaseErrorMessage(err));
  }

  await syncUserDocument(user, false);
  return { role: 'owner', nickname: currentProfile.nickname };
}

export async function fetchAdminsList(): Promise<AdminListEntry[]> {
  if (currentStatus !== 'authenticated' || !currentProfile) {
    throw new Error(t('storeErrAuthReq'));
  }
  if (currentProfile.role === 'player') {
    throw new Error(t('storeErrNoAdminRead'));
  }

  const rosterPath = 'system/adminRoster';
  try {
    const snap = await getDoc(doc(db, 'system', 'adminRoster'));
    if (!snap.exists()) {
      return [
        {
          uid: currentProfile.uid,
          nickname: currentProfile.nickname,
          role: currentProfile.role === 'owner' ? 'owner' : 'admin',
          assignedBy: 'system',
          assignedAtMs: 0,
        },
      ];
    }
    return normalizeRosterEntries(snap.data().entries);
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.GET, rosterPath);
    }
    throw new Error(mapFirebaseErrorMessage(err));
  }
}

export async function promoteAdminByNickname(nicknameRaw: string): Promise<{ nickname: string }> {
  if (currentStatus !== 'authenticated' || !currentUser || !currentProfile) {
    throw new Error(t('storeErrAuthReq'));
  }
  if (currentProfile.role !== 'owner') {
    throw new Error(t('storeErrOwnerOnlyPromote'));
  }

  const nickCheck = validateNickname(nicknameRaw);
  if (!nickCheck.ok) throw new Error(nickCheck.error);
  const nickLower = normalizeNickname(nicknameRaw);

  const nickSnap = await getDoc(doc(db, 'nicknames', nickLower));
  if (!nickSnap.exists()) {
    throw new Error(t('storeErrPlayerNotFoundNick', { nick: nicknameRaw.trim() }));
  }
  const targetUid = String(nickSnap.data()?.uid || '');
  if (!targetUid) throw new Error(t('storeErrBadPlayerRec'));
  if (targetUid === currentUser.uid) {
    throw new Error(t('storeErrOwnerSelfRole'));
  }

  const targetUserRef = doc(db, 'users', targetUid);
  const targetAdminRef = doc(db, 'admins', targetUid);
  const rosterRef = doc(db, 'system', 'adminRoster');

  const [targetUserSnap, targetAdminSnap, rosterSnap] = await Promise.all([
    getDoc(targetUserRef),
    getDoc(targetAdminRef),
    getDoc(rosterRef),
  ]);

  if (!targetUserSnap.exists()) {
    throw new Error(t('storeErrProfileMissing'));
  }
  const targetProfile = normalizeProfileData(targetUid, targetUserSnap.data() as Record<string, unknown>);
  if (targetProfile.role === 'owner') {
    throw new Error(t('storeErrCannotAlterOwner'));
  }
  if (targetAdminSnap.exists() || targetProfile.role === 'admin') {
    throw new Error(t('storeErrAlreadyAdmin', { nick: targetProfile.nickname }));
  }

  const existingEntries = rosterSnap.exists() ? normalizeRosterEntries(rosterSnap.data().entries) : [];
  if (existingEntries.length >= 25) {
    throw new Error(t('storeErrAdminLimit'));
  }

  const nextEntries = normalizeRosterEntries([
    ...existingEntries.filter((e) => e.uid !== targetUid),
    {
      uid: targetUid,
      nickname: targetProfile.nickname,
      role: 'admin',
      assignedBy: currentProfile.nickname,
      assignedAtMs: Date.now(),
    },
  ]);

  const batch = writeBatch(db);
  batch.update(targetUserRef, {
    role: 'admin',
    updatedAt: serverTimestamp(),
  });
  batch.set(targetAdminRef, {
    uid: targetUid,
    nickname: targetProfile.nickname,
    role: 'admin',
    assignedBy: currentProfile.nickname,
    assignedAt: serverTimestamp(),
  });
  if (rosterSnap.exists()) {
    batch.update(rosterRef, { entries: nextEntries, updatedAt: serverTimestamp() });
  } else {
    batch.set(rosterRef, { entries: nextEntries, updatedAt: serverTimestamp() });
  }

  try {
    await batch.commit();
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.WRITE, `admins/${targetUid}`);
    }
    throw new Error(mapFirebaseErrorMessage(err));
  }

  return { nickname: targetProfile.nickname };
}

export async function demoteAdminByNickname(nicknameRaw: string): Promise<{ nickname: string }> {
  if (currentStatus !== 'authenticated' || !currentUser || !currentProfile) {
    throw new Error(t('storeErrAuthReq'));
  }
  if (currentProfile.role !== 'owner') {
    throw new Error(t('storeErrOwnerOnlyDemote'));
  }

  const nickCheck = validateNickname(nicknameRaw);
  if (!nickCheck.ok) throw new Error(nickCheck.error);
  const nickLower = normalizeNickname(nicknameRaw);

  const nickSnap = await getDoc(doc(db, 'nicknames', nickLower));
  if (!nickSnap.exists()) {
    throw new Error(t('storeErrPlayerNotFoundNick', { nick: nicknameRaw.trim() }));
  }
  const targetUid = String(nickSnap.data()?.uid || '');
  if (!targetUid) throw new Error(t('storeErrBadPlayerRec'));
  if (targetUid === currentUser.uid) {
    throw new Error(t('storeErrOwnerSelfDemote'));
  }

  const targetUserRef = doc(db, 'users', targetUid);
  const targetAdminRef = doc(db, 'admins', targetUid);
  const rosterRef = doc(db, 'system', 'adminRoster');

  const [targetUserSnap, targetAdminSnap, rosterSnap] = await Promise.all([
    getDoc(targetUserRef),
    getDoc(targetAdminRef),
    getDoc(rosterRef),
  ]);

  if (!targetUserSnap.exists()) {
    throw new Error(t('storeErrProfileMissing'));
  }
  const targetProfile = normalizeProfileData(targetUid, targetUserSnap.data() as Record<string, unknown>);
  if (!targetAdminSnap.exists() || targetAdminSnap.data()?.role !== 'admin') {
    throw new Error(t('storeErrNotRegularAdmin', { nick: targetProfile.nickname }));
  }

  const existingEntries = rosterSnap.exists() ? normalizeRosterEntries(rosterSnap.data().entries) : [];
  const nextEntries = existingEntries.filter((e) => e.uid !== targetUid);
  if (nextEntries.length === 0) {
    nextEntries.push({
      uid: currentProfile.uid,
      nickname: currentProfile.nickname,
      role: 'owner',
      assignedBy: 'system-bootstrap',
      assignedAtMs: Date.now(),
    });
  }

  const batch = writeBatch(db);
  batch.update(targetUserRef, {
    role: 'player',
    updatedAt: serverTimestamp(),
  });
  batch.delete(targetAdminRef);
  if (rosterSnap.exists()) {
    batch.update(rosterRef, { entries: nextEntries, updatedAt: serverTimestamp() });
  } else {
    batch.set(rosterRef, { entries: nextEntries, updatedAt: serverTimestamp() });
  }

  try {
    await batch.commit();
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.WRITE, `admins/${targetUid}`);
    }
    throw new Error(mapFirebaseErrorMessage(err));
  }

  return { nickname: targetProfile.nickname };
}

export async function runAdminCommand(payload: {
  action: 'lookup_player' | 'grant_silver' | 'set_level' | 'grant_tank' | 'reset_stats' | 'set_ban';
  targetNickname: string;
  amount?: number;
  level?: number;
  tankId?: string;
  banned?: boolean;
}): Promise<AdminTargetSummary> {
  if (currentStatus !== 'authenticated' || !currentUser || !currentProfile) {
    throw new Error(t('storeErrAuthReq'));
  }
  if (currentProfile.role === 'player') {
    throw new Error(t('storeErrNoAdminCmd'));
  }

  const nickCheck = validateNickname(payload.targetNickname);
  if (!nickCheck.ok) throw new Error(nickCheck.error);
  const nickLower = normalizeNickname(payload.targetNickname);

  const nickSnap = await getDoc(doc(db, 'nicknames', nickLower));
  if (!nickSnap.exists()) {
    throw new Error(t('storeErrTargetNotFound', { nick: payload.targetNickname.trim() }));
  }
  const targetUid = String(nickSnap.data()?.uid || '');
  const targetPath = `users/${targetUid}`;
  const targetRef = doc(db, 'users', targetUid);

  let targetSnap;
  try {
    targetSnap = await getDoc(targetRef);
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.GET, targetPath);
    }
    throw new Error(mapFirebaseErrorMessage(err));
  }

  if (!targetSnap.exists()) {
    throw new Error(t('storeErrTargetProfileMissing'));
  }

  const target = normalizeProfileData(targetUid, targetSnap.data() as Record<string, unknown>);

  if (payload.action === 'lookup_player') {
    return {
      uid: target.uid,
      nickname: target.nickname,
      role: target.role,
      money: target.money,
      level: target.level,
      banned: target.banned,
      emailVerified: target.emailVerified,
      ownedTanks: target.ownedTanks,
      stats: target.stats,
    };
  }

  if (payload.action === 'set_ban' && targetUid === currentUser.uid) {
    throw new Error(t('storeErrSelfBan'));
  }

  if (currentProfile.role === 'admin' && target.role === 'owner') {
    throw new Error(t('storeErrAdminOnOwner'));
  }

  if (currentProfile.role === 'owner' && target.role === 'owner' && targetUid !== currentUser.uid) {
    throw new Error(t('storeErrOtherOwner'));
  }

  const updates: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  let nextMoney = target.money;
  let nextLevel = target.level;
  let nextOwnedTanks = [...target.ownedTanks];
  let nextStats = { ...target.stats };
  let nextBanned = target.banned;

  if (payload.action === 'grant_silver') {
    const amount = Math.floor(Number(payload.amount));
    if (!Number.isFinite(amount) || amount === 0) {
      throw new Error(t('storeErrNonZeroSilver'));
    }
    nextMoney = Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, target.money + amount));
    updates.money = nextMoney;
  } else if (payload.action === 'set_level') {
    const level = Math.floor(Number(payload.level));
    if (!Number.isFinite(level) || level < 1 || level > 100) {
      throw new Error(t('storeErrLevelRange'));
    }
    nextLevel = level;
    updates.level = nextLevel;
  } else if (payload.action === 'grant_tank') {
    const tankId = String(payload.tankId || '').trim();
    if (!(tankId in TANK_CATALOG)) {
      throw new Error(t('storeErrUnknownTankId'));
    }
    if (!nextOwnedTanks.includes(tankId)) {
      nextOwnedTanks.push(tankId);
    }
    updates.ownedTanks = nextOwnedTanks;
  } else if (payload.action === 'reset_stats') {
    nextStats = {
      shots: 0,
      hits: 0,
      pens: 0,
      kills: 0,
      deaths: 0,
      damageDealt: 0,
      matches: 0,
      wins: 0,
    };
    updates.stats = nextStats;
  } else if (payload.action === 'set_ban') {
    nextBanned = Boolean(payload.banned);
    updates.banned = nextBanned;
  }

  try {
    await updateDoc(targetRef, updates);
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.UPDATE, targetPath);
    }
    throw new Error(mapFirebaseErrorMessage(err));
  }

  return {
    uid: target.uid,
    nickname: target.nickname,
    role: target.role,
    money: nextMoney,
    level: nextLevel,
    banned: nextBanned,
    emailVerified: target.emailVerified,
    ownedTanks: nextOwnedTanks,
    stats: nextStats,
  };
}
