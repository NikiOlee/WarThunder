import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canManageIpBan,
  computeIpBanExpiresAtMs,
  isIpBanActive,
  isPrivateOrLoopbackIp,
  isValidIpAddress,
  isValidSha256Hex,
  maskIpAddress,
  normalizeIpAddress,
  sha256Hex,
} from './ipBanUtils.ts';

test('normalizeIpAddress handles IPv4, IPv4-mapped IPv6, bracketed IPv6, and ports', () => {
  assert.equal(normalizeIpAddress(' 203.0.113.45 '), '203.0.113.45');
  assert.equal(normalizeIpAddress('203.0.113.45:54321'), '203.0.113.45');
  assert.equal(normalizeIpAddress('::ffff:198.51.100.7'), '198.51.100.7');
  assert.equal(normalizeIpAddress('[2001:DB8::1]:443'), '2001:db8::1');
  assert.equal(normalizeIpAddress('fe80::1%eth0'), 'fe80::1');
  assert.equal(normalizeIpAddress('999.999.999.999'), '');
  assert.equal(normalizeIpAddress('not-an-ip'), '');
  assert.equal(isValidIpAddress('::1'), true);
});

test('isPrivateOrLoopbackIp identifies loopback, RFC1918, CGNAT, and link-local addresses', () => {
  assert.equal(isPrivateOrLoopbackIp('127.0.0.1'), true);
  assert.equal(isPrivateOrLoopbackIp('::1'), true);
  assert.equal(isPrivateOrLoopbackIp('10.0.0.5'), true);
  assert.equal(isPrivateOrLoopbackIp('172.16.4.2'), true);
  assert.equal(isPrivateOrLoopbackIp('192.168.1.10'), true);
  assert.equal(isPrivateOrLoopbackIp('100.64.1.2'), true);
  assert.equal(isPrivateOrLoopbackIp('fe80::1'), true);
  assert.equal(isPrivateOrLoopbackIp('fd12:3456::1'), true);
  assert.equal(isPrivateOrLoopbackIp('203.0.113.45'), false);
  assert.equal(isPrivateOrLoopbackIp('1.1.1.1'), false);
  assert.equal(isPrivateOrLoopbackIp('2001:4860:4860::8888'), false);
});

test('maskIpAddress hides trailing octets and segments', () => {
  assert.equal(maskIpAddress('192.0.2.155'), '192.0.*.*');
  assert.equal(maskIpAddress('2001:db8:85a3::8a2e:370:7334'), '2001:db8:*:*');
  assert.equal(maskIpAddress('invalid'), '*.*.*.*');
});

test('sha256Hex produces deterministic 64-char hex digest', async () => {
  const hash1 = await sha256Hex('203.0.113.45');
  const hash2 = await sha256Hex('203.0.113.45');
  const hash3 = await sha256Hex('203.0.113.46');
  assert.equal(hash1, hash2);
  assert.notEqual(hash1, hash3);
  assert.equal(isValidSha256Hex(hash1), true);
  assert.equal(isValidSha256Hex('abc'), false);
});

test('computeIpBanExpiresAtMs and isIpBanActive evaluate durations cleanly', () => {
  const now = 1_700_000_000_000;
  const oneHour = computeIpBanExpiresAtMs('1h', now);
  assert.equal(oneHour.permanent, false);
  assert.equal(oneHour.expiresAtMs, now + 3_600_000);
  assert.equal(isIpBanActive({ active: true, ...oneHour }, now + 1000), true);
  assert.equal(isIpBanActive({ active: true, ...oneHour }, now + 3_600_001), false);

  const perm = computeIpBanExpiresAtMs('perm', now);
  assert.equal(perm.permanent, true);
  assert.equal(perm.expiresAtMs, null);
  assert.equal(isIpBanActive({ active: true, ...perm }, now + 999_999_999), true);
  assert.equal(isIpBanActive({ active: false, ...perm }, now), false);
});

test('canManageIpBan enforces rank >= 8, forbids self-ban/self-IP and owner protection', () => {
  assert.equal(canManageIpBan('sr_admin', 'player'), false);
  assert.equal(canManageIpBan('jr_administrator', 'player'), true);
  assert.equal(canManageIpBan('jr_administrator', 'admin'), false);
  assert.equal(canManageIpBan('chief_admin', 'admin'), true);
  assert.equal(canManageIpBan('chief_admin', 'owner'), false);
  assert.equal(canManageIpBan('owner', 'owner', { isSelfTarget: true }), false);
  assert.equal(canManageIpBan('owner', 'player', { isSelfIp: true }), false);
  assert.equal(canManageIpBan('owner', 'player'), true);
});
