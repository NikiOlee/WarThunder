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
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  Timestamp,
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
  OWNER_DEVELOPER_UID,
  validateEmail,
  validateLoginIdentifier,
  validateNickname,
  validatePassword,
  validateRegistrationInput,
} from './accountValidation';
import {
  addSilver,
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
  setTutorialSettings,
  settings,
  type GameSettings,
  type TutorialDepth,
} from '../game/settings';
import {
  clearPrivateSelectedTank,
  getTankSpec,
  getVehiclesByCategory,
  hydrateSelectedTankFromAccount,
  setSelectedTankPersistence,
  TANK_CATALOG,
} from '../game/tanks';
import {
  ALL_ROLES,
  canAssignRole,
  canBanTarget,
  canDeleteAccount,
  canGrantEconomyTo,
  canMuteTarget,
  canViewAllPlayers,
  DEPUTY_PLAYER_REASON_CATEGORIES,
  getRoleRank,
  isStaffRole,
  MUTE_DURATIONS,
  normalizeRole,
  type AccountRole,
  type DeputyReasonCategory,
  type MuteDurationId,
} from './roles';
import { recordMatchProgressForContests } from './moderationStore';
import {
  fetchPlayerPrivateNetwork,
  getIpBanSnapshot,
  initIpBanMonitor,
  recordUserIpPrivate,
  refreshCurrentIpBan,
} from './ipBanStore';
import { getLanguage, t } from '../game/i18n';

export { ALL_ROLES, type AccountRole, type DeputyReasonCategory, type MuteDurationId };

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
  mutedPermanent: boolean;
  mutedUntilMs: number;
  muteReason: string;
  mutedBy: string;
  selectedTankId: string;
  ownedTanks: string[];
  stats: PlayerStats;
  settings?: Partial<GameSettings>;
}

export interface AdminListEntry {
  uid: string;
  nickname: string;
  role: AccountRole;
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
  mutedPermanent: boolean;
  mutedUntilMs: number;
  muteReason: string;
  emailVerified: boolean;
  ownedTanks: string[];
  stats: PlayerStats;
  lastIp?: string;
  maskedIp?: string;
  ipUpdatedAtMs?: number;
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
let autoVerifyInFlight = false;
let lastAutoVerifyCheckMs = 0;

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
      const role: AccountRole = normalizeRole(r.role);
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

function parseOptionalMs(val: unknown): number {
  if (val && typeof val === 'object' && 'toMillis' in val && typeof (val as Timestamp).toMillis === 'function') {
    return (val as Timestamp).toMillis();
  }
  if (typeof val === 'number' && Number.isFinite(val)) return Math.max(0, Math.floor(val));
  return 0;
}

export function isProfileMutedNow(profile: Pick<PlayerProfile, 'mutedPermanent' | 'mutedUntilMs'> | null): boolean {
  if (!profile) return false;
  if (profile.mutedPermanent) return true;
  return profile.mutedUntilMs > Date.now();
}

const STAT_KEYS: (keyof PlayerStats)[] = [
  'shots',
  'hits',
  'pens',
  'kills',
  'deaths',
  'damageDealt',
  'matches',
  'wins',
];

const ALLOWED_USER_DOC_KEYS = new Set([
  'uid',
  'nickname',
  'nicknameLower',
  'role',
  'money',
  'level',
  'xp',
  'emailVerified',
  'banned',
  'mutedPermanent',
  'mutedUntil',
  'muteReason',
  'mutedBy',
  'selectedTankId',
  'ownedTanks',
  'stats',
  'settings',
  'createdAt',
  'updatedAt',
]);

function isNonNegSafeInt(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && Number.isSafeInteger(v) && v >= 0;
}

function buildSchemaRepairPatch(raw: Record<string, unknown>, user?: User | null): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  const nickname = String(raw.nickname || 'Player');
  const expectedNickLower = nickname.toLowerCase();

  for (const key of Object.keys(raw)) {
    if (!ALLOWED_USER_DOC_KEYS.has(key)) {
      patch[key] = deleteField();
    }
  }

  if (user && (typeof raw.uid !== 'string' || raw.uid !== user.uid)) {
    patch.uid = user.uid;
  }
  if (typeof raw.role !== 'string' || !ALL_ROLES.includes(raw.role as AccountRole)) {
    patch.role = 'player';
  }
  if (user?.emailVerified && raw.emailVerified !== true) {
    patch.emailVerified = true;
  }
  if (typeof raw.nicknameLower !== 'string' || raw.nicknameLower !== expectedNickLower) {
    patch.nicknameLower = expectedNickLower;
  }
  if (typeof raw.banned !== 'boolean') {
    patch.banned = false;
  }
  if (!(raw.createdAt instanceof Timestamp)) {
    patch.createdAt = serverTimestamp();
  }
  if (!isNonNegSafeInt(raw.money)) {
    patch.money = Math.max(0, Math.floor(Number(raw.money) || 0));
  }
  if (typeof raw.level !== 'number' || !Number.isInteger(raw.level) || raw.level < 1 || raw.level > 100) {
    patch.level = Math.max(1, Math.min(100, Math.floor(Number(raw.level) || 1)));
  }
  if (!isNonNegSafeInt(raw.xp) || raw.xp > 1_000_000_000) {
    patch.xp = Math.max(0, Math.min(1_000_000_000, Math.floor(Number(raw.xp) || 0)));
  }

