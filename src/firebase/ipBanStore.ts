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
  Timestamp,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import {
  auth,
  db,
  handleFirestoreError,
  OperationType,
} from './client';
import {
  canManageIpBan,
  computeIpBanExpiresAtMs,
  isIpBanActive,
  isPrivateOrLoopbackIp,
  isValidSha256Hex,
  maskIpAddress,
  normalizeIpAddress,
  sha256Hex,
  type IpBanDurationId,
} from './ipBanUtils';
import { getRoleRank, normalizeRole, type AccountRole } from './roles';
import { t } from '../game/i18n';

export interface ClientIpInfo {
  ip: string;
  ipHash: string;
  maskedIp: string;
  fetchedAtMs: number;
}

export interface CurrentIpBanSnapshot {
  ready: boolean;
  checking: boolean;
  active: boolean;
  ipHash: string;
  maskedIp: string;
  reason: string;
  permanent: boolean;
  expiresAtMs: number | null;
}

export interface PlayerPrivateNetworkSummary {
  uid: string;
  lastIp: string;
  maskedIp: string;
  ipHash: string;
  updatedAtMs: number;
}

export interface IpBanAdminEntry {
  ipHash: string;
  ip: string;
  maskedIp: string;
  targetUid?: string;
  targetNick?: string;
  targetRole?: AccountRole;
  active: boolean;
  permanent: boolean;
  expiresAtMs: number | null;
  reason: string;
  bannedByUid: string;
  bannedByNick: string;
  createdAtMs: number;
  updatedAtMs: number;
}

type IpBanListener = (snapshot: CurrentIpBanSnapshot) => void;

const ipBanListeners = new Set<IpBanListener>();

let cachedClientIp: ClientIpInfo | null = null;
let ipFetchInFlight: Promise<ClientIpInfo | null> | null = null;
let banUnsub: Unsubscribe | null = null;
let expiryTimer: ReturnType<typeof setTimeout> | null = null;
let monitorInitialized = false;
let lastRecordedNetworkKey = '';
let lastBanDocData: {
  ipHash: string;
  active: boolean;
  permanent: boolean;
  expiresAtMs: number | null;
  reason: string;
  maskedIp: string;
} | null = null;

let currentSnapshot: CurrentIpBanSnapshot = {
  ready: false,
  checking: false,
  active: false,
  ipHash: '',
  maskedIp: '',
  reason: '',
  permanent: false,
  expiresAtMs: null,
};

function isPermissionError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('permission-denied') || msg.includes('Missing or insufficient permissions');
}

function parseTimestampMs(raw: unknown): number {
  if (raw instanceof Timestamp) return raw.toMillis();
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (raw && typeof raw === 'object' && 'toMillis' in raw && typeof (raw as { toMillis: unknown }).toMillis === 'function') {
    return (raw as { toMillis: () => number }).toMillis();
  }
  return 0;
}

function emitIpBan(): void {
  const snap = getIpBanSnapshot();
  ipBanListeners.forEach((cb) => cb(snap));
}

function clearExpiryTimer(): void {
  if (expiryTimer) {
    clearTimeout(expiryTimer);
    expiryTimer = null;
  }
}

function applyRawBanData(
  ipHash: string,
  maskedIp: string,
  raw: Record<string, unknown> | null,
): void {
  clearExpiryTimer();
  if (!raw) {
    lastBanDocData = null;
    currentSnapshot = {
      ready: true,
      checking: false,
      active: false,
      ipHash,
      maskedIp,
      reason: '',
      permanent: false,
      expiresAtMs: null,
    };
    emitIpBan();
    return;
  }

  const activeFlag = Boolean(raw.active);
  const permanent = Boolean(raw.permanent);
  const expiresAtMs =
    typeof raw.expiresAtMs === 'number' && Number.isFinite(raw.expiresAtMs)
      ? Math.floor(raw.expiresAtMs)
      : null;
  const reason = typeof raw.reason === 'string' ? raw.reason : '';

  lastBanDocData = {
    ipHash,
    active: activeFlag,
    permanent,
    expiresAtMs,
    reason,
    maskedIp,
  };

  const now = Date.now();
  const effectiveActive = isIpBanActive(
    { active: activeFlag, permanent, expiresAtMs },
    now,
  );

  currentSnapshot = {
    ready: true,
    checking: false,
    active: effectiveActive,
    ipHash,
    maskedIp,
    reason: effectiveActive ? reason : '',
    permanent: effectiveActive && permanent,
    expiresAtMs: effectiveActive ? expiresAtMs : null,
  };

  if (effectiveActive && !permanent && expiresAtMs && expiresAtMs > now) {
    const delay = Math.min(2_147_000_000, expiresAtMs - now + 250);
    expiryTimer = setTimeout(() => {
      if (lastBanDocData && lastBanDocData.ipHash === ipHash) {
        applyRawBanData(ipHash, maskedIp, {
          active: lastBanDocData.active,
          permanent: lastBanDocData.permanent,
          expiresAtMs: lastBanDocData.expiresAtMs,
          reason: lastBanDocData.reason,
        });
      }
    }, delay);
  }

  emitIpBan();
}

