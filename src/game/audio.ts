import * as THREE from 'three';
import { settings, onSettings } from './settings';
import { getLanguage } from './i18n';
import {
  ALL_VOICE_CUES,
  normalizeVoiceLanguage,
  resolveVoiceAssetUrl,
  type VoiceCueId,
  type VoiceLanguage,
} from './voice';

const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));

const MAX_SFX_EVENTS = 14;
const MAX_TOTAL_VOICES = 48;
const MAX_MUSIC_VOICES = 20;
const MAX_DEFAULT_DIST = 420;
const MAX_LOUD_DIST = 900;
const RESUME_THROTTLE_MS = 500;
const MIN_GAIN = 0.0001;

const LOUD_SOUNDS = new Set([
  'bigexplosion',
  'fuelExplosion',
  'airBomb',
  'bomberFlyover',
  'bombWhistle',
  'kstamHit',
]);

const SOUND_COOLDOWNS_MS: Record<string, number> = {
  mg: 55,
  mgHit: 75,
  flame: 90,
  snap: 60,
  rockhit: 120,
  treefall: 140,
  ricochet: 45,
  nopen: 45,
  hitpen: 45,
  katyushaRocket: 65,
  explosion: 55,
  ampHit: 55,
  cannon: 35,
  kstamLockTick: 60,
  ui_tick: 35,
  ui_click: 35,
};

function canStartAudioAfterGesture(): boolean {
  if (typeof navigator === 'undefined') return true;
  const ua = (navigator as Navigator & { userActivation?: { hasBeenActive?: boolean } }).userActivation;
  return !ua || ua.hasBeenActive !== false;
}

export interface BossMusicStepData {
  step32: number;
  phrase: number;
  isStop: boolean;
  bassMidi: number | null;
  bassAccent: boolean;
  kick: boolean;
  snare: boolean;
  stutterHat: boolean;
  stabMidi: number | null;
}

// D Phrygian / Locrian industrial metal chug & breakcore chop pattern (32 x 16th-note steps)
const BOSS_BASS_PATTERN: ReadonlyArray<number | null> = [
  38, 38, null, 38, 39, null, 38, 38,
  null, 38, 41, null, 38, null, 39, 38,
  38, null, 38, 38, null, 44, 38, null,
  39, 38, null, null, 41, 39, null, null,
];
const BOSS_STAB_PATTERN: ReadonlyArray<number | null> = [
  62, null, null, null, null, null, 63, null,
  null, null, 68, null, null, null, null, null,
  62, null, null, 69, null, null, null, null,
  63, null, null, null, null, null, null, null,
];
const BOSS_KICK_STEPS = new Set([0, 3, 6, 7, 10, 12, 16, 18, 21, 22, 24, 28, 29]);
const BOSS_SNARE_STEPS = new Set([4, 11, 14, 20, 26, 27]);
const BOSS_STUTTER_STEPS = new Set([2, 5, 9, 13, 15, 19, 23, 25]);

export function getBossMusicStepData(step: number): BossMusicStepData {
  const step32 = ((step % 32) + 32) % 32;
  const phrase = Math.floor(step / 32) % 4;
  const isStop =
    step32 === 30 ||
    step32 === 31 ||
    (phrase === 3 && step32 >= 28) ||
    (phrase === 1 && (step32 === 15 || step32 === 27));

  let bassMidi = isStop ? null : BOSS_BASS_PATTERN[step32];
  if (bassMidi !== null && phrase === 2 && (step32 === 8 || step32 === 24)) {
    bassMidi += 1;
  }
  const bassAccent = bassMidi !== null && (step32 === 0 || step32 === 4 || step32 === 16 || step32 === 21);

  return {
    step32,
    phrase,
    isStop,
    bassMidi,
    bassAccent,
    kick: !isStop && BOSS_KICK_STEPS.has(step32),
    snare: !isStop && BOSS_SNARE_STEPS.has(step32),
    stutterHat: !isStop && BOSS_STUTTER_STEPS.has(step32),
    stabMidi: isStop ? null : BOSS_STAB_PATTERN[step32],
  };
}

