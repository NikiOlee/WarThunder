import { canBanTarget, getRoleRank, type AccountRole } from './roles';

export const IP_BAN_DURATIONS = [
  { id: '1h', minutes: 60 },
  { id: '24h', minutes: 60 * 24 },
  { id: '7d', minutes: 60 * 24 * 7 },
  { id: '30d', minutes: 60 * 24 * 30 },
  { id: 'perm', minutes: -1 },
] as const;

export type IpBanDurationId = (typeof IP_BAN_DURATIONS)[number]['id'];

export interface IpBanCheckable {
  active?: boolean;
  permanent?: boolean;
  expiresAtMs?: number | null;
}

const IPV4_PART = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)';
const IPV4_REGEX = new RegExp(`^${IPV4_PART}\\.${IPV4_PART}\\.${IPV4_PART}\\.${IPV4_PART}$`);
const SHA256_REGEX = /^[a-f0-9]{64}$/;

export function isValidSha256Hex(value: unknown): value is string {
  return typeof value === 'string' && SHA256_REGEX.test(value);
}

export function isValidIpv4(ip: string): boolean {
  return IPV4_REGEX.test(ip);
}

export function isValidIpv6(raw: string): boolean {
  if (!raw || !raw.includes(':')) return false;
  if (raw.includes(':::')) return false;
  const doubleColonMatches = raw.match(/::/g);
  if (doubleColonMatches && doubleColonMatches.length > 1) return false;

  // Handle embedded IPv4 suffix like ::ffff:192.0.2.128
  let work = raw;
  const lastColon = work.lastIndexOf(':');
  const tail = work.slice(lastColon + 1);
  let tailGroups = 0;
  if (tail.includes('.')) {
    if (!isValidIpv4(tail)) return false;
    work = work.slice(0, lastColon);
    tailGroups = 2;
  }

  const sides = work.split('::');
  if (sides.length > 2) return false;

  const parseGroups = (segment: string): string[] | null => {
    if (!segment) return [];
    const parts = segment.split(':');
    for (const part of parts) {
      if (!/^[0-9a-fA-F]{1,4}$/.test(part)) return null;
    }
    return parts;
  };

  if (sides.length === 1) {
    const groups = parseGroups(sides[0]);
    return groups !== null && groups.length + tailGroups === 8;
  }

  const left = parseGroups(sides[0]);
  const right = parseGroups(sides[1]);
  if (left === null || right === null) return false;
  return left.length + right.length + tailGroups < 8;
}

export function normalizeIpAddress(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  let val = raw.trim();
  if (!val) return '';

  if (val.startsWith('[')) {
    const closeIdx = val.indexOf(']');
    if (closeIdx > 1) {
      val = val.slice(1, closeIdx);
    }
  } else if (val.includes('.') && val.includes(':') && !val.startsWith('::')) {
    const lastColon = val.lastIndexOf(':');
    const maybePort = val.slice(lastColon + 1);
    if (/^\d{1,5}$/.test(maybePort)) {
      val = val.slice(0, lastColon);
    }
  }

  if (val.toLowerCase().startsWith('::ffff:')) {
    val = val.slice(7);
  }

  const zoneIdx = val.indexOf('%');
  if (zoneIdx > 0) {
    val = val.slice(0, zoneIdx);
  }

  if (isValidIpv4(val)) {
    return val;
  }
  if (isValidIpv6(val)) {
    return val.toLowerCase();
  }
  return '';
}

export function isValidIpAddress(raw: unknown): boolean {
  return normalizeIpAddress(raw).length > 0;
}

export function isPrivateOrLoopbackIp(raw: unknown): boolean {
  const ip = normalizeIpAddress(raw);
  if (!ip) return true;
  if (isValidIpv4(ip)) {
    const parts = ip.split('.').map((n) => Number(n));
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    return false;
  }
  const lower = ip.toLowerCase();
  if (lower === '::' || lower === '::1') return true;
  if (/^0{0,4}(:0{0,4}){6}:0{0,3}[01]$/.test(lower)) return true;
  const firstColon = lower.indexOf(':');
  const firstGroup = (firstColon >= 0 ? lower.slice(0, firstColon) : lower).padStart(4, '0');
  const firstByte = parseInt(firstGroup.slice(0, 2), 16);
  if (Number.isFinite(firstByte) && (firstByte & 0xfe) === 0xfc) return true; // fc00::/7 ULA
  if (lower.startsWith('fe8') || lower.startsWith('fe9') || lower.startsWith('fea') || lower.startsWith('feb')) {
    return true; // fe80::/10 link-local
  }
  return false;
}

export function maskIpAddress(raw: string): string {
  const ip = normalizeIpAddress(raw);
  if (!ip) return '*.*.*.*';
  if (isValidIpv4(ip)) {
    const parts = ip.split('.');
    return `${parts[0]}.${parts[1]}.*.*`;
  }
  const parts = ip.split(':').filter((part) => part.length > 0);
  if (parts.length >= 2) {
    return `${parts[0]}:${parts[1]}:*:*`;
  }
  return `${ip.slice(0, 4)}::*`;
}

export async function sha256Hex(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function computeIpBanExpiresAtMs(
  duration: IpBanDurationId,
  nowMs = Date.now(),
): { permanent: boolean; expiresAtMs: number | null } {
  if (duration === 'perm') {
    return { permanent: true, expiresAtMs: null };
  }
  const spec = IP_BAN_DURATIONS.find((item) => item.id === duration);
  const minutes = spec ? spec.minutes : 60 * 24;
  return {
    permanent: false,
    expiresAtMs: nowMs + minutes * 60_000,
  };
}

export function isIpBanActive(
  record: IpBanCheckable | null | undefined,
  nowMs = Date.now(),
): boolean {
  if (!record || record.active !== true) return false;
  if (record.permanent === true) return true;
  if (typeof record.expiresAtMs !== 'number' || !Number.isFinite(record.expiresAtMs)) {
    return false;
  }
  return record.expiresAtMs > nowMs;
}

export function canManageIpBan(
  actorRole: AccountRole,
  targetRole?: AccountRole,
  options?: { isSelfTarget?: boolean; isSelfIp?: boolean },
): boolean {
  if (getRoleRank(actorRole) < 8) return false;
  if (options?.isSelfIp) return false;
  if (options?.isSelfTarget) return false;
  if (targetRole) {
    if (targetRole === 'owner') return false;
    return canBanTarget(actorRole, targetRole, Boolean(options?.isSelfTarget));
  }
  return true;
}
