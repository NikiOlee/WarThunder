import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { getLanguage } from '../game/i18n';
import { onSettings, settings } from '../game/settings';
import { CHAT_MAX_LENGTH, isFakeAttempt, sendChat, subscribeChat, type ChatMessage, type ChatRole } from '../net/chat';
import type { NetTeam } from '../net/types';

const TEXT = {
  ru: {
    owner: 'Владелец', admin: 'Админ', denied: 'У вас нету никаких привилегий', failed: 'Сообщение не отправлено',
    lobby: 'Чат отряда', all: 'Всем', team: 'Команде', teamTag: 'Команда', hint: 'Enter — отправить, Esc — закрыть',
    keys: 'Y — всем · U — команде', capture: 'Кликните, чтобы захватить курсор',
  },
  sr: {
    owner: 'Vlasnik', admin: 'Admin', denied: 'Nemate nikakve privilegije', failed: 'Poruka nije poslata',
    lobby: 'Čet odreda', all: 'Svima', team: 'Timu', teamTag: 'Tim', hint: 'Enter — pošalji, Esc — zatvori',
    keys: 'Y — svima · U — timu', capture: 'Kliknite da zaključate kursor',
  },
  en: {
    owner: 'Owner', admin: 'Admin', denied: 'You do not have any privileges', failed: 'Message was not sent',
    lobby: 'Squad chat', all: 'To all', team: 'To team', teamTag: 'Team', hint: 'Enter — send, Esc — close',
    keys: 'Y — all · U — team', capture: 'Click to capture the cursor',
  },
};

type Channel = 'lobby' | 'all' | 'team';

interface Line {
  key: string;
  at: number;
  msg?: ChatMessage;
  channel?: Channel;
  error?: string;
}

export interface ChatOverlayProps {
  uid: string;
  nickname: string;
  role: ChatRole;
  /** Set only while the squad has two or more members. */
  lobbyPartyId: string | null;
  /** Set only while an online battle is live. */
  battleMatchId: string | null;
  team: NetTeam | null;
}

function setEngineChatOpen(open: boolean): void {
  (window as unknown as { IRONSKY?: { net?: { setChatOpen?(o: boolean): void } } }).IRONSKY?.net?.setChatOpen?.(open);
}

function useBodyState(): string {
  const [state, setState] = useState(() => document.body.dataset.state || '');
  useEffect(() => {
    const obs = new MutationObserver(() => setState(document.body.dataset.state || ''));
    obs.observe(document.body, { attributes: true, attributeFilter: ['data-state'] });
    return () => obs.disconnect();
  }, []);
  return state;
}