function makeDistortionCurve(amount = 42): Float32Array<ArrayBuffer> {
  const samples = 1024;
  const buf = new ArrayBuffer(samples * 4);
  const curve = new Float32Array(buf);
  const deg = Math.PI / 180;
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / samples - 1;
    curve[i] = ((3 + amount) * x * 20 * deg) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

const BOSS_DISTORTION_CURVE = makeDistortionCurve(44);

function safeDisconnect(node: AudioNode | null | undefined): void {
  if (!node) return;
  try {
    node.disconnect();
  } catch {
    // already disconnected
  }
}

function safeStop(node: AudioScheduledSourceNode | null | undefined): void {
  if (!node) return;
  try {
    node.onended = null;
    node.stop();
  } catch {
    // already stopped or never started
  }
}

interface EngineNodes {
  lp: BiquadFilterNode;
  g: GainNode;
  o1: OscillatorNode;
  o2: OscillatorNode;
  n: AudioBufferSourceNode;
  nl: BiquadFilterNode;
  ng: GainNode;
  t: AudioBufferSourceNode;
  tb: BiquadFilterNode;
  tg: GainNode;
  turb1: OscillatorNode;
  turb2: OscillatorNode;
  turbBp: BiquadFilterNode;
  turbGain: GainNode;
  airSrc: AudioBufferSourceNode;
  airBp: BiquadFilterNode;
  airGain: GainNode;
}

interface WindNodes {
  src: AudioBufferSourceNode;
  lp: BiquadFilterNode;
  g: GainNode;
  lfo: OscillatorNode;
  lg: GainNode;
}

interface MusicSessionNodes {
  sess: GainNode;
  driveGain: GainNode | null;
  shaper: WaveShaperNode | null;
  postLp: BiquadFilterNode | null;
}

interface SfxRoute {
  input: GainNode;
  nodes: AudioNode[];
  maxEndTime: number;
  remainingSources: number;
  released: boolean;
}

class AudioSys {
  ctx: AudioContext | null = null;
  cam: THREE.Camera | null = null;

  private _engine: EngineNodes | null = null;
  private _wind: WindNodes | null = null;
  private _mt: ReturnType<typeof setInterval> | null = null;
  private _fadeTimer: ReturnType<typeof setTimeout> | null = null;
  private _cleanupTimers = new Set<ReturnType<typeof setTimeout>>();

  private _unsubSettings: (() => void) | null = null;
  private _recoveryListenersAttached = false;
  private _lastResumeAttemptMs = 0;
  private _lastPlayAt = new Map<string, number>();

  private _activeSfxEvents = 0;
  private _activeTotalVoices = 0;
  private _activeMusicVoices = 0;

  musicMode: 'off' | 'menu' | 'battle' | 'boss' = 'off';
  step = 0;
  nextT = 0;

  master!: GainNode;
  compressor!: DynamicsCompressorNode;
  limiter!: DynamicsCompressorNode;
  musicBus!: GainNode;
  sfxBus!: GainNode;
  engineBus!: GainNode;
  musicSess: GainNode | null = null;

  private _musicNodes: MusicSessionNodes | null = null;
  private bossDistNode: WaveShaperNode | null = null;
  private bossDriveGain: GainNode | null = null;

  noiseBuf!: AudioBuffer;
  private voiceBuffers = new Map<string, AudioBuffer>();
  private voiceLoads = new Map<string, Promise<AudioBuffer | null>>();
  private activeVoiceSource: AudioBufferSourceNode | null = null;
  private activeVoiceGain: GainNode | null = null;
  private voiceToken = 0;
  private _activeRoute: SfxRoute | null = null;

  private _onRecoveryEvent = () => {
    this._tryAutoResume();
  };

  constructor() {
    this._unsubSettings = onSettings((k) => {
      this.applyVolumes();
      if (k === 'language' || k === '*') {
        this.preloadVoices(getLanguage());
      }
    });
  }

  private _attachRecoveryListeners(): void {
    if (this._recoveryListenersAttached || typeof window === 'undefined') return;
    this._recoveryListenersAttached = true;
    window.addEventListener('pointerdown', this._onRecoveryEvent, { passive: true, capture: true });
    window.addEventListener('keydown', this._onRecoveryEvent, { passive: true, capture: true });
    window.addEventListener('touchend', this._onRecoveryEvent, { passive: true, capture: true });
    document.addEventListener('visibilitychange', this._onRecoveryEvent);
  }

  private _detachRecoveryListeners(): void {
    if (!this._recoveryListenersAttached || typeof window === 'undefined') return;
    this._recoveryListenersAttached = false;
    window.removeEventListener('pointerdown', this._onRecoveryEvent, { capture: true });
    window.removeEventListener('keydown', this._onRecoveryEvent, { capture: true });
    window.removeEventListener('touchend', this._onRecoveryEvent, { capture: true });
    document.removeEventListener('visibilitychange', this._onRecoveryEvent);
  }

  private _tryAutoResume(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'running' || ctx.state === 'closed') return;
    if (!canStartAudioAfterGesture()) return;
    if (typeof document !== 'undefined' && document.hidden) return;
    const now = performance.now();
    if (now - this._lastResumeAttemptMs < RESUME_THROTTLE_MS) return;
    this._lastResumeAttemptMs = now;
    void ctx.resume().catch(() => {});
  }

  private _isContextReady(): boolean {
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed') return false;
    if (ctx.state !== 'running') {
      this._tryAutoResume();
      return false;
    }
    return true;
  }

  init(): boolean {
    if (this.ctx) {
      if (this.ctx.state !== 'running' && this.ctx.state !== 'closed') {
        this._tryAutoResume();
      }
      return this.ctx.state !== 'closed';
    }
    if (!canStartAudioAfterGesture()) return false;
    const AC =
      typeof window !== 'undefined' &&
      (window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext);
    if (!AC) return false;

    const ctx = (this.ctx = new AC({ latencyHint: 'interactive' }));

    this.master = ctx.createGain();
    this.master.gain.value = 0.8;

    // Gentle glue compressor to balance simultaneous explosions, engine and music
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.knee.value = 16;
    comp.ratio.value = 4;
    comp.attack.value = 0.004;
    comp.release.value = 0.14;
    this.compressor = comp;

    // Hard safety brickwall limiter right before destination to prevent digital clipping/crackle
    const lim = ctx.createDynamicsCompressor();
    lim.threshold.value = -2;
    lim.knee.value = 0;
    lim.ratio.value = 20;
    lim.attack.value = 0.001;
    lim.release.value = 0.05;
    this.limiter = lim;

    this.master.connect(comp);
    comp.connect(lim);
    lim.connect(ctx.destination);

    this.musicBus = ctx.createGain();
    this.sfxBus = ctx.createGain();
    this.engineBus = ctx.createGain();
    this.musicBus.connect(this.master);
    this.sfxBus.connect(this.master);
    this.engineBus.connect(this.master);

    ctx.onstatechange = () => {
      if (!this.ctx) return;
      if (this.ctx.state === 'running') {
        this.nextT = this.ctx.currentTime + 0.04;
        this.applyVolumes();
      } else if (this.ctx.state === 'suspended' || (this.ctx.state as string) === 'interrupted') {
        this._tryAutoResume();
      }
    };

    const len = Math.max(1, Math.floor(ctx.sampleRate * 2));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    this.noiseBuf = buf;

    this._attachRecoveryListeners();
    this.applyVolumes();
    this._startWind();
    this.preloadVoices();
    return true;
  }

  applyVolumes(): void {
    if (!this.ctx || this.ctx.state === 'closed') return;
    const t = this.ctx.currentTime;
    const master = Number.isFinite(settings.master) ? clamp(settings.master, 0, 1.25) : 0.8;
    const music = Number.isFinite(settings.music) ? clamp(settings.music, 0, 1.5) : 0.5;
    const sfx = Number.isFinite(settings.sfx) ? clamp(settings.sfx, 0, 1.5) : 0.9;
    const engine = Number.isFinite(settings.engine) ? clamp(settings.engine, 0, 1.5) : 0.6;
    this.master.gain.setTargetAtTime(master, t, 0.05);
    this.musicBus.gain.setTargetAtTime(music * 0.78, t, 0.05);
    // Keep headroom on SFX bus so layered blasts stay clean before compression
    this.sfxBus.gain.setTargetAtTime(sfx * 0.78, t, 0.05);
    this.engineBus.gain.setTargetAtTime(engine * 0.68, t, 0.05);
  }

  setListener(cam: THREE.Camera): void {
    this.cam = cam;
  }

  suspend(): void {
    if (this.ctx && this.ctx.state === 'running') {
      void this.ctx.suspend().catch(() => {});
    }
  }

  resume(): void {
    this._tryAutoResume();
  }

  dispose(): void {
    this.stopVoice();
    this._clearMusicLoop();
    this._stopEngineNodes();
    this._stopWindNodes();
    for (const timer of this._cleanupTimers) {
      clearTimeout(timer);
    }
    this._cleanupTimers.clear();
    this._lastPlayAt.clear();
    this._detachRecoveryListeners();
    if (this._unsubSettings) {
      this._unsubSettings();
      this._unsubSettings = null;
    }
    this.voiceBuffers.clear();
    this.voiceLoads.clear();
    if (this.ctx) {
      this.ctx.onstatechange = null;
      const oldCtx = this.ctx;
      this.ctx = null;
      if (oldCtx.state !== 'closed') {
        void oldCtx.close().catch(() => {});
      }
    }
    this._activeSfxEvents = 0;
    this._activeTotalVoices = 0;
    this._activeMusicVoices = 0;
    this._activeRoute = null;
  }

  private _noise(): AudioBufferSourceNode {
    const s = this.ctx!.createBufferSource();
    s.buffer = this.noiseBuf;
    s.loop = true;
    return s;
  }

  private _releaseRoute(route: SfxRoute): void {
    if (route.released) return;
    route.released = true;
    this._activeSfxEvents = Math.max(0, this._activeSfxEvents - 1);
    for (const node of route.nodes) {
      safeDisconnect(node);
    }
    route.nodes.length = 0;
  }

  private _bindVoiceLifecycle(
    src: AudioScheduledSourceNode,
    nodesToDisconnect: AudioNode[],
    endTime: number,
    isMusic: boolean,
  ): void {
    const route = isMusic ? null : this._activeRoute;
    this._activeTotalVoices++;
    if (isMusic) this._activeMusicVoices++;
    if (route) {
      route.remainingSources++;
      if (endTime > route.maxEndTime) route.maxEndTime = endTime;
    }

    let cleaned = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        this._cleanupTimers.delete(fallbackTimer);
        fallbackTimer = null;
      }
      src.onended = null;
      this._activeTotalVoices = Math.max(0, this._activeTotalVoices - 1);
      if (isMusic) this._activeMusicVoices = Math.max(0, this._activeMusicVoices - 1);
      for (const n of nodesToDisconnect) {
        safeDisconnect(n);
      }
      if (route) {
        route.remainingSources = Math.max(0, route.remainingSources - 1);
        if (route.remainingSources === 0 && !route.released) {
          this._releaseRoute(route);
        }
      }
    };

    src.onended = cleanup;

    // Fallback safety cleanup in case browser drops onended under tab throttling
    const ctx = this.ctx;
    if (ctx) {
      const waitMs = Math.max(80, Math.ceil((endTime - ctx.currentTime + 0.35) * 1000));
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null;
        cleanup();
      }, waitMs);
      this._cleanupTimers.add(fallbackTimer);
    }
  }

  private _canAllocateVoice(isMusic: boolean): boolean {
    if (this._activeTotalVoices >= MAX_TOTAL_VOICES) return false;
    if (isMusic && this._activeMusicVoices >= MAX_MUSIC_VOICES) return false;
    return true;
  }

  private _tone(
    dst: AudioNode,
    type: OscillatorType,
    f0: number,
    f1: number,
    t: number,
    dur: number,
    peak: number,
    isMusic = false,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this._canAllocateVoice(isMusic)) return;
    if (!Number.isFinite(f0) || !Number.isFinite(f1) || !Number.isFinite(t) || !Number.isFinite(dur) || !Number.isFinite(peak)) return;

    const safeDur = Math.max(0.01, dur);
    const safeF0 = clamp(f0, 18, Math.max(20, ctx.sampleRate * 0.45));
    const safeF1 = clamp(f1, 18, Math.max(20, ctx.sampleRate * 0.45));
    const safePeak = clamp(peak, MIN_GAIN, 0.95);
    const startT = Math.max(ctx.currentTime, t);
    const attack = Math.min(0.004, safeDur * 0.25);
    const endT = startT + safeDur;
    const stopT = endT + 0.03;

    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(safeF0, startT);
    if (safeF1 !== safeF0) {
      o.frequency.exponentialRampToValueAtTime(safeF1, endT);
    }

    // Short fade-in eliminates step clicks on rapid transients
    g.gain.setValueAtTime(MIN_GAIN, startT);
    g.gain.linearRampToValueAtTime(safePeak, startT + attack);
    g.gain.exponentialRampToValueAtTime(MIN_GAIN, endT);

    o.connect(g);
    g.connect(dst);

    this._bindVoiceLifecycle(o, [o, g], stopT, isMusic);
    o.start(startT);
    o.stop(stopT);
  }

  private _burst(
    dst: AudioNode,
    t: number,
    dur: number,
    peak: number,
    ftype: BiquadFilterType,
    f0: number,
    f1: number,
    q = 0.7,
    isMusic = false,
  ): void {
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuf || !this._canAllocateVoice(isMusic)) return;
    if (!Number.isFinite(t) || !Number.isFinite(dur) || !Number.isFinite(peak) || !Number.isFinite(f0) || !Number.isFinite(f1) || !Number.isFinite(q)) return;

    const safeDur = Math.max(0.01, dur);
    const maxFreq = Math.max(200, ctx.sampleRate * 0.45);
    const safeF0 = clamp(f0, 20, maxFreq);
    const safeF1 = clamp(f1, 20, maxFreq);
    const safeQ = clamp(q, 0.1, 18);
    const safePeak = clamp(peak, MIN_GAIN, 0.95);
    const startT = Math.max(ctx.currentTime, t);
    const attack = Math.min(0.0025, safeDur * 0.25);
    const endT = startT + safeDur;
    const stopT = endT + 0.03;

    const n = this._noise();
    const f = ctx.createBiquadFilter();
    const g = ctx.createGain();
    f.type = ftype;
    f.frequency.setValueAtTime(safeF0, startT);
    if (safeF1 !== safeF0) {
      f.frequency.exponentialRampToValueAtTime(safeF1, endT);
    }
    f.Q.value = safeQ;

    g.gain.setValueAtTime(MIN_GAIN, startT);
    g.gain.linearRampToValueAtTime(safePeak, startT + attack);
    g.gain.exponentialRampToValueAtTime(MIN_GAIN, endT);

    n.connect(f);
    f.connect(g);
    g.connect(dst);

    this._bindVoiceLifecycle(n, [n, f, g], stopT, isMusic);
    const offset = Math.random() * Math.max(0.1, this.noiseBuf.duration - 0.1);
    n.start(startT, offset);
    n.stop(stopT);
  }

  private _computeSpatial(pos: THREE.Vector3 | null, own: boolean): { dist: number; pan: number } {
    if (!pos || !this.cam || own) return { dist: 0, pan: 0 };
    const c = this.cam.position;
    const dx = pos.x - c.x;
    const dy = pos.y - c.y;
    const dz = pos.z - c.z;
    const dist = Math.hypot(dx, dy, dz);
    const e = this.cam.matrixWorld.elements;
    const pan = clamp((dx * e[0] + dy * e[1] + dz * e[2]) / Math.max(dist, 1), -1, 1) * 0.85;
    return { dist, pan };
  }

  private _createRoute(vol: number, dist: number, pan: number): SfxRoute {
    const ctx = this.ctx!;
    const nodes: AudioNode[] = [];
    const g = ctx.createGain();
    g.gain.value = clamp(vol, 0, 1.5) / (1 + dist / 70);
    nodes.push(g);

    let out: AudioNode = g;
    if (dist > 40) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = Math.max(500, 9000 / (1 + dist / 120));
      g.connect(lp);
      out = lp;
      nodes.push(lp);
    }
    if (typeof ctx.createStereoPanner === 'function') {
      const p = ctx.createStereoPanner();
      p.pan.value = pan;
      out.connect(p);
      out = p;
      nodes.push(p);
    }
    out.connect(this.sfxBus);

    this._activeSfxEvents++;
    return {
      input: g,
      nodes,
      maxEndTime: ctx.currentTime + 0.05,
      remainingSources: 0,
      released: false,
    };
  }

  private _shouldSkipPlay(name: string, own: boolean, dist: number): boolean {
    const isPriority = own || LOUD_SOUNDS.has(name);
    const maxDist = isPriority ? MAX_LOUD_DIST : MAX_DEFAULT_DIST;
    if (!own && dist > maxDist) return true;

    // Reserve top polyphony slots for player's own shots and major explosions
    const maxEvents = isPriority ? MAX_SFX_EVENTS : MAX_SFX_EVENTS - 4;
    if (this._activeSfxEvents >= maxEvents) return true;
    if (this._activeTotalVoices >= MAX_TOTAL_VOICES - (isPriority ? 2 : 8)) return true;

    const now = performance.now();
    const minCd = own && name === 'cannon' ? 0 : own && name === 'mg' ? 32 : SOUND_COOLDOWNS_MS[name] ?? 0;
    if (minCd > 0) {
      const last = this._lastPlayAt.get(name) ?? -1e9;
      if (now - last < minCd) return true;
    }
    this._lastPlayAt.set(name, now);
    return false;
  }

  play(name: string, pos: THREE.Vector3 | null = null, vol = 1, own = false): void {
    if (!this._isContextReady()) return;
    if (!Number.isFinite(vol) || vol <= 0.001) return;
    const { dist, pan } = this._computeSpatial(pos, own);
    if (this._shouldSkipPlay(name, own, dist)) return;

    const ctx = this.ctx!;
    const route = this._createRoute(vol, dist, pan);
    const prevRoute = this._activeRoute;
    this._activeRoute = route;
    const dst = route.input;
    const t = ctx.currentTime + 0.005;

    try {
      switch (name) {
        case 'cannon':
          this._tone(dst, 'sine', 120, 32, t, 0.32, 0.85);
          this._burst(dst, t, 0.7, 0.9, 'lowpass', 2400, 150);
          this._burst(dst, t, 0.05, 0.65, 'highpass', 3000, 3000);
          this._burst(dst, t + 0.05, 1.9, 0.25, 'lowpass', 500, 120);
          if (own) {
            this._tone(dst, 'sine', 3300, 3100, t + 0.6, 0.12, 0.14);
            this._tone(dst, 'sine', 4900, 4700, t + 0.63, 0.1, 0.09);
          }
          break;
        case 'explosion':
          this._explosion(dst, t, 1);
          break;
        case 'bigexplosion':
          this._explosion(dst, t, 2);
          this._burst(dst, t, 2.6, 0.9, 'lowpass', 300, 40);
          this._tone(dst, 'sine', 45, 20, t, 2.2, 0.82);
          break;
        case 'fuelExplosion':
          this._explosion(dst, t, 2.2);
          this._tone(dst, 'sawtooth', 160, 26, t, 0.85, 0.62);
          this._tone(dst, 'sine', 52, 18, t, 2.5, 0.85);
          this._burst(dst, t + 0.04, 2.2, 0.85, 'bandpass', 720, 140, 0.8);
          this._burst(dst, t + 0.15, 2.8, 0.72, 'lowpass', 420, 60);
          break;
        case 'ricochet':
          this._tone(dst, 'sine', 2600, 2000, t, 0.55, 0.45);
          this._tone(dst, 'sine', 3500, 3000, t, 0.45, 0.28);
          this._burst(dst, t, 0.08, 0.52, 'bandpass', 3000, 3000, 2);
          break;
        case 'hitpen':
          this._tone(dst, 'triangle', 520, 400, t, 0.48, 0.45);
          this._tone(dst, 'sine', 780, 700, t, 0.38, 0.28);
          this._tone(dst, 'sine', 1240, 1100, t, 0.28, 0.18);
          this._tone(dst, 'sine', 90, 50, t, 0.28, 0.52);
          this._burst(dst, t, 0.15, 0.68, 'bandpass', 1500, 1500);
          break;
        case 'nopen':
          this._tone(dst, 'sine', 900, 700, t, 0.24, 0.45);
          this._tone(dst, 'sine', 1500, 1400, t, 0.2, 0.28);
          this._burst(dst, t, 0.06, 0.45, 'bandpass', 2000, 2000);
          break;
        case 'track':
          for (const o of [0, 0.06, 0.13]) this._burst(dst, t + o, 0.05, 0.6, 'bandpass', 900, 900, 3);
          this._tone(dst, 'square', 200, 120, t, 0.2, 0.18);
          break;
        case 'barrel':
          this._tone(dst, 'sine', 320, 300, t, 0.75, 0.45);
          this._tone(dst, 'sine', 480, 460, t, 0.55, 0.28);
          this._burst(dst, t, 0.06, 0.5, 'bandpass', 2500, 2500);
          break;
        case 'snap':
          this._burst(dst, t, 0.04, 0.52, 'highpass', 5000, 5000);
          break;
        case 'flame':
          this._burst(dst, t, 0.34, 0.45, 'bandpass', 540, 260, 0.6);
          this._burst(dst, t, 0.28, 0.25, 'lowpass', 1400, 480);
          break;
        case 'galix':
          this._tone(dst, 'sine', 165, 58, t, 0.14, 0.6);
          this._burst(dst, t, 0.09, 0.62, 'bandpass', 1450, 480, 1.1);
          this._burst(dst, t + 0.05, 0.7, 0.4, 'highpass', 1900, 900);
          this._tone(dst, 'sawtooth', 190, 420, t + 0.04, 0.42, 0.2);
          break;
        case 'dm63':
          this._tone(dst, 'triangle', 980, 1620, t, 0.09, 0.26);
          this._burst(dst, t, 0.045, 0.46, 'bandpass', 2800, 1200, 1.4);
          break;
        case 'mg': {
          const j = 0.94 + Math.random() * 0.12;
          this._tone(dst, 'sine', 118 * j, 46, t, 0.036, 0.48);
          this._burst(dst, t, 0.068, 0.62, 'lowpass', 5200 * j, 520, 0.45);
          this._burst(dst, t, 0.016, 0.38, 'highpass', 2400 * j, 2400, 0.5);
          if (own) {
            this._tone(dst, 'sawtooth', 1420 * j, 820, t, 0.012, 0.08);
            this._burst(dst, t + 0.02, 0.085, 0.16, 'lowpass', 850, 220, 0.4);
          }
          break;
        }
        case 'mgHit': {
          const j = 0.92 + Math.random() * 0.16;
          this._tone(dst, 'sine', 1240 * j, 860, t, 0.035, 0.14);
          this._burst(dst, t, 0.025, 0.22, 'highpass', 2400, 2400, 0.7);
          break;
        }
        case 'trophy':
          this._tone(dst, 'triangle', 2200, 3100, t, 0.04, 0.25);
          this._tone(dst, 'sine', 190, 52, t + 0.02, 0.24, 0.76);
          this._burst(dst, t + 0.015, 0.18, 0.78, 'bandpass', 2600, 620, 0.7);
          this._burst(dst, t + 0.02, 0.06, 0.55, 'highpass', 3600, 3600);
          break;
        case 'rockhit':
          this._tone(dst, 'sine', 110, 36, t, 0.22, 0.7);
          this._tone(dst, 'triangle', 240, 82, t, 0.12, 0.32);
          this._burst(dst, t, 0.16, 0.48, 'lowpass', 950, 180, 0.6);
          break;
        case 'treefall': {
          const j = 0.9 + Math.random() * 0.2;
          this._tone(dst, 'sawtooth', 190 * j, 68, t, 0.09, 0.3);
          this._burst(dst, t, 0.06, 0.38, 'bandpass', 1400 * j, 620, 0.9);
          this._burst(dst, t + 0.05, 0.38, 0.25, 'bandpass', 900, 260, 0.5);
          break;
        }
        case 'thermal':
          this._tone(dst, 'sine', 620, 1280, t, 0.14, 0.2);
          this._tone(dst, 'triangle', 1760, 2080, t + 0.09, 0.12, 0.15);
          this._burst(dst, t, 0.18, 0.12, 'bandpass', 2400, 1100, 1.4);
          break;
        case 'barrage':
          this._tone(dst, 'sawtooth', 260, 640, t, 0.16, 0.24);
          this._tone(dst, 'triangle', 880, 1320, t + 0.05, 0.12, 0.18);
          this._burst(dst, t, 0.1, 0.4, 'bandpass', 1800, 750, 1.2);
          break;
        case 'kstamLockTick':
          this._tone(dst, 'sine', 960, 1020, t, 0.05, 0.16);
          break;
        case 'kstamLocked':
          this._tone(dst, 'triangle', 1480, 1980, t, 0.08, 0.25);
          this._tone(dst, 'sine', 2240, 2240, t + 0.08, 0.11, 0.22);
          break;
        case 'kstamLaunch':
          this._tone(dst, 'sine', 155, 52, t, 0.24, 0.72);
          this._burst(dst, t, 0.46, 0.58, 'bandpass', 1900, 680, 0.8);
          this._tone(dst, 'sawtooth', 240, 560, t + 0.04, 0.34, 0.2);
          break;
        case 'kstamHit':
          this._explosion(dst, t, 2.0);
          this._tone(dst, 'sawtooth', 190, 32, t, 0.62, 0.6);
          this._burst(dst, t + 0.03, 1.3, 0.78, 'bandpass', 960, 180, 0.7);
          break;
        case 'afghanit':
          this._tone(dst, 'triangle', 2600, 3600, t, 0.035, 0.25);
          this._tone(dst, 'sine', 220, 58, t + 0.01, 0.22, 0.8);
          this._burst(dst, t + 0.01, 0.16, 0.85, 'bandpass', 2200, 520, 0.75);
          this._burst(dst, t + 0.015, 0.06, 0.6, 'highpass', 3800, 3800);
          break;
        case 'trophyReflect':
          this._tone(dst, 'triangle', 1200, 2600, t, 0.09, 0.3);
          this._tone(dst, 'sine', 2400, 1650, t + 0.05, 0.24, 0.28);
          this._burst(dst, t, 0.1, 0.65, 'bandpass', 2900, 1400, 1.2);
          break;
        case 'ampLaunch':
          this._tone(dst, 'sine', 180, 62, t, 0.18, 0.64);
          this._burst(dst, t, 0.34, 0.54, 'bandpass', 2100, 740, 0.9);
          this._tone(dst, 'sawtooth', 320, 720, t + 0.03, 0.24, 0.2);
          break;
        case 'katyushaRocket': {
          const pitch = 0.94 + Math.random() * 0.12;
          this._tone(dst, 'sine', 155 * pitch, 48, t, 0.25, 0.62);
          this._tone(dst, 'sawtooth', 260 * pitch, 640 * pitch, t, 0.4, 0.25);
          this._tone(dst, 'triangle', 740 * pitch, 420 * pitch, t + 0.04, 0.42, 0.18);
          this._burst(dst, t, 0.48, 0.72, 'bandpass', 1750 * pitch, 480, 0.7);
          this._burst(dst, t + 0.03, 0.36, 0.52, 'highpass', 2400, 1400);
          break;
        }
        case 'katyushaBoost':
          this._tone(dst, 'sawtooth', 120, 290, t, 0.38, 0.25);
          this._burst(dst, t, 0.24, 0.4, 'bandpass', 950, 420, 0.9);
          break;
        case 'ampHit':
          this._explosion(dst, t, 1.55);
          this._tone(dst, 'sawtooth', 170, 36, t, 0.42, 0.55);
          this._burst(dst, t + 0.02, 0.75, 0.7, 'bandpass', 1100, 220, 0.75);
          break;
        case 'bomberFlyover': {
          for (const base of [44, 52.5, 88, 105.6]) {
            if (!this._canAllocateVoice(false)) break;
            const o = ctx.createOscillator();
            const lp = ctx.createBiquadFilter();
            const g = ctx.createGain();
            o.type = base < 65 ? 'sawtooth' : 'triangle';
            o.frequency.setValueAtTime(base * 0.92, t);
            o.frequency.linearRampToValueAtTime(base * 1.12, t + 2.3);
            o.frequency.linearRampToValueAtTime(base * 0.8, t + 5.8);
            lp.type = 'lowpass';
            lp.frequency.setValueAtTime(190, t);
            lp.frequency.linearRampToValueAtTime(420, t + 2.4);
            lp.frequency.linearRampToValueAtTime(140, t + 5.8);
            g.gain.setValueAtTime(MIN_GAIN, t);
            g.gain.linearRampToValueAtTime(base < 65 ? 0.18 : 0.11, t + 1.9);
            g.gain.setValueAtTime(base < 65 ? 0.16 : 0.1, t + 3.4);
            g.gain.exponentialRampToValueAtTime(MIN_GAIN, t + 6.0);
            o.connect(lp);
            lp.connect(g);
            g.connect(dst);
            this._bindVoiceLifecycle(o, [o, lp, g], t + 6.1, false);
            o.start(t);
            o.stop(t + 6.1);
          }
          this._burst(dst, t + 0.3, 5.2, 0.22, 'bandpass', 240, 130, 0.65);
          break;
        }
        case 'bombWhistle':
          this._tone(dst, 'sine', 1650, 380, t, 1.15, 0.13);
          this._tone(dst, 'triangle', 1120, 290, t + 0.04, 1.1, 0.055);
          this._burst(dst, t, 0.9, 0.085, 'bandpass', 1400, 420, 1.2);
          break;
        case 'airBomb':
          this._explosion(dst, t, 2.2);
          this._tone(dst, 'sine', 64, 20, t, 2.1, 0.85);
          this._burst(dst, t, 2.6, 0.9, 'lowpass', 360, 48);
          break;
        default:
          break;
      }
    } finally {
      this._activeRoute = prevRoute;
      if (route.remainingSources === 0 && !route.released) {
        this._releaseRoute(route);
      }
    }
  }

  private _explosion(dst: AudioNode, t: number, size: number): void {
    const safeSize = clamp(size, 0.5, 2.6);
    this._tone(dst, 'sine', 80, 28, t, 1.05 * safeSize, 0.82);
    this._burst(dst, t, 1.55 * safeSize, 0.85, 'lowpass', 1200, 90);
    this._burst(dst, t, 0.38, 0.42, 'bandpass', 600, 600);
    for (let i = 0; i < 2; i++) {
      this._burst(dst, t + 0.22 + Math.random() * 0.75, 0.05, 0.2, 'highpass', 4000, 4000);
    }
  }

  ui(name: 'tick' | 'click' | 'fuelCrit' | 'silver' | 'victory'): void {
    if (!this._isContextReady()) return;
    if (name === 'tick' || name === 'click') {
      const key = `ui_${name}`;
      const now = performance.now();
      const last = this._lastPlayAt.get(key) ?? -1e9;
      if (now - last < (SOUND_COOLDOWNS_MS[key] ?? 35)) return;
      this._lastPlayAt.set(key, now);
    }
    const t = this.ctx!.currentTime + 0.003;
    if (name === 'tick') {
      this._tone(this.sfxBus, 'square', 1600, 1500, t, 0.05, 0.18);
    } else if (name === 'click') {
      this._tone(this.sfxBus, 'square', 700, 500, t, 0.04, 0.15);
    } else if (name === 'fuelCrit') {
      this._tone(this.sfxBus, 'triangle', 1480, 1860, t, 0.09, 0.26);
      this._tone(this.sfxBus, 'triangle', 1980, 2400, t + 0.08, 0.14, 0.24);
      this._tone(this.sfxBus, 'sine', 160, 55, t, 0.28, 0.3);
      this._burst(this.sfxBus, t, 0.12, 0.22, 'bandpass', 2600, 1200);
    } else if (name === 'silver') {
      this._tone(this.sfxBus, 'triangle', 1320, 1760, t, 0.08, 0.16);
      this._tone(this.sfxBus, 'sine', 1980, 2200, t + 0.06, 0.12, 0.13);
    } else if (name === 'victory') {
      this._tone(this.sfxBus, 'triangle', 523.25, 523.25, t, 0.16, 0.2);
      this._tone(this.sfxBus, 'triangle', 659.25, 659.25, t + 0.12, 0.18, 0.22);
      this._tone(this.sfxBus, 'triangle', 783.99, 783.99, t + 0.24, 0.28, 0.24);
      this._tone(this.sfxBus, 'triangle', 1046.5, 1046.5, t + 0.36, 0.45, 0.25);
    }
  }

  preloadVoices(lang: VoiceLanguage = getLanguage()): void {
    if (!this.ctx || this.ctx.state === 'closed' || typeof fetch !== 'function') return;
    const normLang = normalizeVoiceLanguage(lang);
    for (const cue of ALL_VOICE_CUES) {
      void this._loadVoice(cue, normLang);
    }
  }

  private _loadVoice(cue: VoiceCueId, lang: VoiceLanguage = getLanguage()): Promise<AudioBuffer | null> {
    const normLang = normalizeVoiceLanguage(lang);
    const cacheKey = `${normLang}:${cue}`;
    const cached = this.voiceBuffers.get(cacheKey);
    if (cached) return Promise.resolve(cached);
    const pending = this.voiceLoads.get(cacheKey);
    if (pending) return pending;
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed' || typeof fetch !== 'function') return Promise.resolve(null);

    const req = fetch(resolveVoiceAssetUrl(cue, normLang))
      .then((res) => {
        if (!res.ok) throw new Error(`Voice HTTP ${res.status}`);
        return res.arrayBuffer();
      })
      .then((buf) => {
        if (!this.ctx || this.ctx.state === 'closed') return null;
        return this.ctx.decodeAudioData(buf.slice(0));
      })
      .then((decoded) => {
        if (decoded) this.voiceBuffers.set(cacheKey, decoded);
        return decoded;
      })
      .catch(() => {
        this.voiceLoads.delete(cacheKey);
        return null;
      });
    this.voiceLoads.set(cacheKey, req);
    return req;
  }

  stopVoice(): void {
    this.voiceToken++;
    if (this.activeVoiceSource) {
      safeStop(this.activeVoiceSource);
      safeDisconnect(this.activeVoiceSource);
      this.activeVoiceSource = null;
    }
    if (this.activeVoiceGain) {
      safeDisconnect(this.activeVoiceGain);
      this.activeVoiceGain = null;
    }
  }

  playVoice(cue: VoiceCueId, vol = 1.15, lang: VoiceLanguage = getLanguage()): void {
    if (!this.ctx && !this.init()) return;
    const ctx = this.ctx;
    if (!ctx || ctx.state === 'closed') return;

    const normLang = normalizeVoiceLanguage(lang);
    const cacheKey = `${normLang}:${cue}`;
    const resumePromise =
      ctx.state !== 'running' && canStartAudioAfterGesture()
        ? ctx.resume().catch(() => {})
        : null;

    this.stopVoice();
    const token = this.voiceToken;

    const startBuffer = (buffer: AudioBuffer | null) => {
      if (token !== this.voiceToken || !this.ctx || this.ctx.state !== 'running' || !buffer) return;
      const now = this.ctx.currentTime + 0.01;
      const src = this.ctx.createBufferSource();
      const g = this.ctx.createGain();
      src.buffer = buffer;
      g.gain.setValueAtTime(clamp(vol, 0, 1.35), now);
      src.connect(g);
      g.connect(this.sfxBus);

      let cleaned = false;
      let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        if (fallbackTimer !== null) {
          clearTimeout(fallbackTimer);
          this._cleanupTimers.delete(fallbackTimer);
          fallbackTimer = null;
        }
        src.onended = null;
        if (this.activeVoiceSource === src) {
          this.activeVoiceSource = null;
          this.activeVoiceGain = null;
        }
        safeDisconnect(src);
        safeDisconnect(g);
      };

      src.onended = cleanup;
      this.activeVoiceSource = src;
      this.activeVoiceGain = g;
      src.start(now);
      const waitMs = Math.ceil((buffer.duration + 0.4) * 1000);
      fallbackTimer = setTimeout(() => {
        fallbackTimer = null;
        cleanup();
      }, Math.max(100, waitMs));
      this._cleanupTimers.add(fallbackTimer);
    };

    const cached = this.voiceBuffers.get(cacheKey);
    if (cached) {
      if (resumePromise) {
        void resumePromise.then(() => startBuffer(cached));
      } else {
        startBuffer(cached);
      }
    } else {
      const loadPromise = this._loadVoice(cue, normLang);
      if (resumePromise) {
        void Promise.all([resumePromise, loadPromise]).then(([, buf]) => startBuffer(buf));
      } else {
        void loadPromise.then(startBuffer);
      }
    }
  }

  private _startEngine(): void {
    const ctx = this.ctx;
    if (!ctx || this._engine) return;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 180;
    lp.Q.value = 0.6;
    const g = ctx.createGain();
    g.gain.value = 0;
    const o1 = ctx.createOscillator();
    o1.type = 'sawtooth';
    o1.frequency.value = 32;
    const o2 = ctx.createOscillator();
    o2.type = 'triangle';
    o2.frequency.value = 16;
    o1.connect(lp);
    o2.connect(lp);
    lp.connect(g);
    g.connect(this.engineBus);

    const n = this._noise();
    const nl = ctx.createBiquadFilter();
    nl.type = 'lowpass';
    nl.frequency.value = 145;
    const ng = ctx.createGain();
    ng.gain.value = 0;
    n.connect(nl);
    nl.connect(ng);
    ng.connect(this.engineBus);

    const t = this._noise();
    const tb = ctx.createBiquadFilter();
    tb.type = 'bandpass';
    tb.frequency.value = 420;
    tb.Q.value = 0.6;
    const tg = ctx.createGain();
    tg.gain.value = 0;
    t.connect(tb);
    tb.connect(tg);
    tg.connect(this.engineBus);

    const turbBp = ctx.createBiquadFilter();
    turbBp.type = 'lowpass';
    turbBp.frequency.value = 620;
    turbBp.Q.value = 0.7;
    const turbGain = ctx.createGain();
    turbGain.gain.value = 0;
    const turb1 = ctx.createOscillator();
    turb1.type = 'sine';
    turb1.frequency.value = 320;
    const turb2 = ctx.createOscillator();
    turb2.type = 'sine';
    turb2.frequency.value = 480;
    turb1.connect(turbBp);
    turb2.connect(turbBp);
    turbBp.connect(turbGain);
    turbGain.connect(this.engineBus);

    const airSrc = this._noise();
    const airBp = ctx.createBiquadFilter();
    airBp.type = 'bandpass';
    airBp.frequency.value = 480;
    airBp.Q.value = 0.55;
    const airGain = ctx.createGain();
    airGain.gain.value = 0;
    airSrc.connect(airBp);
    airBp.connect(airGain);
    airGain.connect(this.engineBus);

    o1.start();
    o2.start();
    n.start();
    t.start();
    turb1.start();
    turb2.start();
    airSrc.start();

    this._engine = { lp, g, o1, o2, n, nl, ng, t, tb, tg, turb1, turb2, turbBp, turbGain, airSrc, airBp, airGain };
  }

  private _stopEngineNodes(): void {
    const e = this._engine;
    if (!e) return;
    this._engine = null;
    for (const src of [e.o1, e.o2, e.n, e.t, e.turb1, e.turb2, e.airSrc]) {
      safeStop(src);
    }
    for (const node of [
      e.o1,
      e.o2,
      e.lp,
      e.g,
      e.n,
      e.nl,
      e.ng,
      e.t,
      e.tb,
      e.tg,
      e.turb1,
      e.turb2,
      e.turbBp,
      e.turbGain,
      e.airSrc,
      e.airBp,
      e.airGain,
    ]) {
      safeDisconnect(node);
    }
  }

  engineUpdate(speedN: number, throttle: number, alive: boolean, engineType: 'diesel' | 'turbine' = 'diesel'): void {
    if (!this._isContextReady()) return;
    if (!Number.isFinite(speedN) || !Number.isFinite(throttle)) return;
    if (!this._engine) this._startEngine();
    const e = this._engine;
    if (!e) return;

    const t = this.ctx!.currentTime;
    const spd = clamp(speedN, 0, 1);
    const thr = Math.abs(clamp(throttle, -1, 1));
    const rpm = alive ? 0.18 + 0.52 * spd + 0.22 * thr : 0;
    const isTurbine = engineType === 'turbine';
    const f = isTurbine ? 32 + rpm * 50 : 24 + rpm * 46;

    e.o1.frequency.setTargetAtTime(f, t, 0.14);
    e.o2.frequency.setTargetAtTime(f * 0.5, t, 0.14);
    e.lp.frequency.setTargetAtTime(isTurbine ? 155 + rpm * 270 : 120 + rpm * 240, t, 0.14);
    e.g.gain.setTargetAtTime(alive ? (isTurbine ? 0.095 + 0.105 * rpm : 0.08 + 0.1 * rpm) : 0, t, 0.22);
    e.ng.gain.setTargetAtTime(alive ? (isTurbine ? 0.08 + 0.05 * rpm : 0.07 + 0.04 * rpm) : 0, t, 0.28);
    e.tg.gain.setTargetAtTime(alive ? spd * (isTurbine ? 0.068 : 0.055) : 0, t, 0.18);

    const tFreq = 260 + rpm * 410;
    e.turb1.frequency.setTargetAtTime(tFreq, t, 0.14);
    e.turb2.frequency.setTargetAtTime(tFreq * 1.5, t, 0.14);
    e.turbBp.frequency.setTargetAtTime(tFreq * 1.45, t, 0.14);
    e.turbGain.gain.setTargetAtTime(alive && isTurbine ? 0.012 + 0.032 * rpm : 0, t, 0.18);
    e.airBp.frequency.setTargetAtTime(380 + rpm * 520, t, 0.18);
    e.airGain.gain.setTargetAtTime(alive && isTurbine ? 0.016 + 0.03 * rpm : 0, t, 0.22);
  }

  engineSilence(): void {
    const e = this._engine;
    const ctx = this.ctx;
    if (!e || !ctx || ctx.state === 'closed') return;
    const t = ctx.currentTime;
    e.g.gain.setTargetAtTime(0, t, 0.2);
    e.ng.gain.setTargetAtTime(0, t, 0.22);
    e.tg.gain.setTargetAtTime(0, t, 0.16);
    e.turbGain.gain.setTargetAtTime(0, t, 0.16);
    e.airGain.gain.setTargetAtTime(0, t, 0.18);
  }

  private _startWind(): void {
    const ctx = this.ctx;
    if (!ctx || this._wind) return;
    const src = this._noise();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();
    const lfo = ctx.createOscillator();
    const lg = ctx.createGain();
    lp.type = 'lowpass';
    lp.frequency.value = 650;
    g.gain.value = 0.045;
    lfo.frequency.value = 0.12;
    lg.gain.value = 0.025;
    lfo.connect(lg);
    lg.connect(g.gain);
    src.connect(lp);
    lp.connect(g);
    g.connect(this.sfxBus);
    src.start();
    lfo.start();
    this._wind = { src, lp, g, lfo, lg };
  }

  private _stopWindNodes(): void {
    const w = this._wind;
    if (!w) return;
    this._wind = null;
    safeStop(w.src);
    safeStop(w.lfo);
    for (const node of [w.src, w.lp, w.g, w.lfo, w.lg]) {
      safeDisconnect(node);
    }
  }

  private _disposeMusicNodes(nodes: MusicSessionNodes | null): void {
    if (!nodes) return;
    safeDisconnect(nodes.driveGain);
    safeDisconnect(nodes.shaper);
    safeDisconnect(nodes.postLp);
    safeDisconnect(nodes.sess);
  }

  private _clearMusicLoop(): void {
    if (this._fadeTimer) {
      clearTimeout(this._fadeTimer);
      this._fadeTimer = null;
    }
    if (this._mt) {
      clearInterval(this._mt);
      this._mt = null;
    }
    if (this._musicNodes) {
      this._disposeMusicNodes(this._musicNodes);
      this._musicNodes = null;
    } else if (this.musicSess) {
      safeDisconnect(this.musicSess);
    }
    this.musicSess = null;
    this.bossDistNode = null;
    this.bossDriveGain = null;
  }

  music(mode: 'off' | 'menu' | 'battle' | 'boss'): void {
    if (!this.ctx || this.ctx.state === 'closed') {
      this.musicMode = mode;
      return;
    }
    if (this.musicMode === mode && (mode === 'off' || this._mt)) return;
    this._clearMusicLoop();
    this.musicMode = mode;
    if (mode === 'off') return;

    const sess = this.ctx.createGain();
    sess.gain.value = mode === 'boss' ? 0.42 : 0.9;
    sess.connect(this.musicBus);
    this.musicSess = sess;

    let shaper: WaveShaperNode | null = null;
    let postLp: BiquadFilterNode | null = null;
    let driveGain: GainNode | null = null;

    if (mode === 'boss') {
      shaper = this.ctx.createWaveShaper();
      shaper.curve = BOSS_DISTORTION_CURVE;
      shaper.oversample = '2x';
      postLp = this.ctx.createBiquadFilter();
      postLp.type = 'lowpass';
      postLp.frequency.value = 1750;
      driveGain = this.ctx.createGain();
      driveGain.gain.value = 0.56;
      driveGain.connect(shaper);
      shaper.connect(postLp);
      postLp.connect(sess);
      this.bossDistNode = shaper;
      this.bossDriveGain = driveGain;
    }

    this._musicNodes = { sess, driveGain, shaper, postLp };
    this.step = 0;
    this.nextT = this.ctx.currentTime + 0.08;
    this._mt = setInterval(() => this._sched(), 30);
  }

  musicFadeOut(durSec = 0.45): void {
    this.musicMode = 'off';
    if (this._mt) {
      clearInterval(this._mt);
      this._mt = null;
    }
    if (this._fadeTimer) {
      clearTimeout(this._fadeTimer);
      this._fadeTimer = null;
    }
    const nodes = this._musicNodes;
    const sess = nodes?.sess ?? this.musicSess;
    if (!sess || !this.ctx || this.ctx.state === 'closed') {
      this._disposeMusicNodes(nodes);
      this._musicNodes = null;
      this.musicSess = null;
      this.bossDistNode = null;
      this.bossDriveGain = null;
      return;
    }
    const safeDur = Math.max(0.08, durSec);
    const t = this.ctx.currentTime;
    sess.gain.cancelScheduledValues(t);
    sess.gain.setValueAtTime(Math.max(MIN_GAIN, sess.gain.value), t);
    sess.gain.exponentialRampToValueAtTime(MIN_GAIN, t + safeDur);
    this._fadeTimer = setTimeout(() => {
      this._disposeMusicNodes(nodes);
      if (this._musicNodes === nodes) this._musicNodes = null;
      if (this.musicSess === sess) {
        this.musicSess = null;
        this.bossDistNode = null;
        this.bossDriveGain = null;
      }
      this._fadeTimer = null;
    }, Math.ceil((safeDur + 0.08) * 1000));
  }

  private _sched(): void {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const bpm = this.musicMode === 'boss' ? 156 : this.musicMode === 'battle' ? 100 : 72;
    const sd = 60 / bpm / 4;
    if (this.nextT < ctx.currentTime - 0.35) this.nextT = ctx.currentTime + 0.04;
    let stepsQueued = 0;
    while (this.nextT < ctx.currentTime + 0.18 && stepsQueued < 4) {
      if (this.musicMode === 'boss') {
        this._bossStep(this.step, this.nextT, sd);
      } else {
        this._musicStep(this.step, this.nextT, sd);
      }
      this.nextT += sd;
      this.step++;
      stepsQueued++;
    }
  }

  private _bossStep(step: number, t: number, sd: number): void {
    const mb = this.musicSess;
    const ctx = this.ctx;
    if (!mb || !ctx) return;
    const d = getBossMusicStepData(step);
    if (d.isStop) return;

    if (d.bassMidi !== null && this.bossDriveGain) {
      const f = mtof(d.bassMidi);
      const dur = d.bassAccent ? sd * 1.45 : sd * 0.78;
      this._tone(this.bossDriveGain, 'sawtooth', f, f * 0.985, t, dur, d.bassAccent ? 0.46 : 0.34, true);
      this._tone(mb, 'triangle', f * 0.5, f * 0.5, t, dur, d.bassAccent ? 0.3 : 0.22, true);
    }

    if (d.kick) {
      this._tone(mb, 'sine', 165, 36, t, 0.14, 0.56, true);
      this._burst(mb, t, 0.025, 0.22, 'bandpass', 2400, 1200, 1.1, true);
    }

    if (d.snare) {
      this._burst(mb, t, 0.11, 0.32, 'bandpass', 1850, 950, 0.9, true);
      this._tone(mb, 'square', 280, 125, t, 0.075, 0.16, true);
    }
    if (d.stutterHat) {
      this._burst(mb, t, 0.032, 0.1, 'highpass', 5800, 5800, 0.7, true);
    }

    if (d.stabMidi !== null) {
      const f = mtof(d.stabMidi);
      const len = sd * 1.9;
      for (const ratio of [1, 1.498]) {
        if (!this._canAllocateVoice(true)) break;
        const o = ctx.createOscillator();
        const bp = ctx.createBiquadFilter();
        const g = ctx.createGain();
        o.type = 'sawtooth';
        o.frequency.setValueAtTime(f * ratio, t);
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1600, t);
        bp.frequency.exponentialRampToValueAtTime(700, t + len);
        bp.Q.value = 1.6;
        g.gain.setValueAtTime(MIN_GAIN, t);
        g.gain.linearRampToValueAtTime(0.12, t + 0.005);
        g.gain.exponentialRampToValueAtTime(MIN_GAIN, t + len);
        o.connect(bp);
        bp.connect(g);
        g.connect(mb);
        this._bindVoiceLifecycle(o, [o, bp, g], t + len + 0.03, true);
        o.start(t);
        o.stop(t + len + 0.03);
      }
    }
  }

  private _musicStep(step: number, t: number, sd: number): void {
    const mb = this.musicSess;
    const ctx = this.ctx;
    const battle = this.musicMode === 'battle';
    if (!mb || !ctx) return;
    const chords = [
      [57, 60, 64, 69],
      [53, 57, 60, 65],
      [60, 64, 67, 72],
      [55, 59, 62, 67],
    ];
    const bar = Math.floor(step / 16) % 4;
    const s = step % 16;
    const ch = chords[bar];

    if (s === 0) {
      const len = sd * 16;
      for (const m of ch.slice(0, 3)) {
        for (const det of [-6, 7]) {
          if (!this._canAllocateVoice(true)) break;
          const o = ctx.createOscillator();
          const lp = ctx.createBiquadFilter();
          const g = ctx.createGain();
          o.type = 'sawtooth';
          o.frequency.value = mtof(m);
          o.detune.value = det;
          lp.type = 'lowpass';
          lp.frequency.value = 900;
          g.gain.setValueAtTime(MIN_GAIN, t);
          g.gain.linearRampToValueAtTime(battle ? 0.032 : 0.046, t + 0.9);
          g.gain.setValueAtTime(battle ? 0.032 : 0.046, Math.max(t + 0.95, t + len - 0.6));
          g.gain.linearRampToValueAtTime(MIN_GAIN, t + len);
          o.connect(lp);
          lp.connect(g);
          g.connect(mb);
          this._bindVoiceLifecycle(o, [o, lp, g], t + len + 0.04, true);
          o.start(t);
          o.stop(t + len + 0.04);
        }
      }
    }

    if (s === 0 || (battle && s === 8)) {
      this._tone(mb, 'triangle', mtof(ch[0] - 12), mtof(ch[0] - 12), t, sd * (s === 0 ? 7 : 6), 0.2, true);
    }
    if (s % 2 === 0) {
      const idx = [0, 2, 1, 3, 2, 3, 1, 2][(s / 2) % 8];
      const n = ch[idx] + 12;
      this._tone(mb, 'triangle', mtof(n), mtof(n), t, sd * 3, battle ? 0.048 : 0.065, true);
    }

    if (battle) {
      if (s === 0 || s === 6 || s === 10) this._tone(mb, 'sine', 140, 40, t, 0.2, 0.62, true);
      if (s === 4 || s === 12) {
        this._burst(mb, t, 0.16, 0.32, 'bandpass', 1900, 1500, 0.8, true);
        this._tone(mb, 'triangle', 220, 140, t, 0.1, 0.16, true);
      }
      if ((bar === 3 && (s === 14 || s === 15)) || s === 15) {
        this._burst(mb, t, 0.06, 0.14, 'bandpass', 2200, 2200, 0.8, true);
      }
      if (s % 2 === 0) this._burst(mb, t, 0.03, 0.065, 'highpass', 7000, 7000, 0.7, true);
      if ((s === 0 || s === 3 || s === 8 || s === 11) && this._canAllocateVoice(true)) {
        const n = ch[[0, 2, 1, 3][(s / 3) | 0] || 0] + 12;
        const o = ctx.createOscillator();
        const lp = ctx.createBiquadFilter();
        const g = ctx.createGain();
        o.type = 'sawtooth';
        o.frequency.value = mtof(n);
        lp.type = 'lowpass';
        lp.frequency.value = 1500;
        g.gain.setValueAtTime(MIN_GAIN, t);
        g.gain.linearRampToValueAtTime(0.042, t + 0.03);
        g.gain.exponentialRampToValueAtTime(MIN_GAIN, t + 0.45);
        o.connect(lp);
        lp.connect(g);
        g.connect(mb);
        this._bindVoiceLifecycle(o, [o, lp, g], t + 0.48, true);
        o.start(t);
        o.stop(t + 0.48);
      }
    }
  }
}

export const audio = new AudioSys();
