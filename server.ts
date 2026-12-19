import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';
const OWNER_DEVELOPER_UID = 'HIoxoK04rpRZkL7NLXwU1kzftMU2';
const VALID_ID_REGEX = /^[a-zA-Z0-9_-]{1,128}$/;

interface FirebaseAppletConfig {
  projectId?: string;
  firestoreDatabaseId?: string;
}

function getFirebaseAdminServices() {
  const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
  const raw = fs.readFileSync(configPath, 'utf8');
  const fbConfig = JSON.parse(raw) as FirebaseAppletConfig;
  if (!fbConfig.projectId || fbConfig.projectId === 'remixed-project-id') {
    throw new Error('FIREBASE_NOT_CONFIGURED');
  }
  const adminApp = getApps().length
    ? getApp()
    : initializeApp({ projectId: fbConfig.projectId });
  const adminAuth = getAuth(adminApp);
  const adminDb =
    fbConfig.firestoreDatabaseId && fbConfig.firestoreDatabaseId !== '(default)'
      ? getFirestore(adminApp, fbConfig.firestoreDatabaseId)
      : getFirestore(adminApp);
  return { adminAuth, adminDb };
}

function isIamOrCredentialError(err: unknown): boolean {
  const msg = String((err as { message?: string })?.message || '').toLowerCase();
  const code = String((err as { code?: string | number })?.code || '').toLowerCase();
  return (
    code === '7' ||
    code === 'auth/insufficient-permission' ||
    code === 'auth/internal-error' ||
    code === 'app/invalid-credential' ||
    code.includes('permission-denied') ||
    code.includes('permission_denied') ||
    code.includes('insufficient-permission') ||
    msg.includes('permission_denied') ||
    msg.includes('permission denied') ||
    msg.includes('insufficient permission') ||
    msg.includes('missing or insufficient permissions') ||
    msg.includes('caller does not have permission') ||
    msg.includes('could not load the default credentials') ||
    msg.includes('default credentials') ||
    msg.includes('identitytoolkit.googleapis.com') ||
    msg.includes('service_disabled') ||
    msg.includes('has not been used in project') ||
    msg.includes('forbidden')
  );
}

export function normalizeIpCandidate(raw: string | undefined | null): string {
  if (!raw || typeof raw !== 'string') return '';
  let val = raw.trim();
  if (!val) return '';

  // Remove brackets from [::1] or [::1]:port
  if (val.startsWith('[')) {
    const closeIdx = val.indexOf(']');
    if (closeIdx > 1) {
      val = val.slice(1, closeIdx);
    }
  } else if (val.includes('.') && val.includes(':') && !val.startsWith('::')) {
    // Strip IPv4 :port suffix (e.g. 203.0.113.5:54321)
    const lastColon = val.lastIndexOf(':');
    const maybePort = val.slice(lastColon + 1);
    if (/^\d{1,5}$/.test(maybePort)) {
      val = val.slice(0, lastColon);
    }
  }

  // Strip IPv4-mapped IPv6 prefix ::ffff:
  if (val.toLowerCase().startsWith('::ffff:')) {
    val = val.slice(7);
  }

  // Remove IPv6 zone ID if present (e.g. fe80::1%eth0)
  const zoneIdx = val.indexOf('%');
  if (zoneIdx > 0) {
    val = val.slice(0, zoneIdx);
  }

  const family = net.isIP(val);
  if (family === 0) return '';
  return family === 6 ? val.toLowerCase() : val;
}

function isPrivateOrLoopbackIpServer(ip: string): boolean {
  const family = net.isIP(ip);
  if (family === 0) return true;
  if (family === 4) {
    const [a, b] = ip.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }
  const lower = ip.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd')) return true;
  if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
    return true;
  }
  return false;
}

function pushHeaderCandidates(candidates: string[], val: string | string[] | undefined, splitComma = false): void {
  if (!val) return;
  const items = Array.isArray(val) ? val : [val];
  for (const item of items) {
    if (typeof item !== 'string') continue;
    if (splitComma) {
      for (const part of item.split(',')) {
        candidates.push(part);
      }
    } else {
      candidates.push(item);
    }
  }
}

export function extractClientIp(req: Request): string {
  const candidates: string[] = [];
  pushHeaderCandidates(candidates, req.headers['cf-connecting-ip']);
  pushHeaderCandidates(candidates, req.headers['true-client-ip']);
  pushHeaderCandidates(candidates, req.headers['fastly-client-ip']);
  pushHeaderCandidates(candidates, req.headers['x-client-ip']);
  pushHeaderCandidates(candidates, req.headers['x-appengine-user-ip']);
  pushHeaderCandidates(candidates, req.headers['x-forwarded-for'], true);

  const forwardedHeader = req.headers.forwarded;
  const forwardedList = Array.isArray(forwardedHeader) ? forwardedHeader : forwardedHeader ? [forwardedHeader] : [];
  for (const entry of forwardedList) {
    for (const part of entry.split(',')) {
      const m = /for\s*=\s*"?([^";,\s]+)"?/i.exec(part);
      if (m?.[1]) candidates.push(m[1]);
    }
  }

  pushHeaderCandidates(candidates, req.headers['x-real-ip']);
  if (typeof req.ip === 'string') candidates.push(req.ip);
  if (typeof req.socket?.remoteAddress === 'string') candidates.push(req.socket.remoteAddress);

  const validNormalized: string[] = [];
  for (const raw of candidates) {
    const normalized = normalizeIpCandidate(raw);
    if (!normalized) continue;
    if (!isPrivateOrLoopbackIpServer(normalized)) {
      return normalized;
    }
    validNormalized.push(normalized);
  }
  return validNormalized[0] || '127.0.0.1';
}

