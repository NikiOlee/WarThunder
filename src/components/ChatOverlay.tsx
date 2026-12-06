import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { ROLE_STYLES, normalizeRole, type AccountRole } from '../firebase/roles';
import { getLanguage } from '../game/i18n';
import { onSettings, settings } from '../game/settings';
import { CHAT_MAX_LENGTH, isFakeAttempt, sendChat, subscribeChat, type ChatMessage, type ChatRole } from '../net/chat';
import type { NetTeam } from '../net/types';

const ROLE_TAGS: Record<'ru' | 'sr' | 'en', Record<AccountRole, string>> = {
  ru: {
    player: 'Игрок',
    tester: 'Тестер',
    jr_helper: 'Мл. Хелпер',
    helper: 'Хелпер',
    sr_helper: 'Ст. Хелпер',
    jr_admin: 'Мл. Админ',
    admin: 'Админ',
    sr_admin: 'Ст. Админ',
    jr_administrator: 'Мл. Администратор',
    administrator: 'Администратор',
    sr_administrator: 'Ст. Администратор',
    deputy_chief_admin: 'Зам. Гл. Адм.',
    chief_admin: 'Гл. Админ',
    owner: 'Владелец',
  },
  sr: {
    player: 'Igrač',
    tester: 'Tester',
    jr_helper: 'Ml. Helper',
    helper: 'Helper',
    sr_helper: 'St. Helper',
    jr_admin: 'Ml. Admin',
    admin: 'Admin',
    sr_admin: 'St. Admin',
    jr_administrator: 'Ml. Administrator',
    administrator: 'Administrator',
    sr_administrator: 'St. Administrator',
    deputy_chief_admin: 'Zam. Gl. Adm.',
    chief_admin: 'Gl. Admin',
    owner: 'Vlasnik',
  },
  en: {
    player: 'Player',
    tester: 'Tester',
    jr_helper: 'Jr. Helper',
    helper: 'Helper',
    sr_helper: 'Sr. Helper',
    jr_admin: 'Jr. Admin',
    admin: 'Admin',
    sr_admin: 'Sr. Admin',
    jr_administrator: 'Jr. Administrator',
    administrator: 'Administrator',
    sr_administrator: 'Sr. Administrator',
    deputy_chief_admin: 'Deputy Chief',
    chief_admin: 'Chief Admin',
    owner: 'Owner',
  },
};