export function getIpBanSnapshot(): CurrentIpBanSnapshot {
  return { ...currentSnapshot };
}

export function getCachedClientIpInfo(): ClientIpInfo | null {
  return cachedClientIp ? { ...cachedClientIp } : null;
}

export function subscribeCurrentIpBan(cb: IpBanListener): () => void {
  ipBanListeners.add(cb);
  cb(getIpBanSnapshot());
  return () => {
    ipBanListeners.delete(cb);
  };
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 2500): Promise<Record<string, unknown> | null> {
  const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      method: 'GET',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: ctrl?.signal,
    });
    if (!res.ok) return null;
    const ctype = res.headers.get('content-type') || '';
    if (ctype && !ctype.toLowerCase().includes('json')) {
      return null;
    }
    const parsed = await res.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function fetchPublicIpFallback(): Promise<string> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return '';
  }
  if (
    typeof window !== 'undefined' &&
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')
  ) {
    return '';
  }
  const body = await fetchJsonWithTimeout('https://api.ipify.org?format=json', 2400);
  const candidate = normalizeIpAddress(body?.ip);
  if (candidate && !isPrivateOrLoopbackIp(candidate)) {
    return candidate;
  }
  return '';
}

export async function fetchClientIpInfo(force = false): Promise<ClientIpInfo | null> {
  if (typeof window === 'undefined') return null;
  if (!force && cachedClientIp && Date.now() - cachedClientIp.fetchedAtMs < 60_000) {
    return cachedClientIp;
  }
  if (!force && ipFetchInFlight) {
    return ipFetchInFlight;
  }

  ipFetchInFlight = (async () => {
    try {
      let serverIp = '';
      let serverHash = '';
      let serverMasked = '';

      const isStaticGithubPages =
        typeof window !== 'undefined' && window.location.hostname.endsWith('.github.io');
      const serverBody = isStaticGithubPages ? null : await fetchJsonWithTimeout('/api/client-ip', 4000);
      if (serverBody) {
        serverIp = normalizeIpAddress(serverBody.ip);
        if (isValidSha256Hex(serverBody.ipHash)) serverHash = serverBody.ipHash;
        if (typeof serverBody.maskedIp === 'string' && serverBody.maskedIp.trim().length > 0) {
          serverMasked = serverBody.maskedIp.trim();
        }
      }

      let resolvedIp = serverIp;
      // Only query external fallback when /api/client-ip is unavailable (e.g. static hosting).
      if (!resolvedIp) {
        const publicIp = await fetchPublicIpFallback();
        if (publicIp) {
          resolvedIp = publicIp;
          serverHash = '';
          serverMasked = '';
        }
      }

      if (!resolvedIp) {
        return cachedClientIp;
      }

      const ipHash = serverHash || (await sha256Hex(resolvedIp));
      const maskedIp = serverMasked || maskIpAddress(resolvedIp);
      const info: ClientIpInfo = {
        ip: resolvedIp,
        ipHash,
        maskedIp,
        fetchedAtMs: Date.now(),
      };
      cachedClientIp = info;
      return info;
    } catch {
      return cachedClientIp;
    } finally {
      ipFetchInFlight = null;
    }
  })();

  return ipFetchInFlight;
}

function attachIpBanListener(info: ClientIpInfo): void {
  if (banUnsub) {
    banUnsub();
    banUnsub = null;
  }
  const path = `ipBans/${info.ipHash}`;
  const ref = doc(db, 'ipBans', info.ipHash);
  banUnsub = onSnapshot(
    ref,
    (snap) => {
      applyRawBanData(
        info.ipHash,
        info.maskedIp,
        snap.exists() ? (snap.data() as Record<string, unknown>) : null,
      );
    },
    (err) => {
      if (isPermissionError(err)) {
        console.warn(`IP ban listener denied at ${path}`);
      }
      currentSnapshot = {
        ...currentSnapshot,
        ready: true,
        checking: false,
        ipHash: info.ipHash,
        maskedIp: info.maskedIp,
      };
      emitIpBan();
    },
  );
}

