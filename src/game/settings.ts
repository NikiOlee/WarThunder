const STORE_KEY = 'ironsky.settings.v2';
export const storage = { ok: false };
try {
  localStorage.setItem('ironsky.test', '1');
  localStorage.removeItem('ironsky.test');
  storage.ok = true;
} catch {
  storage.ok = false;
}

export const DEFAULT_KEYS = {
  forward: 'KeyW',
  back: 'KeyS',
  left: 'KeyA',
  right: 'KeyD',
  brake: 'Space',
  mg: 'KeyF',
  ability: 'KeyE',
  sniper: 'ShiftLeft',
  binoc: 'KeyB',
  comp: 'KeyC',
  post: 'KeyP',
  console: 'Backquote',
  voiceTeamKey: 'KeyL',
  voiceAllKey: 'AltLeft',
};

export type KeyAction = keyof typeof DEFAULT_KEYS;

export type SupportedLanguage = 'ru' | 'sr' | 'en';

export const KEY_LABELS: Record<KeyAction, string> = {
  forward: 'Вперёд',
  back: 'Назад',
  left: 'Влево (поворот)',
  right: 'Вправо (поворот)',
  brake: 'Ручной тормоз',
  mg: 'Пулемёт (огонь)',
  ability: 'Способность (Рывок / Дым / DM63)',
  sniper: 'Снайперский прицел',
  binoc: 'Бинокль',
  comp: 'Баллистический вычислитель',
  post: 'Пост-обработка вкл/выкл',
  console: 'Консоль',
  voiceTeamKey: 'Голосовой чат (команде)',
  voiceAllKey: 'Голосовой чат (всем)',
};

export function getKeyLabels(lang: SupportedLanguage = settings?.language || 'ru'): Record<KeyAction, string> {
  if (lang === 'sr') {
    return {
      forward: 'Napred',
      back: 'Nazad',
      left: 'Levo (skretanje)',
      right: 'Desno (skretanje)',
      brake: 'Ručna kočnica',
      mg: 'Mitraljez (paljba)',
      ability: 'Sposobnost (Dim / DM63)',
      sniper: 'Snajperski nišan',
      binoc: 'Dvogled',
      comp: 'Balistički računar',
      post: 'Naknadna obrada uklj/isklj',
      console: 'Konzola',
      voiceTeamKey: 'Glasovni čet (timu)',
      voiceAllKey: 'Glasovni čet (svima)',
    };
  }
  if (lang === 'en') {
    return {
      forward: 'Forward',
      back: 'Backward',
      left: 'Steer Left',
      right: 'Steer Right',
      brake: 'Handbrake',
      mg: 'Machine Gun (fire)',
      ability: 'Active Ability (GALIX / DM63)',
      sniper: 'Sniper Scope',
      binoc: 'Binoculars',
      comp: 'Ballistic Computer',
      post: 'Post-Processing toggle',
      console: 'Console',
      voiceTeamKey: 'Voice Chat (Team)',
      voiceAllKey: 'Voice Chat (All)',
    };
  }
  return KEY_LABELS;
}

export type ControlMode = 'pc' | 'touch';
export type TutorialDepth = 'brief' | 'standard' | 'detailed';

export interface TutorialSettings {
  completed: boolean;
  skipped: boolean;
  depth: TutorialDepth;
  rewardClaimed: boolean;
  lastCompletedDepth?: TutorialDepth;
}

export interface GameSettings {
  language: SupportedLanguage;
  languageChosen: boolean;
  master: number;
  music: number;
  sfx: number;
  engine: number;
  sens: number;
  sensSniper: number;
  touchSens: number;
  controlMode: ControlMode;
  controlChosen: boolean;
  rulesAccepted: boolean;
  benchmarkHintSeen: boolean;
  invertY: boolean;
  fov: number;
  fpsLimit: 0 | 30 | 60 | 120;
  shadows: 'off' | 'low' | 'medium' | 'high' | 'ultra';
  shadowType: 'basic' | 'pcf' | 'soft';
  bloom: number;
  post: boolean;
  grass: number;
  drawDist: 'low' | 'medium' | 'high' | 'ultra';
  resolution: number;
  dprCap: 1 | 1.5 | 2;
  lodScale: number;
  particles: number;
  envReflections: boolean;
  colorSaturation: number;
  exposureBias: number;
  showFps: boolean;
  vignette: boolean;
  hitcam: boolean;
  hints: boolean;
  botSkill: number;
  voiceEnabled: boolean;
  voiceInputMode: 'vad' | 'ptt';
  voiceVolume: number;
  micMuted: boolean;
  voiceChannel: 'team' | 'all';
  tutorial: TutorialSettings;
  keys: Record<KeyAction, string>;
}