const TEXT = {
  ru: {
    denied: 'У вас нету никаких привилегий',
    failed: 'Сообщение не отправлено',
    mutedErr: 'Чат заблокирован мутом',
    mutedBanner: 'МУТ В ЧАТЕ',
    mutedPerm: 'Навсегда',
    mutedUntil: 'Осталось',
    lobby: 'Чат отряда',
    all: 'Всем',
    team: 'Команде',
    teamTag: 'Команда',
    hint: 'Enter — отправить, Esc — закрыть',
    keys: 'Y — всем · U — команде',
    capture: 'Кликните, чтобы захватить курсор',
  },
  sr: {
    denied: 'Nemate nikakve privilegije',
    failed: 'Poruka nije poslata',
    mutedErr: 'Čet je blokiran mjutom',
    mutedBanner: 'MJUT U ČETU',
    mutedPerm: 'Trajno',
    mutedUntil: 'Preostalo',
    lobby: 'Čet odreda',
    all: 'Svima',
    team: 'Timu',
    teamTag: 'Tim',
    hint: 'Enter — pošalji, Esc — zatvori',
    keys: 'Y — svima · U — timu',
    capture: 'Kliknite da zaključate kursor',
  },
  en: {
    denied: 'You do not have any privileges',
    failed: 'Message was not sent',
    mutedErr: 'You are muted in chat',
    mutedBanner: 'CHAT MUTED',
    mutedPerm: 'Permanent',
    mutedUntil: 'Remaining',
    lobby: 'Squad chat',
    all: 'To all',
    team: 'To team',
    teamTag: 'Team',
    hint: 'Enter — send, Esc — close',
    keys: 'Y — all · U — team',
    capture: 'Click to capture the cursor',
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
  mutedPermanent?: boolean;
  mutedUntilMs?: number;
  muteReason?: string;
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

function formatRemainingMute(msLeft: number): string {
  const sec = Math.max(1, Math.ceil(msLeft / 1000));
  const days = Math.floor(sec / 86400);
  const hrs = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;
  if (days > 0) return `${days}d ${hrs}h`;
  if (hrs > 0) return `${hrs}h ${mins}m`;
  if (mins > 0) return `${mins}m ${remSec}s`;
  return `${remSec}s`;
}

export function ChatOverlay({
  uid,
  nickname,
  role,
  mutedPermanent = false,
  mutedUntilMs = 0,
  muteReason = '',
  lobbyPartyId,
  battleMatchId,
  team,
}: ChatOverlayProps) {
  const [lang, setLang] = useState(() => getLanguage());
  useEffect(() => onSettings((k) => {
    if (k === 'language' || k === '*') setLang(getLanguage());
  }), []);
  const tx = TEXT[lang];
  const roleTags = ROLE_TAGS[lang];
  const bodyState = useBodyState();
  const inBattle = !!battleMatchId && bodyState === 'playing';
  const inLobby = !battleMatchId && !!lobbyPartyId && bodyState !== 'playing' && bodyState !== 'paused';
  const [lines, setLines] = useState<Line[]>([]);
  const [input, setInput] = useState('');
  const [typing, setTyping] = useState<'all' | 'team' | null>(null);
  const [locked, setLocked] = useState(() => !!document.pointerLockElement);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!mutedUntilMs || mutedUntilMs <= Date.now()) return;
    setNowMs(Date.now());
    const id = setInterval(() => setNowMs(Date.now()), 5000);
    return () => clearInterval(id);
  }, [mutedUntilMs]);

  const isMuted = Boolean(mutedPermanent || (mutedUntilMs > 0 && mutedUntilMs > nowMs));
  const muteTimeText = mutedPermanent
    ? tx.mutedPerm
    : mutedUntilMs > nowMs
      ? `${tx.mutedUntil}: ${formatRemainingMute(mutedUntilMs - nowMs)}`
      : '';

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
      if (isMuted) {
        pushError(`${tx.mutedBanner}${muteReason ? ` (${muteReason})` : ''}`);
        return;
      }
      setEngineChatOpen(true);
      setTyping(e.code === 'KeyY' ? 'all' : 'team');
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [inBattle, isMuted, muteReason, tx.mutedBanner]);

  // Close the battle input if the battle ends, pauses, or player gets muted while typing.
  useEffect(() => {
    if ((!inBattle || isMuted) && typing) {
      setTyping(null);
      setEngineChatOpen(false);
    }
  }, [inBattle, isMuted, typing]);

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
    if (isMuted) {
      pushError(tx.mutedErr);
      setInput('');
      if (inBattle) closeBattleInput();
      return;
    }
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
        {isMuted && (
          <div style={styles.muteBanner} data-testid="chat-mute-banner">
            <b>{tx.mutedBanner}</b> · {muteTimeText}
            {muteReason ? ` — ${muteReason}` : ''}
          </div>
        )}
        <div ref={listRef} style={styles.list}>
          {lines.map((l) => (l.error ? (
            <div key={l.key} style={styles.error}>[{l.error}]</div>
          ) : (
            <MessageLine
              key={l.key}
              msg={l.msg as ChatMessage}
              teamTag={l.channel === 'team' ? tx.teamTag : ''}
              roleTags={roleTags}
            />
          )))}
        </div>
        {((inLobby && !isMuted) || typing) && (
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
function MessageLine({
  msg,
  teamTag,
  roleTags,
}: {
  msg: ChatMessage;
  teamTag: string;
  roleTags: Record<AccountRole, string>;
}) {
  const r = normalizeRole(msg.role);
  const styleSpec = ROLE_STYLES[r];
  const prefix = teamTag ? <span style={{ color: '#cbd5e1' }}>({teamTag}) </span> : null;
  if (r === 'owner') {
    return (
      <div style={{ color: '#FFD700', textShadow: '0 0 6px rgba(255,215,0,0.65)' }}>
        {prefix}<b>[{roleTags[r]}] [{msg.nickname}]:</b> {msg.text}
      </div>
    );
  }
  if (r !== 'player') {
    return (
      <div style={{ color: '#f1f5f9' }}>
        {prefix}<b style={{ color: styleSpec.text }}>[{roleTags[r]}] [{msg.nickname}]:</b> {msg.text}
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
  muteBanner: {
    marginBottom: 6, padding: '5px 8px', background: 'rgba(92,22,18,0.85)',
    border: '1px solid #ef4444', borderRadius: 4, color: '#fecaca', fontSize: 11.5,
  },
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