export async function refreshCurrentIpBan(): Promise<CurrentIpBanSnapshot> {
  currentSnapshot = { ...currentSnapshot, checking: true };
  emitIpBan();
  const info = await fetchClientIpInfo(true);
  if (!info) {
    currentSnapshot = {
      ...currentSnapshot,
      ready: true,
      checking: false,
    };
    emitIpBan();
    return getIpBanSnapshot();
  }

  try {
    const snap = await getDoc(doc(db, 'ipBans', info.ipHash));
    applyRawBanData(
      info.ipHash,
      info.maskedIp,
      snap.exists() ? (snap.data() as Record<string, unknown>) : null,
    );
    attachIpBanListener(info);
  } catch (err) {
    if (isPermissionError(err)) {
      console.warn('IP ban check permission issue:', err);
    }
    currentSnapshot = {
      ...currentSnapshot,
      ready: true,
      checking: false,
      ipHash: info.ipHash,
      maskedIp: info.maskedIp,
    };
    emitIpBan();
  }
  return getIpBanSnapshot();
}

export function initIpBanMonitor(): void {
  if (monitorInitialized || typeof window === 'undefined') return;
  monitorInitialized = true;
  void refreshCurrentIpBan();
}

export async function recordUserIpPrivate(uid: string, force = false): Promise<ClientIpInfo | null> {
  if (!uid || auth.currentUser?.uid !== uid) return null;
  let info = await fetchClientIpInfo(force);
  if (!info && !force) {
    info = await fetchClientIpInfo(true);
  }
  if (!info) return null;

  const key = `${uid}:${info.ipHash}`;
  if (!force && lastRecordedNetworkKey === key) return info;

  const netRef = doc(db, 'users', uid, 'private', 'network');
  const batch = writeBatch(db);
  batch.set(netRef, {
    uid,
    lastIp: info.ip.slice(0, 64),
    maskedIp: info.maskedIp.slice(0, 64),
    ipHash: info.ipHash,
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
    lastRecordedNetworkKey = key;
  } catch (err) {
    if (isPermissionError(err)) {
      console.warn('Private IP network write skipped:', err instanceof Error ? err.message : String(err));
    }
  }
  return info;
}

export async function fetchPlayerPrivateNetwork(
  targetUid: string,
): Promise<PlayerPrivateNetworkSummary | null> {
  if (!targetUid) return null;
  const netPath = `users/${targetUid}/private/network`;
  try {
    const snap = await getDoc(doc(db, 'users', targetUid, 'private', 'network'));
    if (!snap.exists()) return null;
    const data = snap.data() as Record<string, unknown>;
    return {
      uid: String(data.uid || targetUid),
      lastIp: String(data.lastIp || ''),
      maskedIp: String(data.maskedIp || ''),
      ipHash: String(data.ipHash || ''),
      updatedAtMs: parseTimestampMs(data.updatedAt),
    };
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.GET, netPath);
    }
    return null;
  }
}