const VALID_TUTORIAL_DEPTHS = new Set<TutorialDepth>(['brief', 'standard', 'detailed']);

function normalizeTutorialSettings(raw: unknown, fallback?: TutorialSettings): TutorialSettings {
  const base: TutorialSettings = fallback
    ? { ...fallback }
    : {
        completed: false,
        skipped: false,
        depth: 'standard',
        rewardClaimed: false,
      };
  if (!raw || typeof raw !== 'object') return base;
  const r = raw as Record<string, unknown>;
  if (typeof r.completed === 'boolean') base.completed = r.completed;
  if (typeof r.skipped === 'boolean') base.skipped = r.skipped;
  if (typeof r.rewardClaimed === 'boolean') base.rewardClaimed = r.rewardClaimed;
  if (typeof r.depth === 'string' && VALID_TUTORIAL_DEPTHS.has(r.depth as TutorialDepth)) {
    base.depth = r.depth as TutorialDepth;
  }
  if (typeof r.lastCompletedDepth === 'string' && VALID_TUTORIAL_DEPTHS.has(r.lastCompletedDepth as TutorialDepth)) {
    base.lastCompletedDepth = r.lastCompletedDepth as TutorialDepth;
  }
  return base;
}

export const DEFAULTS: GameSettings = {
  language: 'ru',
  languageChosen: false,
  master: 0.8,
  music: 0.5,
  sfx: 0.9,
  engine: 0.6,
  sens: 1,
  sensSniper: 1,
  touchSens: 1,
  controlMode: 'pc',
  controlChosen: false,
  rulesAccepted: false,
  benchmarkHintSeen: false,
  invertY: false,
  fov: 60,
  fpsLimit: 0,
  shadows: 'high',
  shadowType: 'soft',
  bloom: 0.45,
  post: true,
  grass: 1,
  drawDist: 'high',
  resolution: 1,
  dprCap: 1.5,
  lodScale: 1,
  particles: 1,
  envReflections: true,
  colorSaturation: 1,
  exposureBias: 1,
  showFps: false,
  vignette: true,
  hitcam: true,
  hints: true,
  botSkill: 1,
  voiceEnabled: true,
  voiceInputMode: 'vad',
  voiceVolume: 0.85,
  micMuted: false,
  voiceChannel: 'team',
  tutorial: {
    completed: false,
    skipped: false,
    depth: 'standard',
    rewardClaimed: false,
  },
  keys: { ...DEFAULT_KEYS },
};

export const settings: GameSettings = JSON.parse(JSON.stringify(DEFAULTS));

try {
  const raw = localStorage.getItem(STORE_KEY);
  if (raw) {
    const o = JSON.parse(raw);
    for (const k in o) {
      if (k === 'keys' && o.keys && typeof o.keys === 'object') {
        for (const action of Object.keys(DEFAULT_KEYS) as KeyAction[]) {
          const val = (o.keys as Record<string, unknown>)[action];
          if (typeof val === 'string' && val.length > 0 && val.length <= 32) {
            settings.keys[action] = val;
          }
        }
      } else if (k === 'tutorial') {
        settings.tutorial = normalizeTutorialSettings(o.tutorial, DEFAULTS.tutorial);
      } else if (k in DEFAULTS) (settings as unknown as Record<string, unknown>)[k] = o[k];
    }
  }
} catch {
  // no storage available
}

export function detectTouchDeviceHint(): boolean {
  if (typeof window === 'undefined') return false;
  const coarse = typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches;
  const touchPts = typeof navigator !== 'undefined' && (navigator.maxTouchPoints || 0) > 0;
  return coarse || touchPts || window.innerWidth <= 820;
}

type Listener = (key: string, value: unknown) => void;
const listeners = new Set<Listener>();
export function onSettings(fn: Listener): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

let settingsPersistenceEnabled = true;

export function setSettingsPersistence(enabled: boolean): void {
  settingsPersistenceEnabled = enabled;
}

function persist(): void {
  if (!settingsPersistenceEnabled) return;
  try {
    localStorage.setItem(STORE_KEY, JSON.stringify(settings));
    storage.ok = true;
  } catch {
    storage.ok = false;
  }
}
if (typeof window !== 'undefined') window.addEventListener('pagehide', persist);

function emit(k: string, v: unknown): void {
  listeners.forEach((f) => f(k, v));
}

export function setSetting<K extends keyof GameSettings>(k: K, v: GameSettings[K]): void {
  settings[k] = v;
  persist();
  emit(String(k), v);
}

export function applySettingsPatch(patch: Partial<GameSettings>, persistPatch = true): void {
  for (const k in patch) {
    if (k === 'keys' || !(k in DEFAULTS)) continue;
    const val = patch[k as keyof GameSettings];
    if (val !== undefined) {
      (settings as unknown as Record<string, unknown>)[k] = val;
    }
  }
  if (persistPatch) persist();
  emit('*', null);
}

