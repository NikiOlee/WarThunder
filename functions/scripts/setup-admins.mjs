import { getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

const PROJECT_ID = process.env.FIREBASE_PROJECT_ID || 'tidy-rex-b91ww';
const DATABASE_ID =
  process.env.FIRESTORE_DATABASE_ID || 'ai-studio-warthunder-a74a5def-f923-4557-9b8f-a1e2f220865a';

const OWNER_NICKNAME = 'TheTrueAdmin';
const INITIAL_ADMINS = ['ЗлойМандарин228', 'ItzPenguin'];

const app = getApps().length ? getApps()[0] : initializeApp({ projectId: PROJECT_ID });
const db = DATABASE_ID && DATABASE_ID !== '(default)' ? getFirestore(app, DATABASE_ID) : getFirestore(app);
const auth = getAuth(app);

async function assignRoleByNickname(nickname, targetRole, assignedBy) {
  const nickLower = nickname.trim().toLowerCase();
  const nickSnap = await db.collection('nicknames').doc(nickLower).get();
  if (!nickSnap.exists) {
    console.log(`[SKIP] Аккаунт "${nickname}" ещё не зарегистрирован.`);
    return false;
  }

  const uid = nickSnap.data().uid;
  const userRef = db.collection('users').doc(uid);
  const adminRef = db.collection('admins').doc(uid);
  const bootRef = db.collection('system').doc('adminBootstrap');

  await db.runTransaction(async (tx) => {
    const userSnap = await tx.get(userRef);
    if (!userSnap.exists) {
      throw new Error(`Профиль users/${uid} не найден для "${nickname}".`);
    }
    const now = FieldValue.serverTimestamp();
    if (targetRole === 'owner') {
      const bootSnap = await tx.get(bootRef);
      if (bootSnap.exists && bootSnap.data().ownerClaimed === true && bootSnap.data().ownerUid !== uid) {
        throw new Error('Владелец уже назначен на другой UID.');
      }
      tx.set(bootRef, {
        ownerClaimed: true,
        ownerUid: uid,
        claimedAt: now,
      });
    }
    tx.update(userRef, { role: targetRole, updatedAt: now });
    tx.set(adminRef, {
      uid,
      nickname: userSnap.data().nickname,
      role: targetRole,
      assignedBy,
      assignedAt: now,
    });
  });

  await auth.setCustomUserClaims(uid, { role: targetRole });
  console.log(`[OK] Пользователю "${nickname}" (uid=${uid}) назначена роль "${targetRole}".`);
  return true;
}

async function main() {
  console.log(`Проект: ${PROJECT_ID} | База: ${DATABASE_ID}`);
  const ownerOk = await assignRoleByNickname(OWNER_NICKNAME, 'owner', 'cli-setup-admins');
  for (const adminNick of INITIAL_ADMINS) {
    await assignRoleByNickname(adminNick, 'admin', OWNER_NICKNAME);
  }
  if (!ownerOk) {
    console.log(`Подсказка: сначала зарегистрируйте аккаунт "${OWNER_NICKNAME}" и подтвердите его почту.`);
  }
}

main().catch((err) => {
  console.error('Ошибка скрипта:', err);
  process.exit(1);
});
