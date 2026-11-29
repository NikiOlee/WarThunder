"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.recordMatchResult = exports.purchaseTank = exports.adminExecuteCommand = exports.demoteAdminByNickname = exports.promoteAdminByNickname = exports.listAdmins = exports.claimInitialOwner = exports.verifyEmailCode = exports.sendVerificationCode = exports.registerProfile = exports.checkNicknameAvailability = void 0;
const app_1 = require("firebase-admin/app");
const auth_1 = require("firebase-admin/auth");
const firestore_1 = require("firebase-admin/firestore");
const https_1 = require("firebase-functions/v2/https");
const options_1 = require("firebase-functions/v2/options");
const params_1 = require("firebase-functions/params");
const nodemailer_1 = __importDefault(require("nodemailer"));
const security_1 = require("./security");
const tanksCatalog_1 = require("./tanksCatalog");
(0, options_1.setGlobalOptions)({ region: 'europe-west1', maxInstances: 20 });
const FIRESTORE_DATABASE_ID = process.env.FIRESTORE_DATABASE_ID || 'ai-studio-warthunder-a74a5def-f923-4557-9b8f-a1e2f220865a';
const app = (0, app_1.getApps)().length ? (0, app_1.getApps)()[0] : (0, app_1.initializeApp)();
const db = FIRESTORE_DATABASE_ID && FIRESTORE_DATABASE_ID !== '(default)'
    ? (0, firestore_1.getFirestore)(app, FIRESTORE_DATABASE_ID)
    : (0, firestore_1.getFirestore)(app);