  const rawOwned = Array.isArray(raw.ownedTanks)
    ? raw.ownedTanks.filter((x): x is string => typeof x === 'string' && /^[a-zA-Z0-9_-]{1,40}$/.test(x))
    : [];
  const cleanOwned = Array.from(new Set(rawOwned.length > 0 ? rawOwned : ['t55'])).slice(0, 30);
  if (
    !Array.isArray(raw.ownedTanks) ||
    raw.ownedTanks.length === 0 ||
    raw.ownedTanks.length > 30 ||
    raw.ownedTanks.length !== cleanOwned.length ||
    raw.ownedTanks.some((x) => typeof x !== 'string' || !/^[a-zA-Z0-9_-]{1,40}$/.test(x))
  ) {
    patch.ownedTanks = cleanOwned;
  }

  const rawSel = typeof raw.selectedTankId === 'string' ? raw.selectedTankId : '';
  if (!rawSel || !/^[a-zA-Z0-9_-]{1,40}$/.test(rawSel) || !cleanOwned.includes(rawSel)) {
    patch.selectedTankId = cleanOwned[0];
  }

  const rawStats = raw.stats && typeof raw.stats === 'object' && !Array.isArray(raw.stats)
    ? (raw.stats as Record<string, unknown>)
    : null;
  const statsKeys = rawStats ? Object.keys(rawStats) : [];
  const statsValid =
    rawStats !== null &&
    statsKeys.length === STAT_KEYS.length &&
    STAT_KEYS.every((k) => k in rawStats && isNonNegSafeInt(rawStats[k]));
  if (!statsValid) {
    patch.stats = {
      shots: Math.max(0, Math.floor(Number(rawStats?.shots) || 0)),
      hits: Math.max(0, Math.floor(Number(rawStats?.hits) || 0)),
      pens: Math.max(0, Math.floor(Number(rawStats?.pens) || 0)),
      kills: Math.max(0, Math.floor(Number(rawStats?.kills) || 0)),
      deaths: Math.max(0, Math.floor(Number(rawStats?.deaths) || 0)),
      damageDealt: Math.max(0, Math.floor(Number(rawStats?.damageDealt) || 0)),
      matches: Math.max(0, Math.floor(Number(rawStats?.matches) || 0)),
      wins: Math.max(0, Math.floor(Number(rawStats?.wins) || 0)),
    };
  }

  const rawSettings = raw.settings;
  if (
    !rawSettings ||
    typeof rawSettings !== 'object' ||
    Array.isArray(rawSettings) ||
    Object.keys(rawSettings as Record<string, unknown>).length > 60
  ) {
    patch.settings = getSerializableSettings();
  }

  return patch;
}

