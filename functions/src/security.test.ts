import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  OTP_MAX_ATTEMPTS,
  OTP_MAX_SENDS_PER_WINDOW,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
  computeLevelFromXp,
  computeValidatedMatchReward,
  evaluateSendRateLimit,
  evaluateVerifyAttempt,
  generateSalt,
  generateSixDigitCode,
  hashVerificationCode,
  safeEqualStrings,
  validateNicknameServer,
  validateRoleAction,
  verifyCodeHash,
} from './security';

describe('Cloud Functions OTP & security primitives', () => {
  it('generates 6-digit numeric OTP codes and verifies salted scrypt hashes in constant time', () => {
    const code = generateSixDigitCode();
    assert.match(code, /^\d{6}$/);

    const salt = generateSalt();
    assert.equal(salt.length, 32);

    const hash = hashVerificationCode(code, salt, 'uid-123', 'pepper-secret');
    assert.equal(hash.length, 64);
    assert.notEqual(hash, code);

    assert.equal(verifyCodeHash(code, salt, 'uid-123', hash, 'pepper-secret'), true);
    assert.equal(verifyCodeHash('000000', salt, 'uid-123', hash, 'pepper-secret'), code === '000000');
    assert.equal(verifyCodeHash(code, salt, 'other-uid', hash, 'pepper-secret'), false);
    assert.equal(verifyCodeHash('abc123', salt, 'uid-123', hash, 'pepper-secret'), false);
  });

  it('enforces resend cooldown, rate window limit, and lockout', () => {
    const t0 = 1_000_000;
    const first = evaluateSendRateLimit({
      nowMs: t0,
      lastSentAtMs: 0,
      windowStartMs: 0,
      sendCountInWindow: 0,
      lockedUntilMs: 0,
    });
    assert.equal(first.allowed, true);
    assert.equal(first.nextSendCount, 1);

    const tooSoon = evaluateSendRateLimit({
      nowMs: t0 + 10_000,
      lastSentAtMs: t0,
      windowStartMs: t0,
      sendCountInWindow: 1,
      lockedUntilMs: 0,
    });
    assert.equal(tooSoon.allowed, false);
    assert.equal(tooSoon.reason, 'cooldown');
    assert.ok(tooSoon.waitSeconds >= 49);

    const maxed = evaluateSendRateLimit({
      nowMs: t0 + OTP_RESEND_COOLDOWN_MS + 1000,
      lastSentAtMs: t0,
      windowStartMs: t0,
      sendCountInWindow: OTP_MAX_SENDS_PER_WINDOW,
      lockedUntilMs: 0,
    });
    assert.equal(maxed.allowed, false);
    assert.equal(maxed.reason, 'rate_limit');

    const locked = evaluateSendRateLimit({
      nowMs: t0 + 1000,
      lastSentAtMs: 0,
      windowStartMs: t0,
      sendCountInWindow: 1,
      lockedUntilMs: t0 + 30_000,
    });
    assert.equal(locked.allowed, false);
    assert.equal(locked.reason, 'locked');
  });

  it('enforces expiration and max attempts on verification', () => {
    const t0 = 5_000_000;
    assert.equal(
      evaluateVerifyAttempt({
        nowMs: t0,
        expiresAtMs: t0 + OTP_TTL_MS,
        attempts: 0,
        maxAttempts: OTP_MAX_ATTEMPTS,
        lockedUntilMs: 0,
        hasActiveHash: true,
      }).allowed,
      true,
    );

    assert.equal(
      evaluateVerifyAttempt({
        nowMs: t0 + OTP_TTL_MS + 1,
        expiresAtMs: t0 + OTP_TTL_MS,
        attempts: 0,
        maxAttempts: OTP_MAX_ATTEMPTS,
        lockedUntilMs: 0,
        hasActiveHash: true,
      }).reason,
      'expired',
    );

    assert.equal(
      evaluateVerifyAttempt({
        nowMs: t0,
        expiresAtMs: t0 + OTP_TTL_MS,
        attempts: OTP_MAX_ATTEMPTS,
        maxAttempts: OTP_MAX_ATTEMPTS,
        lockedUntilMs: 0,
        hasActiveHash: true,
      }).reason,
      'too_many_attempts',
    );
  });

  it('validates nickname lengths and characters strictly', () => {
    assert.equal(validateNicknameServer('TheTrueAdmin').ok, true);
    assert.equal(validateNicknameServer('ЗлойМандарин228').ok, true);
    assert.equal(validateNicknameServer('ItzPenguin').ok, true);
    assert.equal(validateNicknameServer('ab').ok, false);
    assert.equal(validateNicknameServer('a'.repeat(21)).ok, false);
    assert.equal(validateNicknameServer('bad nick!').ok, false);
  });

  it('enforces owner, admin, and player RBAC boundaries', () => {
    // Player blocked from all admin operations
    assert.equal(validateRoleAction({ actorUid: 'u1', actorRole: 'player', action: 'list_admins' }).allowed, false);
    assert.equal(validateRoleAction({ actorUid: 'u1', actorRole: 'player', action: 'grant_silver' }).allowed, false);

    // Admin can list admins and run every command on players and other admins, but CANNOT promote/demote or modify owner
    assert.equal(validateRoleAction({ actorUid: 'a1', actorRole: 'admin', action: 'list_admins' }).allowed, true);
    assert.equal(
      validateRoleAction({ actorUid: 'a1', actorRole: 'admin', targetUid: 'p1', targetRole: 'player', action: 'grant_silver' }).allowed,
      true,
    );
    assert.equal(
      validateRoleAction({ actorUid: 'a1', actorRole: 'admin', targetUid: 'p1', targetRole: 'player', action: 'promote_admin' }).allowed,
      false,
    );
    assert.equal(
      validateRoleAction({ actorUid: 'a1', actorRole: 'admin', targetUid: 'a2', targetRole: 'admin', action: 'demote_admin' }).allowed,
      false,
    );
    assert.equal(
      validateRoleAction({ actorUid: 'a1', actorRole: 'admin', targetUid: 'o1', targetRole: 'owner', action: 'set_ban' }).allowed,
      false,
    );
    assert.equal(
      validateRoleAction({ actorUid: 'a1', actorRole: 'admin', targetUid: 'a2', targetRole: 'admin', action: 'grant_silver' }).allowed,
      true,
    );
    assert.equal(
      validateRoleAction({ actorUid: 'a1', actorRole: 'admin', targetUid: 'a2', targetRole: 'admin', action: 'set_ban' }).allowed,
      true,
    );
    assert.equal(
      validateRoleAction({ actorUid: 'a1', actorRole: 'admin', targetUid: 'o1', targetRole: 'owner', action: 'lookup_player' }).allowed,
      true,
    );

    // Owner can promote/demote admins and execute commands, but cannot demote/ban self or another owner
    assert.equal(
      validateRoleAction({ actorUid: 'o1', actorRole: 'owner', targetUid: 'p1', targetRole: 'player', action: 'promote_admin' }).allowed,
      true,
    );
    assert.equal(
      validateRoleAction({ actorUid: 'o1', actorRole: 'owner', targetUid: 'a1', targetRole: 'admin', action: 'demote_admin' }).allowed,
      true,
    );
    assert.equal(
      validateRoleAction({ actorUid: 'o1', actorRole: 'owner', targetUid: 'o1', targetRole: 'owner', action: 'demote_admin' }).allowed,
      false,
    );
    assert.equal(
      validateRoleAction({ actorUid: 'o1', actorRole: 'owner', targetUid: 'o1', targetRole: 'owner', action: 'set_ban' }).allowed,
      false,
    );
  });

  it('caps match rewards server-side and computes levels accurately', () => {
    assert.equal(computeValidatedMatchReward({ modeId: 'training', won: true, playerKills: 50 }).silverEarned, 0);
    const tdmWin = computeValidatedMatchReward({ modeId: 'tdm100', won: true, playerKills: 999 });
    assert.equal(tdmWin.cappedKills, 100);
    assert.equal(tdmWin.silverEarned, 100 * 50 + 150 + 300 + 500);
    assert.equal(computeLevelFromXp(0), 1);
    assert.equal(computeLevelFromXp(250), 2);
    assert.equal(computeLevelFromXp(750), 3);
    assert.equal(safeEqualStrings('abc', 'abc'), true);
    assert.equal(safeEqualStrings('abc', 'abd'), false);
  });
});