export function maskIp(ip: string): string {
  if (ip.includes('.')) {
    const parts = ip.split('.');
    if (parts.length === 4) {
      return `${parts[0]}.${parts[1]}.*.*`;
    }
  }
  if (ip.includes(':')) {
    const parts = ip.split(':').filter((p) => p.length > 0);
    if (parts.length >= 2) {
      return `${parts[0]}:${parts[1]}:*:*`;
    }
    return `${ip.slice(0, 4)}::*`;
  }
  return '*.*.*.*';
}

export function hashIp(ip: string): string {
  return crypto.createHash('sha256').update(ip).digest('hex');
}

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', true);
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      status: 'healthy',
      timestamp: Date.now(),
    });
  });

  app.get('/api/client-ip', (req: Request, res: Response) => {
    const ip = extractClientIp(req);
    const ipHash = hashIp(ip);
    const maskedIp = maskIp(ip);
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.json({
      ok: true,
      ip,
      isPublic: !isPrivateOrLoopbackIpServer(ip),
      ipHash,
      maskedIp,
    });
  });

  app.post('/api/admin/delete-account', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store');
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ ok: false, errorCode: 'UNAUTHORIZED', error: 'Authentication required' });
      return;
    }
    const idToken = authHeader.slice(7).trim();
    if (!idToken) {
      res.status(401).json({ ok: false, errorCode: 'UNAUTHORIZED', error: 'Missing bearer token' });
      return;
    }

    const body = (req.body || {}) as Record<string, unknown>;
    const targetUid = typeof body.targetUid === 'string' ? body.targetUid.trim() : '';
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 300) : '';

    if (!VALID_ID_REGEX.test(targetUid)) {
      res.status(400).json({ ok: false, errorCode: 'INVALID_TARGET', error: 'Invalid target account ID' });
      return;
    }
    if (reason.length < 3) {
      res.status(400).json({ ok: false, errorCode: 'INVALID_REASON', error: 'Reason must be at least 3 characters' });
      return;
    }

    let adminAuth;
    let adminDb;
    try {
      ({ adminAuth, adminDb } = getFirebaseAdminServices());
    } catch {
      res.status(500).json({ ok: false, errorCode: 'FIREBASE_NOT_CONFIGURED', error: 'Firebase Admin is not configured' });
      return;
    }

    let decoded;
    try {
      // Step 1: Verify JWT signature & projectId locally (requires no IAM role)
      decoded = await adminAuth.verifyIdToken(idToken);
    } catch (err) {
      if (isIamOrCredentialError(err)) {
        res.status(503).json({
          ok: false,
          errorCode: 'IAM_NOT_GRANTED',
          error: 'Server service account lacks Firebase IAM roles',
        });
        return;
      }
      console.warn('verifyIdToken rejected:', String((err as { code?: string })?.code || 'unknown'));
      res.status(401).json({ ok: false, errorCode: 'INVALID_TOKEN', error: 'Invalid or expired token' });
      return;
    }

    if (decoded.email_verified !== true || decoded.uid !== OWNER_DEVELOPER_UID) {
      res.status(403).json({ ok: false, errorCode: 'OWNER_ONLY', error: 'Only the Owner can delete accounts' });
      return;
    }

    if (targetUid === decoded.uid || targetUid === OWNER_DEVELOPER_UID) {
      res.status(400).json({ ok: false, errorCode: 'CANNOT_DELETE_OWNER', error: 'Cannot delete the Owner account' });
      return;
    }

    try {
      // Step 2: Check token revocation (requires Firebase Auth IAM + Identity Toolkit API)
      await adminAuth.verifyIdToken(idToken, true);
    } catch (err) {
      if (isIamOrCredentialError(err)) {
        res.status(503).json({
          ok: false,
          errorCode: 'IAM_NOT_GRANTED',
          error: 'Server service account lacks Firebase IAM roles',
        });
        return;
      }
      res.status(401).json({ ok: false, errorCode: 'INVALID_TOKEN', error: 'Token was revoked or expired' });
      return;
    }

    try {
      const actorSnap = await adminDb.collection('users').doc(decoded.uid).get();
      const actorData = actorSnap.exists ? actorSnap.data() || {} : {};
      if (actorSnap.exists && actorData.role && actorData.role !== 'owner') {
        res.status(403).json({ ok: false, errorCode: 'OWNER_ONLY', error: 'Only the Owner can delete accounts' });
        return;
      }
      const actorNick = typeof actorData.nickname === 'string' && actorData.nickname ? actorData.nickname : 'Owner';

      const targetRef = adminDb.collection('users').doc(targetUid);
      const targetSnap = await targetRef.get();
      const targetData = targetSnap.exists ? targetSnap.data() || {} : {};
      const targetRole = typeof targetData.role === 'string' ? targetData.role : 'player';
      const targetNick = typeof targetData.nickname === 'string' && targetData.nickname ? targetData.nickname : targetUid;
      const targetNickLower =
        typeof targetData.nicknameLower === 'string' && targetData.nicknameLower
          ? targetData.nicknameLower.toLowerCase()
          : targetNick.toLowerCase();

      if (targetRole === 'owner') {
        res.status(400).json({ ok: false, errorCode: 'CANNOT_DELETE_OWNER', error: 'Cannot delete an Owner account' });
        return;
      }

      // 1. Delete Firebase Auth account first so missing Auth IAM never leaves an orphaned login
      let authDeleted = false;
      try {
        await adminAuth.deleteUser(targetUid);
        authDeleted = true;
      } catch (authErr) {
        const authCode = String((authErr as { code?: string })?.code || '');
        if (authCode === 'auth/user-not-found') {
          authDeleted = false;
        } else {
          throw authErr;
        }
      }

      // 2. Recursively remove user doc and all subcollections (matchHistory, seenAnnouncements, private)
      if (targetSnap.exists) {
        await adminDb.recursiveDelete(targetRef);
      }

      // 3. Clean up nickname reservation if owned by targetUid
      if (targetNickLower && targetNickLower.length <= 40 && !targetNickLower.includes('/')) {
        const nickRef = adminDb.collection('nicknames').doc(targetNickLower);
        const nickSnap = await nickRef.get();
        if (nickSnap.exists && nickSnap.data()?.uid === targetUid) {
          await nickRef.delete();
        }
      }

      // 4. Clean up auxiliary docs (admins, presence, matchmaking)
      await Promise.all([
        adminDb.collection('admins').doc(targetUid).delete(),
        adminDb.collection('presence').doc(targetUid).delete(),
        adminDb.collection('matchmaking').doc(targetUid).delete(),
      ]);

      // 5. Remove targetUid from system/adminRoster if present
      const rosterRef = adminDb.collection('system').doc('adminRoster');
      await adminDb.runTransaction(async (tx) => {
        const rosterSnap = await tx.get(rosterRef);
        if (!rosterSnap.exists) return;
        const entries = rosterSnap.data()?.entries;
        if (!Array.isArray(entries)) return;
        const filtered = entries.filter((item) => item && typeof item === 'object' && item.uid !== targetUid);
        if (filtered.length !== entries.length) {
          tx.update(rosterRef, { entries: filtered, updatedAt: FieldValue.serverTimestamp() });
        }
      });

      // 6. Write immutable audit record
      const logRef = adminDb.collection('auditLogs').doc();
      await logRef.set({
        id: logRef.id,
        actorUid: decoded.uid,
        actorNick,
        actorRole: 'owner',
        targetUid,
        targetNick,
        targetRole,
        action: 'delete_account',
        reasonCategory: 'moderation',
        reason,
        details: authDeleted ? 'firestore+auth_deleted' : 'firestore_deleted_auth_absent',
        createdAt: FieldValue.serverTimestamp(),
      });

      res.json({
        ok: true,
        deletedUid: targetUid,
        deletedNickname: targetNick,
        firestoreDeleted: true,
        authDeleted,
      });
    } catch (err) {
      if (isIamOrCredentialError(err)) {
        res.status(503).json({
          ok: false,
          errorCode: 'IAM_NOT_GRANTED',
          error: 'Server service account lacks Firebase IAM roles',
        });
        return;
      }
      console.error('Failed to delete account:', err);
      res.status(500).json({ ok: false, errorCode: 'DELETE_FAILED', error: 'Account deletion failed' });
    }
  });

  const httpServer = http.createServer(app);

  if (!IS_PROD) {
    const isCloudHttpsProxy = Boolean(
      process.env.K_SERVICE ||
        process.env.CLOUD_RUN_SERVICE ||
        process.env.APP_URL?.startsWith('https://'),
    );
    const disableHmr =
      process.env.DISABLE_HMR === 'true' ||
      (isCloudHttpsProxy && process.env.ENABLE_CLOUD_HMR !== 'true');
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(disableHmr
          ? { hmr: false, ws: false }
          : { ws: { server: httpServer } }),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir, { index: false }));
    app.get('*', (_req: Request, res: Response) => {
      const indexPath = path.join(distDir, 'index.html');
      if (fs.existsSync(indexPath)) {
        res.sendFile(indexPath);
      } else {
        res.status(404).send('Build output not found');
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