export function ChatOverlay({ uid, nickname, role, lobbyPartyId, battleMatchId, team }: ChatOverlayProps) {
  const [lang, setLang] = useState(() => getLanguage());
  useEffect(() => onSettings((k) => {
    if (k === 'language' || k === '*') setLang(getLanguage());
  }), []);
  const tx = TEXT[lang];
  const bodyState = useBodyState();
  const inBattle = !!battleMatchId && bodyState === 'playing';
  const inLobby = !battleMatchId && !!lobbyPartyId && bodyState !== 'playing' && bodyState !== 'paused';
  const [lines, setLines] = useState<Line[]>([]);
  const [input, setInput] = useState('');
  const [typing, setTyping] = useState<'all' | 'team' | null>(null);
  const [locked, setLocked] = useState(() => !!document.pointerLockElement);
  const listRef = useRef<HTMLDivElement | null>(null);

  const push = (line: Line) => setLines((prev) => [...prev, line].slice(-40));

  const pushError = (error: string) => push({ key: `e${Date.now()}${Math.random()}`, at: Date.now(), error });

  // The history is cleared whenever the lobby or the battle changes or ends.
  useEffect(() => {
    setLines([]);
    setInput('');
    const subs: Array<() => void> = [];
    const add = (channel: Channel) => (msg: ChatMessage) =>
      push({ key: `${channel}${msg.id}`, at: msg.at, msg, channel });
    if (battleMatchId) {
      subs.push(subscribeChat(['matches', battleMatchId, 'chatAll'], add('all')));
      if (team) subs.push(subscribeChat(['matches', battleMatchId, `chat${team}`], add('team')));
    } else if (lobbyPartyId) {
      subs.push(subscribeChat(['parties', lobbyPartyId, 'chat'], add('lobby')));
    }
    return () => subs.forEach((un) => un());
  }, [battleMatchId, lobbyPartyId, team]);

  useEffect(() => {
    const sync = () => setLocked(!!document.pointerLockElement);
    sync();
    document.addEventListener('pointerlockchange', sync);
    return () => document.removeEventListener('pointerlockchange', sync);
  }, []);

  useEffect(() => {
    if (!inBattle) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.code !== 'KeyY' && e.code !== 'KeyU') return;
      if (e.repeat || e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      e.preventDefault();
      e.stopPropagation();
      setEngineChatOpen(true);
      setTyping(e.code === 'KeyY' ? 'all' : 'team');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [inBattle]);

  // Close the battle input if the battle ends or is paused while typing.
  useEffect(() => {
    if (!inBattle && typing) {
      setTyping(null);
      setEngineChatOpen(false);
    }
  }, [inBattle, typing]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lines, typing]);

  const closeBattleInput = () => {
    setInput('');
    setTyping(null);
    setEngineChatOpen(false);
  };

  const submit = () => {
    const text = input.trim().slice(0, CHAT_MAX_LENGTH);
    const channel: Channel | null = inBattle ? typing : inLobby ? 'lobby' : null;
    if (text && channel) {
      if (isFakeAttempt(text, nickname, role)) {
        pushError(tx.denied);
      } else {
        const path: [string, string, string] =
          channel === 'lobby'
            ? ['parties', lobbyPartyId as string, 'chat']
            : ['matches', battleMatchId as string, channel === 'all' ? 'chatAll' : `chat${team}`];
        void sendChat(path, { uid, nickname, role, text }).catch(() => pushError(tx.failed));
      }
    }
    setInput('');
    if (inBattle) closeBattleInput();
  };

  if (!inBattle && !inLobby) return null;

  const showCapture = inBattle && !typing && !locked && settings.controlMode !== 'touch';

  return (
    <>
      {showCapture && <div style={styles.capture}>{tx.capture}</div>}
      <div style={{ ...styles.box, bottom: inBattle ? 190 : 14 }} data-testid="chat-box">
        <div style={styles.title}>{inLobby ? tx.lobby : tx.keys}</div>
        <div ref={listRef} style={styles.list}>
          {lines.map((l) => (l.error ? (
            <div key={l.key} style={styles.error}>[{l.error}]</div>
          ) : (
            <MessageLine key={l.key} msg={l.msg as ChatMessage} teamTag={l.channel === 'team' ? tx.teamTag : ''} tx={tx} />
          )))}
        </div>
        {(inLobby || typing) && (
          <input
            autoFocus={inBattle}
            style={styles.input}
            value={input}
            maxLength={CHAT_MAX_LENGTH}
            placeholder={`${typing ? (typing === 'all' ? tx.all : tx.team) + ' · ' : ''}${tx.hint}`}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === 'Enter') {
                e.preventDefault();
                submit();
              } else if (e.key === 'Escape') {
                e.preventDefault();
                if (inBattle) closeBattleInput();
                else e.currentTarget.blur();
              }
            }}
          />
        )}
      </div>
    </>
  );
}

/** All values are rendered as React text, so HTML in a message stays plain text. */
function MessageLine({ msg, teamTag, tx }: { msg: ChatMessage; teamTag: string; tx: typeof TEXT.ru }) {
  const prefix = teamTag ? <span style={{ color: '#cbd5e1' }}>({teamTag}) </span> : null;
  if (msg.role === 'owner') {
    return (
      <div style={{ color: '#FFD700', textShadow: '0 0 6px rgba(255,215,0,0.7)' }}>
        {prefix}<b>[{tx.owner}] [{msg.nickname}]:</b> {msg.text}
      </div>
    );
  }
  if (msg.role === 'admin') {
    return (
      <div style={{ color: '#dbeafe' }}>
        {prefix}<b style={{ color: '#3B82F6' }}>[{tx.admin}] [{msg.nickname}]:</b> {msg.text}
      </div>
    );
  }
  return (
    <div style={{ color: '#22C55E' }}>
      {prefix}[{msg.nickname}]: {msg.text}
    </div>
  );
}

const styles: Record<string, CSSProperties> = {
  box: {
    position: 'fixed', left: 14, width: 'min(380px, calc(100vw - 28px))', zIndex: 10000, padding: 8,
    background: 'rgba(8,12,10,0.72)', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 6,
    font: '13px/1.4 "Segoe UI", Arial, sans-serif',
  },
  title: { color: '#94a3b8', fontSize: 11, marginBottom: 4 },
  list: { maxHeight: 150, overflowY: 'auto', overflowWrap: 'anywhere' },
  error: { color: '#EF4444', fontWeight: 700 },
  input: {
    width: '100%', boxSizing: 'border-box', marginTop: 6, padding: '6px 8px', color: '#fff',
    background: 'rgba(0,0,0,0.6)', border: '1px solid rgba(255,255,255,0.25)', borderRadius: 4,
  },
  capture: {
    position: 'fixed', top: '62%', left: '50%', transform: 'translateX(-50%)', zIndex: 10000,
    padding: '10px 18px', color: '#fff', background: 'rgba(0,0,0,0.75)', borderRadius: 6,
    font: '700 15px "Segoe UI", Arial, sans-serif', pointerEvents: 'none',
  },
};
