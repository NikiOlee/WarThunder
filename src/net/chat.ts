import {
  addDoc,
  collection,
  limitToLast,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import { db } from '../firebase/client';
import { normalizeRole, type AccountRole } from '../firebase/roles';

export type ChatRole = AccountRole;

export interface ChatMessage {
  id: string;
  uid: string;
  nickname: string;
  role: ChatRole;
  text: string;
  at: number;
}

export const CHAT_MAX_LENGTH = 200;

const RESERVED = '(владелец|админ|администратор|модератор|хелпер|тестер|owner|admin|moderator|helper|tester|vlasnik)';
const FORBIDDEN_TEXT: RegExp[] = [
  new RegExp(`\\[\\s*${RESERVED}[^\\]]*\\]`, 'iu'),
  /<[^>]*>/,
  /#[0-9a-f]{6}/i,
  /rgba?\s*\(/i,
  /^\s*\/(color|colour|tag|role|prefix|admin|owner|цвет|тег|роль)/iu,
];
/** A plain player named like staff would look like a tag in "[nick]:". */
const FORBIDDEN_NICK = new RegExp(`^${RESERVED}$`, 'iu');

/**
 * Client-side check for a quick answer. The real protection is in
 * firestore.rules, which also verifies the role, mute status, and nickname of every message.
 */
export function isFakeAttempt(text: string, nickname: string, role: ChatRole): boolean {
  if (role !== 'player') return false;
  const clean = text.normalize('NFKC').replace(/[​-‏⁠﻿]/g, '');
  return FORBIDDEN_NICK.test(nickname) || FORBIDDEN_TEXT.some((re) => re.test(clean));
}

/** path is e.g. ['parties', id, 'chat'] or ['matches', id, 'chatAll']. */
export async function sendChat(
  path: [string, string, string],
  msg: { uid: string; nickname: string; role: ChatRole; text: string },
): Promise<void> {
  await addDoc(collection(db, ...path), { ...msg, createdAt: serverTimestamp() });
}

/** Delivers only messages that arrive after subscribing: old history is skipped. */
export function subscribeChat(
  path: [string, string, string],
  onMessage: (msg: ChatMessage) => void,
): Unsubscribe {
  let first = true;
  const seen = new Set<string>();
  return onSnapshot(
    query(collection(db, ...path), orderBy('createdAt'), limitToLast(30)),
    (snap) => {
      for (const d of snap.docs) {
        if (seen.has(d.id)) continue;
        seen.add(d.id);
        if (first) continue;
        const data = d.data({ serverTimestamps: 'estimate' }) as Omit<ChatMessage, 'id' | 'at'> & {
          createdAt?: { toMillis(): number };
        };
        onMessage({
          id: d.id,
          uid: data.uid,
          nickname: data.nickname,
          role: normalizeRole(data.role),
          text: data.text,
          at: data.createdAt?.toMillis() ?? Date.now(),
        });
      }
      first = false;
    },
    () => undefined,
  );
}