export function setKeyBind(action: KeyAction, code: string): void {
  settings.keys[action] = code;
  persist();
  emit('keys', settings.keys);
}

export function setTutorialSettings(patch: Partial<TutorialSettings>): void {
  settings.tutorial = normalizeTutorialSettings({ ...settings.tutorial, ...patch }, settings.tutorial);
  persist();
  emit('tutorial', settings.tutorial);
}

export function resetSettings(): void {
  const keepControlMode = settings.controlMode;
  const keepControlChosen = settings.controlChosen;
  const keepLanguage = settings.language;
  const keepLanguageChosen = settings.languageChosen;
  const keepRulesAccepted = settings.rulesAccepted;
  const keepBenchmarkHintSeen = settings.benchmarkHintSeen;
  const keepTutorial = normalizeTutorialSettings(settings.tutorial, DEFAULTS.tutorial);
  const d = JSON.parse(JSON.stringify(DEFAULTS)) as GameSettings;
  for (const k in d) {
    if (k === 'keys') Object.assign(settings.keys, d.keys);
    else if (k === 'tutorial') settings.tutorial = keepTutorial;
    else (settings as unknown as Record<string, unknown>)[k] = (d as unknown as Record<string, unknown>)[k];
  }
  settings.controlMode = keepControlMode;
  settings.controlChosen = keepControlChosen;
  settings.language = keepLanguage;
  settings.languageChosen = keepLanguageChosen;
  settings.rulesAccepted = keepRulesAccepted;
  settings.benchmarkHintSeen = keepBenchmarkHintSeen;
  settings.tutorial = keepTutorial;
  persist();
  emit('*', null);
}

export function hydrateSettingsFromAccount(raw?: Partial<GameSettings> | null): void {
  if (!raw || typeof raw !== 'object') return;
  for (const k in raw) {
    if (k === 'keys') {
      const incomingKeys = (raw as { keys?: unknown }).keys;
      if (incomingKeys && typeof incomingKeys === 'object') {
        for (const action of Object.keys(DEFAULT_KEYS) as KeyAction[]) {
          const val = (incomingKeys as Record<string, unknown>)[action];
          if (typeof val === 'string' && val.length > 0 && val.length <= 32) {
            settings.keys[action] = val;
          }
        }
      }
    } else if (k === 'tutorial') {
      settings.tutorial = normalizeTutorialSettings((raw as { tutorial?: unknown }).tutorial, settings.tutorial);
    } else if (k in DEFAULTS) {
      const val = (raw as Record<string, unknown>)[k];
      if (val !== undefined && val !== null) {
        (settings as unknown as Record<string, unknown>)[k] = val;
      }
    }
  }
  persist();
  emit('*', null);
}

export function getSerializableSettings(): GameSettings {
  return JSON.parse(JSON.stringify(settings)) as GameSettings;
}


export function keyName(code: string, lang: SupportedLanguage = settings?.language || 'ru'): string {
  if (!code) return '—';
  if (code === 'KeyL' && lang === 'ru') return 'L (Д)';
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  const mapRu: Record<string, string> = {
    Space: 'Пробел',
    ShiftLeft: 'Shift (лев)',
    ShiftRight: 'Shift (прав)',
    ControlLeft: 'Ctrl (лев)',
    ControlRight: 'Ctrl (прав)',
    AltLeft: 'Alt (лев)',
    Backquote: '~ / Ё',
    Tab: 'Tab',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Enter: 'Enter',
  };
  const mapSr: Record<string, string> = {
    Space: 'Razmak',
    ShiftLeft: 'Shift (levi)',
    ShiftRight: 'Shift (desni)',
    ControlLeft: 'Ctrl (levi)',
    ControlRight: 'Ctrl (desni)',
    AltLeft: 'Alt (levi)',
    Backquote: '~',
    Tab: 'Tab',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Enter: 'Enter',
  };
  const mapEn: Record<string, string> = {
    Space: 'Space',
    ShiftLeft: 'Shift (L)',
    ShiftRight: 'Shift (R)',
    ControlLeft: 'Ctrl (L)',
    ControlRight: 'Ctrl (R)',
    AltLeft: 'Alt (L)',
    Backquote: '~',
    Tab: 'Tab',
    ArrowUp: '↑',
    ArrowDown: '↓',
    ArrowLeft: '←',
    ArrowRight: '→',
    Enter: 'Enter',
  };
  const activeMap = lang === 'sr' ? mapSr : lang === 'en' ? mapEn : mapRu;
  return activeMap[code] || code;
}