export async function banIpAddress(params: {
  actorUid: string;
  actorNick: string;
  actorRole: AccountRole;
  ip?: string;
  targetUid?: string;
  targetNick?: string;
  targetRole?: AccountRole;
  duration: IpBanDurationId;
  reason: string;
}): Promise<IpBanAdminEntry> {
  if (getRoleRank(params.actorRole) < 8) {
    throw new Error(t('modErrIpBanPermDenied'));
  }

  const reason = params.reason.trim().slice(0, 300);
  if (reason.length < 3) {
    throw new Error(t('modErrReasonMin3'));
  }

  let resolvedIp = normalizeIpAddress(params.ip);
  if (!resolvedIp && params.targetUid) {
    const netSummary = await fetchPlayerPrivateNetwork(params.targetUid);
    if (netSummary?.lastIp) {
      resolvedIp = normalizeIpAddress(netSummary.lastIp);
    }
  }
  if (!resolvedIp) {
    throw new Error(t('modErrIpInvalid'));
  }

  const ipHash = await sha256Hex(resolvedIp);
  const maskedIp = maskIpAddress(resolvedIp);

  const ownIpInfo = cachedClientIp || (await fetchClientIpInfo(false));
  const isSelfIp = Boolean(ownIpInfo && ownIpInfo.ipHash === ipHash);
  const isSelfTarget = Boolean(params.targetUid && params.targetUid === params.actorUid);

  if (isSelfIp) {
    throw new Error(t('modErrIpBanSelfIp'));
  }
  if (
    !canManageIpBan(params.actorRole, params.targetRole, {
      isSelfTarget,
      isSelfIp,
    })
  ) {
    throw new Error(t('modErrIpBanScopeDenied'));
  }

  const timing = computeIpBanExpiresAtMs(params.duration, Date.now());
  const pubRef = doc(db, 'ipBans', ipHash);
  const admRef = doc(db, 'ipBanAdminRecords', ipHash);
  const logRef = doc(collection(db, 'auditLogs'));

  const [pubSnap, admSnap] = await Promise.all([getDoc(pubRef), getDoc(admRef)]);
  const pubCreatedAt = pubSnap.exists() && pubSnap.data()?.createdAt ? pubSnap.data().createdAt : serverTimestamp();
  const admCreatedAt = admSnap.exists() && admSnap.data()?.createdAt ? admSnap.data().createdAt : serverTimestamp();

  const adminRecordPayload: Record<string, unknown> = {
    ipHash,
    ip: resolvedIp.slice(0, 64),
    maskedIp: maskedIp.slice(0, 64),
    active: true,
    permanent: timing.permanent,
    expiresAtMs: timing.expiresAtMs,
    reason,
    bannedByUid: params.actorUid,
    bannedByNick: params.actorNick,
    createdAt: admCreatedAt,
    updatedAt: serverTimestamp(),
  };
  if (params.targetUid) adminRecordPayload.targetUid = params.targetUid.slice(0, 128);
  if (params.targetNick) adminRecordPayload.targetNick = params.targetNick.slice(0, 20);
  if (params.targetRole) adminRecordPayload.targetRole = params.targetRole;

  const batch = writeBatch(db);
  batch.set(pubRef, {
    ipHash,
    active: true,
    permanent: timing.permanent,
    expiresAtMs: timing.expiresAtMs,
    reason,
    createdAt: pubCreatedAt,
    updatedAt: serverTimestamp(),
  });
  batch.set(admRef, adminRecordPayload);

  const logPayload: Record<string, unknown> = {
    id: logRef.id,
    actorUid: params.actorUid,
    actorNick: params.actorNick,
    actorRole: params.actorRole,
    action: 'ban_ip',
    reasonCategory: 'moderation',
    reason,
    details: `${maskedIp} (${params.duration})`,
    createdAt: serverTimestamp(),
  };
  if (params.targetUid) logPayload.targetUid = params.targetUid.slice(0, 128);
  if (params.targetNick) logPayload.targetNick = params.targetNick.slice(0, 20);
  if (params.targetRole) logPayload.targetRole = params.targetRole;
  batch.set(logRef, logPayload);

  try {
    await batch.commit();
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.WRITE, `ipBans/${ipHash}`);
    }
    throw err;
  }

  const nowMs = Date.now();
  return {
    ipHash,
    ip: resolvedIp,
    maskedIp,
    targetUid: params.targetUid,
    targetNick: params.targetNick,
    targetRole: params.targetRole,
    active: true,
    permanent: timing.permanent,
    expiresAtMs: timing.expiresAtMs,
    reason,
    bannedByUid: params.actorUid,
    bannedByNick: params.actorNick,
    createdAtMs: nowMs,
    updatedAtMs: nowMs,
  };
}

