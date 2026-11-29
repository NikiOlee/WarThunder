"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.NICKNAME_REGEX = exports.NICKNAME_MAX_LEN = exports.NICKNAME_MIN_LEN = exports.OTP_LOCKOUT_MS = exports.OTP_MAX_ATTEMPTS = exports.OTP_MAX_SENDS_PER_WINDOW = exports.OTP_RATE_WINDOW_MS = exports.OTP_RESEND_COOLDOWN_MS = exports.OTP_TTL_MS = void 0;
exports.validateNicknameServer = validateNicknameServer;
exports.generateSixDigitCode = generateSixDigitCode;
exports.generateSalt = generateSalt;
exports.hashVerificationCode = hashVerificationCode;
exports.verifyCodeHash = verifyCodeHash;
exports.safeEqualStrings = safeEqualStrings;
exports.evaluateSendRateLimit = evaluateSendRateLimit;
exports.evaluateVerifyAttempt = evaluateVerifyAttempt;
exports.validateRoleAction = validateRoleAction;
exports.computeLevelFromXp = computeLevelFromXp;
exports.computeValidatedMatchReward = computeValidatedMatchReward;
const crypto = __importStar(require("node:crypto"));
const tanksCatalog_1 = require("./tanksCatalog");
exports.OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
exports.OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
exports.OTP_RATE_WINDOW_MS = 15 * 60 * 1000; // 15 minutes
exports.OTP_MAX_SENDS_PER_WINDOW = 5;
exports.OTP_MAX_ATTEMPTS = 5;
exports.OTP_LOCKOUT_MS = 5 * 60 * 1000; // 5 minutes lockout on brute force
exports.NICKNAME_MIN_LEN = 3;
exports.NICKNAME_MAX_LEN = 20;
exports.NICKNAME_REGEX = /^[a-zA-Z0-9а-яА-ЯёЁ_\-]{3,20}$/;
function validateNicknameServer(raw) {
    if (typeof raw !== 'string') {
        return { ok: false, nickname: '', nicknameLower: '', error: 'Никнейм должен быть строкой.' };
    }
    const nickname = raw.trim();
    if (nickname.length < exports.NICKNAME_MIN_LEN || nickname.length > exports.NICKNAME_MAX_LEN) {
        return {
            ok: false,
            nickname: '',
            nicknameLower: '',
            error: `Длина никнейма должна быть от ${exports.NICKNAME_MIN_LEN} до ${exports.NICKNAME_MAX_LEN} символов.`,
        };
    }
    if (!exports.NICKNAME_REGEX.test(nickname)) {
        return {
            ok: false,
            nickname: '',
            nicknameLower: '',
            error: 'Никнейм может содержать только буквы (латиница/кириллица), цифры, _ и -.',
        };
    }
    return { ok: true, nickname, nicknameLower: nickname.toLowerCase() };
}
function generateSixDigitCode() {
    return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
}
function generateSalt() {
    return crypto.randomBytes(16).toString('hex');
}
function hashVerificationCode(code, salt, uid, pepper = '') {
    return crypto.scryptSync(`${code}:${pepper}`, `${uid}:${salt}`, 32).toString('hex');
}
function verifyCodeHash(code, salt, uid, expectedHexHash, pepper = '') {
    if (!/^\d{6}$/.test(code) || !expectedHexHash || expectedHexHash.length !== 64) {
        return false;
    }
    const actualBuf = Buffer.from(hashVerificationCode(code, salt, uid, pepper), 'hex');
    const expectedBuf = Buffer.from(expectedHexHash, 'hex');
    if (actualBuf.length !== expectedBuf.length) {
        return false;
    }
    return crypto.timingSafeEqual(actualBuf, expectedBuf);
}
function safeEqualStrings(a, b) {
    const bufA = crypto.createHash('sha256').update(a).digest();
    const bufB = crypto.createHash('sha256').update(b).digest();
    return crypto.timingSafeEqual(bufA, bufB);
}
function evaluateSendRateLimit(input) {
    const { nowMs, lastSentAtMs, windowStartMs, sendCountInWindow, lockedUntilMs } = input;
    if (lockedUntilMs > nowMs) {
        return {
            allowed: false,
            reason: 'locked',
            waitSeconds: Math.ceil((lockedUntilMs - nowMs) / 1000),
            nextWindowStartMs: windowStartMs,
            nextSendCount: sendCountInWindow,
        };
    }
    if (lastSentAtMs > 0 && nowMs - lastSentAtMs < exports.OTP_RESEND_COOLDOWN_MS) {
        return {
            allowed: false,
            reason: 'cooldown',
            waitSeconds: Math.ceil((exports.OTP_RESEND_COOLDOWN_MS - (nowMs - lastSentAtMs)) / 1000),
            nextWindowStartMs: windowStartMs,
            nextSendCount: sendCountInWindow,
        };
    }
    const windowExpired = windowStartMs <= 0 || nowMs - windowStartMs >= exports.OTP_RATE_WINDOW_MS;
    const activeCount = windowExpired ? 0 : sendCountInWindow;
    const nextWindowStartMs = windowExpired ? nowMs : windowStartMs;
    if (activeCount >= exports.OTP_MAX_SENDS_PER_WINDOW) {
        return {
            allowed: false,
            reason: 'rate_limit',
            waitSeconds: Math.ceil((exports.OTP_RATE_WINDOW_MS - (nowMs - nextWindowStartMs)) / 1000),
            nextWindowStartMs,
            nextSendCount: activeCount,
        };
    }
    return {
        allowed: true,
        waitSeconds: 0,
        nextWindowStartMs,
        nextSendCount: activeCount + 1,
    };
}
function evaluateVerifyAttempt(input) {
    if (input.lockedUntilMs > input.nowMs) {
        return {
            allowed: false,
            reason: 'locked',
            waitSeconds: Math.ceil((input.lockedUntilMs - input.nowMs) / 1000),
        };
    }
    if (!input.hasActiveHash) {
        return { allowed: false, reason: 'no_code' };
    }
    if (input.expiresAtMs <= input.nowMs) {
        return { allowed: false, reason: 'expired' };
    }
    if (input.attempts >= input.maxAttempts) {
        return { allowed: false, reason: 'too_many_attempts' };
    }
    return { allowed: true };
}
function validateRoleAction(params) {
    const { actorUid, actorRole, targetUid, targetRole, action } = params;
    if (actorRole === 'player') {
        return { allowed: false, reason: 'Недостаточно прав: требуется роль администратора.' };
    }
    if (action === 'list_admins') {
        return { allowed: true };
    }
    if (action === 'promote_admin' || action === 'demote_admin') {
        if (actorRole !== 'owner') {
            return { allowed: false, reason: 'Только главный администратор (owner) может назначать или снимать админов.' };
        }
        if (targetUid && targetUid === actorUid) {
            return { allowed: false, reason: 'Владелец не может изменить собственную роль.' };
        }
        if (targetRole === 'owner') {
            return { allowed: false, reason: 'Нельзя изменить права главного администратора.' };
        }
        return { allowed: true };
    }
    // Allowed admin commands
    if (actorRole === 'admin') {
        if (targetRole === 'owner') {
            return { allowed: false, reason: 'Администратор не может воздействовать на главного администратора.' };
        }
        if (action !== 'lookup_player' && targetRole === 'admin' && targetUid !== actorUid) {
            return { allowed: false, reason: 'Обычный администратор не может изменять других администраторов.' };
        }
        if (action === 'set_ban' && targetUid === actorUid) {
            return { allowed: false, reason: 'Нельзя заблокировать самого себя.' };
        }
    }
    if (actorRole === 'owner' && action === 'set_ban' && targetUid === actorUid) {
        return { allowed: false, reason: 'Владелец не может заблокировать самого себя.' };
    }
    return { allowed: true };
}
function computeLevelFromXp(xp) {
    const safeXp = Math.max(0, Math.floor(Number.isFinite(xp) ? xp : 0));
    let level = 1;
    let remaining = safeXp;
    while (level < 100) {
        const needed = 250 * level;
        if (remaining < needed)
            break;
        remaining -= needed;
        level += 1;
    }
    return level;
}
function computeValidatedMatchReward(params) {
    const cap = tanksCatalog_1.SERVER_MODE_REWARDS[params.modeId];
    if (!cap || !cap.silverRewards) {
        return { silverEarned: 0, xpEarned: 0, cappedKills: 0 };
    }
    const rawKills = Math.max(0, Math.floor(Number.isFinite(params.playerKills) ? params.playerKills : 0));
    const cappedKills = Math.min(rawKills, cap.maxKillsPerMatch);
    let silverEarned = cappedKills * 50;
    if (params.modeId === 'tdm100') {
        if (cappedKills >= 10)
            silverEarned += 150;
        if (cappedKills >= 20)
            silverEarned += 300;
    }
    if (params.won && !params.abandoned) {
        silverEarned += cap.victoryReward;
    }
    const xpEarned = cappedKills * 30 + (params.won && !params.abandoned ? 120 : 25);
    return { silverEarned, xpEarned, cappedKills };
}
//# sourceMappingURL=security.js.map