function normalizeProfileData(uid: string, raw: Record<string, unknown>): PlayerProfile {
  const role: AccountRole = normalizeRole(raw.role);
  const rawStats = (raw.stats || {}) as Record<string, unknown>;
  const rawOwned = Array.isArray(raw.ownedTanks)
    ? raw.ownedTanks.filter((x): x is string => typeof x === 'string')
    : [];
  const ownedTanks = rawOwned.length > 0 ? Array.from(new Set(rawOwned)).slice(0, 30) : ['t55'];
  const rawSelected = String(raw.selectedTankId || ownedTanks[0] || 't55');
  const selectedTankId = ownedTanks.includes(rawSelected) ? rawSelected : ownedTanks[0];
  return {
    uid: String(raw.uid || uid),
    nickname: String(raw.nickname || 'Player'),
    nicknameLower: String(raw.nicknameLower || String(raw.nickname || 'player').toLowerCase()),
    role,
    money: Math.max(0, Math.floor(Number(raw.money) || 0)),
    level: Math.max(1, Math.min(100, Math.floor(Number(raw.level) || 1))),
    xp: Math.max(0, Math.min(1_000_000_000, Math.floor(Number(raw.xp) || 0))),
    emailVerified: Boolean(raw.emailVerified),
    banned: Boolean(raw.banned),
    mutedPermanent: Boolean(raw.mutedPermanent),
    mutedUntilMs: parseOptionalMs(raw.mutedUntil),
    muteReason: typeof raw.muteReason === 'string' ? raw.muteReason : '',
    mutedBy: typeof raw.mutedBy === 'string' ? raw.mutedBy : '',
    selectedTankId,
    ownedTanks,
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
  if (nickLower === 'thetrueadmin' && user.uid !== OWNER_DEVELOPER_UID) {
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

async function ensureVerifiedJwtClaim(user: User, force = false): Promise<void> {
  if (!user.emailVerified) return;
  if (force) {
    await user.getIdToken(true);
    return;
  }
  const tokenRes = await user.getIdTokenResult();
  if (!tokenRes.claims.email_verified) {
    await user.getIdToken(true);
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

  const rawData = initialSnap.data() as Record<string, unknown>;
  let profile = normalizeProfileData(user.uid, rawData);

  // Sync Firebase Auth email verification status and heal any legacy schema drift
  if (user.emailVerified) {
    await ensureVerifiedJwtClaim(user);
  }

  if (user.emailVerified && !profile.emailVerified) {
    const verifyPayload = {
      emailVerified: true,
      updatedAt: serverTimestamp(),
    };
    try {
      await updateDoc(userRef, verifyPayload);
      profile = { ...profile, emailVerified: true };
    } catch (err) {
      if (isPermissionError(err)) {
        await ensureVerifiedJwtClaim(user, true);
        try {
          await updateDoc(userRef, verifyPayload);
          profile = { ...profile, emailVerified: true };
        } catch (retryErr) {
          // Handle race if another tab/callback already flipped emailVerified=true
          const recheckSnap = await getDoc(userRef).catch(() => null);
          if (recheckSnap?.exists() && recheckSnap.data()?.emailVerified === true) {
            profile = normalizeProfileData(user.uid, recheckSnap.data() as Record<string, unknown>);
          } else {
            if (isPermissionError(retryErr)) {
              handleFirestoreError(retryErr, OperationType.UPDATE, userPath);
            }
            throw retryErr;
          }
        }
      } else {
        throw err;
      }
    }
  }

  if (user.emailVerified && profile.emailVerified && !profile.banned) {
    const repairPatch = buildSchemaRepairPatch(rawData, user);
    delete repairPatch.emailVerified;
    if (Object.keys(repairPatch).length > 0) {
      const payload = {
        ...repairPatch,
        updatedAt: serverTimestamp(),
      };
      try {
        await updateDoc(userRef, payload);
      } catch (err) {
        if (isPermissionError(err)) {
          await ensureVerifiedJwtClaim(user, true);
          try {
            await updateDoc(userRef, payload);
          } catch (retryErr) {
            console.warn('Non-blocking profile schema repair skipped:', retryErr);
          }
        } else {
          console.warn('Non-blocking profile schema repair skipped:', err);
        }
      }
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
  void recordUserIpPrivate(user.uid).catch(() => undefined);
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
      if (!auth.currentUser || auth.currentUser.uid !== user.uid) return;
      console.warn('Profile snapshot listener error:', err);
    },
  );
}

export function initAccountStore(): void {
  if (initialized) return;
  initialized = true;
  initIpBanMonitor();

  onSettings(() => {
    if (hydratingFromCloud) return;
    if (
      currentStatus !== 'authenticated' ||
      !currentUser ||
      !currentProfile ||
      !currentProfile.emailVerified ||
      currentProfile.banned
    ) {
      return;
    }
    if (settingsSaveTimer) clearTimeout(settingsSaveTimer);
    const uid = currentUser.uid;
    settingsSaveTimer = setTimeout(() => {
      if (
        currentStatus !== 'authenticated' ||
        currentUser?.uid !== uid ||
        !currentProfile?.emailVerified ||
        currentProfile?.banned
      ) {
        return;
      }
      const userRef = doc(db, 'users', uid);
      const settingsPayload = {
        settings: getSerializableSettings(),
        updatedAt: serverTimestamp(),
      };
      void updateDoc(userRef, settingsPayload).catch(async (err) => {
        if (!isPermissionError(err)) return;
        const activeUser = currentUser;
        if (!activeUser || activeUser.uid !== uid) return;
        try {
          await ensureVerifiedJwtClaim(activeUser, true);
          await updateDoc(userRef, settingsPayload);
        } catch (retryErr) {
          if (isPermissionError(retryErr)) {
            console.warn('Cloud settings sync skipped:', retryErr);
          }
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
    void (async () => {
      try {
        if (!user.emailVerified) {
          await user.reload().catch(() => undefined);
        }
        const activeUser = auth.currentUser || user;
        if (activeUser.uid !== user.uid) return;
        if (activeUser.emailVerified) {
          await ensureVerifiedJwtClaim(activeUser, true).catch(() => undefined);
        }
        await syncUserDocument(activeUser, true);
      } catch (err) {
        console.error('Failed to load player profile:', err);
        currentStatus = 'unauthenticated';
        emit();
      }
    })();
  });

  if (typeof window !== 'undefined') {
    const maybeAutoCheckVerification = () => {
      if (currentStatus !== 'needs_verification' || autoVerifyInFlight || registrationInFlight) return;
      const user = auth.currentUser;
      if (!user) return;
      const now = Date.now();
      if (now - lastAutoVerifyCheckMs < 5000) return;
      lastAutoVerifyCheckMs = now;
      autoVerifyInFlight = true;
      void (async () => {
        try {
          await user.reload();
          if (!user.emailVerified) return;
          if (auth.currentUser?.uid !== user.uid || currentStatus !== 'needs_verification') return;
          await ensureVerifiedJwtClaim(user, true);
          await syncUserDocument(user, true);
        } catch {
          // Transient network error; user can retry manually
        } finally {
          autoVerifyInFlight = false;
        }
      })();
    };
    window.addEventListener('focus', maybeAutoCheckVerification);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        maybeAutoCheckVerification();
      }
    });
  }
}

export async function loginWithIdentifier(identifierRaw: string, password: string): Promise<void> {
  const ipBan = getIpBanSnapshot().ready ? getIpBanSnapshot() : await refreshCurrentIpBan();
  if (ipBan.active) {
    throw new Error(t('ipBanBlockedMsg', { reason: ipBan.reason || '-' }));
  }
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
  const ipBan = getIpBanSnapshot().ready ? getIpBanSnapshot() : await refreshCurrentIpBan();
  if (ipBan.active) {
    throw new Error(t('ipBanBlockedMsg', { reason: ipBan.reason || '-' }));
  }
  const check = validateRegistrationInput(input);
  if (!check.ok) throw new Error(check.error);

  const nickname = input.nickname.trim();
  const email = input.email.trim();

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
  const ipBan = getIpBanSnapshot().ready ? getIpBanSnapshot() : await refreshCurrentIpBan();
  if (ipBan.active) {
    throw new Error(t('ipBanBlockedMsg', { reason: ipBan.reason || '-' }));
  }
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
  if (
    currentStatus !== 'authenticated' ||
    !currentUser ||
    !currentProfile ||
    !currentProfile.emailVerified ||
    currentProfile.banned
  ) {
    return;
  }
  if (!(tankId in TANK_CATALOG)) return;

  const updates: Record<string, unknown> = {
    selectedTankId: tankId,
    updatedAt: serverTimestamp(),
  };
  if (!currentProfile.ownedTanks.includes(tankId)) {
    if (getTankSpec(tankId).priceSilver <= 0 && currentProfile.ownedTanks.length < 30) {
      updates.ownedTanks = Array.from(new Set([...currentProfile.ownedTanks, tankId]));
    } else {
      return;
    }
  }

  const path = `users/${currentUser.uid}`;
  const userRef = doc(db, 'users', currentUser.uid);
  try {
    await ensureVerifiedJwtClaim(currentUser);
    await updateDoc(userRef, updates);
  } catch (err) {
    if (isPermissionError(err)) {
      try {
        await ensureVerifiedJwtClaim(currentUser, true);
        const snap = await getDoc(userRef);
        const repairPatch = snap.exists()
          ? buildSchemaRepairPatch(snap.data() as Record<string, unknown>, currentUser)
          : {};
        if (!currentUser.emailVerified) {
          delete repairPatch.emailVerified;
        }
        await updateDoc(userRef, {
          ...repairPatch,
          ...updates,
        });
      } catch (retryErr) {
        if (isPermissionError(retryErr)) {
          console.warn(`Selected tank cloud sync skipped at ${path}:`, retryErr);
        }
      }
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

  const rawData = snap.data() as Record<string, unknown>;
  const fresh = normalizeProfileData(currentUser.uid, rawData);
  if (fresh.ownedTanks.includes(tankId)) {
    throw new Error(t('storeErrAlreadyOwned'));
  }
  if (fresh.ownedTanks.length >= 30) {
    throw new Error(t('storeErrAdminLimit'));
  }
  if (fresh.money < spec.priceSilver) {
    throw new Error(t('storeErrNoSilver'));
  }

  await ensureVerifiedJwtClaim(currentUser);
  const repairPatch = buildSchemaRepairPatch(rawData, currentUser);
  if (!currentUser.emailVerified) {
    delete repairPatch.emailVerified;
  }
  const nextMoney = Math.max(0, Math.floor(fresh.money - spec.priceSilver));
  const nextOwned = Array.from(new Set([...fresh.ownedTanks, tankId])).slice(0, 30);
  const updatePayload = {
    ...repairPatch,
    money: nextMoney,
    ownedTanks: nextOwned,
    selectedTankId: tankId,
    updatedAt: serverTimestamp(),
  };

  try {
    await updateDoc(userRef, updatePayload);
  } catch (err) {
    if (isPermissionError(err)) {
      await ensureVerifiedJwtClaim(currentUser, true);
      try {
        await updateDoc(userRef, updatePayload);
      } catch (retryErr) {
        if (isPermissionError(retryErr)) {
          handleFirestoreError(retryErr, OperationType.UPDATE, userPath);
        }
        throw new Error(mapFirebaseErrorMessage(retryErr));
      }
    } else {
      throw new Error(mapFirebaseErrorMessage(err));
    }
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
    const rawData = snap.data() as Record<string, unknown>;
    const fresh = normalizeProfileData(uid, rawData);
    const repairPatch = buildSchemaRepairPatch(rawData, currentUser);
    delete repairPatch.emailVerified;

    const nextMoney = Math.max(0, Math.floor(fresh.money + reward.silverEarned));
    const nextXp = Math.min(1_000_000_000, Math.max(0, Math.floor(fresh.xp + reward.xpEarned)));
    const nextLevel = Math.min(100, Math.max(1, Math.max(fresh.level, computeLevelFromXp(nextXp))));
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
      ...repairPatch,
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
    if (!payload.abandoned) {
      void recordMatchProgressForContests(uid, {
        kills: reward.cappedKills,
        won: Boolean(payload.won),
        damage: damageDelta,
      });
    }
  } catch (err) {
    if (isPermissionError(err)) {
      console.warn(`Cloud match sync skipped at ${userPath}:`, err);
      return;
    }
    console.warn('Cloud match sync failed:', err);
  }
}

export const TUTORIAL_REWARD_SILVER = 250;

export async function claimTutorialRewardSilver(
  depth: TutorialDepth,
  rewardAmount = TUTORIAL_REWARD_SILVER,
): Promise<{ granted: boolean; silverAwarded: number; newBalance: number }> {
  const safeReward = Math.max(0, Math.min(5000, Math.floor(rewardAmount)));
  const alreadyClaimed = Boolean(settings.tutorial?.rewardClaimed);

  setTutorialSettings({
    completed: true,
    skipped: false,
    depth,
    lastCompletedDepth: depth,
    rewardClaimed: true,
  });

  if (alreadyClaimed || safeReward <= 0) {
    return {
      granted: false,
      silverAwarded: 0,
      newBalance: addSilver(0),
    };
  }

  let newBalance = addSilver(safeReward);

  if (
    currentStatus === 'authenticated' &&
    currentUser &&
    currentProfile &&
    currentProfile.emailVerified &&
    !currentProfile.banned
  ) {
    const uid = currentUser.uid;
    const userRef = doc(db, 'users', uid);
    try {
      await ensureVerifiedJwtClaim(currentUser);
      const snap = await getDoc(userRef);
      if (snap.exists()) {
        const rawData = snap.data() as Record<string, unknown>;
        const fresh = normalizeProfileData(uid, rawData);
        const cloudSettings = fresh.settings as { tutorial?: { rewardClaimed?: boolean } } | undefined;
        if (cloudSettings?.tutorial?.rewardClaimed) {
          return {
            granted: false,
            silverAwarded: 0,
            newBalance: fresh.money,
          };
        }
        const repairPatch = buildSchemaRepairPatch(rawData, currentUser);
        delete repairPatch.emailVerified;
        const nextMoney = Math.max(0, Math.floor(fresh.money + safeReward));
        const payload = {
          ...repairPatch,
          money: nextMoney,
          settings: getSerializableSettings(),
          updatedAt: serverTimestamp(),
        };
        try {
          await updateDoc(userRef, payload);
        } catch (err) {
          if (isPermissionError(err)) {
            await ensureVerifiedJwtClaim(currentUser, true);
            await updateDoc(userRef, payload);
          } else {
            throw err;
          }
        }
        newBalance = nextMoney;
        currentProfile = {
          ...fresh,
          money: nextMoney,
          settings: getSerializableSettings(),
        };
        hydrateEconomyFromAccount(nextMoney, currentProfile.ownedTanks);
        emit();
      }
    } catch (err) {
      console.warn('Tutorial reward cloud sync skipped:', err);
    }
  }

  return {
    granted: true,
    silverAwarded: safeReward,
    newBalance,
  };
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
    const role = normalizeRole(rec.role);
    if (role === 'player') continue;
    dedup.set(uid, {
      uid,
      nickname,
      role,
      assignedBy: String(rec.assignedBy || 'system'),
      assignedAtMs: Math.max(0, Math.floor(Number(rec.assignedAtMs) || 0)),
    });
  }
  return Array.from(dedup.values()).sort((a, b) => {
    const rankDiff = getRoleRank(b.role) - getRoleRank(a.role);
    if (rankDiff !== 0) return rankDiff;
    return a.nickname.localeCompare(b.nickname, getLanguage());
  });
}

export async function claimInitialOwner(): Promise<{ role: AccountRole; nickname: string }> {
  const user = auth.currentUser;
  if (!user || !currentProfile) {
    throw new Error(t('storeErrLoginReq'));
  }
  if (user.uid !== OWNER_DEVELOPER_UID) {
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
  if (!isStaffRole(currentProfile.role)) {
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
          role: currentProfile.role,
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

export async function fetchAllPlayers(maxCount = 100): Promise<AdminTargetSummary[]> {
  if (currentStatus !== 'authenticated' || !currentProfile) {
    throw new Error(t('storeErrAuthReq'));
  }
  if (!canViewAllPlayers(currentProfile.role)) {
    throw new Error(t('storeErrNoAdminRead'));
  }

  const safeLimit = Math.max(1, Math.min(200, Math.floor(maxCount) || 100));
  try {
    const snap = await getDocs(query(collection(db, 'users'), limit(safeLimit)));
    const items: AdminTargetSummary[] = snap.docs.map((d) => {
      const normalized = normalizeProfileData(d.id, d.data() as Record<string, unknown>);
      return {
        uid: normalized.uid,
        nickname: normalized.nickname,
        role: normalized.role,
        money: normalized.money,
        level: normalized.level,
        banned: normalized.banned,
        mutedPermanent: normalized.mutedPermanent,
        mutedUntilMs: normalized.mutedUntilMs,
        muteReason: normalized.muteReason,
        emailVerified: normalized.emailVerified,
        ownedTanks: normalized.ownedTanks,
        stats: normalized.stats,
      };
    });
    items.sort((a, b) => {
      const rankDiff = getRoleRank(b.role) - getRoleRank(a.role);
      if (rankDiff !== 0) return rankDiff;
      return a.nickname.localeCompare(b.nickname);
    });
    return items;
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.LIST, 'users');
    }
    throw new Error(mapFirebaseErrorMessage(err));
  }
}

export async function setUserRoleByNickname(params: {
  targetNickname: string;
  newRole: AccountRole;
  reason?: string;
}): Promise<{ nickname: string; role: AccountRole }> {
  if (currentStatus !== 'authenticated' || !currentUser || !currentProfile) {
    throw new Error(t('storeErrAuthReq'));
  }
  const actorUser = currentUser;
  const actorProfile = currentProfile;

  const nickCheck = validateNickname(params.targetNickname);
  if (!nickCheck.ok) throw new Error(nickCheck.error);
  const nickLower = normalizeNickname(params.targetNickname);
  const reason = (params.reason || '').trim().slice(0, 300) || `Role -> ${params.newRole}`;
  if (reason.length < 3) {
    throw new Error(t('modErrReasonMin3'));
  }

  await ensureVerifiedJwtClaim(actorUser);

  const nickSnap = await getDoc(doc(db, 'nicknames', nickLower));
  if (!nickSnap.exists()) {
    throw new Error(t('storeErrPlayerNotFoundNick', { nick: params.targetNickname.trim() }));
  }
  const targetUid = String(nickSnap.data()?.uid || '').trim();
  if (!targetUid || !/^[a-zA-Z0-9_-]{1,128}$/.test(targetUid)) {
    throw new Error(t('storeErrBadPlayerRec'));
  }
  if (targetUid === actorUser.uid) {
    throw new Error(t('storeErrOwnerSelfRole'));
  }

  const targetUserRef = doc(db, 'users', targetUid);
  const targetAdminRef = doc(db, 'admins', targetUid);
  const rosterRef = doc(db, 'system', 'adminRoster');

  const [targetUserSnap, rosterSnap, targetAdminSnap] = await Promise.all([
    getDoc(targetUserRef),
    getDoc(rosterRef),
    params.newRole === 'player' ? getDoc(targetAdminRef) : Promise.resolve(null),
  ]);
  if (!targetUserSnap.exists()) {
    throw new Error(t('storeErrProfileMissing'));
  }
  const targetProfile = normalizeProfileData(targetUid, targetUserSnap.data() as Record<string, unknown>);
  const isSuperAdminActor =
    actorUser.emailVerified && actorUser.uid === OWNER_DEVELOPER_UID;
  const effectiveActorRole: AccountRole = isSuperAdminActor ? 'owner' : actorProfile.role;
  if (!canAssignRole(effectiveActorRole, targetProfile.role, params.newRole, false)) {
    throw new Error(t('modErrRoleAssignDenied'));
  }

  const safeTargetNick = validateNickname(targetProfile.nickname).ok
    ? targetProfile.nickname.trim()
    : params.targetNickname.trim();
  const safeActorNick = validateNickname(actorProfile.nickname).ok
    ? actorProfile.nickname.trim()
    : 'Admin';

  const existingEntries = rosterSnap.exists() ? normalizeRosterEntries(rosterSnap.data().entries) : [];
  if (params.newRole !== 'player' && existingEntries.length >= 50 && !existingEntries.some((e) => e.uid === targetUid)) {
    throw new Error(t('storeErrAdminLimit'));
  }

  const nextEntries =
    params.newRole === 'player'
      ? existingEntries.filter((e) => e.uid !== targetUid)
      : normalizeRosterEntries([
          ...existingEntries.filter((e) => e.uid !== targetUid),
          {
            uid: targetUid,
            nickname: safeTargetNick,
            role: params.newRole,
            assignedBy: safeActorNick,
            assignedAtMs: Date.now(),
          },
        ]);

  if (nextEntries.length === 0) {
    nextEntries.push({
      uid: actorProfile.uid,
      nickname: safeActorNick,
      role: effectiveActorRole,
      assignedBy: 'system-bootstrap',
      assignedAtMs: Date.now(),
    });
  }

  const commitWithJwtRetry = async (
    buildAndCommit: () => Promise<void>,
    opType: OperationType,
    errPath: string,
  ): Promise<void> => {
    try {
      await buildAndCommit();
    } catch (err) {
      if (isPermissionError(err)) {
        await ensureVerifiedJwtClaim(actorUser, true);
        try {
          await buildAndCommit();
          return;
        } catch (retryErr) {
          if (isPermissionError(retryErr)) {
            handleFirestoreError(retryErr, opType, errPath);
          }
          throw new Error(mapFirebaseErrorMessage(retryErr));
        }
      }
      throw new Error(mapFirebaseErrorMessage(err));
    }
  };

  await commitWithJwtRetry(
    async () => {
      const coreBatch = writeBatch(db);
      coreBatch.update(targetUserRef, {
        role: params.newRole,
        updatedAt: serverTimestamp(),
      });
      if (params.newRole === 'player') {
        if (targetAdminSnap?.exists()) {
          coreBatch.delete(targetAdminRef);
        }
      } else {
        coreBatch.set(targetAdminRef, {
          uid: targetUid,
          nickname: safeTargetNick,
          role: params.newRole,
          assignedBy: safeActorNick,
          assignedAt: serverTimestamp(),
        });
      }
      await coreBatch.commit();
    },
    OperationType.WRITE,
    `admins/${targetUid}`,
  );

  await commitWithJwtRetry(
    async () => {
      const rosterBatch = writeBatch(db);
      if (rosterSnap.exists()) {
        rosterBatch.update(rosterRef, { entries: nextEntries, updatedAt: serverTimestamp() });
      } else {
        rosterBatch.set(rosterRef, { entries: nextEntries, updatedAt: serverTimestamp() });
      }
      await rosterBatch.commit();
    },
    OperationType.WRITE,
    'system/adminRoster',
  );

  const logRef = doc(collection(db, 'auditLogs'));
  await commitWithJwtRetry(
    async () => {
      const logBatch = writeBatch(db);
      logBatch.set(logRef, {
        id: logRef.id,
        actorUid: actorUser.uid,
        actorNick: safeActorNick,
        actorRole: effectiveActorRole,
        targetUid,
        targetNick: safeTargetNick,
        targetRole: targetProfile.role,
        action: 'set_role',
        reasonCategory: 'role_management',
        reason,
        details: `${targetProfile.role} -> ${params.newRole}`,
        createdAt: serverTimestamp(),
      });
      await logBatch.commit();
    },
    OperationType.CREATE,
    `auditLogs/${logRef.id}`,
  );

  return { nickname: safeTargetNick, role: params.newRole };
}

export async function promoteAdminByNickname(nicknameRaw: string): Promise<{ nickname: string }> {
  const res = await setUserRoleByNickname({ targetNickname: nicknameRaw, newRole: 'admin', reason: 'Назначение админа' });
  return { nickname: res.nickname };
}

export async function demoteAdminByNickname(nicknameRaw: string): Promise<{ nickname: string }> {
  const res = await setUserRoleByNickname({ targetNickname: nicknameRaw, newRole: 'player', reason: 'Снятие с должности' });
  return { nickname: res.nickname };
}

export async function runAdminCommand(payload: {
  action: 'lookup_player' | 'grant_silver' | 'set_level' | 'grant_tank' | 'reset_stats' | 'set_ban' | 'set_mute';
  targetNickname: string;
  amount?: number;
  level?: number;
  tankId?: string;
  banned?: boolean;
  muteDuration?: MuteDurationId;
  reason?: string;
  reasonCategory?: DeputyReasonCategory;
}): Promise<AdminTargetSummary> {
  if (currentStatus !== 'authenticated' || !currentUser || !currentProfile) {
    throw new Error(t('storeErrAuthReq'));
  }
  if (getRoleRank(currentProfile.role) < 5) {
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

  const rawTargetData = targetSnap.data() as Record<string, unknown>;
  const target = normalizeProfileData(targetUid, rawTargetData);
  const isSelf = targetUid === currentUser.uid;

  if (payload.action === 'lookup_player') {
    let netInfo: Awaited<ReturnType<typeof fetchPlayerPrivateNetwork>> = null;
    if (getRoleRank(currentProfile.role) >= 8) {
      if (isSelf) {
        await recordUserIpPrivate(currentUser.uid).catch(() => undefined);
      }
      netInfo = await fetchPlayerPrivateNetwork(target.uid);
    }
    return {
      uid: target.uid,
      nickname: target.nickname,
      role: target.role,
      money: target.money,
      level: target.level,
      banned: target.banned,
      mutedPermanent: target.mutedPermanent,
      mutedUntilMs: target.mutedUntilMs,
      muteReason: target.muteReason,
      emailVerified: target.emailVerified,
      ownedTanks: target.ownedTanks,
      stats: target.stats,
      lastIp: netInfo?.lastIp,
      maskedIp: netInfo?.maskedIp,
      ipUpdatedAtMs: netInfo?.updatedAtMs,
    };
  }

  const reason = (payload.reason || '').trim().slice(0, 300);
  if (reason.length < 3) {
    throw new Error(t('modErrReasonRequired'));
  }

  const updates: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  let nextMoney = target.money;
  let nextLevel = target.level;
  let nextOwnedTanks = [...target.ownedTanks];
  let nextStats = { ...target.stats };
  let nextBanned = target.banned;
  let nextMutedPermanent = target.mutedPermanent;
  let nextMutedUntilMs = target.mutedUntilMs;
  let nextMuteReason = target.muteReason;
  let actionDetails = '';

  if (payload.action === 'set_mute') {
    if (isSelf) throw new Error(t('modErrSelfMute'));
    if (!canMuteTarget(currentProfile.role, target.role, false)) {
      throw new Error(t('modErrMuteScopeDenied'));
    }
    const durId = payload.muteDuration || '1h';
    const durSpec = MUTE_DURATIONS.find((d) => d.id === durId) || MUTE_DURATIONS[1];
    if (durSpec.id === 'unmute') {
      nextMutedPermanent = false;
      nextMutedUntilMs = 0;
      nextMuteReason = reason;
      updates.mutedPermanent = false;
      updates.mutedUntil = null;
      updates.muteReason = reason;
      updates.mutedBy = currentUser.uid;
      actionDetails = 'unmute';
    } else if (durSpec.id === 'perm') {
      nextMutedPermanent = true;
      nextMutedUntilMs = 0;
      nextMuteReason = reason;
      updates.mutedPermanent = true;
      updates.mutedUntil = null;
      updates.muteReason = reason;
      updates.mutedBy = currentUser.uid;
      actionDetails = 'perm';
    } else {
      const untilMs = Date.now() + durSpec.minutes * 60_000;
      nextMutedPermanent = false;
      nextMutedUntilMs = untilMs;
      nextMuteReason = reason;
      updates.mutedPermanent = false;
      updates.mutedUntil = Timestamp.fromMillis(untilMs);
      updates.muteReason = reason;
      updates.mutedBy = currentUser.uid;
      actionDetails = durSpec.id;
    }
  } else if (payload.action === 'set_ban') {
    if (isSelf) throw new Error(t('storeErrSelfBan'));
    if (!canBanTarget(currentProfile.role, target.role, false)) {
      throw new Error(t('modErrBanScopeDenied'));
    }
    nextBanned = Boolean(payload.banned);
    updates.banned = nextBanned;
    actionDetails = nextBanned ? 'ban' : 'unban';
  } else {
    const econPerm = canGrantEconomyTo(currentProfile.role, target.role, isSelf, payload.action);
    if (!econPerm.ok) {
      throw new Error(t('modErrEconomyScopeDenied'));
    }
    if (econPerm.requiresPlayerReasonCategory) {
      if (!payload.reasonCategory || !DEPUTY_PLAYER_REASON_CATEGORIES.includes(payload.reasonCategory)) {
        throw new Error(t('modErrDeputyReasonCategory'));
      }
      if (reason.length < 5) {
        throw new Error(t('modErrReasonMin5'));
      }
    }

    const canRepairEconFields = getRoleRank(currentProfile.role) >= 11 || target.role === 'tester';
    if (canRepairEconFields) {
      const repair = buildSchemaRepairPatch(rawTargetData, null);
      for (const key of ['money', 'level', 'xp', 'ownedTanks', 'selectedTankId', 'stats'] as const) {
        if (key in repair) {
          updates[key] = repair[key];
        }
      }
    }

    if (payload.action === 'grant_silver') {
      const amount = Math.floor(Number(payload.amount));
      if (!Number.isFinite(amount) || amount === 0) {
        throw new Error(t('storeErrNonZeroSilver'));
      }
      nextMoney = Math.max(0, Math.min(Number.MAX_SAFE_INTEGER, Math.floor(target.money + amount)));
      updates.money = nextMoney;
      actionDetails = `${amount >= 0 ? '+' : ''}${amount}`;
    } else if (payload.action === 'set_level') {
      const level = Math.floor(Number(payload.level));
      if (!Number.isFinite(level) || level < 1 || level > 100) {
        throw new Error(t('storeErrLevelRange'));
      }
      nextLevel = level;
      updates.level = nextLevel;
      actionDetails = `lvl=${nextLevel}`;
    } else if (payload.action === 'grant_tank') {
      const tankId = String(payload.tankId || '').trim();
      if (tankId === '__all_artillery__') {
        const artyList = getVehiclesByCategory('artillery');
        for (const arty of artyList) {
          if (!nextOwnedTanks.includes(arty.id)) {
            if (nextOwnedTanks.length >= 30) {
              throw new Error(t('storeErrAdminLimit'));
            }
            nextOwnedTanks.push(arty.id);
          }
        }
        actionDetails = 'all_artillery';
      } else {
        if (!(tankId in TANK_CATALOG)) {
          throw new Error(t('storeErrUnknownTankId'));
        }
        if (!nextOwnedTanks.includes(tankId)) {
          if (nextOwnedTanks.length >= 30) {
            throw new Error(t('storeErrAdminLimit'));
          }
          nextOwnedTanks.push(tankId);
        }
        actionDetails = tankId;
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
      actionDetails = 'reset_stats';
    }
  }

  const logRef = doc(collection(db, 'auditLogs'));
  const batch = writeBatch(db);
  batch.update(targetRef, updates);
  batch.set(logRef, {
    id: logRef.id,
    actorUid: currentUser.uid,
    actorNick: currentProfile.nickname,
    actorRole: currentProfile.role,
    targetUid: target.uid,
    targetNick: target.nickname,
    targetRole: target.role,
    action: payload.action,
    reasonCategory: payload.reasonCategory || (payload.action === 'set_mute' || payload.action === 'set_ban' ? 'moderation' : 'admin_action'),
    reason,
    details: actionDetails,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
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
    mutedPermanent: nextMutedPermanent,
    mutedUntilMs: nextMutedUntilMs,
    muteReason: nextMuteReason,
    emailVerified: target.emailVerified,
    ownedTanks: nextOwnedTanks,
    stats: nextStats,
  };
}

export async function deletePlayerAccountCompletely(params: {
  targetUid: string;
  targetRole: AccountRole;
  reason: string;
}): Promise<{
  deletedUid: string;
  deletedNickname: string;
  firestoreDeleted: boolean;
  authDeleted: boolean;
}> {
  if (currentStatus !== 'authenticated' || !currentUser || !currentProfile) {
    throw new Error(t('storeErrAuthReq'));
  }
  if (!canDeleteAccount(currentProfile.role, currentUser.uid, params.targetRole, params.targetUid, OWNER_DEVELOPER_UID)) {
    throw new Error(t('modErrDeleteOwnerOnly'));
  }
  const reason = params.reason.trim().slice(0, 300);
  if (reason.length < 3) {
    throw new Error(t('modErrReasonRequired'));
  }

  const actorUser = currentUser;
  const actorProfile = currentProfile;
  await ensureVerifiedJwtClaim(actorUser);

  const targetRef = doc(db, 'users', params.targetUid);
  let targetSnap;
  try {
    targetSnap = await getDoc(targetRef);
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.GET, `users/${params.targetUid}`);
    }
    throw new Error(mapFirebaseErrorMessage(err));
  }

  const targetData = targetSnap.exists() ? (targetSnap.data() as Record<string, unknown>) : {};
  const targetRole = normalizeRole(targetData.role ?? params.targetRole);
  if (targetRole === 'owner') {
    throw new Error(t('modErrDeleteOwnerOnly'));
  }
  const targetNick =
    typeof targetData.nickname === 'string' && targetData.nickname.trim()
      ? targetData.nickname.trim()
      : params.targetUid;
  const targetNickLower =
    typeof targetData.nicknameLower === 'string' && targetData.nicknameLower.trim()
      ? targetData.nicknameLower.trim().toLowerCase()
      : targetNick.toLowerCase();

  try {
    // 1. Delete subcollection documents (matchHistory, seenAnnouncements, private/network)
    const [histSnap, seenSnap] = await Promise.all([
      getDocs(collection(db, 'users', params.targetUid, 'matchHistory')),
      getDocs(collection(db, 'users', params.targetUid, 'seenAnnouncements')),
    ]);
    const subRefs = [
      ...histSnap.docs.map((d) => d.ref),
      ...seenSnap.docs.map((d) => d.ref),
      doc(db, 'users', params.targetUid, 'private', 'network'),
    ];
    for (let i = 0; i < subRefs.length; i += 400) {
      const chunkBatch = writeBatch(db);
      for (const ref of subRefs.slice(i, i + 400)) {
        chunkBatch.delete(ref);
      }
      await chunkBatch.commit();
    }

    // 2. Release nickname reservation if it belongs to targetUid
    if (targetNickLower && targetNickLower.length <= 40 && !targetNickLower.includes('/')) {
      const nickRef = doc(db, 'nicknames', targetNickLower);
      const nickSnap = await getDoc(nickRef);
      if (nickSnap.exists() && nickSnap.data()?.uid === params.targetUid) {
        await deleteDoc(nickRef);
      }
    }

    // 3. Remove from system/adminRoster if listed
    const rosterRef = doc(db, 'system', 'adminRoster');
    const rosterSnap = await getDoc(rosterRef);
    if (rosterSnap.exists()) {
      const rawEntries = rosterSnap.data()?.entries;
      if (Array.isArray(rawEntries)) {
        const filtered = rawEntries.filter(
          (entry) => entry && typeof entry === 'object' && (entry as { uid?: string }).uid !== params.targetUid,
        );
        if (filtered.length !== rawEntries.length) {
          await updateDoc(rosterRef, { entries: filtered, updatedAt: serverTimestamp() });
        }
      }
    }

    // 4. Delete main user doc, auxiliary docs, and record audit log atomically
    const logRef = doc(collection(db, 'auditLogs'));
    const finalBatch = writeBatch(db);
    if (targetSnap.exists()) {
      finalBatch.delete(targetRef);
    }
    finalBatch.delete(doc(db, 'admins', params.targetUid));
    finalBatch.delete(doc(db, 'presence', params.targetUid));
    finalBatch.delete(doc(db, 'matchmaking', params.targetUid));
    finalBatch.set(logRef, {
      id: logRef.id,
      actorUid: actorUser.uid,
      actorNick: actorProfile.nickname,
      actorRole: 'owner',
      targetUid: params.targetUid,
      targetNick,
      targetRole,
      action: 'delete_account',
      reasonCategory: 'moderation',
      reason,
      details: 'firestore_deleted',
      createdAt: serverTimestamp(),
    });
    await finalBatch.commit();
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.DELETE, `users/${params.targetUid}`);
    }
    throw new Error(mapFirebaseErrorMessage(err));
  }

  removeSavedAccount(params.targetUid);
  return {
    deletedUid: params.targetUid,
    deletedNickname: targetNick,
    firestoreDeleted: true,
    authDeleted: false,
  };
}