export async function unbanIpAddress(params: {
  actorUid: string;
  actorNick: string;
  actorRole: AccountRole;
  ipOrHash: string;
  reason: string;
}): Promise<{ ipHash: string; maskedIp: string }> {
  if (getRoleRank(params.actorRole) < 8) {
    throw new Error(t('modErrIpBanPermDenied'));
  }

  const reason = params.reason.trim().slice(0, 300);
  if (reason.length < 3) {
    throw new Error(t('modErrReasonMin3'));
  }

  const trimmed = params.ipOrHash.trim().toLowerCase();
  let ipHash = '';
  let resolvedIp = '';
  if (isValidSha256Hex(trimmed)) {
    ipHash = trimmed;
  } else {
    resolvedIp = normalizeIpAddress(params.ipOrHash);
    if (!resolvedIp) {
      throw new Error(t('modErrIpInvalid'));
    }
    ipHash = await sha256Hex(resolvedIp);
  }

  const pubRef = doc(db, 'ipBans', ipHash);
  const admRef = doc(db, 'ipBanAdminRecords', ipHash);
  const logRef = doc(collection(db, 'auditLogs'));

  const [pubSnap, admSnap] = await Promise.all([getDoc(pubRef), getDoc(admRef)]);
  if (!pubSnap.exists() && !admSnap.exists()) {
    throw new Error(t('modErrIpBanNotFound'));
  }

  const existingAdm = admSnap.exists() ? (admSnap.data() as Record<string, unknown>) : null;
  const existingTargetRole =
    existingAdm && typeof existingAdm.targetRole === 'string'
      ? normalizeRole(existingAdm.targetRole)
      : undefined;
  const existingTargetUid =
    existingAdm && typeof existingAdm.targetUid === 'string' ? existingAdm.targetUid : undefined;
  const existingTargetNick =
    existingAdm && typeof existingAdm.targetNick === 'string' ? existingAdm.targetNick : undefined;

  if (
    !canManageIpBan(params.actorRole, existingTargetRole, {
      isSelfTarget: Boolean(existingTargetUid && existingTargetUid === params.actorUid),
    })
  ) {
    throw new Error(t('modErrIpBanScopeDenied'));
  }

  const finalIp =
    resolvedIp ||
    (existingAdm && typeof existingAdm.ip === 'string' ? existingAdm.ip : '0.0.0.0');
  const maskedIp =
    (existingAdm && typeof existingAdm.maskedIp === 'string' ? existingAdm.maskedIp : '') ||
    maskIpAddress(finalIp);

  const pubCreatedAt =
    pubSnap.exists() && pubSnap.data()?.createdAt ? pubSnap.data().createdAt : serverTimestamp();
  const admCreatedAt =
    admSnap.exists() && admSnap.data()?.createdAt ? admSnap.data().createdAt : serverTimestamp();

  const adminRecordPayload: Record<string, unknown> = {
    ipHash,
    ip: finalIp.slice(0, 64),
    maskedIp: maskedIp.slice(0, 64),
    active: false,
    permanent: false,
    expiresAtMs: null,
    reason,
    bannedByUid: params.actorUid,
    bannedByNick: params.actorNick,
    createdAt: admCreatedAt,
    updatedAt: serverTimestamp(),
  };
  if (existingTargetUid) adminRecordPayload.targetUid = existingTargetUid;
  if (existingTargetNick) adminRecordPayload.targetNick = existingTargetNick;
  if (existingTargetRole) adminRecordPayload.targetRole = existingTargetRole;

  const batch = writeBatch(db);
  batch.set(pubRef, {
    ipHash,
    active: false,
    permanent: false,
    expiresAtMs: null,
    reason,
    createdAt: pubCreatedAt,
    updatedAt: serverTimestamp(),
  });
  batch.set(admRef, adminRecordPayload);

  const logPayload: Record<string, unknown> = {
    id: logRef.id,
    actorUid: params.actorUid,
    actorNick: params.actorNick,
    actorRole: params.actorRole,
    action: 'unban_ip',
    reasonCategory: 'moderation',
    reason,
    details: maskedIp,
    createdAt: serverTimestamp(),
  };
  if (existingTargetUid) logPayload.targetUid = existingTargetUid;
  if (existingTargetNick) logPayload.targetNick = existingTargetNick;
  if (existingTargetRole) logPayload.targetRole = existingTargetRole;
  batch.set(logRef, logPayload);

  try {
    await batch.commit();
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.WRITE, `ipBans/${ipHash}`);
    }
    throw err;
  }

  return { ipHash, maskedIp };
}

export async function fetchIpBanAdminRecords(): Promise<IpBanAdminEntry[]> {
  const path = 'ipBanAdminRecords';
  try {
    const q = query(collection(db, path), orderBy('updatedAt', 'desc'), limit(40));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data() as Record<string, unknown>;
      return {
        ipHash: String(data.ipHash || d.id),
        ip: String(data.ip || ''),
        maskedIp: String(data.maskedIp || ''),
        targetUid: typeof data.targetUid === 'string' ? data.targetUid : undefined,
        targetNick: typeof data.targetNick === 'string' ? data.targetNick : undefined,
        targetRole: typeof data.targetRole === 'string' ? normalizeRole(data.targetRole) : undefined,
        active: Boolean(data.active),
        permanent: Boolean(data.permanent),
        expiresAtMs:
          typeof data.expiresAtMs === 'number' && Number.isFinite(data.expiresAtMs)
            ? data.expiresAtMs
            : null,
        reason: String(data.reason || ''),
        bannedByUid: String(data.bannedByUid || ''),
        bannedByNick: String(data.bannedByNick || ''),
        createdAtMs: parseTimestampMs(data.createdAt),
        updatedAtMs: parseTimestampMs(data.updatedAt),
      };
    });
  } catch (err) {
    if (isPermissionError(err)) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
    throw err;
  }
}