const adminAuth = (0, auth_1.getAuth)(app);
const smtpHostSecret = (0, params_1.defineSecret)('SMTP_HOST');
const smtpUserSecret = (0, params_1.defineSecret)('SMTP_USER');
const smtpPassSecret = (0, params_1.defineSecret)('SMTP_PASS');
const smtpFromSecret = (0, params_1.defineSecret)('SMTP_FROM');
const emailPepperSecret = (0, params_1.defineSecret)('EMAIL_CODE_PEPPER');
const ownerBootstrapSecret = (0, params_1.defineSecret)('OWNER_BOOTSTRAP_SECRET');
const smtpPortParam = (0, params_1.defineString)('SMTP_PORT', { default: '465' });
const ownerEmailParam = (0, params_1.defineString)('OWNER_EMAIL', { default: '' });
const DEFAULT_CLIENT_SETTINGS = {
    language: 'ru',
    languageChosen: true,
    controlMode: 'pc',
    controlChosen: true,
};
function requireAuthUid(auth) {
    if (!auth?.uid) {
        throw new https_1.HttpsError('unauthenticated', 'Требуется авторизация.');
    }
    return auth.uid;
}
async function getCallerRoleAndVerification(uid) {
    const [userSnap, adminSnap] = await Promise.all([
        db.collection('users').doc(uid).get(),
        db.collection('admins').doc(uid).get(),
    ]);
    if (!userSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Профиль игрока не найден.');
    }
    const userData = userSnap.data();
    const authUser = await adminAuth.getUser(uid);
    const emailVerified = Boolean(authUser.emailVerified && userData.emailVerified);
    let role = 'player';
    if (adminSnap.exists) {
        const adminRole = adminSnap.data()?.role;
        if (adminRole === 'owner' || adminRole === 'admin') {
            role = adminRole;
        }
    }
    return {
        role,
        emailVerified,
        banned: Boolean(userData.banned),
        nickname: String(userData.nickname || ''),
    };
}
exports.checkNicknameAvailability = (0, https_1.onCall)({ cors: true }, async (request) => {
    const nickCheck = (0, security_1.validateNicknameServer)(request.data?.nickname);
    if (!nickCheck.ok) {
        return { available: false, reason: nickCheck.error || 'Некорректный никнейм.' };
    }
    const snap = await db.collection('nicknames').doc(nickCheck.nicknameLower).get();
    return {
        available: !snap.exists,
        reason: snap.exists ? 'Этот никнейм уже занят.' : null,
    };
});
exports.registerProfile = (0, https_1.onCall)({ cors: true }, async (request) => {
    const uid = requireAuthUid(request.auth);
    const email = String(request.auth?.token?.email || '').trim().toLowerCase();
    if (!email) {
        throw new https_1.HttpsError('invalid-argument', 'У аккаунта отсутствует электронная почта.');
    }
    const nickCheck = (0, security_1.validateNicknameServer)(request.data?.nickname);
    if (!nickCheck.ok) {
        throw new https_1.HttpsError('invalid-argument', nickCheck.error || 'Некорректный никнейм.');
    }
    const reservedOwnerEmail = ownerEmailParam.value().trim().toLowerCase();
    if (reservedOwnerEmail && nickCheck.nicknameLower === 'thetrueadmin' && email !== reservedOwnerEmail) {
        throw new https_1.HttpsError('permission-denied', 'Этот никнейм зарезервирован для главного администратора.');
    }
    const userRef = db.collection('users').doc(uid);
    const nickRef = db.collection('nicknames').doc(nickCheck.nicknameLower);
    await db.runTransaction(async (tx) => {
        const [existingUser, existingNick] = await Promise.all([tx.get(userRef), tx.get(nickRef)]);
        if (existingUser.exists) {
            throw new https_1.HttpsError('already-exists', 'Профиль игрока уже создан.');
        }
        if (existingNick.exists) {
            throw new https_1.HttpsError('already-exists', 'Этот никнейм уже занят. Выберите другой.');
        }
        const now = firestore_1.FieldValue.serverTimestamp();
        tx.set(nickRef, {
            uid,
            nickname: nickCheck.nickname,
            createdAt: now,
        });
        tx.set(userRef, {
            uid,
            nickname: nickCheck.nickname,
            nicknameLower: nickCheck.nicknameLower,
            role: 'player',
            money: 0,
            level: 1,
            xp: 0,
            emailVerified: false,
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
            settings: DEFAULT_CLIENT_SETTINGS,
            createdAt: now,
            updatedAt: now,
        });
    });
    await adminAuth.updateUser(uid, {
        displayName: nickCheck.nickname,
        emailVerified: false,
    });
    return {
        ok: true,
        nickname: nickCheck.nickname,
        role: 'player',
    };
});
exports.sendVerificationCode = (0, https_1.onCall)({
    cors: true,
    secrets: [smtpHostSecret, smtpUserSecret, smtpPassSecret, smtpFromSecret, emailPepperSecret],
}, async (request) => {
    const uid = requireAuthUid(request.auth);
    const authUser = await adminAuth.getUser(uid);
    const email = (authUser.email || '').trim().toLowerCase();
    if (!email) {
        throw new https_1.HttpsError('failed-precondition', 'У аккаунта не указан email.');
    }
    const userSnap = await db.collection('users').doc(uid).get();
    if (!userSnap.exists) {
        throw new https_1.HttpsError('not-found', 'Сначала завершите создание профиля.');
    }
    if (authUser.emailVerified && userSnap.data()?.emailVerified === true) {
        return { ok: true, alreadyVerified: true };
    }
    const smtpHost = smtpHostSecret.value().trim();
    const smtpUser = smtpUserSecret.value().trim();
    const smtpPass = smtpPassSecret.value().trim();
    const smtpFrom = smtpFromSecret.value().trim() || smtpUser;
    const smtpPort = Number.parseInt(smtpPortParam.value() || '465', 10) || 465;
    const pepper = emailPepperSecret.value().trim();
    if (!smtpHost || !smtpUser || !smtpPass) {
        throw new https_1.HttpsError('failed-precondition', 'Почтовый сервис (SMTP) ещё не настроен на сервере. Обратитесь к администратору.');
    }
    const verRef = db.collection('emailVerifications').doc(uid);
    const code = (0, security_1.generateSixDigitCode)();
    const salt = (0, security_1.generateSalt)();
    const codeHash = (0, security_1.hashVerificationCode)(code, salt, uid, pepper);
    const nowMs = Date.now();
    await db.runTransaction(async (tx) => {
        const snap = await tx.get(verRef);
        const data = snap.exists ? snap.data() : {};
        const lastSentAtMs = data.lastSentAt instanceof firestore_1.Timestamp ? data.lastSentAt.toMillis() : 0;
        const windowStartMs = data.sendCountWindowStart instanceof firestore_1.Timestamp ? data.sendCountWindowStart.toMillis() : 0;
        const lockedUntilMs = data.lockedUntil instanceof firestore_1.Timestamp ? data.lockedUntil.toMillis() : 0;
        const sendCountInWindow = typeof data.sendCountInWindow === 'number' ? data.sendCountInWindow : 0;
        const decision = (0, security_1.evaluateSendRateLimit)({
            nowMs,
            lastSentAtMs,
            windowStartMs,
            sendCountInWindow,
            lockedUntilMs,
        });
        if (!decision.allowed) {
            if (decision.reason === 'locked') {
                throw new https_1.HttpsError('resource-exhausted', `Слишком много неверных попыток. Повторите через ${decision.waitSeconds} сек.`);
            }
            if (decision.reason === 'cooldown') {
                throw new https_1.HttpsError('resource-exhausted', `Подождите ${decision.waitSeconds} сек. перед повторной отправкой кода.`);
            }
            throw new https_1.HttpsError('resource-exhausted', `Превышен лимит отправок кода. Попробуйте снова через ${decision.waitSeconds} сек.`);
        }
        tx.set(verRef, {
            uid,
            codeHash,
            salt,
            attempts: 0,
            maxAttempts: security_1.OTP_MAX_ATTEMPTS,
            expiresAt: firestore_1.Timestamp.fromMillis(nowMs + security_1.OTP_TTL_MS),
            lastSentAt: firestore_1.Timestamp.fromMillis(nowMs),
            sendCountWindowStart: firestore_1.Timestamp.fromMillis(decision.nextWindowStartMs),
            sendCountInWindow: decision.nextSendCount,
            lockedUntil: null,
            verified: false,
        });
    });
    const transporter = nodemailer_1.default.createTransport({
        host: smtpHost,
        port: smtpPort,
        secure: smtpPort === 465,
        auth: {
            user: smtpUser,
            pass: smtpPass,
        },
    });
    const nickname = String(userSnap.data()?.nickname || 'Боец');
    try {
        await transporter.sendMail({
            from: smtpFrom,
            to: email,
            subject: 'IRON & SKY — Код подтверждения почты',
            text: `Привет, ${nickname}!\n\nВаш код подтверждения почты в IRON & SKY: ${code}\nКод действует 10 минут. Никому не сообщайте этот код.`,
            html: `
          <div style="font-family:Consolas,monospace;background:#10150c;color:#e8e6d8;padding:24px;border:1px solid #5f6b50;max-width:480px;">
            <h2 style="color:#ffd27a;letter-spacing:4px;margin:0 0 12px;">IRON &amp; SKY</h2>
            <p style="margin:0 0 14px;">Привет, <b>${nickname}</b>! Введите этот 6-значный код для подтверждения почты:</p>
            <div style="font-size:32px;letter-spacing:8px;font-weight:bold;color:#ffd27a;background:#1b2214;border:1px solid #8a8c5a;padding:14px 18px;text-align:center;margin:16px 0;">
              ${code}
            </div>
            <p style="font-size:12px;color:#9aa58a;margin:0;">Код действителен 10 минут. Если вы не регистрировались в IRON &amp; SKY, просто проигнорируйте письмо.</p>
          </div>
        `,
        });
    }
    catch (err) {
        // Clear active code if email failed to send so the user can retry after SMTP fix
        await verRef.set({ lastSentAt: firestore_1.Timestamp.fromMillis(0), codeHash: '' }, { merge: true });
        throw new https_1.HttpsError('internal', `Не удалось отправить письмо с кодом: ${err.message || 'ошибка SMTP'}.`);
    }
    return {
        ok: true,
        cooldownSeconds: 60,
        expiresInSeconds: Math.floor(security_1.OTP_TTL_MS / 1000),
    };
});
exports.verifyEmailCode = (0, https_1.onCall)({
    cors: true,
    secrets: [emailPepperSecret],
}, async (request) => {
    const uid = requireAuthUid(request.auth);
    const code = String(request.data?.code || '').trim();
    if (!/^\d{6}$/.test(code)) {
        throw new https_1.HttpsError('invalid-argument', 'Введите корректный 6-значный цифровой код.');
    }
    const pepper = emailPepperSecret.value().trim();
    const verRef = db.collection('emailVerifications').doc(uid);
    const userRef = db.collection('users').doc(uid);
    const nowMs = Date.now();
    const outcome = await db.runTransaction(async (tx) => {
        const [verSnap, userSnap] = await Promise.all([tx.get(verRef), tx.get(userRef)]);
        if (!userSnap.exists) {
            throw new https_1.HttpsError('not-found', 'Профиль игрока не найден.');
        }
        if (!verSnap.exists) {
            throw new https_1.HttpsError('failed-precondition', 'Код подтверждения не запрашивался. Нажмите «Отправить код».');
        }
        const data = verSnap.data();
        const expiresAtMs = data.expiresAt instanceof firestore_1.Timestamp ? data.expiresAt.toMillis() : 0;
        const lockedUntilMs = data.lockedUntil instanceof firestore_1.Timestamp ? data.lockedUntil.toMillis() : 0;
        const attempts = typeof data.attempts === 'number' ? data.attempts : 0;
        const maxAttempts = typeof data.maxAttempts === 'number' ? data.maxAttempts : security_1.OTP_MAX_ATTEMPTS;
        const codeHash = typeof data.codeHash === 'string' ? data.codeHash : '';
        const salt = typeof data.salt === 'string' ? data.salt : '';
        const decision = (0, security_1.evaluateVerifyAttempt)({
            nowMs,
            expiresAtMs,
            attempts,
            maxAttempts,
            lockedUntilMs,
            hasActiveHash: Boolean(codeHash && salt),
        });
        if (!decision.allowed) {
            if (decision.reason === 'locked') {
                return {
                    ok: false,
                    errorCode: 'resource-exhausted',
                    message: `Слишком много неверных попыток. Попробуйте через ${decision.waitSeconds} сек.`,
                };
            }
            if (decision.reason === 'expired') {
                return {
                    ok: false,
                    errorCode: 'deadline-exceeded',
                    message: 'Срок действия кода истёк. Запросите новый код.',
                };
            }
            if (decision.reason === 'too_many_attempts') {
                return {
                    ok: false,
                    errorCode: 'resource-exhausted',
                    message: 'Превышено количество попыток. Запросите новый код.',
                };
            }
            return {
                ok: false,
                errorCode: 'failed-precondition',
                message: 'Активный код не найден. Запросите новый код.',
            };
        }
        const matched = (0, security_1.verifyCodeHash)(code, salt, uid, codeHash, pepper);
        if (!matched) {
            const nextAttempts = attempts + 1;
            const exhausted = nextAttempts >= maxAttempts;
            tx.update(verRef, {
                attempts: nextAttempts,
                ...(exhausted
                    ? {
                        codeHash: '',
                        lockedUntil: firestore_1.Timestamp.fromMillis(nowMs + security_1.OTP_LOCKOUT_MS),
                    }
                    : {}),
            });
            return {
                ok: false,
                errorCode: (exhausted ? 'resource-exhausted' : 'invalid-argument'),
                message: exhausted
                    ? 'Превышен лимит попыток (5). Код аннулирован, подождите 5 минут и запросите новый.'
                    : `Неверный код. Осталось попыток: ${maxAttempts - nextAttempts}.`,
            };
        }
        tx.update(verRef, {
            verified: true,
            codeHash: '',
            attempts: 0,
            lockedUntil: null,
        });
        tx.update(userRef, {
            emailVerified: true,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        return { ok: true };
    });
    if (!outcome.ok) {
        throw new https_1.HttpsError(outcome.errorCode, outcome.message);
    }
    await adminAuth.updateUser(uid, { emailVerified: true });
    return { ok: true, emailVerified: true };
});
exports.claimInitialOwner = (0, https_1.onCall)({
    cors: true,
    secrets: [ownerBootstrapSecret],
}, async (request) => {
    const uid = requireAuthUid(request.auth);
    const providedSecret = String(request.data?.bootstrapSecret || '').trim();
    const expectedSecret = ownerBootstrapSecret.value().trim();
    if (!expectedSecret) {
        throw new https_1.HttpsError('failed-precondition', 'Секрет первоначального назначения владельца не настроен.');
    }
    if (!providedSecret || !(0, security_1.safeEqualStrings)(providedSecret, expectedSecret)) {
        throw new https_1.HttpsError('permission-denied', 'Неверный ключ активации владельца.');
    }
    const authUser = await adminAuth.getUser(uid);
    if (!authUser.emailVerified) {
        throw new https_1.HttpsError('failed-precondition', 'Сначала подтвердите электронную почту.');
    }
    const reservedOwnerEmail = ownerEmailParam.value().trim().toLowerCase();
    const userEmail = (authUser.email || '').trim().toLowerCase();
    if (reservedOwnerEmail && userEmail !== reservedOwnerEmail) {
        throw new https_1.HttpsError('permission-denied', 'Почта аккаунта не совпадает с OWNER_EMAIL.');
    }
    const bootstrapRef = db.collection('system').doc('adminBootstrap');
    const userRef = db.collection('users').doc(uid);
    const adminRef = db.collection('admins').doc(uid);
    const nickname = await db.runTransaction(async (tx) => {
        const [bootSnap, userSnap] = await Promise.all([tx.get(bootstrapRef), tx.get(userRef)]);
        if (bootSnap.exists && bootSnap.data()?.ownerClaimed === true) {
            throw new https_1.HttpsError('already-exists', 'Главный администратор уже назначен.');
        }
        if (!userSnap.exists) {
            throw new https_1.HttpsError('not-found', 'Профиль игрока не найден.');
        }
        const userData = userSnap.data();
        if (!userData.emailVerified) {
            throw new https_1.HttpsError('failed-precondition', 'Сначала подтвердите почту 6-значным кодом.');
        }
        const nick = String(userData.nickname || '');
        if (nick !== 'TheTrueAdmin') {
            throw new https_1.HttpsError('permission-denied', 'Первоначальное назначение владельца доступно только аккаунту TheTrueAdmin.');
        }
        const now = firestore_1.FieldValue.serverTimestamp();
        tx.set(bootstrapRef, {
            ownerClaimed: true,
            ownerUid: uid,
            claimedAt: now,
        });
        tx.update(userRef, {
            role: 'owner',
            updatedAt: now,
        });
        tx.set(adminRef, {
            uid,
            nickname: nick,
            role: 'owner',
            assignedBy: 'system-bootstrap',
            assignedAt: now,
        });
        return nick;
    });
    await adminAuth.setCustomUserClaims(uid, { role: 'owner' });
    return { ok: true, role: 'owner', nickname };
});
exports.listAdmins = (0, https_1.onCall)({ cors: true }, async (request) => {
    const uid = requireAuthUid(request.auth);
    const caller = await getCallerRoleAndVerification(uid);
    if (!caller.emailVerified) {
        throw new https_1.HttpsError('failed-precondition', 'Подтвердите электронную почту.');
    }
    const check = (0, security_1.validateRoleAction)({
        actorUid: uid,
        actorRole: caller.role,
        action: 'list_admins',
    });
    if (!check.allowed) {
        throw new https_1.HttpsError('permission-denied', check.reason || 'Доступ запрещён.');
    }
    const snap = await db.collection('admins').get();
    const admins = snap.docs
        .map((d) => {
        const data = d.data();
        return {
            uid: String(data.uid || d.id),
            nickname: String(data.nickname || ''),
            role: data.role === 'owner' ? 'owner' : 'admin',
            assignedBy: String(data.assignedBy || ''),
            assignedAtMs: data.assignedAt instanceof firestore_1.Timestamp ? data.assignedAt.toMillis() : 0,
        };
    })
        .sort((a, b) => {
        if (a.role !== b.role)
            return a.role === 'owner' ? -1 : 1;
        return a.nickname.localeCompare(b.nickname, 'ru');
    });
    return { ok: true, admins };
});
exports.promoteAdminByNickname = (0, https_1.onCall)({ cors: true }, async (request) => {
    const actorUid = requireAuthUid(request.auth);
    const caller = await getCallerRoleAndVerification(actorUid);
    if (!caller.emailVerified) {
        throw new https_1.HttpsError('failed-precondition', 'Подтвердите электронную почту.');
    }
    if (caller.role !== 'owner') {
        throw new https_1.HttpsError('permission-denied', 'Назначать администраторов может только владелец (owner).');
    }
    const nickCheck = (0, security_1.validateNicknameServer)(request.data?.nickname);
    if (!nickCheck.ok) {
        throw new https_1.HttpsError('invalid-argument', nickCheck.error || 'Некорректный никнейм.');
    }
    const nickSnap = await db.collection('nicknames').doc(nickCheck.nicknameLower).get();
    if (!nickSnap.exists) {
        throw new https_1.HttpsError('not-found', `Игрок с никнеймом "${nickCheck.nickname}" не найден.`);
    }
    const targetUid = String(nickSnap.data()?.uid || '');
    const targetUserRef = db.collection('users').doc(targetUid);
    const targetAdminRef = db.collection('admins').doc(targetUid);
    const result = await db.runTransaction(async (tx) => {
        const [targetUserSnap, targetAdminSnap] = await Promise.all([tx.get(targetUserRef), tx.get(targetAdminRef)]);
        if (!targetUserSnap.exists) {
            throw new https_1.HttpsError('not-found', 'Профиль игрока не найден.');
        }
        const targetData = targetUserSnap.data();
        const currentRole = targetAdminSnap.exists && targetAdminSnap.data()?.role === 'owner'
            ? 'owner'
            : targetAdminSnap.exists
                ? 'admin'
                : 'player';
        const check = (0, security_1.validateRoleAction)({
            actorUid,
            actorRole: caller.role,
            targetUid,
            targetRole: currentRole,
            action: 'promote_admin',
        });
        if (!check.allowed) {
            throw new https_1.HttpsError('permission-denied', check.reason || 'Действие запрещено.');
        }
        if (currentRole === 'admin') {
            throw new https_1.HttpsError('already-exists', `Игрок ${targetData.nickname} уже является администратором.`);
        }
        const now = firestore_1.FieldValue.serverTimestamp();
        tx.update(targetUserRef, { role: 'admin', updatedAt: now });
        tx.set(targetAdminRef, {
            uid: targetUid,
            nickname: String(targetData.nickname),
            role: 'admin',
            assignedBy: caller.nickname || actorUid,
            assignedAt: now,
        });
        return { uid: targetUid, nickname: String(targetData.nickname) };
    });
    await adminAuth.setCustomUserClaims(result.uid, { role: 'admin' });
    return { ok: true, uid: result.uid, nickname: result.nickname, role: 'admin' };
});
exports.demoteAdminByNickname = (0, https_1.onCall)({ cors: true }, async (request) => {
    const actorUid = requireAuthUid(request.auth);
    const caller = await getCallerRoleAndVerification(actorUid);
    if (!caller.emailVerified) {
        throw new https_1.HttpsError('failed-precondition', 'Подтвердите электронную почту.');
    }
    if (caller.role !== 'owner') {
        throw new https_1.HttpsError('permission-denied', 'Снимать права администратора может только владелец (owner).');
    }
    const nickCheck = (0, security_1.validateNicknameServer)(request.data?.nickname);
    if (!nickCheck.ok) {
        throw new https_1.HttpsError('invalid-argument', nickCheck.error || 'Некорректный никнейм.');
    }
    const nickSnap = await db.collection('nicknames').doc(nickCheck.nicknameLower).get();
    if (!nickSnap.exists) {
        throw new https_1.HttpsError('not-found', `Игрок с никнеймом "${nickCheck.nickname}" не найден.`);
    }
    const targetUid = String(nickSnap.data()?.uid || '');
    const targetUserRef = db.collection('users').doc(targetUid);
    const targetAdminRef = db.collection('admins').doc(targetUid);
    const result = await db.runTransaction(async (tx) => {
        const [targetUserSnap, targetAdminSnap] = await Promise.all([tx.get(targetUserRef), tx.get(targetAdminRef)]);
        if (!targetUserSnap.exists) {
            throw new https_1.HttpsError('not-found', 'Профиль игрока не найден.');
        }
        const targetData = targetUserSnap.data();
        const currentRole = targetAdminSnap.exists && targetAdminSnap.data()?.role === 'owner'
            ? 'owner'
            : targetAdminSnap.exists
                ? 'admin'
                : 'player';
        const check = (0, security_1.validateRoleAction)({
            actorUid,
            actorRole: caller.role,
            targetUid,
            targetRole: currentRole,
            action: 'demote_admin',
        });
        if (!check.allowed) {
            throw new https_1.HttpsError('permission-denied', check.reason || 'Действие запрещено.');
        }
        if (currentRole !== 'admin') {
            throw new https_1.HttpsError('failed-precondition', `Игрок ${targetData.nickname} не является администратором.`);
        }
        tx.update(targetUserRef, { role: 'player', updatedAt: firestore_1.FieldValue.serverTimestamp() });
        tx.delete(targetAdminRef);
        return { uid: targetUid, nickname: String(targetData.nickname) };
    });
    await adminAuth.setCustomUserClaims(result.uid, { role: 'player' });
    return { ok: true, uid: result.uid, nickname: result.nickname, role: 'player' };
});
exports.adminExecuteCommand = (0, https_1.onCall)({ cors: true }, async (request) => {
    const actorUid = requireAuthUid(request.auth);
    const caller = await getCallerRoleAndVerification(actorUid);
    if (!caller.emailVerified) {
        throw new https_1.HttpsError('failed-precondition', 'Подтвердите электронную почту.');
    }
    if (caller.role === 'player') {
        throw new https_1.HttpsError('permission-denied', 'Доступ к административным командам запрещён.');
    }
    const action = String(request.data?.action || '');
    const allowedActions = [
        'lookup_player',
        'grant_silver',
        'set_level',
        'grant_tank',
        'reset_stats',
        'set_ban',
    ];
    if (!allowedActions.includes(action)) {
        throw new https_1.HttpsError('invalid-argument', 'Неизвестная административная команда.');
    }
    const nickCheck = (0, security_1.validateNicknameServer)(request.data?.targetNickname);
    if (!nickCheck.ok) {
        throw new https_1.HttpsError('invalid-argument', nickCheck.error || 'Укажите корректный никнейм цели.');
    }
    const nickSnap = await db.collection('nicknames').doc(nickCheck.nicknameLower).get();
    if (!nickSnap.exists) {
        throw new https_1.HttpsError('not-found', `Игрок "${nickCheck.nickname}" не найден.`);
    }
    const targetUid = String(nickSnap.data()?.uid || '');
    const targetUserRef = db.collection('users').doc(targetUid);
    const targetAdminRef = db.collection('admins').doc(targetUid);
    const summary = await db.runTransaction(async (tx) => {
        const [targetUserSnap, targetAdminSnap] = await Promise.all([tx.get(targetUserRef), tx.get(targetAdminRef)]);
        if (!targetUserSnap.exists) {
            throw new https_1.HttpsError('not-found', 'Профиль цели не найден.');
        }
        const targetData = targetUserSnap.data();
        const targetRole = targetAdminSnap.exists && targetAdminSnap.data()?.role === 'owner'
            ? 'owner'
            : targetAdminSnap.exists
                ? 'admin'
                : 'player';
        const check = (0, security_1.validateRoleAction)({
            actorUid,
            actorRole: caller.role,
            targetUid,
            targetRole,
            action,
        });
        if (!check.allowed) {
            throw new https_1.HttpsError('permission-denied', check.reason || 'Недостаточно прав.');
        }
        let nextMoney = Number(targetData.money || 0);
        let nextLevel = Number(targetData.level || 1);
        let nextBanned = Boolean(targetData.banned);
        let nextOwnedTanks = Array.isArray(targetData.ownedTanks) ? [...targetData.ownedTanks] : ['t55'];
        let nextStats = targetData.stats || {
            shots: 0,
            hits: 0,
            pens: 0,
            kills: 0,
            deaths: 0,
            damageDealt: 0,
            matches: 0,
            wins: 0,
        };
        const now = firestore_1.FieldValue.serverTimestamp();
        if (action === 'grant_silver') {
            const amount = Math.floor(Number(request.data?.amount));
            const maxDelta = caller.role === 'owner' ? 10_000_000 : 100_000;
            if (!Number.isFinite(amount) || amount === 0 || Math.abs(amount) > maxDelta) {
                throw new https_1.HttpsError('invalid-argument', `Укажите сумму серебра от -${maxDelta} до ${maxDelta}.`);
            }
            nextMoney = Math.max(0, nextMoney + amount);
            tx.update(targetUserRef, { money: nextMoney, updatedAt: now });
        }
        else if (action === 'set_level') {
            const level = Math.floor(Number(request.data?.level));
            if (!Number.isFinite(level) || level < 1 || level > 100) {
                throw new https_1.HttpsError('invalid-argument', 'Уровень должен быть от 1 до 100.');
            }
            nextLevel = level;
            tx.update(targetUserRef, { level: nextLevel, updatedAt: now });
        }
        else if (action === 'grant_tank') {
            const tankId = String(request.data?.tankId || '').trim();
            if (!(tankId in tanksCatalog_1.SERVER_TANK_PRICES)) {
                throw new https_1.HttpsError('invalid-argument', 'Указан неизвестный ID танка.');
            }
            if (!nextOwnedTanks.includes(tankId)) {
                nextOwnedTanks.push(tankId);
            }
            tx.update(targetUserRef, { ownedTanks: nextOwnedTanks, updatedAt: now });
        }
        else if (action === 'reset_stats') {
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
            tx.update(targetUserRef, { stats: nextStats, updatedAt: now });
        }
        else if (action === 'set_ban') {
            nextBanned = Boolean(request.data?.banned);
            tx.update(targetUserRef, { banned: nextBanned, updatedAt: now });
        }
        return {
            uid: targetUid,
            nickname: String(targetData.nickname),
            role: targetRole,
            money: nextMoney,
            level: nextLevel,
            banned: nextBanned,
            emailVerified: Boolean(targetData.emailVerified),
            ownedTanks: nextOwnedTanks,
            stats: nextStats,
        };
    });
    if (action === 'set_ban') {
        await adminAuth.updateUser(summary.uid, { disabled: summary.banned });
    }
    return { ok: true, action, target: summary };
});
exports.purchaseTank = (0, https_1.onCall)({ cors: true }, async (request) => {
    const uid = requireAuthUid(request.auth);
    const caller = await getCallerRoleAndVerification(uid);
    if (!caller.emailVerified) {
        throw new https_1.HttpsError('failed-precondition', 'Подтвердите электронную почту перед покупкой техники.');
    }
    if (caller.banned) {
        throw new https_1.HttpsError('permission-denied', 'Аккаунт заблокирован.');
    }
    const tankId = String(request.data?.tankId || '').trim();
    if (!(tankId in tanksCatalog_1.SERVER_TANK_PRICES)) {
        throw new https_1.HttpsError('invalid-argument', 'Неизвестный танк.');
    }
    const price = tanksCatalog_1.SERVER_TANK_PRICES[tankId];
    const userRef = db.collection('users').doc(uid);
    const result = await db.runTransaction(async (tx) => {
        const snap = await tx.get(userRef);
        if (!snap.exists) {
            throw new https_1.HttpsError('not-found', 'Профиль игрока не найден.');
        }
        const data = snap.data();
        const owned = Array.isArray(data.ownedTanks) ? [...data.ownedTanks] : ['t55'];
        const currentMoney = Number(data.money || 0);
        if (owned.includes(tankId)) {
            throw new https_1.HttpsError('already-exists', 'Этот танк уже находится в вашем ангаре.');
        }
        if (currentMoney < price) {
            throw new https_1.HttpsError('failed-precondition', 'Недостаточно серебра для покупки.');
        }
        const nextMoney = currentMoney - price;
        owned.push(tankId);
        tx.update(userRef, {
            money: nextMoney,
            ownedTanks: owned,
            selectedTankId: tankId,
            updatedAt: firestore_1.FieldValue.serverTimestamp(),
        });
        return { money: nextMoney, ownedTanks: owned, selectedTankId: tankId };
    });
    return { ok: true, ...result };
});
exports.recordMatchResult = (0, https_1.onCall)({ cors: true }, async (request) => {
    const uid = requireAuthUid(request.auth);
    const caller = await getCallerRoleAndVerification(uid);
    if (!caller.emailVerified) {
        throw new https_1.HttpsError('failed-precondition', 'Подтвердите электронную почту.');
    }
    if (caller.banned) {
        throw new https_1.HttpsError('permission-denied', 'Аккаунт заблокирован.');
    }
    const modeId = String(request.data?.modeId || 'tdm100').trim();
    const modeName = String(request.data?.modeName || modeId).slice(0, 80);
    const mapId = String(request.data?.mapId || 'hills').slice(0, 40);
    const mapName = String(request.data?.mapName || '').slice(0, 80);
    const tankId = String(request.data?.tankId || 't55').trim();
    const tankName = String(request.data?.tankName || 'Т-55').slice(0, 60);
    const scoreText = String(request.data?.scoreText || '0 : 0').slice(0, 80);
    const won = Boolean(request.data?.won);
    const abandoned = Boolean(request.data?.abandoned);
    const playerKills = Math.max(0, Math.min(200, Math.floor(Number(request.data?.playerKills || 0))));
    const playerDeaths = Math.max(0, Math.min(200, Math.floor(Number(request.data?.playerDeaths || 0))));
    const shotsDelta = Math.max(0, Math.min(1000, Math.floor(Number(request.data?.shotsDelta || 0))));
    const hitsDelta = Math.max(0, Math.min(shotsDelta, Math.floor(Number(request.data?.hitsDelta || 0))));
    const pensDelta = Math.max(0, Math.min(hitsDelta, Math.floor(Number(request.data?.pensDelta || 0))));
    const damageDelta = Math.max(0, Math.min(150_000, Math.floor(Number(request.data?.damageDelta || 0))));
    const reward = (0, security_1.computeValidatedMatchReward)({
        modeId,
        won,
        playerKills,
        abandoned,
    });
    const userRef = db.collection('users').doc(uid);
    const historyRef = userRef.collection('matchHistory').doc();
    const updated = await db.runTransaction(async (tx) => {
        const snap = await tx.get(userRef);
        if (!snap.exists) {
            throw new https_1.HttpsError('not-found', 'Профиль игрока не найден.');
        }
        const data = snap.data();
        const prevStats = data.stats || {};
        const nextMoney = Number(data.money || 0) + reward.silverEarned;
        const nextXp = Number(data.xp || 0) + reward.xpEarned;
        const nextLevel = Math.max(Number(data.level || 1), (0, security_1.computeLevelFromXp)(nextXp));
        const nextStats = {
            shots: Number(prevStats.shots || 0) + shotsDelta,
            hits: Number(prevStats.hits || 0) + hitsDelta,
            pens: Number(prevStats.pens || 0) + pensDelta,
            kills: Number(prevStats.kills || 0) + reward.cappedKills,
            deaths: Number(prevStats.deaths || 0) + playerDeaths,
            damageDealt: Number(prevStats.damageDealt || 0) + damageDelta,
            matches: Number(prevStats.matches || 0) + 1,
            wins: Number(prevStats.wins || 0) + (won && !abandoned ? 1 : 0),
        };
        const now = firestore_1.FieldValue.serverTimestamp();
        tx.update(userRef, {
            money: nextMoney,
            xp: nextXp,
            level: nextLevel,
            stats: nextStats,
            updatedAt: now,
        });
        if (!abandoned) {
            tx.set(historyRef, {
                id: historyRef.id,
                uid,
                timestamp: Date.now(),
                modeId,
                modeName,
                mapId,
                mapName,
                won,
                tankId,
                tankName,
                scoreText,
                playerKills: reward.cappedKills,
                playerDeaths,
                silverEarned: reward.silverEarned,
                createdAt: now,
            });
        }
        return {
            money: nextMoney,
            xp: nextXp,
            level: nextLevel,
            stats: nextStats,
            silverEarned: reward.silverEarned,
        };
    });
    return { ok: true, ...updated };
});
//# sourceMappingURL=index.js.map