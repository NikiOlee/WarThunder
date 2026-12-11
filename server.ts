import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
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

export function extractClientIp(req: Request): string {
  const cfHeader = req.headers['cf-connecting-ip'];
  const realIpHeader = req.headers['x-real-ip'];
  const xffHeader = req.headers['x-forwarded-for'];

  const candidates: string[] = [];
  if (typeof cfHeader === 'string') candidates.push(cfHeader);
  if (typeof xffHeader === 'string') {
    for (const part of xffHeader.split(',')) {
      candidates.push(part);
    }
  } else if (Array.isArray(xffHeader)) {
    for (const item of xffHeader) {
      for (const part of item.split(',')) {
        candidates.push(part);
      }
    }
  }
  if (typeof realIpHeader === 'string') candidates.push(realIpHeader);
  if (typeof req.ip === 'string') candidates.push(req.ip);
  if (typeof req.socket?.remoteAddress === 'string') candidates.push(req.socket.remoteAddress);

  for (const raw of candidates) {
    const normalized = normalizeIpCandidate(raw);
    if (normalized) return normalized;
  }
  return '127.0.0.1';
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
      ipHash,
      maskedIp,
    });
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
