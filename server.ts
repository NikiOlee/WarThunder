import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type Request, type Response } from 'express';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const IS_PROD = process.env.NODE_ENV === 'production';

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
