import * as THREE from 'three';
import { getTankSpec, type TankSpec } from './tanks';
import {
  createMgState,
  resolveMgAim,
  startMgReload,
  stepMgState,
  tryFireMg,
  type MachineGunState,
} from './machineGun';
import { createApsState, stepApsState, type TrophyApsState } from './aps';
import {
  activateAbility,
  consumeKstamLaunch,
  consumePrimedShot,
  createAbilityState,
  getBarrageMultipliers,
  getOverdriveMultipliers,
  isAfghanitActive,
  isTrophyReflectActive,
  resetAbilityState,
  stepAbilityState,
  type AbilityActivationResult,
  type ConsumedKstamLaunch,
  type TankAbilityState,
} from './abilities';
import {
  buildTankTracks,
  updateTrackSuspensionAndFlex,
  type TrackScrollRef,
  type TrackWheelRef,
} from './trackAssembly';
import type { GameWorld, KnockedTreeEvent } from './world';
import { getFuelBoxesForTank, getHullBoxesForTank, type Particles } from './ballistics';
import { ROCK_MIN_IMPACT_SPEED, resolveRockCircleCollision } from './envCollision';
import type { TankLodTier } from './visibility';

const DEG = Math.PI / 180;
const wrapPi = (a: number) => {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
};
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function stepTurretAngles(params: {
  alive: boolean;
  turretYaw: number;
  gunElev: number;
  heading: number;
  pitchUp: number;
  rollLeftUp: number;
  aimYaw: number;
  aimElev: number;
  traverseRate: number;
  elevMin: number;
  elevMax: number;
  elevRate: number;
  dt: number;
  yawMin?: number;
  yawMax?: number;
}): { turretYaw: number; gunElev: number } {
  if (!params.alive) {
    return { turretYaw: params.turretYaw, gunElev: params.gunElev };
  }
  const hasYawLimits = typeof params.yawMin === 'number' && typeof params.yawMax === 'number';
  const rawWantYaw = wrapPi(params.aimYaw - params.heading);
  const wantYaw = hasYawLimits ? clamp(rawWantYaw, params.yawMin!, params.yawMax!) : rawWantYaw;
  const err = hasYawLimits ? wantYaw - params.turretYaw : wrapPi(wantYaw - params.turretYaw);
  const rate = clamp(err * 4, -params.traverseRate, params.traverseRate);
  let turretYaw = Math.abs(err) < 1e-4 ? wantYaw : wrapPi(params.turretYaw + rate * params.dt);
  if (hasYawLimits) {
    turretYaw = clamp(turretYaw, params.yawMin!, params.yawMax!);
  }

  const tilt = params.pitchUp * Math.cos(turretYaw) + params.rollLeftUp * Math.sin(turretYaw);
  const wantElev = clamp(params.aimElev - tilt, params.elevMin, params.elevMax);
  const e = wantElev - params.gunElev;
  const gunElev = params.gunElev + clamp(e * 5, -params.elevRate, params.elevRate) * params.dt;
  return { turretYaw, gunElev };
}

export function computeHullGroundPose(
  x: number,
  z: number,
  heading: number,
  L: number,
  W: number,
  heightAt: (px: number, pz: number) => number,
): { pitchUp: number; rollLeftUp: number; slope: number; targetY: number; crestFlex: number } {
  const s = Math.sin(heading);
  const c = Math.cos(heading);
  const sample = (lx: number, lz: number) => heightAt(x + c * lx + s * lz, z - s * lx + c * lz);

  const hc = heightAt(x, z);
  const hf = sample(0, L);
  const hb = sample(0, -L);
  const hl = sample(W, 0);
  const hr = sample(-W, 0);

  const lCorner = L * 0.8;
  const hfl = sample(W, lCorner);
  const hfr = sample(-W, lCorner);
  const hbl = sample(W, -lCorner);
  const hbr = sample(-W, -lCorner);

  const hfAvg = (hf + hfl + hfr) / 3;
  const hbAvg = (hb + hbl + hbr) / 3;
  const hlAvg = (hl + hfl + hbl) / 3;
  const hrAvg = (hr + hfr + hbr) / 3;

  const slope = (hfAvg - hbAvg) / (2 * L);
  const pitchUp = Math.atan2(hfAvg - hbAvg, 2 * L);
  const rollLeftUp = Math.atan2(hlAvg - hrAvg, 2 * W);

  const sinP = Math.sin(pitchUp);
  const sinR = Math.sin(rollLeftUp);

  // Guarantee no track footprint sample sinks beneath terrain on convex hill crests or ridges
  const req = (hVal: number, lx: number, lz: number) => hVal - (lz * sinP + lx * sinR);
  const maxFloor = Math.max(
    req(hc, 0, 0),
    req(hf, 0, L),
    req(hb, 0, -L),
    req(hl, W, 0),
    req(hr, -W, 0),
    req(hfl, W, lCorner),
    req(hfr, -W, lCorner),
    req(hbl, W, -lCorner),
    req(hbr, -W, -lCorner),
  );

  const avgY = (hf + hb + hl + hr + hc) / 5;
  const targetY = Math.max(avgY + 0.06, maxFloor + 0.065);
  const crestFlex = clamp(hc - (hf + hb) * 0.5, -0.025, 0.06);

  return { pitchUp, rollLeftUp, slope, targetY, crestFlex };
}

function prism(points: Array<[number, number]>, width: number): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  points.forEach(([z, y], i) => (i ? shape.lineTo(z, y) : shape.moveTo(z, y)));
  shape.closePath();
  const g = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false });
  g.rotateY(-Math.PI / 2);
  g.translate(width / 2, 0, 0);
  return g;
}

const _qTmp = new THREE.Quaternion();

function camoTexture(
  variant:
    | 'soviet'
    | 'american'
    | 'sovietModern'
    | 'russianModern'
    | 'russianArmata'
    | 'natoGerman'
    | 'usModern'
    | 'chineseModern'
    | 'idfSinai'
    | 'britishOlive'
    | 'frenchNato'
    | 'bundeswehrNato'
    | 'desertTan'
    | 'rokK2'
    | 'spgDarkGreen' = 'soviet',
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle =
    variant === 'american'
      ? '#585c3a'
      : variant === 'natoGerman'
        ? '#435032'
        : variant === 'sovietModern'
          ? '#414f2c'
          : variant === 'russianModern'
            ? '#3b4a2b'
            : variant === 'russianArmata'
              ? '#9f8b60'
              : variant === 'usModern'
                ? '#4b4e33'
                : variant === 'chineseModern'
                  ? '#48522e'
                  : variant === 'idfSinai'
                    ? '#8d8a79'
                    : variant === 'britishOlive'
                      ? '#4a5337'
                      : variant === 'frenchNato'
                        ? '#3c4d2b'
                        : variant === 'bundeswehrNato'
                          ? '#35452a'
                          : variant === 'desertTan'
                            ? '#c2ae83'
                            : variant === 'rokK2'
                              ? '#4c5838'
                              : variant === 'spgDarkGreen'
                                ? '#2e3e24'
                                : '#4e5b34';
  g.fillRect(0, 0, 128, 128);
  const cols =
    variant === 'american'
      ? ['#44472c', '#747249', '#383a24', '#636642']
      : variant === 'natoGerman'
        ? ['#4f3d28', '#222520', '#56633e', '#364128']
        : variant === 'sovietModern'
          ? ['#2d381d', '#586234', '#232c16', '#4a572f']
          : variant === 'russianModern'
            ? ['#242c1a', '#525e37', '#1c2216', '#45512e']
            : variant === 'russianArmata'
              ? ['#2a3921', '#1a1c19', '#b09b6e', '#344428']
              : variant === 'usModern'
                ? ['#34381f', '#616344', '#272a17', '#565a3a']
                : variant === 'chineseModern'
                  ? ['#2b3419', '#5c6836', '#202714', '#4b5730']
                  : variant === 'idfSinai'
                    ? ['#7b7867', '#9b9886', '#6e6c5c', '#84826f']
                    : variant === 'britishOlive'
                      ? ['#373f28', '#5e6646', '#2d3321', '#525a3c']
                      : variant === 'frenchNato'
                        ? ['#5b4029', '#1b1d1a', '#485934', '#2c3820']
                        : variant === 'bundeswehrNato'
                          ? ['#593e27', '#1a1c19', '#425233', '#273220']
                          : variant === 'desertTan'
                            ? ['#baa579', '#cbb78e', '#b19c70', '#c7b387']
                            : variant === 'rokK2'
                              ? ['#a59369', '#493424', '#1d201c', '#576440']
                              : variant === 'spgDarkGreen'
                                ? ['#222e1b', '#384a2d', '#1a2415', '#324227']
                                : ['#384324', '#6b6f3f', '#2d371c', '#5e653a'];
  for (let i = 0; i < 28; i++) {
    g.fillStyle = cols[i % cols.length];
    g.beginPath();
    g.ellipse(Math.random() * 128, Math.random() * 128, 8 + Math.random() * 20, 5 + Math.random() * 12, Math.random() * 3, 0, 6.283);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(0.35, 0.35);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function camoNetTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 128, 128);
  g.fillStyle = '#2d3b22';
  g.fillRect(0, 0, 128, 128);
  // Diagonal tactical netting lattice
  g.strokeStyle = '#1b2414';
  g.lineWidth = 2;
  for (let i = -128; i < 256; i += 12) {
    g.beginPath();
    g.moveTo(i, 0);
    g.lineTo(i + 128, 128);
    g.stroke();
    g.beginPath();
    g.moveTo(i + 128, 0);
    g.lineTo(i, 128);
    g.stroke();
  }
  // Irregular burlap scrim patches
  const scrimColors = ['#3d4d2c', '#24301b', '#4d5733', '#314025', '#1d2616'];
  for (let i = 0; i < 58; i++) {
    g.fillStyle = scrimColors[i % scrimColors.length];
    const cx = ((i * 37) % 120) + 4;
    const cy = ((i * 53) % 120) + 4;
    g.beginPath();
    g.ellipse(cx, cy, 4 + (i % 6) * 1.5, 2.5 + (i % 4) * 1.4, (i * 0.7) % Math.PI, 0, Math.PI * 2);
    g.fill();
  }
  // Punched mesh holes so alphaTest creates realistic ragged netting gaps
  g.globalCompositeOperation = 'destination-out';
  for (let y = 6; y < 128; y += 16) {
    for (let x = 6; x < 128; x += 16) {
      if ((x + y) % 32 === 12) {
        g.beginPath();
        g.arc(x, y, 2.6, 0, Math.PI * 2);
        g.fill();
      }
    }
  }
  g.globalCompositeOperation = 'source-over';
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3.2, 2.2);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function dunkelgrauTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#484c52';
  g.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 280; i++) {
    const shade = 64 + Math.floor(Math.random() * 18);
    g.fillStyle = `rgba(${shade}, ${shade + 3}, ${shade + 7}, 0.28)`;
    g.fillRect(Math.random() * 128, Math.random() * 128, 2 + Math.random() * 6, 1 + Math.random() * 4);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(0.5, 0.5);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function ussr4boTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#414f2b';
  g.fillRect(0, 0, 128, 128);
  const tones = ['#384524', '#4c5b34', '#333f20', '#54613b'];
  for (let i = 0; i < 42; i++) {
    g.fillStyle = tones[i % tones.length];
    g.beginPath();
    g.ellipse((i * 41) % 128, (i * 67) % 128, 8 + (i % 7) * 2, 5 + (i % 5) * 2, i * 0.5, 0, Math.PI * 2);
    g.fill();
  }
  // Light metallic wear scuffs on Soviet 4BO
  for (let i = 0; i < 65; i++) {
    g.fillStyle = i % 3 === 0 ? 'rgba(135, 138, 130, 0.22)' : 'rgba(42, 46, 36, 0.25)';
    g.fillRect((i * 29) % 124, (i * 53) % 124, 2 + (i % 5), 1 + (i % 3));
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(0.45, 0.45);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function modernRussiaDarkTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  // Distinctly darker, richer modern Russian green vs WWII 4BO
  g.fillStyle = '#1f2b18';
  g.fillRect(0, 0, 128, 128);
  const cols = ['#141c10', '#2b3b21', '#182114', '#334527', '#111610'];
  for (let i = 0; i < 34; i++) {
    g.fillStyle = cols[i % cols.length];
    g.beginPath();
    g.ellipse((i * 37) % 128, (i * 59) % 128, 10 + (i % 6) * 3, 7 + (i % 5) * 2, i * 0.8, 0, Math.PI * 2);
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(0.38, 0.38);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function swedishM90Texture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = '#2d4129';
  g.fillRect(0, 0, 128, 128);
  // Crisp geometric M90 splinter triangles & angular facets
  const cols = ['#1d2b1c', '#455b37', '#253229', '#171b16', '#364d30'];
  for (let i = 0; i < 36; i++) {
    g.fillStyle = cols[i % cols.length];
    const x0 = ((i * 43) % 140) - 6;
    const y0 = ((i * 71) % 140) - 6;
    const dx1 = 18 + (i % 4) * 9;
    const dy1 = ((i % 3) - 1) * 24;
    const dx2 = ((i % 5) - 2) * 18;
    const dy2 = 20 + (i % 3) * 11;
    g.beginPath();
    g.moveTo(x0, y0);
    g.lineTo(x0 + dx1, y0 + dy1);
    g.lineTo(x0 + dx2, y0 + dy2);
    g.closePath();
    g.fill();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(0.45, 0.45);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

type EmblemKind = 'ussr_star' | 'germany_cross' | 'france_tricolor' | 'russia_tricolor' | 'sweden_crown' | 'usa_star' | 'white_star';

function emblemTexture(kind: EmblemKind): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, 64, 64);

  if (kind === 'ussr_star') {
    g.fillStyle = '#d62620';
    g.strokeStyle = '#5a100c';
    g.lineWidth = 2.5;
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 === 0 ? 25 : 10;
      const px = 32 + Math.cos(a) * r;
      const py = 34 + Math.sin(a) * r;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
    g.fill();
    g.stroke();
  } else if (kind === 'germany_cross') {
    g.fillStyle = '#f2f2ee';
    g.fillRect(10, 10, 44, 44);
    g.fillStyle = '#141618';
    g.fillRect(14, 14, 36, 36);
    g.fillStyle = '#f2f2ee';
    g.fillRect(26, 10, 12, 44);
    g.fillRect(10, 26, 44, 12);
    g.fillStyle = '#141618';
    g.fillRect(28, 12, 8, 40);
    g.fillRect(12, 28, 40, 8);
  } else if (kind === 'france_tricolor') {
    g.fillStyle = '#0d47a1';
    g.fillRect(8, 14, 16, 36);
    g.fillStyle = '#f4f4f0';
    g.fillRect(24, 14, 16, 36);
    g.fillStyle = '#d32f2f';
    g.fillRect(40, 14, 16, 36);
    g.strokeStyle = '#1d1f21';
    g.lineWidth = 2;
    g.strokeRect(8, 14, 48, 36);
  } else if (kind === 'russia_tricolor') {
    g.fillStyle = '#f3f5f8';
    g.fillRect(8, 14, 48, 12);
    g.fillStyle = '#1d56b8';
    g.fillRect(8, 26, 48, 12);
    g.fillStyle = '#d62828';
    g.fillRect(8, 38, 48, 12);
    g.strokeStyle = '#171b16';
    g.lineWidth = 2;
    g.strokeRect(8, 14, 48, 36);
  } else if (kind === 'sweden_crown') {
    g.fillStyle = '#005293';
    g.fillRect(8, 14, 48, 36);
    g.fillStyle = '#fecb00';
    g.fillRect(21, 14, 8, 36);
    g.fillRect(8, 28, 48, 8);
    g.strokeStyle = '#171b16';
    g.lineWidth = 2;
    g.strokeRect(8, 14, 48, 36);
  } else if (kind === 'usa_star' || kind === 'white_star') {
    g.fillStyle = kind === 'white_star' ? '#f7f7f2' : '#f5f4ee';
    if (kind === 'white_star') {
      g.strokeStyle = 'rgba(20,24,18,0.65)';
      g.lineWidth = 2.2;
    }
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 === 0 ? 25 : 10;
      const px = 32 + Math.cos(a) * r;
      const py = 34 + Math.sin(a) * r;
      if (i === 0) g.moveTo(px, py);
      else g.lineTo(px, py);
    }
    g.closePath();
    g.fill();
    if (kind === 'white_star') g.stroke();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export interface TankInput {
  throttle: number;
  steer: number;
  brake: boolean;
}

export interface TankOptions {
  x?: number;
  z?: number;
  heading?: number;
  team?: 'A' | 'B';
  name?: string;
  tint?: [number, number, number];
  specId?: string;
}

export class Tank {
  world: GameWorld;
  team: 'A' | 'B';
  name: string;
  tint: [number, number, number];
  spec: TankSpec;
  alive = true;
  hp: number;
  maxHp: number;
  immobT = 0;
  gunDownT = 0;
  god = false;
  isPlayer = false;
  isBot = false;
  isRemotePlayer = false;
  get isBoss(): boolean {
    return this.spec.id === 'maus';
  }
  matchKills = 0;
  matchDeaths = 0;
  matchAssists = 0;
  /** Enemies who damaged this tank during its current life (for assists). */
  readonly damagers = new Set<Tank>();

  private _burn = 0;
  private _turretLift = 0;
  private _turretVel = 0;
  private _wreckTilt = 0;
  private _smokeAcc = 0;
  private _galixAnimT = 0;
  private _overdriveEmitAcc = 0;

  stats: TankSpec;
  heading: number;
  speed = 0;
  yawRate = 0;
  accel = 0;
  slope = 0;
  private _pitchUp = 0;
  private _rollLeftUp = 0;
  private _springX = 0;
  private _springV = 0;
  private _trackPhase = 0;
  private _crestFlex = 0;
  private _dust = 0;

  turretYaw = 0;
  gunElev = 0;
  mgYaw = 0;
  mgElev = 0;
  private _mgIndependent = false;
  private _mgQuat = new THREE.Quaternion();
  private _mgYawQuat = new THREE.Quaternion();
  private _mgPitchQuat = new THREE.Quaternion();
  private _mgAxisY = new THREE.Vector3(0, 1, 0);
  private _mgAxisX = new THREE.Vector3(1, 0, 0);
  private _mgPivotTmp = new THREE.Vector3();
  private _mgDirTmp = new THREE.Vector3();
  reloadTimer = 0;
  private _lastReloadDuration = 4.0;
  recoil = 0;
  shootAndScootT = 0;
  recentShotT = 0;
  private _steerVisual = 0;
  mgState: MachineGunState;
  apsState: TrophyApsState | null = null;
  abilityState: TankAbilityState | null = null;
  secondaryAbilityState: TankAbilityState | null = null;
  private _pendingRockImpact: { x: number; y: number; z: number; closingSpeed: number } | null = null;
  private _pendingTreeHits: KnockedTreeEvent[] = [];

  root: THREE.Group;
  hullMat!: THREE.MeshStandardMaterial;
  hullGroup!: THREE.Group;
  turretGroup!: THREE.Group;
  gunPivot!: THREE.Group;
  barrelGroup!: THREE.Group;
  muzzle!: THREE.Object3D;
  mgMuzzle!: THREE.Object3D;
  flameMuzzle: THREE.Object3D | null = null;
  sightObj!: THREE.Object3D;
  binocObj!: THREE.Object3D;
  tracks: TrackScrollRef[] = [];
  wheels: TrackWheelRef[] = [];
  private _steerableWheels: THREE.Object3D[] = [];
  private _galixPods: Array<{ mesh: THREE.Mesh; baseX: number; baseY: number; baseZ: number; sx: number }> = [];
  private _thermalFuelGroup: THREE.Group | null = null;
  private _thermalFuelMat: THREE.MeshBasicMaterial | null = null;
  private _thermalActive = false;
  private _reconGroup: THREE.Group | null = null;
  private _reconActive = false;
  private _katyushaRockets: THREE.Group[] = [];
  private _katyushaRocketsRemaining = 10;
  private _shieldGroup: THREE.Group | null = null;
  private _shieldRingMat: THREE.MeshBasicMaterial | null = null;
  private _shieldDomeMat: THREE.MeshBasicMaterial | null = null;
  private _shieldAnimT = 0;
  private _lodProxy!: THREE.Group;
  private _lodTurret!: THREE.Group;
  private _lodGun!: THREE.Group;
  private _lodMat!: THREE.MeshLambertMaterial;
  private _lodBaseHex = 0x4e5b34;
  private _fineDetails: THREE.Object3D[] = [];
  private _shadowMeshes: THREE.Mesh[] = [];
  private _lodTier: TankLodTier = 'high';
  private _castShadows = true;
  _gd?: THREE.Vector3;

  constructor(scene: THREE.Scene, world: GameWorld, opts: TankOptions = {}) {
    this.world = world;
    this.team = opts.team || 'A';
    this.spec = getTankSpec(opts.specId || 't55');
    this.stats = this.spec;
    this._lastReloadDuration = this.spec.reload;
    this.mgState = createMgState(this.spec.mg);
    this.apsState = this.spec.aps ? createApsState() : null;
    this.abilityState = this.spec.ability ? createAbilityState() : null;
    this.secondaryAbilityState = this.spec.secondaryAbility ? createAbilityState() : null;
    this.name = opts.name || this.spec.name;
    this.tint = opts.tint || [1, 1, 1];
    this.hp = this.spec.maxHp;
    this.maxHp = this.spec.maxHp;
    this.heading = opts.heading || 0;

    this.root = new THREE.Group();
    this.root.rotation.order = 'YXZ';
    scene.add(this.root);
    this._build();

    this.root.position.set(opts.x || 0, 0, opts.z || 0);
    this._sampleGround(0, true);
    this._applyPose();
    this.root.updateMatrixWorld(true);
  }

  private _disposeHull(): void {
    const disposeGroup = (grp: THREE.Object3D | undefined) => {
      if (!grp) return;
      grp.traverse((o) => {
        const mesh = o as THREE.Mesh;
        if (mesh.isMesh) {
          mesh.geometry?.dispose();
          const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
          for (const m of mats) {
            if (m && 'map' in m && (m as THREE.MeshStandardMaterial).map) {
              (m as THREE.MeshStandardMaterial).map?.dispose();
            }
            m?.dispose();
          }
        }
      });
      this.root.remove(grp);
    };
    disposeGroup(this.hullGroup);
    disposeGroup(this._lodProxy);
    this._thermalFuelGroup = null;
    this._thermalFuelMat = null;
    this._thermalActive = false;
    this._reconGroup = null;
    this._reconActive = false;
    this._katyushaRockets = [];
    this._shieldGroup = null;
    this._shieldRingMat = null;
    this._shieldDomeMat = null;
    this._fineDetails = [];
    this._shadowMeshes = [];
    this._steerableWheels = [];
  }

  private _build(): void {
    this._galixPods = [];
    this._steerableWheels = [];
    this._katyushaRockets = [];
    const isMaus = this.spec.id === 'maus';
    const isM60 = this.spec.id === 'm60a3';
    const isT62M = this.spec.id === 't62m';
    const isT72B3 = this.spec.id === 't72b3';
    const isLeopard2A4 = this.spec.id === 'leopard2a4';
    const isM1A1 = this.spec.id === 'm1a1';
    const isZtz96a = this.spec.id === 'ztz96a';
    const isT90M = this.spec.id === 't90m';
    const isMerkava4 = this.spec.id === 'merkava4';
    const isChallenger2 = this.spec.id === 'challenger2';
    const isLeclerc = this.spec.id === 'leclerc';
    const isLeopard2A7V = this.spec.id === 'leopard2a7v';
    const isK2 = this.spec.id === 'k2';
    const isM1A2Sep = this.spec.id === 'm1a2sep';
    const isT14 = this.spec.id === 't14armata';
    const isM1A2SepV3 = this.spec.id === 'm1a2sepv3';
    const isPtSau = this.spec.id === 'pt_sau';
    const isSu14 = this.spec.id === 'su14_2';
    const isMarder = this.spec.id === 'marder_ii';
    const isGctAuf1 = this.spec.id === 'gct_auf1';
    const isKoalitsiya = this.spec.id === 'koalitsiya_sv';
    const isArcher = this.spec.id === 'archer';
    const isKatyusha = this.spec.id === 'katyusha';
    const isPaladin = this.spec.id === 'm109a6_paladin';
    const isAbramsModern = isM1A2Sep || isM1A2SepV3;
    const hullTex =
      isMaus || isMarder
        ? dunkelgrauTexture()
        : isSu14 || isKatyusha
          ? ussr4boTexture()
          : isKoalitsiya
            ? modernRussiaDarkTexture()
            : isArcher
              ? swedishM90Texture()
              : camoTexture(
                  isPtSau
                    ? 'spgDarkGreen'
                    : isM60
                      ? 'american'
                      : isLeopard2A4
                        ? 'natoGerman'
                        : isLeopard2A7V
                          ? 'bundeswehrNato'
                          : isLeclerc || isGctAuf1
                            ? 'frenchNato'
                            : isK2
                              ? 'rokK2'
                              : isT14
                                ? 'russianArmata'
                                : isAbramsModern || isPaladin
                                  ? 'desertTan'
                                  : isT72B3 || isT90M
                                    ? 'russianModern'
                                    : isT62M
                                      ? 'sovietModern'
                                      : isM1A1
                                        ? 'usModern'
                                        : isZtz96a
                                          ? 'chineseModern'
                                          : isMerkava4
                                            ? 'idfSinai'
                                            : isChallenger2
                                              ? 'britishOlive'
                                              : 'soviet',
                );
    const hullMat = new THREE.MeshStandardMaterial({
      map: hullTex,
      roughness:
        isMaus || isMarder
          ? 0.64
          : isPtSau
            ? 0.88
            : isAbramsModern || isPaladin
              ? 0.88
              : isT14
                ? 0.78
                : isM60
                  ? 0.82
                  : isMerkava4 || isSu14 || isKatyusha
                    ? 0.78
                    : isChallenger2 || isLeclerc || isK2 || isGctAuf1 || isArcher
                      ? 0.72
                      : isLeopard2A4 || isLeopard2A7V
                        ? 0.66
                        : isT72B3 || isT90M || isKoalitsiya
                          ? 0.68
                          : isT62M
                            ? 0.74
                            : isM1A1 || isZtz96a
                              ? 0.7
                              : 0.78,
      metalness:
        isMaus || isMarder
          ? 0.36
          : isPtSau
            ? 0.14
            : isAbramsModern || isPaladin
              ? 0.16
              : isT14
                ? 0.22
                : isMerkava4 || isSu14 || isKatyusha
                  ? 0.22
                  : isChallenger2 || isLeclerc || isK2 || isGctAuf1 || isArcher
                    ? 0.24
                    : isLeopard2A4 || isLeopard2A7V
                      ? 0.3
                      : isT72B3 || isT90M || isKoalitsiya
                        ? 0.28
                        : isT62M
                          ? 0.24
                          : isM1A1 || isZtz96a
                            ? 0.26
                            : 0.2,
      flatShading: true,
    });
    hullMat.color.setRGB(this.tint[0], this.tint[1], this.tint[2]);
    this.hullMat = hullMat;

    const darkMat = new THREE.MeshStandardMaterial({
      color:
        isMaus || isMarder
          ? 0x222529
          : isAbramsModern || isPaladin
            ? 0x5c523c
            : isT14
              ? 0x242622
              : isKoalitsiya
                ? 0x191f17
                : isArcher
                  ? 0x1f251f
                  : isMerkava4
                    ? 0x35342d
                    : 0x262820,
      roughness: 0.9,
      metalness: isMaus || isMarder ? 0.34 : 0.25,
      flatShading: true,
    });
    const metalMat = new THREE.MeshStandardMaterial({
      color: isMaus || isMarder ? 0x373a40 : isAbramsModern || isPaladin ? 0x524c3f : isMerkava4 ? 0x56544b : 0x3b3e37,
      roughness: 0.42,
      metalness: isMaus || isMarder ? 0.76 : 0.72,
    });
    const fuelMat = new THREE.MeshStandardMaterial({
      color:
        isAbramsModern || isPaladin
          ? 0xb49f73
          : isT14
            ? 0x4b533b
            : isKoalitsiya
              ? 0x26341f
              : isArcher
                ? 0x2e412a
                : isK2
                  ? 0x454f34
                  : isMerkava4
                    ? 0x747161
                    : isChallenger2
                      ? 0x434b31
                      : isLeopard2A7V
                        ? 0x3b482e
                        : isLeclerc || isGctAuf1
                          ? 0x3e4b2e
                          : isM60
                            ? 0x4d4b31
                            : 0x45522d,
      roughness: 0.52,
      metalness: 0.38,
    });
    fuelMat.color.setRGB(fuelMat.color.r * this.tint[0], fuelMat.color.g * this.tint[1], fuelMat.color.b * this.tint[2]);

    this.hullGroup = new THREE.Group();
    this.root.add(this.hullGroup);

    const addEmblem = (
      kind: 'ussr_star' | 'germany_cross' | 'france_tricolor' | 'russia_tricolor' | 'sweden_crown' | 'usa_star' | 'white_star',
      x: number,
      y: number,
      z: number,
      rotY: number,
      parent: THREE.Object3D = this.hullGroup,
      size = 0.56,
    ) => {
      const mat = new THREE.MeshStandardMaterial({
        map: emblemTexture(kind),
        transparent: true,
        alphaTest: 0.15,
        roughness: 0.72,
        metalness: 0.08,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        polygonOffsetUnits: -2,
      });
      const dec = new THREE.Mesh(new THREE.PlaneGeometry(size, size), mat);
      dec.position.set(x, y, z);
      dec.rotation.y = rotY;
      parent.add(dec);
      return dec;
    };

    const add = (geo: THREE.BufferGeometry, mat: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = this.hullGroup) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      parent.add(m);
      return m;
    };

    this.tracks = [];
    this.wheels = [];
    this.flameMuzzle = null;

    if (isMaus) {
      // Panzerkampfwagen VIII "Maus": massive slab-sided Dunkelgrau hull with full side skirts, sloped glacis & rear boxy/curved turret
      const hull = new THREE.Mesh(
        prism(
          [
            [-4.55, 0.58],
            [4.05, 0.58],
            [4.62, 1.24],
            [3.05, 2.22],
            [-4.35, 2.22],
            [-4.68, 1.72],
          ],
          2.42,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // Continuous wide Maus tracks, toothed rear sprockets, idlers, return rollers & 11 bogie road wheels per side
      const mausTracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.56,
          trackWidth: 0.58,
          beltThickness: 0.065,
          wheelY: 0.43,
          wheelR: 0.34,
          wheelPositionsZ: [-3.35, -2.69, -2.03, -1.37, -0.71, -0.05, 0.61, 1.27, 1.93, 2.59, 3.25],
          idlerZ: 4.02,
          idlerY: 0.78,
          idlerR: 0.32,
          sprocketZ: -4.08,
          sprocketY: 0.76,
          sprocketR: 0.33,
          returnRollersZ: [-2.6, -1.3, 0.0, 1.3, 2.6],
          returnRollerR: 0.11,
          sprocketTeeth: 14,
          fenderY: 1.32,
          mudguardFrontZ: 4.44,
          mudguardRearZ: -4.48,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...mausTracks.tracks);
      this.wheels.push(...mausTracks.wheels);

      // Full-length thick outer armored side skirts + upper sponson deck (strictly outside tracks & stepped 0.02m below main deck)
      const outerSkirtGeo = prism(
        [
          [-4.45, 0.64],
          [4.12, 0.64],
          [4.56, 1.24],
          [3.05, 2.2],
          [-4.35, 2.2],
          [-4.65, 1.56],
        ],
        0.13,
      );
      const sponsonDeckGeo = prism(
        [
          [-4.35, 2.08],
          [3.05, 2.08],
          [3.12, 2.2],
          [-4.35, 2.2],
        ],
        0.78,
      );
      for (const sx of [-1, 1]) {
        const skirt = new THREE.Mesh(outerSkirtGeo, hullMat);
        skirt.position.set(sx * 1.94, 0, 0);
        this.hullGroup.add(skirt);
        const sponson = new THREE.Mesh(sponsonDeckGeo, hullMat);
        sponson.position.set(sx * 1.61, 0, 0);
        this.hullGroup.add(sponson);
        // Side hull access hatch plate strictly outside outer skirt surface
        add(new THREE.BoxGeometry(0.05, 0.32, 0.32), darkMat, sx * 2.02, 1.78, -3.55);
      }

      // Raised wedge driver visor hood ahead of turret (sunk 0.04m into deck to prevent coplanar floor overlap) + Notek blackout lamp
      const visorGeo = prism(
        [
          [1.68, 2.18],
          [2.78, 2.18],
          [2.16, 2.52],
          [1.76, 2.48],
        ],
        1.1,
      );
      this.hullGroup.add(new THREE.Mesh(visorGeo, hullMat));
      add(new THREE.BoxGeometry(0.14, 0.22, 0.16), darkMat, 0.92, 2.33, 3.32);

      // Engine deck cooling grilles & rear armored exhaust/towing lugs
      add(new THREE.BoxGeometry(1.9, 0.08, 1.45), darkMat, 0, 2.24, 1.15);
      add(new THREE.BoxGeometry(2.1, 0.08, 1.55), darkMat, 0, 2.24, -3.15);
      add(new THREE.BoxGeometry(2.25, 0.62, 0.22), darkMat, 0, 1.45, -4.64);
      add(new THREE.BoxGeometry(0.28, 0.26, 0.35), metalMat, -0.78, 1.12, -4.68);
      add(new THREE.BoxGeometry(0.28, 0.26, 0.35), metalMat, 0.78, 1.12, -4.68);

      // Massive rear-mounted Maus turret: curved cylindrical front + long tall boxy side/rear armor
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 2.23, -0.52);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;

      // Turret ring collar
      add(new THREE.CylinderGeometry(1.48, 1.54, 0.08, 20), darkMat, 0, 0.04, -0.2, tg);

      // Main boxy turret body (slightly sloped sides & angled rear plate matching photo)
      const mausTurretBody = new THREE.Mesh(
        prism(
          [
            [-2.58, 0.08],
            [0.95, 0.08],
            [1.08, 1.38],
            [-2.35, 1.36],
            [-2.68, 0.62],
          ],
          3.04,
        ),
        hullMat,
      );
      tg.add(mausTurretBody);

      // Characteristic curved rounded frontal Maus turret plate (slightly inset in width so sides never z-fight body)
      const curvedFrontGeo = new THREE.CylinderGeometry(0.66, 0.66, 3.0, 18);
      curvedFrontGeo.rotateZ(Math.PI / 2);
      const curvedFront = new THREE.Mesh(curvedFrontGeo, hullMat);
      curvedFront.scale.set(1, 0.98, 1.38);
      curvedFront.position.set(0, 0.72, 0.98);
      tg.add(curvedFront);

      // Rear turret circular hatch & armor plug + roof periscope cupolas
      const rearHatch = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.34, 0.18, 14), hullMat);
      rearHatch.rotation.x = Math.PI / 2;
      rearHatch.position.set(0, 0.76, -2.64);
      tg.add(rearHatch);

      add(new THREE.CylinderGeometry(0.24, 0.32, 0.28, 10), hullMat, 0.42, 1.48, 0.12, tg); // forward periscope housing
      add(new THREE.CylinderGeometry(0.38, 0.42, 0.18, 12), hullMat, -0.48, 1.44, -0.62, tg); // commander cupola
      add(new THREE.CylinderGeometry(0.24, 0.28, 0.12, 10), darkMat, 0.45, 1.42, -1.25, tg); // ventilator cap

      // Heavy tapered armored gun mantlet collar
      const mantletGeo = new THREE.CylinderGeometry(0.4, 0.56, 0.85, 16);
      mantletGeo.rotateX(Math.PI / 2);
      const mantlet = new THREE.Mesh(mantletGeo, metalMat);
      mantlet.scale.set(1.38, 0.95, 1);
      mantlet.position.set(0, 0.68, 1.94);
      tg.add(mantlet);
      add(new THREE.BoxGeometry(1.22, 0.64, 0.52), hullMat, 0, 0.68, 1.64, tg);

      // 128mm KwK 44 main barrel + adjacent secondary flamethrower barrel/nozzle
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.68, 1.95);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      const mainBarrel = new THREE.CylinderGeometry(0.115, 0.145, 5.5, 14);
      mainBarrel.rotateX(Math.PI / 2);
      add(mainBarrel, hullMat, 0, 0, 2.85, this.barrelGroup);

      const mainSleeve = new THREE.CylinderGeometry(0.2, 0.22, 1.15, 12);
      mainSleeve.rotateX(Math.PI / 2);
      add(mainSleeve, metalMat, 0, 0, 0.62, this.barrelGroup);

      const muzzleCollar = new THREE.CylinderGeometry(0.14, 0.125, 0.26, 12);
      muzzleCollar.rotateX(Math.PI / 2);
      add(muzzleCollar, metalMat, 0, 0, 5.52, this.barrelGroup);

      // Small secondary coaxial flamethrower barrel & igniter nozzle right beside the main gun
      const flamePipe = new THREE.CylinderGeometry(0.052, 0.062, 1.38, 10);
      flamePipe.rotateX(Math.PI / 2);
      add(flamePipe, metalMat, -0.44, -0.02, 0.78, this.gunPivot);

      const flameNozzleTip = new THREE.CylinderGeometry(0.072, 0.064, 0.24, 10);
      flameNozzleTip.rotateX(Math.PI / 2);
      add(flameNozzleTip, darkMat, -0.44, -0.02, 1.46, this.gunPivot);

      this.flameMuzzle = new THREE.Object3D();
      this.flameMuzzle.position.set(-0.44, -0.02, 1.62);
      this.gunPivot.add(this.flameMuzzle);

      // Coaxial MG 34 barrel opposite the flamethrower nozzle
      const mausMgPipe = new THREE.CylinderGeometry(0.028, 0.034, 1.12, 8);
      mausMgPipe.rotateX(Math.PI / 2);
      add(mausMgPipe, metalMat, 0.44, -0.02, 0.62, this.gunPivot);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.44, -0.02, 1.24);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 5.72);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.56, 0.9);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 2.55, -0.45);
      tg.add(this.binocObj);
    } else if (isM60) {
      // M60A3 Patton: bulkier, taller American MBT hull with broad sloped front & raised engine deck
      const hull = new THREE.Mesh(
        prism(
          [
            [-3.42, 0.54],
            [3.25, 0.54],
            [3.65, 1.15],
            [2.15, 1.88],
            [-2.55, 1.9],
            [-3.42, 1.72],
          ],
          3.0,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // Raised rear engine deck & louver doors (American Patton boxy tail silhouette)
      add(new THREE.BoxGeometry(2.55, 0.14, 1.9), darkMat, 0, 1.94, -2.15);
      add(new THREE.BoxGeometry(2.76, 0.55, 0.2), darkMat, 0, 1.38, -3.44);
      // Driver central periscope housing & raised glacis headlights
      add(new THREE.BoxGeometry(0.75, 0.16, 0.65), hullMat, 0, 1.92, 2.02);
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.28, 0.22, 0.24), metalMat, sx * 1.26, 1.54, 3.05);
        // Broad M60 fenders + stowage boxes (non-coplanar, clear above track maxY)
        add(new THREE.BoxGeometry(0.6, 0.07, 6.65), hullMat, sx * 1.86, 1.25, 0.02);
        add(new THREE.BoxGeometry(0.32, 0.34, 2.15), hullMat, sx * 1.86, 1.46, 0.45);
        // Rear internal/sponson fuel tank bays (M60A3 vulnerable fuel weakspot)
        add(new THREE.BoxGeometry(0.36, 0.44, 1.92), fuelMat, sx * 1.7, 1.52, -2.28);
      }
      // Rear fuel cell manifold / external auxiliary tanks
      add(new THREE.BoxGeometry(2.15, 0.46, 0.3), fuelMat, 0, 1.5, -3.38);

      // Continuous M60 tracks + 6 road wheels + 3 return rollers + toothed rear sprocket + mudguards
      const m60Tracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.86,
          trackWidth: 0.58,
          beltThickness: 0.06,
          wheelY: 0.49,
          wheelR: 0.41,
          wheelPositionsZ: [-2.7, -1.68, -0.66, 0.36, 1.38, 2.4],
          idlerZ: 3.24,
          idlerY: 0.77,
          idlerR: 0.3,
          sprocketZ: -3.28,
          sprocketY: 0.73,
          sprocketR: 0.31,
          returnRollersZ: [-1.5, 0.0, 1.5],
          returnRollerR: 0.11,
          sprocketTeeth: 12,
          fenderY: 1.25,
          mudguardFrontZ: 3.55,
          mudguardRearZ: -3.5,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...m60Tracks.tracks);
      this.wheels.push(...m60Tracks.wheels);

      // Characteristic M60A3 Patton "clam-shell / needle-nose" American turret + long bustle + M19 cupola
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.91, 0.12);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;

      add(new THREE.CylinderGeometry(1.22, 1.32, 0.08, 16), darkMat, 0, 0.04, 0.0, tg);

      const pattonTurret = new THREE.Mesh(
        prism(
          [
            [-2.15, 0.25],
            [-1.55, 0.08],
            [1.45, 0.08],
            [1.72, 0.56],
            [1.15, 1.04],
            [-1.85, 1.02],
            [-2.25, 0.68],
          ],
          2.48,
        ),
        hullMat,
      );
      tg.add(pattonTurret);

      // Bustle storage basket
      add(new THREE.BoxGeometry(2.1, 0.58, 0.72), darkMat, 0, 0.66, -2.3, tg);
      // Large American M19 commander cupola with M85 MG
      add(new THREE.CylinderGeometry(0.42, 0.45, 0.42, 14), hullMat, -0.45, 1.24, -0.42, tg);
      add(new THREE.BoxGeometry(0.08, 0.08, 0.78), metalMat, -0.45, 1.5, -0.1, tg);
      add(new THREE.CylinderGeometry(0.3, 0.34, 0.14, 12), hullMat, 0.52, 1.1, -0.25, tg); // loader hatch
      // Dual smoke grenade discharger clusters on turret sides
      for (const sx of [-1, 1]) {
        const sg = add(new THREE.BoxGeometry(0.24, 0.22, 0.34), darkMat, sx * 1.36, 0.62, 0.78, tg);
        sg.rotation.y = sx * 0.35;
      }
      // Tall whip antenna & rangefinder blisters on turret sides
      add(new THREE.CylinderGeometry(0.025, 0.025, 3.1, 4), metalMat, -1.05, 2.1, -1.75, tg);
      add(new THREE.BoxGeometry(2.7, 0.28, 0.34), hullMat, 0, 0.76, 0.58, tg); // coincidence rangefinder blisters
      // Heavy rectangular armored gun mantlet with dust cover boot
      add(new THREE.BoxGeometry(1.06, 0.74, 0.5), hullMat, 0, 0.56, 1.64, tg);
      add(new THREE.BoxGeometry(0.84, 0.52, 0.18), darkMat, 0, 0.56, 1.92, tg);
      // Rectangular IR/white searchlight above mantlet (iconic M60 box light)
      add(new THREE.BoxGeometry(0.46, 0.34, 0.32), darkMat, 0, 1.12, 1.48, tg);

      // 105mm M68 gun barrel with thermal shroud + mid-barrel bore evacuator + MRS tip
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.56, 1.75);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      const barrelGeo = new THREE.CylinderGeometry(0.095, 0.115, 4.65, 12);
      barrelGeo.rotateX(Math.PI / 2);
      add(barrelGeo, hullMat, 0, 0, 2.38, this.barrelGroup);

      const sleeve = new THREE.CylinderGeometry(0.16, 0.16, 0.85, 12);
      sleeve.rotateX(Math.PI / 2);
      add(sleeve, darkMat, 0, 0, 0.42, this.barrelGroup);

      // Mid-barrel concentric bore evacuator (distinct from T-55's muzzle-tip evacuator)
      const evac = new THREE.CylinderGeometry(0.16, 0.16, 0.78, 12);
      evac.rotateX(Math.PI / 2);
      add(evac, metalMat, 0, 0, 2.25, this.barrelGroup);

      // Muzzle tip collar + Muzzle Reference Sensor mast
      const mtip = new THREE.CylinderGeometry(0.125, 0.115, 0.25, 12);
      mtip.rotateX(Math.PI / 2);
      add(mtip, metalMat, 0, 0, 4.62, this.barrelGroup);
      add(new THREE.CylinderGeometry(0.02, 0.02, 0.22, 6), metalMat, 0, 0.17, 4.6, this.barrelGroup);

      // Coaxial machine gun barrel beside 105mm mantlet
      const m60MgPipe = new THREE.CylinderGeometry(0.032, 0.038, 0.96, 8);
      m60MgPipe.rotateX(Math.PI / 2);
      add(m60MgPipe, metalMat, 0.36, 0.02, 0.65, this.gunPivot);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.36, 0.02, 1.2);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 4.82);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.24, 1.05);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 2.15, -0.4);
      tg.add(this.binocObj);
    } else if (isT62M) {
      // T-62M: elongated low Soviet hull with BDD glacis appliqué, rubber side skirts, low flattened turret with "eyebrow" cheek armor, and long 115mm smoothbore barrel
      const hull = new THREE.Mesh(
        prism(
          [
            [-3.62, 0.52],
            [3.38, 0.52],
            [3.78, 0.96],
            [2.32, 1.64],
            [-2.95, 1.66],
            [-3.62, 1.36],
          ],
          2.96,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // BDD upper glacis composite appliqué armor block (characteristic T-62M front hull step)
      const glacisBdd = new THREE.Mesh(
        prism(
          [
            [2.32, 1.64],
            [3.68, 1.02],
            [3.78, 1.15],
            [2.45, 1.78],
          ],
          2.55,
        ),
        hullMat,
      );
      this.hullGroup.add(glacisBdd);

      // Engine deck louver, driver hatch, headlights & lower splash guard
      add(new THREE.BoxGeometry(2.22, 0.08, 1.85), darkMat, 0, 1.68, -2.18);
      add(new THREE.BoxGeometry(0.72, 0.1, 0.56), darkMat, 0.68, 1.72, 2.02);
      add(new THREE.BoxGeometry(0.24, 0.18, 0.18), metalMat, 1.08, 1.48, 3.16);
      add(new THREE.BoxGeometry(0.24, 0.18, 0.18), metalMat, -1.08, 1.48, 3.16);

      // Side fenders + full-length rubberized/armored side skirts (бортовые экраны)
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.58, 0.07, 6.82), hullMat, sx * 1.82, 1.15, 0.03);
        add(new THREE.BoxGeometry(0.06, 0.6, 6.7), darkMat, sx * 2.15, 0.8, -0.02);
        // External rear-side fender fuel cells (vulnerable weakspot)
        add(new THREE.BoxGeometry(0.34, 0.4, 2.0), fuelMat, sx * 1.66, 1.39, -2.38);
      }
      // Dual rear cylindrical external fuel drums (vulnerable weakspot)
      const drumGeo = new THREE.CylinderGeometry(0.27, 0.27, 1.22, 12);
      drumGeo.rotateZ(Math.PI / 2);
      for (const sx of [-1, 1]) {
        add(drumGeo, fuelMat, sx * 0.72, 1.32, -3.66);
      }
      // Unditching log on rear hull
      const logGeo = new THREE.CylinderGeometry(0.14, 0.14, 2.6, 8);
      logGeo.rotateZ(Math.PI / 2);
      add(logGeo, new THREE.MeshStandardMaterial({ color: 0x5c4730, roughness: 0.95 }), 0, 1.0, -3.66);

      // Continuous T-62M tracks + 5 rear-biased large road wheels + idlers + toothed sprockets + mudguards
      const t62Tracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.82,
          trackWidth: 0.56,
          beltThickness: 0.055,
          wheelY: 0.49,
          wheelR: 0.41,
          wheelPositionsZ: [-2.78, -1.52, -0.26, 0.96, 2.34],
          idlerZ: 3.24,
          idlerY: 0.72,
          idlerR: 0.28,
          sprocketZ: -3.32,
          sprocketY: 0.69,
          sprocketR: 0.3,
          sprocketTeeth: 12,
          fenderY: 1.15,
          mudguardFrontZ: 3.6,
          mudguardRearZ: -3.56,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...t62Tracks.tracks);
      this.wheels.push(...t62Tracks.wheels);

      // Low, wide flattened cast T-62M turret + signature BDD "eyebrow" («брови») cheek appliqué blocks
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.67, 0.08);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;

      add(new THREE.CylinderGeometry(1.42, 1.46, 0.07, 20), darkMat, 0, 0.035, -0.04, tg);

      const domePts = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(1.48, 0.0),
        new THREE.Vector2(1.54, 0.18),
        new THREE.Vector2(1.4, 0.48),
        new THREE.Vector2(1.06, 0.74),
        new THREE.Vector2(0.52, 0.86),
        new THREE.Vector2(0.0, 0.88),
      ];
      const domeGeo = new THREE.LatheGeometry(domePts, 20);
      domeGeo.scale(1.04, 1.0, 1.24);
      const dome = new THREE.Mesh(domeGeo, hullMat);
      dome.position.set(0, 0.07, -0.06);
      tg.add(dome);

      // Iconic BDD horseshoe "eyebrow" («брови») appliqué armor blocks left & right of mantlet
      const browGeo = prism(
        [
          [-0.45, 0.06],
          [0.65, 0.14],
          [0.48, 0.66],
          [-0.38, 0.72],
        ],
        0.88,
      );
      for (const sx of [-1, 1]) {
        const brow = new THREE.Mesh(browGeo, hullMat);
        brow.position.set(sx * 0.98, 0.08, 1.22);
        brow.rotation.y = -sx * 0.34;
        tg.add(brow);
        // Recessed backing collar tucked strictly behind brow so edges never fight
        const browBacking = add(new THREE.BoxGeometry(0.76, 0.44, 0.12), darkMat, sx * 0.96, 0.42, 1.06, tg);
        browBacking.rotation.y = -sx * 0.34;
        // "Tucha" 4-tube smoke grenade discharger cluster behind the eyebrow blocks
        const smokeRack = add(new THREE.BoxGeometry(0.18, 0.24, 0.38), darkMat, sx * 1.48, 0.46, 0.28, tg);
        smokeRack.rotation.y = sx * 0.25;
      }

      // Low cupolas, AA 12.7mm DShKM MG, laser rangefinder box above mantlet, Luna IR searchlight & snorkel
      add(new THREE.CylinderGeometry(0.36, 0.4, 0.2, 12), hullMat, 0.52, 0.92, -0.32, tg); // commander cupola
      add(new THREE.CylinderGeometry(0.28, 0.32, 0.14, 12), hullMat, -0.52, 0.88, -0.28, tg); // loader hatch
      add(new THREE.BoxGeometry(0.08, 0.08, 0.95), metalMat, -0.52, 1.06, 0.04, tg); // 12.7mm DShKM
      add(new THREE.CylinderGeometry(0.025, 0.025, 3.0, 4), metalMat, 0.95, 1.9, -1.5, tg); // whip antenna
      add(new THREE.BoxGeometry(0.86, 0.56, 0.48), hullMat, 0, 0.44, 1.62, tg); // mantlet
      add(new THREE.BoxGeometry(0.34, 0.16, 0.32), darkMat, 0, 0.8, 1.56, tg); // KTD-2 laser rangefinder above gun
      const irLight = new THREE.CylinderGeometry(0.17, 0.17, 0.24, 10);
      irLight.rotateX(Math.PI / 2);
      add(irLight, darkMat, -0.66, 0.52, 1.72, tg); // Luna IR light
      // Rear turret stowage bin & wading snorkel tube
      add(new THREE.BoxGeometry(1.55, 0.38, 0.42), darkMat, 0, 0.46, -2.02, tg);

      // Long 115mm U-5TS smoothbore cannon with thermal shroud & mid-barrel bore evacuator
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.44, 1.72);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      const barrelGeo = new THREE.CylinderGeometry(0.095, 0.115, 5.15, 12);
      barrelGeo.rotateX(Math.PI / 2);
      add(barrelGeo, hullMat, 0, 0, 2.65, this.barrelGroup);

      // Thermal shroud segments + mantlet dust sleeve
      const sleeve = new THREE.CylinderGeometry(0.165, 0.165, 0.95, 12);
      sleeve.rotateX(Math.PI / 2);
      add(sleeve, darkMat, 0, 0, 0.46, this.barrelGroup);

      // Mid-barrel concentric bore evacuator (~2/3 down the 115mm U-5TS barrel)
      const evac = new THREE.CylinderGeometry(0.16, 0.16, 0.82, 12);
      evac.rotateX(Math.PI / 2);
      add(evac, metalMat, 0, 0, 2.95, this.barrelGroup);

      const mtip = new THREE.CylinderGeometry(0.12, 0.105, 0.22, 12);
      mtip.rotateX(Math.PI / 2);
      add(mtip, metalMat, 0, 0, 5.16, this.barrelGroup);

      // Coaxial MG beside mantlet
      const t62MgPipe = new THREE.CylinderGeometry(0.028, 0.034, 0.95, 8);
      t62MgPipe.rotateX(Math.PI / 2);
      add(t62MgPipe, metalMat, 0.34, 0.02, 0.62, this.gunPivot);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.34, 0.02, 1.15);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 5.38);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.02, 1.02);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 1.85, -0.35);
      tg.add(this.binocObj);
    } else if (isT72B3) {
      // T-72B3: modern Russian MBT with Relikt ERA boxes on upper glacis & side skirts, wedge ERA modules on turret cheeks, Sosna-U sight, and thermal-shrouded 125mm gun
      const hull = new THREE.Mesh(
        prism(
          [
            [-3.48, 0.52],
            [3.22, 0.52],
            [3.66, 0.98],
            [2.18, 1.64],
            [-2.82, 1.66],
            [-3.48, 1.36],
          ],
          3.02,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // Relikt ERA rectangular tiles arrayed cleanly in local tilted groups across upper glacis
      const eraBlockGeo = new THREE.BoxGeometry(0.42, 0.14, 0.38);
      const eraSeamGeo = new THREE.BoxGeometry(0.4, 0.04, 0.36);
      for (const row of [
        { y: 1.49, z: 2.52 },
        { y: 1.25, z: 3.06 },
      ]) {
        for (const ex of [-1.06, -0.53, 0, 0.53, 1.06]) {
          const eg = new THREE.Group();
          eg.position.set(ex, row.y, row.z);
          eg.rotation.x = 0.42;
          add(eraBlockGeo, hullMat, 0, 0.02, 0, eg);
          add(eraSeamGeo, darkMat, 0, -0.07, 0, eg);
          this.hullGroup.add(eg);
        }
      }
      // Driver center periscope hood & recessed glacis headlights
      add(new THREE.BoxGeometry(0.56, 0.12, 0.48), darkMat, 0, 1.69, 2.02);
      add(new THREE.BoxGeometry(0.22, 0.16, 0.18), metalMat, 1.14, 1.38, 3.32);
      add(new THREE.BoxGeometry(0.22, 0.16, 0.18), metalMat, -1.14, 1.38, 3.32);

      // Engine deck radiator grilles & rear armored louvers
      add(new THREE.BoxGeometry(2.3, 0.08, 1.8), darkMat, 0, 1.68, -2.12);

      // Heavy Relikt side skirts with 6 modular ERA boxes per side + rear fender fuel tanks
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.58, 0.07, 6.7), hullMat, sx * 1.84, 1.15, 0.03);
        add(new THREE.BoxGeometry(0.06, 0.58, 6.6), darkMat, sx * 2.17, 0.8, -0.02);
        for (let bi = 0; bi < 6; bi++) {
          const bz = 2.45 - bi * 0.84;
          add(new THREE.BoxGeometry(0.12, 0.44, 0.76), hullMat, sx * 2.27, 0.86, bz);
        }
        // Rear-side fender fuel cells (vulnerable weakspot)
        add(new THREE.BoxGeometry(0.34, 0.42, 1.94), fuelMat, sx * 1.66, 1.4, -2.35);
      }
      // Dual rear cylindrical external fuel drums (vulnerable weakspot)
      const drumGeo = new THREE.CylinderGeometry(0.27, 0.27, 1.2, 12);
      drumGeo.rotateZ(Math.PI / 2);
      for (const sx of [-1, 1]) {
        add(drumGeo, fuelMat, sx * 0.72, 1.32, -3.54);
      }
      // Unditching log on rear deck
      const logGeo = new THREE.CylinderGeometry(0.14, 0.14, 2.6, 8);
      logGeo.rotateZ(Math.PI / 2);
      add(logGeo, new THREE.MeshStandardMaterial({ color: 0x5c4730, roughness: 0.95 }), 0, 1.0, -3.54);

      // Continuous T-72B3 tracks + 6 road wheels + idlers + toothed rear sprockets + mudguards
      const t72Tracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.84,
          trackWidth: 0.56,
          beltThickness: 0.055,
          wheelY: 0.49,
          wheelR: 0.41,
          wheelPositionsZ: [-2.68, -1.64, -0.6, 0.44, 1.48, 2.52],
          idlerZ: 3.24,
          idlerY: 0.72,
          idlerR: 0.28,
          sprocketZ: -3.28,
          sprocketY: 0.69,
          sprocketR: 0.3,
          sprocketTeeth: 12,
          fenderY: 1.15,
          mudguardFrontZ: 3.55,
          mudguardRearZ: -3.5,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...t72Tracks.tracks);
      this.wheels.push(...t72Tracks.wheels);

      // Low modern T-72B3 turret with wedge-shaped Relikt ERA cheek pods & roof ERA bricks
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.67, 0.06);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;

      add(new THREE.CylinderGeometry(1.42, 1.46, 0.07, 20), darkMat, 0, 0.035, -0.06, tg);

      const domePts = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(1.44, 0.0),
        new THREE.Vector2(1.5, 0.2),
        new THREE.Vector2(1.38, 0.52),
        new THREE.Vector2(1.06, 0.78),
        new THREE.Vector2(0.55, 0.88),
        new THREE.Vector2(0.0, 0.9),
      ];
      const domeGeo = new THREE.LatheGeometry(domePts, 20);
      domeGeo.scale(1.06, 1.0, 1.18);
      const dome = new THREE.Mesh(domeGeo, hullMat);
      dome.position.set(0, 0.07, -0.08);
      tg.add(dome);

      // Wedge-shaped Relikt ERA pods («клиновидные блоки») across frontal turret cheeks
      const wedgeGeo = prism(
        [
          [-0.52, 0.06],
          [0.78, 0.34],
          [-0.42, 0.68],
        ],
        0.84,
      );
      for (const sx of [-1, 1]) {
        const outerWedge = new THREE.Mesh(wedgeGeo, hullMat);
        outerWedge.position.set(sx * 0.95, 0.1, 1.2);
        outerWedge.rotation.y = -sx * 0.36;
        tg.add(outerWedge);
        // Inner cheek ERA wedge adjacent to gun mantlet
        const innerEra = add(new THREE.BoxGeometry(0.46, 0.44, 0.44), hullMat, sx * 0.58, 0.44, 1.54, tg);
        innerEra.rotation.y = -sx * 0.22;
        innerEra.rotation.x = 0.18;
        // Side turret Relikt ERA skirts + 4-tube Tucha smoke grenade launchers
        add(new THREE.BoxGeometry(0.14, 0.42, 1.25), hullMat, sx * 1.58, 0.42, 0.05, tg);
        const smokeRack = add(new THREE.BoxGeometry(0.2, 0.24, 0.42), darkMat, sx * 1.62, 0.5, -0.72, tg);
        smokeRack.rotation.y = sx * 0.25;
      }

      // Roof Relikt ERA tile array cleanly perched on turret top
      for (const rx of [-0.52, 0, 0.52]) {
        add(new THREE.BoxGeometry(0.42, 0.09, 0.4), hullMat, rx, 0.95, 0.55, tg);
      }

      // Sosna-U multi-channel thermal sight box + commander cupola with 12.7mm Kord AA MG + rear stowage rack
      add(new THREE.BoxGeometry(0.38, 0.32, 0.46), darkMat, 0.58, 0.94, 0.88, tg); // Sosna-U gunner thermal sight
      add(new THREE.CylinderGeometry(0.36, 0.4, 0.22, 12), hullMat, -0.52, 0.95, -0.34, tg); // commander cupola
      add(new THREE.CylinderGeometry(0.28, 0.32, 0.14, 12), hullMat, 0.52, 0.9, -0.3, tg); // gunner hatch
      add(new THREE.BoxGeometry(0.08, 0.08, 0.98), metalMat, -0.52, 1.12, 0.02, tg); // 12.7mm Kord AA MG
      add(new THREE.CylinderGeometry(0.025, 0.025, 3.0, 4), metalMat, 0.95, 1.9, -1.5, tg); // whip antenna
      add(new THREE.BoxGeometry(0.84, 0.56, 0.48), hullMat, 0, 0.44, 1.62, tg); // gun mantlet
      add(new THREE.BoxGeometry(1.75, 0.4, 0.46), darkMat, 0, 0.48, -1.98, tg); // rear stowage basket + snorkel

      // Long 125mm 2A46M-5 smoothbore barrel with segmented thermal shroud & mid-barrel evacuator
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.44, 1.72);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      const barrelGeo = new THREE.CylinderGeometry(0.098, 0.118, 5.28, 12);
      barrelGeo.rotateX(Math.PI / 2);
      add(barrelGeo, hullMat, 0, 0, 2.7, this.barrelGroup);

      // Segmented thermal shroud jacket sleeves along barrel
      const sleeve = new THREE.CylinderGeometry(0.165, 0.165, 1.1, 12);
      sleeve.rotateX(Math.PI / 2);
      add(sleeve, darkMat, 0, 0, 0.54, this.barrelGroup);

      const shroud2 = new THREE.CylinderGeometry(0.148, 0.148, 1.35, 12);
      shroud2.rotateX(Math.PI / 2);
      add(shroud2, darkMat, 0, 0, 1.9, this.barrelGroup);

      const evac = new THREE.CylinderGeometry(0.168, 0.168, 0.85, 12);
      evac.rotateX(Math.PI / 2);
      add(evac, metalMat, 0, 0, 2.95, this.barrelGroup);

      const shroud3 = new THREE.CylinderGeometry(0.136, 0.136, 1.55, 12);
      shroud3.rotateX(Math.PI / 2);
      add(shroud3, darkMat, 0, 0, 4.25, this.barrelGroup);

      // Muzzle collar + MRS laser alignment tip
      const mtip = new THREE.CylinderGeometry(0.122, 0.11, 0.24, 12);
      mtip.rotateX(Math.PI / 2);
      add(mtip, metalMat, 0, 0, 5.26, this.barrelGroup);
      add(new THREE.CylinderGeometry(0.02, 0.02, 0.2, 6), metalMat, 0, 0.15, 5.26, this.barrelGroup);

      // Coaxial 7.62mm PKTM beside mantlet
      const t72MgPipe = new THREE.CylinderGeometry(0.028, 0.034, 0.96, 8);
      t72MgPipe.rotateX(Math.PI / 2);
      add(t72MgPipe, metalMat, 0.34, 0.02, 0.64, this.gunPivot);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.34, 0.02, 1.18);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 5.48);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.04, 1.02);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 1.88, -0.35);
      tg.add(this.binocObj);
    } else if (isLeopard2A4) {
      // Leopard 2A4: long German MBT hull, armored NATO side skirts, 7 road wheels, and characteristic square vertical-face composite turret
      const hull = new THREE.Mesh(
        prism(
          [
            [-3.72, 0.52],
            [3.42, 0.52],
            [3.74, 0.98],
            [2.05, 1.66],
            [-3.68, 1.66],
            [-3.74, 1.24],
          ],
          3.04,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // Driver periscope hatch (offset right), twin front headlights, tow shackles & front mudguard steps
      add(new THREE.BoxGeometry(0.58, 0.1, 0.52), darkMat, -0.54, 1.68, 2.02);
      add(new THREE.BoxGeometry(0.24, 0.18, 0.2), metalMat, 1.2, 1.4, 3.38);
      add(new THREE.BoxGeometry(0.24, 0.18, 0.2), metalMat, -1.2, 1.4, 3.38);
      add(new THREE.BoxGeometry(0.22, 0.16, 0.24), metalMat, 0.88, 0.88, 3.68);
      add(new THREE.BoxGeometry(0.22, 0.16, 0.24), metalMat, -0.88, 0.88, 3.68);

      // Large rear engine deck radiator grilles & boxy rear exhaust louver panel
      add(new THREE.BoxGeometry(2.5, 0.08, 2.05), darkMat, 0, 1.68, -2.35);
      add(new THREE.BoxGeometry(2.72, 0.48, 0.18), darkMat, 0, 1.32, -3.72);

      // Heavy NATO segmented side skirts (zero rear/front overlap) + rear hull fuel bays
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.6, 0.07, 7.05), hullMat, sx * 1.88, 1.19, 0.01);
        // Rear light ballistic skirt (-3.61 .. -0.31)
        add(new THREE.BoxGeometry(0.09, 0.6, 3.3), hullMat, sx * 2.22, 0.82, -1.96);
        // Segmented heavy ballistic front skirt panels (4 spaced blocks forward of -0.28)
        for (let bi = 0; bi < 4; bi++) {
          const bz = 2.9 - bi * 0.92;
          add(new THREE.BoxGeometry(0.12, 0.66, 0.84), darkMat, sx * 2.24, 0.81, bz);
        }
        // Rear hull fuel cells (Leopard 2A4 vulnerable fuel tank weakspot)
        add(new THREE.BoxGeometry(0.36, 0.42, 2.05), fuelMat, sx * 1.68, 1.44, -2.55);
      }
      add(new THREE.BoxGeometry(2.3, 0.44, 0.34), fuelMat, 0, 1.36, -3.6);

      // Continuous Leopard 2A4 tracks + 7 road wheels + 3 return rollers + toothed sprocket + mudguards
      const leoTracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.88,
          trackWidth: 0.58,
          beltThickness: 0.055,
          wheelY: 0.49,
          wheelR: 0.41,
          wheelPositionsZ: [-2.86, -1.94, -1.02, -0.1, 0.82, 1.74, 2.66],
          idlerZ: 3.38,
          idlerY: 0.74,
          idlerR: 0.28,
          sprocketZ: -3.44,
          sprocketY: 0.71,
          sprocketR: 0.3,
          returnRollersZ: [-2.35, -0.55, 1.25],
          returnRollerR: 0.11,
          sprocketTeeth: 12,
          fenderY: 1.19,
          mudguardFrontZ: 3.72,
          mudguardRearZ: -3.72,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...leoTracks.tracks);
      this.wheels.push(...leoTracks.wheels);

      // Characteristic angular "square" Leopard 2A4 turret with vertical composite front face & long bustle
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.67, 0.14);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;

      // Turret ring collar
      add(new THREE.CylinderGeometry(1.36, 1.42, 0.07, 20), darkMat, 0, 0.035, 0.0, tg);

      // Square main turret hull (front stops at z=1.16 so front composite cheeks sit cleanly proud without z-fighting)
      const leoTurretBody = new THREE.Mesh(
        prism(
          [
            [-2.58, 0.14],
            [-1.12, 0.07],
            [1.16, 0.07],
            [1.16, 0.98],
            [-2.52, 0.95],
          ],
          2.9,
        ),
        hullMat,
      );
      tg.add(leoTurretBody);

      // Left vertical frontal composite cheek (proud z = 1.17..1.53)
      add(new THREE.BoxGeometry(1.04, 0.9, 0.36), hullMat, 0.94, 0.53, 1.35, tg);
      // Right vertical frontal composite cheek split around the recessed EMES-15 gunner sight housing
      add(new THREE.BoxGeometry(0.46, 0.9, 0.36), hullMat, -1.23, 0.53, 1.35, tg);
      add(new THREE.BoxGeometry(0.56, 0.36, 0.36), hullMat, -0.72, 0.26, 1.35, tg);
      // Recessed EMES-15 primary thermal sight aperture & armored doors on turret front-right
      add(new THREE.BoxGeometry(0.52, 0.48, 0.22), darkMat, -0.72, 0.71, 1.28, tg);
      add(new THREE.BoxGeometry(0.32, 0.28, 0.06), metalMat, -0.72, 0.72, 1.43, tg);

      // Central boxy vertical gun mantlet between frontal cheeks
      add(new THREE.BoxGeometry(0.64, 0.68, 0.42), hullMat, 0, 0.48, 1.42, tg);
      add(new THREE.BoxGeometry(0.48, 0.5, 0.12), darkMat, 0, 0.48, 1.66, tg);

      // Blow-off ammunition panels cleanly proud of rear bustle roof & rear stowage basket
      add(new THREE.BoxGeometry(2.15, 0.06, 1.15), darkMat, 0, 1.01, -1.68, tg);
      add(new THREE.BoxGeometry(2.38, 0.48, 0.36), darkMat, 0, 0.62, -2.72, tg);

      // Commander PERI R17 panoramic periscope, loader hatch, roof MG3 & twin smoke discharger racks
      add(new THREE.CylinderGeometry(0.24, 0.28, 0.28, 12), darkMat, -0.75, 1.12, 0.25, tg); // PERI R17
      add(new THREE.CylinderGeometry(0.34, 0.36, 0.12, 12), hullMat, -0.68, 1.03, -0.38, tg); // commander hatch
      add(new THREE.CylinderGeometry(0.32, 0.34, 0.12, 12), hullMat, 0.56, 1.03, -0.25, tg); // loader hatch
      add(new THREE.BoxGeometry(0.08, 0.08, 0.88), metalMat, 0.56, 1.17, 0.08, tg); // roof MG3
      for (const sx of [-1, 1]) {
        // Side turret applique armor ribs & 4-tube smoke grenade launcher clusters
        add(new THREE.BoxGeometry(0.1, 0.72, 2.55), hullMat, sx * 1.5, 0.54, -0.35, tg);
        const smokeRack = add(new THREE.BoxGeometry(0.2, 0.26, 0.48), darkMat, sx * 1.62, 0.52, 0.52, tg);
        smokeRack.rotation.y = -sx * 0.22;
        add(new THREE.CylinderGeometry(0.022, 0.022, 2.9, 4), metalMat, sx * 1.28, 1.92, -2.28, tg);
      }

      // 120mm Rh-120 L/44 smoothbore cannon with thermal shroud, mid-barrel bore evacuator & coaxial MG3
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.48, 1.48);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      const barrelGeo = new THREE.CylinderGeometry(0.095, 0.115, 5.15, 12);
      barrelGeo.rotateX(Math.PI / 2);
      add(barrelGeo, hullMat, 0, 0, 2.65, this.barrelGroup);

      const sleeve = new THREE.CylinderGeometry(0.16, 0.16, 1.05, 12);
      sleeve.rotateX(Math.PI / 2);
      add(sleeve, darkMat, 0, 0, 0.52, this.barrelGroup);

      const evac = new THREE.CylinderGeometry(0.175, 0.175, 0.85, 12);
      evac.rotateX(Math.PI / 2);
      add(evac, metalMat, 0, 0, 2.48, this.barrelGroup);

      const mtip = new THREE.CylinderGeometry(0.12, 0.105, 0.24, 12);
      mtip.rotateX(Math.PI / 2);
      add(mtip, metalMat, 0, 0, 5.2, this.barrelGroup);
      add(new THREE.CylinderGeometry(0.02, 0.02, 0.2, 6), metalMat, 0, 0.15, 5.2, this.barrelGroup);

      // Coaxial 7.62mm MG3 beside mantlet
      const leoMgPipe = new THREE.CylinderGeometry(0.028, 0.034, 0.94, 8);
      leoMgPipe.rotateX(Math.PI / 2);
      add(leoMgPipe, metalMat, 0.34, 0.02, 0.62, this.gunPivot);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.34, 0.02, 1.16);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 5.45);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.08, 1.05);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 1.92, -0.35);
      tg.add(this.binocObj);
    } else if (isM1A1) {
      // M1A1 Abrams: wide low American hull with broad flat glacis, massive angular turret with swept cheeks and long 120mm M256
      const hull = new THREE.Mesh(
        prism(
          [
            [-3.62, 0.52],
            [3.38, 0.52],
            [3.74, 0.9],
            [2.42, 1.5],
            [0.75, 1.7],
            [-2.95, 1.7],
            [-3.62, 1.4],
          ],
          3.04,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // Driver's hatch, periscopes and recessed headlights
      add(new THREE.BoxGeometry(0.72, 0.1, 0.66), darkMat, 0, 1.66, 2.18);
      add(new THREE.BoxGeometry(0.34, 0.1, 0.24), darkMat, 0, 1.69, 2.5);
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.26, 0.2, 0.22), metalMat, sx * 1.24, 1.3, 3.44);
        add(new THREE.BoxGeometry(0.2, 0.14, 0.2), darkMat, sx * 0.82, 1.5, 3.26);
        // External rear sponson fuel cells (vulnerable weakspot)
        add(new THREE.BoxGeometry(0.36, 0.44, 2.02), fuelMat, sx * 1.68, 1.46, -2.6);
      }
      // Rear engine deck grilles, exhaust louver panel & tow pintle
      add(new THREE.BoxGeometry(2.62, 0.1, 2.0), darkMat, 0, 1.72, -2.25);
      add(new THREE.BoxGeometry(2.86, 0.5, 0.2), darkMat, 0, 1.36, -3.7);
      add(new THREE.BoxGeometry(0.9, 0.32, 0.18), darkMat, 0, 1.78, -3.0);

      // Wide Abrams fenders and segmented side skirts (no rear/front coplanar overlap)
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.6, 0.07, 7.12), hullMat, sx * 1.88, 1.2, 0.02);
        // Rear side skirt (-3.58 .. +0.02)
        add(new THREE.BoxGeometry(0.09, 0.62, 3.6), hullMat, sx * 2.22, 0.83, -1.78);
        // 3 front heavy ballistic skirt panels (0.34 .. 3.10)
        for (let bi = 0; bi < 3; bi++) {
          add(new THREE.BoxGeometry(0.12, 0.66, 0.88), darkMat, sx * 2.24, 0.81, 2.66 - bi * 0.94);
        }
      }

      // Continuous Abrams tracks + 7 road wheels + 3 return rollers + toothed sprocket + mudguards
      const abramsTracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.88,
          trackWidth: 0.6,
          beltThickness: 0.055,
          wheelY: 0.49,
          wheelR: 0.41,
          wheelPositionsZ: [-2.92, -1.98, -1.04, -0.1, 0.84, 1.78, 2.72],
          idlerZ: 3.44,
          idlerY: 0.74,
          idlerR: 0.28,
          sprocketZ: -3.48,
          sprocketY: 0.71,
          sprocketR: 0.3,
          returnRollersZ: [-2.4, -0.5, 1.4],
          returnRollerR: 0.11,
          sprocketTeeth: 12,
          fenderY: 1.2,
          mudguardFrontZ: 3.78,
          mudguardRearZ: -3.74,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...abramsTracks.tracks);
      this.wheels.push(...abramsTracks.wheels);

      // Massive angular Abrams turret with long rear bustle
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.71, 0.1);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;
      add(new THREE.CylinderGeometry(1.4, 1.46, 0.07, 20), darkMat, 0, 0.035, 0, tg);

      const abramsTurret = new THREE.Mesh(
        prism(
          [
            [-2.62, 0.12],
            [-1.1, 0.07],
            [1.12, 0.07],
            [1.58, 0.52],
            [1.18, 0.98],
            [-2.35, 1.02],
            [-2.72, 0.66],
          ],
          3.0,
        ),
        hullMat,
      );
      tg.add(abramsTurret);

      // Big swept-back frontal cheek armor blocks
      for (const sx of [-1, 1]) {
        const cheek = new THREE.Mesh(new THREE.BoxGeometry(1.02, 0.82, 0.5), hullMat);
        cheek.position.set(sx * 0.92, 0.55, 1.24);
        cheek.rotation.y = -sx * 0.3;
        tg.add(cheek);
        const cheekWed = add(new THREE.BoxGeometry(0.92, 0.28, 0.34), darkMat, sx * 0.92, 0.18, 1.34, tg);
        cheekWed.rotation.y = -sx * 0.3;
        // Side turret armor ribs & smoke discharger clusters
        add(new THREE.BoxGeometry(0.1, 0.6, 2.2), hullMat, sx * 1.55, 0.5, -0.3, tg);
        const smoke = add(new THREE.BoxGeometry(0.22, 0.24, 0.44), darkMat, sx * 1.58, 0.62, 0.7, tg);
        smoke.rotation.y = -sx * 0.2;
      }

      // Central gun mantlet & armored trunnion block
      add(new THREE.BoxGeometry(0.86, 0.72, 0.54), hullMat, 0, 0.5, 1.52, tg);
      add(new THREE.BoxGeometry(0.64, 0.5, 0.14), darkMat, 0, 0.5, 1.82, tg);

      // Rear bustle with blow-off panels cleanly proud of roof & stowage rack
      add(new THREE.BoxGeometry(2.56, 0.08, 1.32), darkMat, 0, 1.06, -2.05, tg);
      add(new THREE.BoxGeometry(2.7, 0.44, 0.34), darkMat, 0, 0.66, -2.78, tg);

      // Commander cupola with M2HB, loader hatch, CITV sight & antenna
      add(new THREE.CylinderGeometry(0.38, 0.42, 0.26, 12), hullMat, 0.5, 1.14, -0.62, tg);
      add(new THREE.BoxGeometry(0.08, 0.08, 0.92), metalMat, 0.5, 1.3, -0.2, tg);
      add(new THREE.CylinderGeometry(0.3, 0.34, 0.14, 12), hullMat, -0.52, 1.08, -0.5, tg);
      add(new THREE.BoxGeometry(0.42, 0.34, 0.46), darkMat, 1.06, 1.08, 0.22, tg);
      add(new THREE.CylinderGeometry(0.022, 0.022, 2.7, 4), metalMat, -1.2, 2.0, -2.1, tg);
      add(new THREE.CylinderGeometry(0.2, 0.24, 0.16, 10), darkMat, -0.15, 1.06, 0.25, tg);

      // 120mm M256 smoothbore with thermal shroud, bore evacuator & MRS tip
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.5, 1.56);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      const barrelGeo = new THREE.CylinderGeometry(0.098, 0.118, 5.15, 12);
      barrelGeo.rotateX(Math.PI / 2);
      add(barrelGeo, hullMat, 0, 0, 2.65, this.barrelGroup);

      const sleeve = new THREE.CylinderGeometry(0.165, 0.165, 1.0, 12);
      sleeve.rotateX(Math.PI / 2);
      add(sleeve, darkMat, 0, 0, 0.55, this.barrelGroup);

      const evac = new THREE.CylinderGeometry(0.175, 0.175, 0.85, 12);
      evac.rotateX(Math.PI / 2);
      add(evac, metalMat, 0, 0, 2.55, this.barrelGroup);

      const mtip = new THREE.CylinderGeometry(0.122, 0.106, 0.24, 12);
      mtip.rotateX(Math.PI / 2);
      add(mtip, metalMat, 0, 0, 5.18, this.barrelGroup);
      add(new THREE.CylinderGeometry(0.02, 0.02, 0.2, 6), metalMat, 0, 0.15, 5.18, this.barrelGroup);

      // Coaxial 7.62mm M240 beside the mantlet
      const mgPipe = new THREE.CylinderGeometry(0.028, 0.034, 0.94, 8);
      mgPipe.rotateX(Math.PI / 2);
      add(mgPipe, metalMat, 0.36, 0.02, 0.62, this.gunPivot);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.36, 0.02, 1.16);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 5.42);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.14, 1.05);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 1.98, -0.4);
      tg.add(this.binocObj);
    } else if (isZtz96a) {
      // ZTZ-96A: low Chinese hull, wedge-shaped turret densely covered with ERA blocks, long 125mm smoothbore
      const hull = new THREE.Mesh(
        prism(
          [
            [-3.5, 0.5],
            [3.28, 0.5],
            [3.66, 0.92],
            [2.3, 1.56],
            [-2.9, 1.58],
            [-3.5, 1.32],
          ],
          2.98,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // Glacis ERA tile array in local tilted groups
      const glacisEra = new THREE.BoxGeometry(0.4, 0.14, 0.36);
      const glacisSeam = new THREE.BoxGeometry(0.38, 0.04, 0.34);
      for (const row of [
        { y: 1.4, z: 2.48 },
        { y: 1.18, z: 2.98 },
      ]) {
        for (const ex of [-0.98, -0.49, 0, 0.49, 0.98]) {
          const eg = new THREE.Group();
          eg.position.set(ex, row.y, row.z);
          eg.rotation.x = 0.4;
          add(glacisEra, hullMat, 0, 0.02, 0, eg);
          add(glacisSeam, darkMat, 0, -0.07, 0, eg);
          this.hullGroup.add(eg);
        }
      }
      // Driver hatch, periscopes & headlights
      add(new THREE.BoxGeometry(0.62, 0.1, 0.5), darkMat, 0.28, 1.62, 1.9);
      add(new THREE.BoxGeometry(0.22, 0.16, 0.18), metalMat, 1.12, 1.36, 3.24);
      add(new THREE.BoxGeometry(0.22, 0.16, 0.18), metalMat, -1.12, 1.36, 3.24);

      // Engine deck grilles & rear exhaust louver
      add(new THREE.BoxGeometry(2.24, 0.08, 1.78), darkMat, 0, 1.62, -2.05);
      add(new THREE.BoxGeometry(2.5, 0.44, 0.18), darkMat, 0, 1.3, -3.48);

      // Side skirts with 5 ERA modules per side (non-overlapping) + rear fender fuel cells
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.58, 0.07, 6.74), hullMat, sx * 1.82, 1.15, 0.02);
        add(new THREE.BoxGeometry(0.06, 0.58, 6.6), darkMat, sx * 2.15, 0.8, -0.02);
        for (let bi = 0; bi < 5; bi++) {
          add(new THREE.BoxGeometry(0.12, 0.44, 0.78), hullMat, sx * 2.25, 0.86, 2.4 - bi * 0.88);
        }
        // Rear-side fuel cells (vulnerable weakspot)
        add(new THREE.BoxGeometry(0.34, 0.4, 1.9), fuelMat, sx * 1.64, 1.39, -2.32);
      }
      add(new THREE.BoxGeometry(2.0, 0.42, 0.3), fuelMat, 0, 1.3, -3.5);

      // Continuous ZTZ-96A tracks + 6 road wheels + idlers + toothed sprocket + mudguards
      const ztzTracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.82,
          trackWidth: 0.56,
          beltThickness: 0.055,
          wheelY: 0.49,
          wheelR: 0.41,
          wheelPositionsZ: [-2.74, -1.66, -0.58, 0.5, 1.58, 2.58],
          idlerZ: 3.28,
          idlerY: 0.72,
          idlerR: 0.28,
          sprocketZ: -3.32,
          sprocketY: 0.69,
          sprocketR: 0.3,
          sprocketTeeth: 12,
          fenderY: 1.15,
          mudguardFrontZ: 3.58,
          mudguardRearZ: -3.52,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...ztzTracks.tracks);
      this.wheels.push(...ztzTracks.wheels);

      // Low wedge-shaped turret covered in ERA blocks
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.6, 0.06);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;
      add(new THREE.CylinderGeometry(1.38, 1.44, 0.07, 20), darkMat, 0, 0.035, -0.02, tg);

      const ztzTurret = new THREE.Mesh(
        prism(
          [
            [-2.28, 0.12],
            [-1.02, 0.07],
            [1.04, 0.07],
            [1.46, 0.5],
            [1.06, 0.96],
            [-1.96, 1.0],
            [-2.46, 0.62],
          ],
          2.9,
        ),
        hullMat,
      );
      tg.add(ztzTurret);

      // Signature wedge-shaped ERA cheek pods
      const wedgeGeo = prism(
        [
          [-0.5, 0.06],
          [0.8, 0.32],
          [-0.42, 0.68],
        ],
        0.82,
      );
      for (const sx of [-1, 1]) {
        const cheek = new THREE.Mesh(wedgeGeo, hullMat);
        cheek.position.set(sx * 0.92, 0.1, 1.2);
        cheek.rotation.y = -sx * 0.34;
        tg.add(cheek);
        // Inner ERA brick beside the mantlet
        const inner = add(new THREE.BoxGeometry(0.44, 0.42, 0.42), hullMat, sx * 0.56, 0.42, 1.5, tg);
        inner.rotation.y = -sx * 0.2;
        // Side turret ERA row strictly outside ±1.45 turret sides
        for (let i = 0; i < 3; i++) {
          add(new THREE.BoxGeometry(0.12, 0.4, 0.52), hullMat, sx * 1.52, 0.42, 0.38 - i * 0.56, tg);
        }
        // Smoke discharger cluster
        const smoke = add(new THREE.BoxGeometry(0.2, 0.24, 0.4), darkMat, sx * 1.56, 0.56, 0.82, tg);
        smoke.rotation.y = -sx * 0.2;
      }

      // Roof ERA bricks cleanly perched atop turret roof
      for (const rx of [-0.52, 0, 0.52]) {
        add(new THREE.BoxGeometry(0.42, 0.08, 0.4), hullMat, rx, 1.01, 0.5, tg);
      }

      // Gun mantlet, commander cupola with QJC-88, laser sight & rear stowage basket
      add(new THREE.BoxGeometry(0.82, 0.56, 0.5), hullMat, 0, 0.44, 1.6, tg);
      add(new THREE.BoxGeometry(0.34, 0.16, 0.32), darkMat, 0, 0.78, 1.54, tg);
      add(new THREE.CylinderGeometry(0.36, 0.4, 0.22, 12), hullMat, 0.5, 0.98, -0.36, tg);
      add(new THREE.CylinderGeometry(0.28, 0.32, 0.12, 12), hullMat, -0.5, 0.94, -0.32, tg);
      add(new THREE.BoxGeometry(0.08, 0.08, 0.96), metalMat, 0.5, 1.15, 0.0, tg);
      add(new THREE.CylinderGeometry(0.025, 0.025, 2.9, 4), metalMat, -0.98, 1.9, -1.55, tg);
      add(new THREE.BoxGeometry(1.7, 0.4, 0.44), darkMat, 0, 0.48, -1.98, tg);

      // 125mm ZPT-98 smoothbore with thermal shroud & bore evacuator
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.44, 1.7);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      const barrelGeo = new THREE.CylinderGeometry(0.098, 0.118, 5.22, 12);
      barrelGeo.rotateX(Math.PI / 2);
      add(barrelGeo, hullMat, 0, 0, 2.68, this.barrelGroup);

      const sleeve = new THREE.CylinderGeometry(0.166, 0.166, 1.05, 12);
      sleeve.rotateX(Math.PI / 2);
      add(sleeve, darkMat, 0, 0, 0.52, this.barrelGroup);

      const evac = new THREE.CylinderGeometry(0.168, 0.168, 0.84, 12);
      evac.rotateX(Math.PI / 2);
      add(evac, metalMat, 0, 0, 2.72, this.barrelGroup);

      const mtip = new THREE.CylinderGeometry(0.122, 0.108, 0.24, 12);
      mtip.rotateX(Math.PI / 2);
      add(mtip, metalMat, 0, 0, 5.2, this.barrelGroup);

      // Coaxial machine gun
      const mgPipe = new THREE.CylinderGeometry(0.028, 0.034, 0.94, 8);
      mgPipe.rotateX(Math.PI / 2);
      add(mgPipe, metalMat, 0.34, 0.02, 0.62, this.gunPivot);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.34, 0.02, 1.16);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 5.44);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.06, 1.0);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 1.88, -0.38);
      tg.add(this.binocObj);
    } else if (isT90M) {
      // T-90M: welded angular turret with Relikt ERA all over, characteristic rear turret stowage box and thermal-shrouded 125mm
      const hull = new THREE.Mesh(
        prism(
          [
            [-3.45, 0.5],
            [3.25, 0.5],
            [3.68, 0.96],
            [2.2, 1.62],
            [-2.88, 1.64],
            [-3.45, 1.34],
          ],
          3.02,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // Relikt ERA tiles across upper glacis (0.37m wide at 0.42m pitch -> crisp 5cm gaps, zero neighbor z-fighting)
      const eraBlockGeo = new THREE.BoxGeometry(0.37, 0.14, 0.36);
      const eraSeamGeo = new THREE.BoxGeometry(0.35, 0.04, 0.34);
      for (const row of [
        { y: 1.47, z: 2.5 },
        { y: 1.23, z: 3.02 },
      ]) {
        for (const ex of [-1.05, -0.63, -0.21, 0.21, 0.63, 1.05]) {
          const eg = new THREE.Group();
          eg.position.set(ex, row.y, row.z);
          eg.rotation.x = 0.42;
          add(eraBlockGeo, hullMat, 0, 0.02, 0, eg);
          add(eraSeamGeo, darkMat, 0, -0.07, 0, eg);
          this.hullGroup.add(eg);
        }
      }
      // Driver periscope hood & recessed headlights
      add(new THREE.BoxGeometry(0.56, 0.12, 0.48), darkMat, 0, 1.66, 2.0);
      add(new THREE.BoxGeometry(0.22, 0.16, 0.18), metalMat, 1.14, 1.36, 3.3);
      add(new THREE.BoxGeometry(0.22, 0.16, 0.18), metalMat, -1.14, 1.36, 3.3);

      // Engine deck grilles & rear armored louvers
      add(new THREE.BoxGeometry(2.3, 0.08, 1.8), darkMat, 0, 1.66, -2.1);
      add(new THREE.BoxGeometry(2.55, 0.46, 0.18), darkMat, 0, 1.3, -3.46);

      // Relikt side skirts with modular ERA boxes + rear fender fuel cells
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.58, 0.07, 6.7), hullMat, sx * 1.84, 1.15, 0.03);
        add(new THREE.BoxGeometry(0.06, 0.58, 6.6), darkMat, sx * 2.17, 0.8, -0.02);
        for (let bi = 0; bi < 6; bi++) {
          add(new THREE.BoxGeometry(0.12, 0.44, 0.76), hullMat, sx * 2.27, 0.86, 2.45 - bi * 0.84);
        }
        // Rear-side fuel cells (vulnerable weakspot)
        add(new THREE.BoxGeometry(0.34, 0.4, 1.92), fuelMat, sx * 1.66, 1.39, -2.34);
      }
      // Dual rear external fuel drums & unditching log (vulnerable weakspot)
      const drumGeo = new THREE.CylinderGeometry(0.27, 0.27, 1.2, 12);
      drumGeo.rotateZ(Math.PI / 2);
      for (const sx of [-1, 1]) {
        add(drumGeo, fuelMat, sx * 0.72, 1.3, -3.52);
      }
      const logGeo = new THREE.CylinderGeometry(0.14, 0.14, 2.6, 8);
      logGeo.rotateZ(Math.PI / 2);
      add(logGeo, new THREE.MeshStandardMaterial({ color: 0x5c4730, roughness: 0.95 }), 0, 0.98, -3.52);

      // Continuous T-90M tracks + 6 road wheels + idlers + toothed sprockets + mudguards
      const t90Tracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.84,
          trackWidth: 0.56,
          beltThickness: 0.055,
          wheelY: 0.49,
          wheelR: 0.41,
          wheelPositionsZ: [-2.7, -1.64, -0.58, 0.48, 1.54, 2.58],
          idlerZ: 3.26,
          idlerY: 0.72,
          idlerR: 0.28,
          sprocketZ: -3.3,
          sprocketY: 0.69,
          sprocketR: 0.3,
          sprocketTeeth: 12,
          fenderY: 1.15,
          mudguardFrontZ: 3.56,
          mudguardRearZ: -3.5,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...t90Tracks.tracks);
      this.wheels.push(...t90Tracks.wheels);

      // Welded angular T-90M turret
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.66, 0.08);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;
      add(new THREE.CylinderGeometry(1.4, 1.45, 0.07, 20), darkMat, 0, 0.035, -0.04, tg);

      const t90Turret = new THREE.Mesh(
        prism(
          [
            [-2.5, 0.12],
            [-1.15, 0.07],
            [1.06, 0.07],
            [1.44, 0.52],
            [1.02, 0.98],
            [-2.05, 1.02],
            [-2.62, 0.62],
          ],
          2.95,
        ),
        hullMat,
      );
      tg.add(t90Turret);

      // Relikt wedge pods on turret cheeks + side ERA panels strictly clear of ±1.475 body
      const wedgeGeo = prism(
        [
          [-0.52, 0.06],
          [0.8, 0.34],
          [-0.42, 0.68],
        ],
        0.84,
      );
      for (const sx of [-1, 1]) {
        const outer = new THREE.Mesh(wedgeGeo, hullMat);
        outer.position.set(sx * 0.95, 0.1, 1.18);
        outer.rotation.y = -sx * 0.36;
        tg.add(outer);
        const inner = add(new THREE.BoxGeometry(0.46, 0.44, 0.44), hullMat, sx * 0.58, 0.44, 1.5, tg);
        inner.rotation.y = -sx * 0.22;
        // Side turret Relikt row & smoke launchers
        add(new THREE.BoxGeometry(0.14, 0.42, 1.2), hullMat, sx * 1.55, 0.4, 0.02, tg);
        const smoke = add(new THREE.BoxGeometry(0.2, 0.24, 0.42), darkMat, sx * 1.6, 0.48, -0.74, tg);
        smoke.rotation.y = sx * 0.25;
      }

      // Roof Relikt tiles cleanly atop sloped roof
      for (const rx of [-0.52, 0, 0.52]) {
        add(new THREE.BoxGeometry(0.42, 0.08, 0.4), hullMat, rx, 1.03, 0.5, tg);
      }

      // Sosna-U sight, commander cupola with Kord, hatches & antenna
      add(new THREE.BoxGeometry(0.38, 0.32, 0.46), darkMat, 0.56, 0.98, 0.86, tg);
      add(new THREE.CylinderGeometry(0.36, 0.4, 0.22, 12), hullMat, -0.52, 0.98, -0.36, tg);
      add(new THREE.CylinderGeometry(0.28, 0.32, 0.14, 12), hullMat, 0.5, 0.94, -0.32, tg);
      add(new THREE.BoxGeometry(0.08, 0.08, 0.98), metalMat, -0.52, 1.16, 0.02, tg);
      add(new THREE.CylinderGeometry(0.025, 0.025, 3.0, 4), metalMat, 0.95, 1.9, -1.5, tg);
      // Gun mantlet & characteristic rear turret stowage box with separated hinged lid
      add(new THREE.BoxGeometry(0.84, 0.56, 0.5), hullMat, 0, 0.44, 1.58, tg);
      add(new THREE.BoxGeometry(2.0, 0.52, 0.6), darkMat, 0, 0.44, -2.3, tg);
      add(new THREE.BoxGeometry(2.08, 0.06, 0.64), hullMat, 0, 0.74, -2.3, tg);

      // Long 125mm 2A46M-5 smoothbore with segmented thermal shroud & evacuator
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.44, 1.7);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      const barrelGeo = new THREE.CylinderGeometry(0.098, 0.118, 5.3, 12);
      barrelGeo.rotateX(Math.PI / 2);
      add(barrelGeo, hullMat, 0, 0, 2.7, this.barrelGroup);

      const sleeve = new THREE.CylinderGeometry(0.165, 0.165, 1.1, 12);
      sleeve.rotateX(Math.PI / 2);
      add(sleeve, darkMat, 0, 0, 0.54, this.barrelGroup);

      const shroud2 = new THREE.CylinderGeometry(0.148, 0.148, 1.35, 12);
      shroud2.rotateX(Math.PI / 2);
      add(shroud2, darkMat, 0, 0, 1.92, this.barrelGroup);

      const evac = new THREE.CylinderGeometry(0.168, 0.168, 0.85, 12);
      evac.rotateX(Math.PI / 2);
      add(evac, metalMat, 0, 0, 2.98, this.barrelGroup);

      const shroud3 = new THREE.CylinderGeometry(0.136, 0.136, 1.5, 12);
      shroud3.rotateX(Math.PI / 2);
      add(shroud3, darkMat, 0, 0, 4.24, this.barrelGroup);

      const mtip = new THREE.CylinderGeometry(0.122, 0.108, 0.24, 12);
      mtip.rotateX(Math.PI / 2);
      add(mtip, metalMat, 0, 0, 5.28, this.barrelGroup);
      add(new THREE.CylinderGeometry(0.02, 0.02, 0.2, 6), metalMat, 0, 0.15, 5.28, this.barrelGroup);

      // Coaxial 7.62mm PKTM
      const mgPipe = new THREE.CylinderGeometry(0.028, 0.034, 0.96, 8);
      mgPipe.rotateX(Math.PI / 2);
      add(mgPipe, metalMat, 0.34, 0.02, 0.64, this.gunPivot);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.34, 0.02, 1.18);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 5.5);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.06, 1.0);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 1.88, -0.38);
      tg.add(this.binocObj);
    } else if (isMerkava4) {
      // Merkava Mk.4: front-engine sloped hull, armored upper-track skirts, rear-shifted "flying saucer" wedge turret,
      // rear ball-and-chain curtains, Trophy APS radar arrays & launchers, and 120mm MG253 smoothbore
      const hull = new THREE.Mesh(
        prism(
          [
            [-3.68, 0.5],
            [3.35, 0.5],
            [3.92, 0.98],
            [2.35, 1.66],
            [-3.5, 1.66],
            [-3.68, 1.24],
          ],
          3.04,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // Front-mounted engine deck bulge, cooling louvers, driver hood & headlights
      add(new THREE.BoxGeometry(1.42, 0.08, 1.48), hullMat, -0.58, 1.7, 1.48);
      for (let li = 0; li < 5; li++) {
        add(new THREE.BoxGeometry(0.72, 0.04, 0.14), darkMat, -0.82, 1.76, 1.98 - li * 0.24);
      }
      add(new THREE.BoxGeometry(0.62, 0.11, 0.52), darkMat, 0.72, 1.71, 1.76);
      add(new THREE.BoxGeometry(0.24, 0.16, 0.18), metalMat, 1.16, 1.38, 3.45);
      add(new THREE.BoxGeometry(0.24, 0.16, 0.18), metalMat, -1.16, 1.38, 3.45);
      // Heavy front tow shackles & glacis spare link bar
      add(new THREE.BoxGeometry(2.1, 0.09, 0.14), darkMat, 0, 1.12, 3.68);
      // Rear troop/ammo hatch & rear fuel cell bays (weakspot)
      add(new THREE.BoxGeometry(0.96, 0.68, 0.1), darkMat, 0, 1.12, -3.72);
      add(new THREE.BoxGeometry(1.78, 0.28, 0.14), fuelMat, 0, 1.5, -3.74);

      // Upper-track armored side skirts (IDF Baz/Mk.4) strictly clear of ±1.52 hull and 2.15 outer track
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.58, 0.07, 6.95), hullMat, sx * 1.86, 1.21, 0.04);
        add(new THREE.BoxGeometry(0.06, 0.5, 6.85), darkMat, sx * 2.2, 0.94, 0.02);
        for (let bi = 0; bi < 7; bi++) {
          add(new THREE.BoxGeometry(0.11, 0.46, 0.88), hullMat, sx * 2.3, 0.96, 2.68 - bi * 0.92);
        }
        // Rear fender fuel cells (vulnerable weakspot)
        add(new THREE.BoxGeometry(0.32, 0.34, 1.58), fuelMat, sx * 1.68, 1.42, -2.6);
      }

      // Continuous Merkava Mk.4 tracks + 6 road wheels + return rollers + idlers + toothed sprockets
      const merkavaTracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.86,
          trackWidth: 0.58,
          beltThickness: 0.055,
          wheelY: 0.49,
          wheelR: 0.41,
          wheelPositionsZ: [-2.88, -1.88, -0.88, 0.12, 1.12, 2.38],
          idlerZ: 3.38,
          idlerY: 0.74,
          idlerR: 0.28,
          sprocketZ: -3.44,
          sprocketY: 0.71,
          sprocketR: 0.3,
          returnRollersZ: [-2.35, -0.45, 1.55],
          returnRollerR: 0.11,
          sprocketTeeth: 12,
          fenderY: 1.21,
          mudguardFrontZ: 3.74,
          mudguardRearZ: -3.7,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...merkavaTracks.tracks);
      this.wheels.push(...merkavaTracks.wheels);

      // Rear-shifted low-profile "flying saucer" wedge turret
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.68, -0.62);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;
      add(new THREE.CylinderGeometry(1.36, 1.4, 0.07, 20), darkMat, 0, 0.035, 0, tg);

      const saucerBody = new THREE.Mesh(
        prism(
          [
            [-2.35, 0.28],
            [-1.3, 0.08],
            [1.1, 0.08],
            [1.65, 0.42],
            [1.05, 0.78],
            [-1.95, 0.82],
            [-2.55, 0.56],
          ],
          3.05,
        ),
        hullMat,
      );
      tg.add(saucerBody);

      // Sharp arrowhead saucer cheek wedges + flared lateral spaced armor pods
      const wedgeCheekGeo = prism(
        [
          [-0.7, 0.06],
          [0.95, 0.24],
          [-0.55, 0.64],
        ],
        0.92,
      );
      for (const sx of [-1, 1]) {
        const prow = new THREE.Mesh(wedgeCheekGeo, hullMat);
        prow.position.set(sx * 0.9, 0.06, 1.38);
        prow.rotation.y = -sx * 0.44;
        tg.add(prow);

        const flankPod = new THREE.Mesh(
          prism(
            [
              [-1.15, 0.12],
              [0.75, 0.06],
              [1.05, 0.36],
              [0.65, 0.62],
              [-1.05, 0.62],
            ],
            0.34,
          ),
          hullMat,
        );
        flankPod.position.set(sx * 1.66, 0.08, -0.05);
        flankPod.rotation.z = -sx * 0.22;
        tg.add(flankPod);
      }

      // Hanging metal ball-and-chain curtains beneath rear turret bustle overhang
      const chainRodGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.34, 6);
      const chainBallGeo = new THREE.SphereGeometry(0.056, 8, 6);
      for (let ci = -5; ci <= 5; ci++) {
        const cx = ci * 0.25;
        add(chainRodGeo, metalMat, cx, 0.16, -2.44, tg);
        add(chainBallGeo, metalMat, cx, -0.02, -2.44, tg);
      }

      // КАЗ «Trophy» (Ветровка): side radar arrays and dual intercept launchers
      for (const sx of [-1, 1]) {
        const frontRadar = add(new THREE.BoxGeometry(0.14, 0.26, 0.38), darkMat, sx * 1.72, 0.5, 0.48, tg);
        frontRadar.rotation.y = sx * 0.34;
        const rearRadar = add(new THREE.BoxGeometry(0.14, 0.26, 0.38), darkMat, sx * 1.7, 0.52, -1.08, tg);
        rearRadar.rotation.y = -sx * 0.32;

        // Swiveling Trophy launcher pod with twin intercept tubes
        const launcherPod = new THREE.Group();
        launcherPod.position.set(sx * 1.74, 0.72, -0.32);
        launcherPod.rotation.y = sx * 0.18;
        add(new THREE.BoxGeometry(0.24, 0.22, 0.34), hullMat, 0, 0, 0, launcherPod);
        const tubeGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.34, 8);
        tubeGeo.rotateZ(Math.PI / 2);
        add(tubeGeo, metalMat, sx * 0.08, 0.05, 0.09, launcherPod);
        add(tubeGeo, metalMat, sx * 0.08, 0.05, -0.09, launcherPod);
        tg.add(launcherPod);
      }

      // Roof hatches, panoramic sight & antenna
      add(new THREE.BoxGeometry(0.76, 0.48, 0.44), hullMat, 0, 0.42, 1.56, tg);
      add(new THREE.BoxGeometry(0.36, 0.26, 0.42), darkMat, 0.56, 0.86, 0.36, tg);
      add(new THREE.CylinderGeometry(0.34, 0.38, 0.18, 12), hullMat, -0.56, 0.88, -0.26, tg);
      add(new THREE.CylinderGeometry(0.28, 0.32, 0.12, 12), hullMat, 0.54, 0.86, -0.32, tg);
      add(new THREE.BoxGeometry(0.07, 0.07, 0.86), metalMat, -0.56, 1.04, 0.08, tg);
      add(new THREE.CylinderGeometry(0.025, 0.025, 2.9, 4), metalMat, -1.12, 1.75, -1.75, tg);

      // 120mm MG253 smoothbore with thermal sleeve & bore evacuator
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.42, 1.72);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      const barrelGeo = new THREE.CylinderGeometry(0.094, 0.114, 5.35, 12);
      barrelGeo.rotateX(Math.PI / 2);
      add(barrelGeo, hullMat, 0, 0, 2.75, this.barrelGroup);

      const sleeve = new THREE.CylinderGeometry(0.16, 0.16, 1.15, 12);
      sleeve.rotateX(Math.PI / 2);
      add(sleeve, darkMat, 0, 0, 0.56, this.barrelGroup);

      const evac = new THREE.CylinderGeometry(0.166, 0.166, 0.82, 12);
      evac.rotateX(Math.PI / 2);
      add(evac, metalMat, 0, 0, 2.48, this.barrelGroup);

      const shroud2 = new THREE.CylinderGeometry(0.136, 0.136, 1.85, 12);
      shroud2.rotateX(Math.PI / 2);
      add(shroud2, hullMat, 0, 0, 4.02, this.barrelGroup);

      const mtip = new THREE.CylinderGeometry(0.118, 0.106, 0.24, 12);
      mtip.rotateX(Math.PI / 2);
      add(mtip, metalMat, 0, 0, 5.36, this.barrelGroup);

      // Coaxial 7.62mm MAG
      const mgPipe = new THREE.CylinderGeometry(0.026, 0.032, 0.94, 8);
      mgPipe.rotateX(Math.PI / 2);
      add(mgPipe, metalMat, 0.34, 0.02, 0.64, this.gunPivot);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.34, 0.02, 1.18);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 5.55);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 0.96, 0.95);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 1.78, -0.35);
      tg.add(this.binocObj);
    } else if (isChallenger2) {
      // Challenger 2: massive long British hull, ballistic skirts, large angular Chobham turret, TOGS II sight, 120mm L30A1 rifled gun
      const hull = new THREE.Mesh(
        prism(
          [
            [-3.78, 0.5],
            [3.46, 0.5],
            [3.86, 0.96],
            [2.42, 1.66],
            [-3.58, 1.68],
            [-3.82, 1.32],
          ],
          3.06,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // Lower Dorchester glacis block, driver hood, headlights & long rear engine deck louvers
      const noseArmor = add(new THREE.BoxGeometry(2.68, 0.26, 0.82), hullMat, 0, 0.92, 3.44);
      noseArmor.rotation.x = 0.55;
      add(new THREE.BoxGeometry(0.62, 0.12, 0.5), darkMat, 0, 1.68, 2.08);
      add(new THREE.BoxGeometry(0.24, 0.16, 0.18), metalMat, 1.14, 1.36, 3.45);
      add(new THREE.BoxGeometry(0.24, 0.16, 0.18), metalMat, -1.14, 1.36, 3.45);
      add(new THREE.BoxGeometry(2.34, 0.08, 2.04), darkMat, 0, 1.7, -2.26);

      // Side fenders, British ballistic Chobham side skirts & rear fender fuel cells
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.58, 0.07, 7.15), hullMat, sx * 1.88, 1.21, 0.01);
        add(new THREE.BoxGeometry(0.08, 0.48, 6.95), hullMat, sx * 2.22, 0.9, 0.0);
        for (let bi = 0; bi < 6; bi++) {
          add(new THREE.BoxGeometry(0.05, 0.44, 0.96), darkMat, sx * 2.29, 0.9, 2.48 - bi * 1.02);
        }
        // Rear-side fuel cells (vulnerable weakspot)
        add(new THREE.BoxGeometry(0.32, 0.38, 1.85), fuelMat, sx * 1.68, 1.4, -2.52);
      }
      // Dual rear external cylindrical fuel drums (signature Challenger 2 silhouette & weakspot)
      const drumGeo = new THREE.CylinderGeometry(0.27, 0.27, 1.18, 12);
      drumGeo.rotateZ(Math.PI / 2);
      for (const sx of [-1, 1]) {
        add(drumGeo, fuelMat, sx * 0.76, 1.24, -3.94);
      }

      // Continuous Challenger 2 tracks + 6 road wheels + return rollers + idlers + toothed sprockets
      const challyTracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.88,
          trackWidth: 0.58,
          beltThickness: 0.055,
          wheelY: 0.49,
          wheelR: 0.41,
          wheelPositionsZ: [-2.96, -1.94, -0.92, 0.1, 1.12, 2.52],
          idlerZ: 3.46,
          idlerY: 0.74,
          idlerR: 0.28,
          sprocketZ: -3.52,
          sprocketY: 0.71,
          sprocketR: 0.3,
          returnRollersZ: [-2.4, -0.45, 1.55],
          returnRollerR: 0.11,
          sprocketTeeth: 12,
          fenderY: 1.21,
          mudguardFrontZ: 3.8,
          mudguardRearZ: -3.78,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...challyTracks.tracks);
      this.wheels.push(...challyTracks.wheels);

      // Large angular Chobham turret
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.69, 0.12);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;
      add(new THREE.CylinderGeometry(1.42, 1.46, 0.07, 20), darkMat, 0, 0.035, -0.05, tg);

      const challyTurret = new THREE.Mesh(
        prism(
          [
            [-2.55, 0.1],
            [-1.35, 0.07],
            [1.12, 0.07],
            [1.46, 0.54],
            [1.06, 1.06],
            [-2.12, 1.1],
            [-2.68, 0.62],
          ],
          2.96,
        ),
        hullMat,
      );
      tg.add(challyTurret);

      // Characteristic steep Chobham cheek & side armor blocks
      const cheekGeo = prism(
        [
          [-0.55, 0.06],
          [0.9, 0.34],
          [-0.4, 0.86],
        ],
        0.92,
      );
      for (const sx of [-1, 1]) {
        const cheek = new THREE.Mesh(cheekGeo, hullMat);
        cheek.position.set(sx * 0.96, 0.09, 1.26);
        cheek.rotation.y = -sx * 0.32;
        tg.add(cheek);

        // Thick side turret Chobham slabs cleanly outside ±1.48 turret walls
        add(new THREE.BoxGeometry(0.18, 0.78, 1.85), hullMat, sx * 1.59, 0.56, 0.12, tg);
        // Smoke dischargers
        const smoke = add(new THREE.BoxGeometry(0.2, 0.24, 0.42), darkMat, sx * 1.72, 0.58, 0.94, tg);
        smoke.rotation.y = -sx * 0.18;
      }

      // TOGS II armored thermal sight box, mantlet, rear bustle stowage bin, hatches & antennas
      add(new THREE.BoxGeometry(0.88, 0.6, 0.52), hullMat, 0, 0.5, 1.56, tg);
      add(new THREE.BoxGeometry(0.48, 0.26, 0.44), darkMat, 0, 0.96, 1.32, tg);
      add(new THREE.BoxGeometry(2.05, 0.56, 0.62), darkMat, 0, 0.58, -2.44, tg);
      add(new THREE.CylinderGeometry(0.38, 0.42, 0.22, 12), hullMat, 0.56, 1.14, -0.25, tg);
      add(new THREE.CylinderGeometry(0.3, 0.34, 0.14, 12), hullMat, -0.54, 1.1, -0.25, tg);
      add(new THREE.BoxGeometry(0.08, 0.08, 0.9), metalMat, -0.54, 1.28, 0.08, tg);
      add(new THREE.CylinderGeometry(0.025, 0.025, 3.0, 4), metalMat, 1.0, 1.98, -1.65, tg);
      add(new THREE.CylinderGeometry(0.025, 0.025, 2.8, 4), metalMat, -1.0, 1.94, -1.65, tg);

      // Long 120mm L30A1 rifled gun with thermal shroud, bore evacuator & MRS muzzle reference sensor
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.5, 1.66);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      const barrelGeo = new THREE.CylinderGeometry(0.092, 0.114, 5.55, 12);
      barrelGeo.rotateX(Math.PI / 2);
      add(barrelGeo, hullMat, 0, 0, 2.82, this.barrelGroup);

      const sleeve = new THREE.CylinderGeometry(0.162, 0.162, 1.12, 12);
      sleeve.rotateX(Math.PI / 2);
      add(sleeve, darkMat, 0, 0, 0.56, this.barrelGroup);

      const evac = new THREE.CylinderGeometry(0.172, 0.172, 0.86, 12);
      evac.rotateX(Math.PI / 2);
      add(evac, hullMat, 0, 0, 2.38, this.barrelGroup);

      const shroudFwd = new THREE.CylinderGeometry(0.142, 0.142, 2.15, 12);
      shroudFwd.rotateX(Math.PI / 2);
      add(shroudFwd, darkMat, 0, 0, 4.18, this.barrelGroup);

      const mtip = new THREE.CylinderGeometry(0.118, 0.106, 0.24, 12);
      mtip.rotateX(Math.PI / 2);
      add(mtip, metalMat, 0, 0, 5.5, this.barrelGroup);
      // Muzzle Reference Sensor (MRS) mast
      add(new THREE.CylinderGeometry(0.022, 0.022, 0.22, 6), metalMat, 0, 0.16, 5.45, this.barrelGroup);

      // Coaxial 7.62mm L94A1 chain gun
      const mgPipe = new THREE.CylinderGeometry(0.026, 0.032, 0.94, 8);
      mgPipe.rotateX(Math.PI / 2);
      add(mgPipe, metalMat, 0.35, 0.02, 0.64, this.gunPivot);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.35, 0.02, 1.18);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 5.65);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.14, 1.05);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 1.98, -0.35);
      tg.add(this.binocObj);
    } else if (isLeclerc) {
      // AMX-56 Leclerc: compact low-profile hull, modular side skirts, centered angular turret with rear autoloader bustle,
      // GALIX smoke grenade pods & 120mm F1 smoothbore gun in thermal sleeve
      const hull = new THREE.Mesh(
        prism(
          [
            [-3.45, 0.5],
            [3.24, 0.5],
            [3.65, 0.94],
            [2.16, 1.54],
            [-3.28, 1.54],
            [-3.48, 1.18],
          ],
          2.96,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // Sloped modular front hull blocks, driver sight block, headlights & rear powerpack grille
      const noseDeck = add(new THREE.BoxGeometry(2.58, 0.14, 0.85), hullMat, 0, 1.24, 2.95);
      noseDeck.rotation.x = 0.36;
      add(new THREE.BoxGeometry(0.6, 0.1, 0.46), darkMat, 0.48, 1.56, 1.88);
      add(new THREE.BoxGeometry(0.22, 0.14, 0.16), metalMat, 1.12, 1.24, 3.22);
      add(new THREE.BoxGeometry(0.22, 0.14, 0.16), metalMat, -1.12, 1.24, 3.22);
      add(new THREE.BoxGeometry(2.16, 0.08, 1.72), darkMat, 0, 1.57, -2.14);
      add(new THREE.BoxGeometry(1.78, 0.28, 0.14), fuelMat, 0, 1.38, -3.52);

      // Large modular ballistic side skirts covering upper tracks + rear fuel cells
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.56, 0.07, 6.72), hullMat, sx * 1.82, 1.21, 0.01);
        add(new THREE.BoxGeometry(0.06, 0.54, 6.62), hullMat, sx * 2.15, 0.91, 0.0);
        for (let bi = 0; bi < 7; bi++) {
          add(new THREE.BoxGeometry(0.09, 0.5, 0.86), darkMat, sx * 2.23, 0.92, 2.55 - bi * 0.9);
        }
        add(new THREE.BoxGeometry(0.32, 0.34, 1.52), fuelMat, sx * 1.62, 1.32, -2.42);
      }

      const leclercTracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.82,
          trackWidth: 0.56,
          beltThickness: 0.055,
          wheelY: 0.49,
          wheelR: 0.41,
          wheelPositionsZ: [-2.62, -1.6, -0.58, 0.44, 1.46, 2.48],
          idlerZ: 3.24,
          idlerY: 0.72,
          idlerR: 0.28,
          sprocketZ: -3.28,
          sprocketY: 0.69,
          sprocketR: 0.3,
          returnRollersZ: [-2.1, -0.05, 1.95],
          returnRollerR: 0.11,
          sprocketTeeth: 12,
          fenderY: 1.21,
          mudguardFrontZ: 3.56,
          mudguardRearZ: -3.52,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...leclercTracks.tracks);
      this.wheels.push(...leclercTracks.wheels);

      // Centered flat angular modular turret with rear autoloader bustle
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.55, 0.08);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;
      add(new THREE.CylinderGeometry(1.36, 1.42, 0.07, 20), darkMat, 0, 0.035, -0.05, tg);

      const leclercTurret = new THREE.Mesh(
        prism(
          [
            [-2.58, 0.08],
            [1.35, 0.08],
            [1.62, 0.46],
            [1.12, 0.88],
            [-2.35, 0.92],
            [-2.68, 0.52],
          ],
          2.86,
        ),
        hullMat,
      );
      tg.add(leclercTurret);

      // Modular front turret armor cheeks, thick flat side armor boxes, & GALIX grenade discharger pods
      for (const sx of [-1, 1]) {
        const cheek = add(new THREE.BoxGeometry(0.95, 0.62, 0.66), hullMat, sx * 0.92, 0.44, 1.24, tg);
        cheek.rotation.y = -sx * 0.2;
        add(new THREE.BoxGeometry(0.18, 0.66, 2.86), hullMat, sx * 1.52, 0.48, -0.15, tg);
        // GALIX smoke/frag launcher pods (distinctive flush turret flank clusters)
        for (let gi = 0; gi < 3; gi++) {
          const tube = new THREE.CylinderGeometry(0.06, 0.06, 0.34, 8);
          tube.rotateX(Math.PI / 3.2);
          const px = sx * 1.64;
          const py = 0.66;
          const pz = -0.82 - gi * 0.16;
          const pod = add(tube, darkMat, px, py, pz, tg);
          pod.rotation.z = -sx * 0.25;
          this._galixPods.push({ mesh: pod, baseX: px, baseY: py, baseZ: pz, sx });
        }
      }

      // Mantlet, HL-60 gunner thermal sight, HL-70 panoramic commander sight, autoloader bustle hatch & antennas
      add(new THREE.BoxGeometry(0.84, 0.54, 0.46), hullMat, 0, 0.46, 1.58, tg);
      add(new THREE.BoxGeometry(0.42, 0.34, 0.44), darkMat, -0.58, 0.98, 0.82, tg);
      add(new THREE.CylinderGeometry(0.24, 0.26, 0.34, 12), darkMat, 0.56, 1.04, 0.32, tg);
      add(new THREE.CylinderGeometry(0.32, 0.35, 0.14, 12), hullMat, 0.48, 0.96, -0.25, tg);
      add(new THREE.CylinderGeometry(0.28, 0.31, 0.12, 12), hullMat, -0.48, 0.95, -0.25, tg);
      add(new THREE.BoxGeometry(1.92, 0.52, 0.65), darkMat, 0, 0.52, -2.42, tg);
      add(new THREE.CylinderGeometry(0.024, 0.024, 2.8, 4), metalMat, 1.05, 1.78, -1.78, tg);
      add(new THREE.CylinderGeometry(0.024, 0.024, 2.6, 4), metalMat, -1.05, 1.72, -1.78, tg);

      // Long 120mm F1 smoothbore gun in stepped thermal sleeve
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.46, 1.68);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      const barrelGeo = new THREE.CylinderGeometry(0.09, 0.112, 5.5, 12);
      barrelGeo.rotateX(Math.PI / 2);
      add(barrelGeo, hullMat, 0, 0, 2.8, this.barrelGroup);

      const sleeve = new THREE.CylinderGeometry(0.156, 0.156, 1.28, 12);
      sleeve.rotateX(Math.PI / 2);
      add(sleeve, darkMat, 0, 0, 0.64, this.barrelGroup);

      const jacketMid = new THREE.CylinderGeometry(0.142, 0.142, 1.85, 12);
      jacketMid.rotateX(Math.PI / 2);
      add(jacketMid, hullMat, 0, 0, 2.38, this.barrelGroup);

      const jacketFwd = new THREE.CylinderGeometry(0.128, 0.128, 1.75, 12);
      jacketFwd.rotateX(Math.PI / 2);
      add(jacketFwd, darkMat, 0, 0, 4.28, this.barrelGroup);

      const mtip = new THREE.CylinderGeometry(0.112, 0.102, 0.22, 12);
      mtip.rotateX(Math.PI / 2);
      add(mtip, metalMat, 0, 0, 5.45, this.barrelGroup);

      // Coaxial 12.7mm M2HB machine gun
      const mgPipe = new THREE.CylinderGeometry(0.03, 0.036, 1.0, 8);
      mgPipe.rotateX(Math.PI / 2);
      add(mgPipe, metalMat, 0.34, 0.02, 0.68, this.gunPivot);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.34, 0.02, 1.24);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 5.65);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 0.96, 1.02);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 1.76, -0.35);
      tg.add(this.binocObj);
    } else if (isLeopard2A7V) {
      // Leopard 2A7V: massive predatory long hull with reinforced glacis wedge, sharp arrowhead turret cheeks,
      // heavy composite side skirts covering 7 road wheels, PERI-R17 panoramic sight, and long 120mm L/55A1 smoothbore
      const hull = new THREE.Mesh(
        prism(
          [
            [-3.82, 0.5],
            [3.42, 0.5],
            [3.74, 0.94],
            [2.32, 1.66],
            [-3.6, 1.66],
            [-3.84, 1.26],
          ],
          3.04,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // Reinforced add-on front nose armor module (Leopard 2A7V upper/lower glacis)
      const noseWedge = new THREE.Mesh(
        prism(
          [
            [2.45, 1.56],
            [3.78, 0.95],
            [4.04, 1.06],
            [2.72, 1.62],
          ],
          2.96,
        ),
        hullMat,
      );
      this.hullGroup.add(noseWedge);
      add(new THREE.BoxGeometry(2.65, 0.24, 0.55), darkMat, 0, 0.88, 3.66);
      add(new THREE.BoxGeometry(0.62, 0.1, 0.48), darkMat, 0.46, 1.68, 2.02);
      add(new THREE.BoxGeometry(0.24, 0.16, 0.18), metalMat, 1.18, 1.34, 3.55);
      add(new THREE.BoxGeometry(0.24, 0.16, 0.18), metalMat, -1.18, 1.34, 3.55);
      add(new THREE.BoxGeometry(2.26, 0.08, 2.05), darkMat, 0, 1.69, -2.35);
      add(new THREE.BoxGeometry(1.86, 0.34, 0.16), fuelMat, 0, 1.34, -3.86);

      // Fenders, heavy modular Leopard 2A7V side skirts & rear fuel cells
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.58, 0.07, 7.22), hullMat, sx * 1.88, 1.21, 0.02);
        add(new THREE.BoxGeometry(0.08, 0.5, 7.05), hullMat, sx * 2.22, 0.9, 0.0);
        for (let bi = 0; bi < 7; bi++) {
          add(new THREE.BoxGeometry(bi < 3 ? 0.12 : 0.06, 0.46, 0.92), bi < 3 ? hullMat : darkMat, sx * 2.29, 0.92, 2.68 - bi * 0.94);
        }
        add(new THREE.BoxGeometry(0.32, 0.36, 1.75), fuelMat, sx * 1.68, 1.4, -2.58);
      }

      const leo7Tracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.88,
          trackWidth: 0.58,
          beltThickness: 0.055,
          wheelY: 0.49,
          wheelR: 0.41,
          wheelPositionsZ: [-2.96, -2.02, -1.08, -0.14, 0.8, 1.74, 2.68],
          idlerZ: 3.46,
          idlerY: 0.74,
          idlerR: 0.28,
          sprocketZ: -3.52,
          sprocketY: 0.71,
          sprocketR: 0.3,
          returnRollersZ: [-2.45, -0.6, 1.25],
          returnRollerR: 0.11,
          sprocketTeeth: 12,
          fenderY: 1.21,
          mudguardFrontZ: 3.8,
          mudguardRearZ: -3.76,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...leo7Tracks.tracks);
      this.wheels.push(...leo7Tracks.wheels);

      // Predatory arrowhead turret (Leopard 2A5/2A6/2A7V spaced wedge armor + big rear bustle)
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.67, 0.04);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;
      add(new THREE.CylinderGeometry(1.42, 1.48, 0.07, 20), darkMat, 0, 0.035, -0.05, tg);

      const baseTurret = new THREE.Mesh(
        prism(
          [
            [-2.78, 0.08],
            [1.2, 0.08],
            [1.36, 0.56],
            [1.0, 1.02],
            [-2.58, 1.02],
            [-2.86, 0.58],
          ],
          2.96,
        ),
        hullMat,
      );
      tg.add(baseTurret);

      // Sharp arrowhead wedge cheeks projecting forward around the mantlet slot
      const arrowWedgeGeo = prism(
        [
          [-0.25, 0.1],
          [1.26, 0.48],
          [0.08, 0.94],
        ],
        1.1,
      );
      for (const sx of [-1, 1]) {
        const wedge = new THREE.Mesh(arrowWedgeGeo, hullMat);
        wedge.position.set(sx * 0.92, 0.04, 1.18);
        wedge.rotation.y = -sx * 0.26;
        tg.add(wedge);

        // Heavy side turret composite modules & 8-tube smoke dischargers
        add(new THREE.BoxGeometry(0.18, 0.72, 2.75), hullMat, sx * 1.58, 0.54, -0.42, tg);
        const smoke = add(new THREE.BoxGeometry(0.22, 0.24, 0.44), darkMat, sx * 1.72, 0.56, -0.25, tg);
        smoke.rotation.y = -sx * 0.2;
      }

      // EMES-15 primary optic, PERI-R17 panoramic commander sight, hatches, rear bustle rack, twin antennas
      add(new THREE.BoxGeometry(0.76, 0.58, 0.5), hullMat, 0, 0.48, 1.52, tg);
      add(new THREE.BoxGeometry(0.4, 0.36, 0.44), darkMat, -0.62, 0.78, 1.15, tg);
      add(new THREE.CylinderGeometry(0.24, 0.28, 0.34, 12), darkMat, 0.58, 1.18, 0.22, tg);
      add(new THREE.CylinderGeometry(0.36, 0.38, 0.16, 12), hullMat, 0.52, 1.06, -0.35, tg);
      add(new THREE.CylinderGeometry(0.3, 0.34, 0.14, 12), hullMat, -0.52, 1.05, -0.35, tg);
      add(new THREE.BoxGeometry(2.1, 0.54, 0.52), darkMat, 0, 0.56, -2.74, tg);
      add(new THREE.CylinderGeometry(0.025, 0.025, 3.0, 4), metalMat, 1.08, 1.92, -2.02, tg);
      add(new THREE.CylinderGeometry(0.025, 0.025, 2.8, 4), metalMat, -1.08, 1.88, -2.02, tg);

      // Extra-long 120mm Rheinmetall L/55A1 smoothbore barrel (visibly longer than L/44 and Challenger 2)
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.48, 1.66);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      const barrelGeo = new THREE.CylinderGeometry(0.09, 0.114, 6.2, 12);
      barrelGeo.rotateX(Math.PI / 2);
      add(barrelGeo, hullMat, 0, 0, 3.16, this.barrelGroup);

      const sleeve = new THREE.CylinderGeometry(0.164, 0.164, 1.25, 12);
      sleeve.rotateX(Math.PI / 2);
      add(sleeve, darkMat, 0, 0, 0.68, this.barrelGroup);

      const evac = new THREE.CylinderGeometry(0.172, 0.172, 0.88, 12);
      evac.rotateX(Math.PI / 2);
      add(evac, hullMat, 0, 0, 3.05, this.barrelGroup);

      const fwdSleeve = new THREE.CylinderGeometry(0.132, 0.132, 2.25, 12);
      fwdSleeve.rotateX(Math.PI / 2);
      add(fwdSleeve, darkMat, 0, 0, 4.78, this.barrelGroup);

      const mtip = new THREE.CylinderGeometry(0.116, 0.104, 0.24, 12);
      mtip.rotateX(Math.PI / 2);
      add(mtip, metalMat, 0, 0, 6.18, this.barrelGroup);
      add(new THREE.CylinderGeometry(0.022, 0.022, 0.2, 6), metalMat, 0, 0.15, 6.14, this.barrelGroup);

      // Coaxial 7.62mm MG3A1
      const mgPipe = new THREE.CylinderGeometry(0.026, 0.032, 0.94, 8);
      mgPipe.rotateX(Math.PI / 2);
      add(mgPipe, metalMat, 0.34, 0.02, 0.68, this.gunPivot);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.34, 0.02, 1.22);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 6.32);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.1, 1.08);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 1.95, -0.35);
      tg.add(this.binocObj);
    } else if (isM1A2Sep || isM1A2SepV3) {
      // M1A2 SEP / M1A2 SEPv3 Abrams: wide low-slung hull, steep upper glacis, chiseled angular turret with ammo bustle & blow-off panels.
      // SEPv3 adds thickened NGAP frontal turret cheeks, reinforced heavy skirts with ARAT ERA side tiles, Trophy APS radars & interceptor pods, and 120mm M256 with MRS tip.
      const hull = new THREE.Mesh(
        prism(
          [
            [-3.74, 0.5],
            [3.38, 0.5],
            [3.82, 0.98],
            [2.02, 1.66],
            [-3.6, 1.66],
            [-3.78, 1.18],
          ],
          3.08,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // Driver central periscope, front tow shackles, turbine exhaust deck & rear grille, rear fuel cells
      add(new THREE.BoxGeometry(0.66, 0.12, 0.48), darkMat, 0, 1.69, 2.02);
      add(new THREE.BoxGeometry(2.6, 0.16, 0.28), darkMat, 0, 0.94, 3.66);
      if (isM1A2SepV3) {
        // Heavier SEPv3 lower-glacis appliqué armor block & auxiliary APU grille box
        add(new THREE.BoxGeometry(2.74, 0.26, 0.34), hullMat, 0, 0.78, 3.64);
        add(new THREE.BoxGeometry(0.84, 0.14, 0.58), darkMat, -0.78, 1.72, -3.22);
      }
      add(new THREE.BoxGeometry(0.24, 0.16, 0.18), metalMat, 1.18, 1.24, 3.45);
      add(new THREE.BoxGeometry(0.24, 0.16, 0.18), metalMat, -1.18, 1.24, 3.45);
      add(new THREE.BoxGeometry(2.36, 0.1, 2.08), darkMat, 0, 1.69, -2.42);
      add(new THREE.BoxGeometry(2.3, 0.54, 0.14), darkMat, 0, 1.32, -3.76);

      // Fenders + heavy modular Abrams ballistic side skirts + ARAT ERA tiles (SEPv3) + rear sponson fuel tanks
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.6, 0.07, 7.26), hullMat, sx * 1.9, 1.21, 0.02);
        add(new THREE.BoxGeometry(isM1A2SepV3 ? 0.11 : 0.08, 0.54, 7.05), hullMat, sx * 2.24, 0.9, 0.0);
        for (let bi = 0; bi < 7; bi++) {
          add(
            new THREE.BoxGeometry(isM1A2SepV3 ? 0.13 : 0.11, 0.5, 0.92),
            isM1A2SepV3 || bi < 3 ? hullMat : darkMat,
            sx * 2.31,
            0.9,
            2.7 - bi * 0.94,
          );
          if (isM1A2SepV3 && bi < 5) {
            // Protruding ARAT reactive armor tiles mounted along reinforced side skirts
            const arat = add(new THREE.BoxGeometry(0.11, 0.34, 0.74), darkMat, sx * 2.41, 0.92, 2.35 - bi * 0.94);
            arat.rotation.z = -sx * 0.06;
            add(new THREE.BoxGeometry(0.05, 0.28, 0.68), hullMat, sx * 2.46, 0.92, 2.35 - bi * 0.94);
          }
        }
        add(new THREE.BoxGeometry(0.32, 0.34, 1.72), fuelMat, sx * 1.68, 1.38, -2.56);
      }

      const sepTracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.9,
          trackWidth: 0.6,
          beltThickness: 0.055,
          wheelY: 0.49,
          wheelR: 0.41,
          wheelPositionsZ: [-2.94, -1.98, -1.02, -0.06, 0.9, 1.84, 2.76],
          idlerZ: 3.48,
          idlerY: 0.74,
          idlerR: 0.28,
          sprocketZ: -3.52,
          sprocketY: 0.71,
          sprocketR: 0.3,
          returnRollersZ: [-2.4, -0.5, 1.4],
          returnRollerR: 0.11,
          sprocketTeeth: 12,
          fenderY: 1.21,
          mudguardFrontZ: 3.82,
          mudguardRearZ: -3.78,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...sepTracks.tracks);
      this.wheels.push(...sepTracks.wheels);

      // Chiseled angular Abrams turret with massive elongated rear ammo bustle & blow-off panels
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.71, 0.02);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;
      add(new THREE.CylinderGeometry(1.42, 1.48, 0.07, 20), darkMat, 0, 0.035, -0.05, tg);

      const tBody = new THREE.Mesh(
        prism(
          [
            [-2.9, 0.14],
            [1.06, 0.1],
            [1.48, 0.46],
            [0.98, 1.04],
            [-2.84, 1.04],
            [-2.94, 0.56],
          ],
          3.04,
        ),
        hullMat,
      );
      tg.add(tBody);

      // Sloped chiseled composite cheeks flanking gun mantlet (SEPv3 uses visibly thicker NGAP cheek modules)
      const cheekGeo = prism(
        isM1A2SepV3
          ? [
              [-0.1, 0.12],
              [1.82, 0.12],
              [2.02, 0.48],
              [1.14, 1.06],
              [-0.1, 1.04],
            ]
          : [
              [-0.1, 0.12],
              [1.62, 0.12],
              [1.82, 0.46],
              [1.02, 1.02],
              [-0.1, 1.02],
            ],
        isM1A2SepV3 ? 1.18 : 1.06,
      );
      for (const sx of [-1, 1]) {
        const ch = new THREE.Mesh(cheekGeo, hullMat);
        ch.position.set(sx * (isM1A2SepV3 ? 0.99 : 0.94), 0, 0.06);
        ch.rotation.y = -sx * 0.14;
        tg.add(ch);
        // Side turret stowage racks & smoke discharger banks
        add(new THREE.BoxGeometry(0.18, 0.58, 2.35), hullMat, sx * 1.62, 0.58, -1.05, tg);
        add(new THREE.BoxGeometry(0.24, 0.24, 0.42), darkMat, sx * 1.64, 0.58, 0.55, tg);

        if (isM1A2SepV3) {
          // КАЗ «Trophy» on SEPv3 turret flanks: protruding radar arrays & swiveling dual-tube launcher pods
          const trophyFrontRadar = add(new THREE.BoxGeometry(0.16, 0.28, 0.42), darkMat, sx * 1.76, 0.58, 0.15, tg);
          trophyFrontRadar.rotation.y = sx * 0.34;
          const trophyRearRadar = add(new THREE.BoxGeometry(0.16, 0.28, 0.42), darkMat, sx * 1.76, 0.58, -1.55, tg);
          trophyRearRadar.rotation.y = -sx * 0.34;

          const launcherPod = new THREE.Group();
          launcherPod.position.set(sx * 1.82, 0.72, -0.68);
          launcherPod.rotation.y = sx * 0.14;
          add(new THREE.BoxGeometry(0.28, 0.26, 0.38), hullMat, 0, 0, 0, launcherPod);
          const tubeGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.38, 8);
          tubeGeo.rotateZ(Math.PI / 2);
          add(tubeGeo, metalMat, sx * 0.09, 0.06, 0.1, launcherPod);
          add(tubeGeo, metalMat, sx * 0.09, 0.06, -0.1, launcherPod);
          tg.add(launcherPod);
        }
      }

      // Blow-off panels on top of elongated rear ammo bustle + bustle rack
      add(new THREE.BoxGeometry(1.18, 0.06, 1.28), darkMat, 0.68, 1.07, -1.92, tg);
      add(new THREE.BoxGeometry(1.18, 0.06, 1.28), darkMat, -0.68, 1.07, -1.92, tg);
      add(new THREE.BoxGeometry(2.55, 0.48, 0.36), darkMat, 0, 0.62, -3.02, tg);

      // Signature large CITV (Commander's Independent Thermal Viewer) + GPS gunner sight
      add(new THREE.CylinderGeometry(0.27, 0.31, 0.42, 12), hullMat, -0.66, 1.24, 0.78, tg);
      add(new THREE.BoxGeometry(0.32, 0.2, 0.36), darkMat, -0.66, 1.48, 0.78, tg);
      add(new THREE.BoxGeometry(0.46, 0.34, 0.48), darkMat, 0.72, 1.18, 0.92, tg);

      // Commander CROWS / M2HB 12.7mm cupola turret & loader M240 7.62mm roof turret
      add(new THREE.CylinderGeometry(0.38, 0.42, 0.22, 12), hullMat, 0.68, 1.14, -0.18, tg);
      add(new THREE.BoxGeometry(0.18, 0.16, 0.34), darkMat, 0.68, 1.32, -0.18, tg);
      const m2Barrel = new THREE.CylinderGeometry(0.025, 0.03, 1.1, 8);
      m2Barrel.rotateX(Math.PI / 2);
      add(m2Barrel, metalMat, 0.68, 1.36, 0.42, tg);

      add(new THREE.CylinderGeometry(0.3, 0.34, 0.16, 12), hullMat, -0.66, 1.12, -0.22, tg);
      const m240Barrel = new THREE.CylinderGeometry(0.018, 0.024, 0.85, 6);
      m240Barrel.rotateX(Math.PI / 2);
      add(m240Barrel, metalMat, -0.66, 1.28, 0.24, tg);

      // Twin whip antennas
      add(new THREE.CylinderGeometry(0.024, 0.024, 2.85, 4), metalMat, 1.16, 1.88, -2.35, tg);
      add(new THREE.CylinderGeometry(0.024, 0.024, 2.75, 4), metalMat, -1.16, 1.84, -2.35, tg);

      // Mantlet & 120mm M256 smoothbore cannon with thermal shroud, bore evacuator & muzzle reference sensor
      add(new THREE.BoxGeometry(0.76, 0.56, 0.48), hullMat, 0, 0.49, 1.56, tg);
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.49, 1.66);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      const barrelGeo = new THREE.CylinderGeometry(0.094, 0.118, 5.55, 12);
      barrelGeo.rotateX(Math.PI / 2);
      add(barrelGeo, hullMat, 0, 0, 2.82, this.barrelGroup);

      const sleeve = new THREE.CylinderGeometry(0.162, 0.162, 1.15, 12);
      sleeve.rotateX(Math.PI / 2);
      add(sleeve, darkMat, 0, 0, 0.62, this.barrelGroup);

      const evac = new THREE.CylinderGeometry(0.175, 0.175, 0.88, 12);
      evac.rotateX(Math.PI / 2);
      add(evac, hullMat, 0, 0, 2.74, this.barrelGroup);

      const mtip = new THREE.CylinderGeometry(0.112, 0.102, 0.22, 12);
      mtip.rotateX(Math.PI / 2);
      add(mtip, metalMat, 0, 0, 5.54, this.barrelGroup);
      add(new THREE.CylinderGeometry(0.022, 0.022, 0.2, 6), metalMat, 0, 0.15, 5.5, this.barrelGroup);

      const mgPipe = new THREE.CylinderGeometry(0.028, 0.034, 0.94, 8);
      mgPipe.rotateX(Math.PI / 2);
      add(mgPipe, metalMat, 0.34, 0.02, 0.68, this.gunPivot);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.34, 0.02, 1.22);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 5.68);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.08, 1.06);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 1.92, -0.35);
      tg.add(this.binocObj);
    } else if (isT14) {
      // Т-14 «Армата»: длинный 7-катковый корпус, ДЗ «Малахит», кормовые решётчатые экраны,
      // низкая узкая необитаемая башня в защитном кожухе, мортиры КАЗ «Афганит» под башней,
      // панорамный прицел на верхушке башни и длинная 125-мм пушка 2А82-1М БЕЗ эжектора
      const hull = new THREE.Mesh(
        prism(
          [
            [-4.06, 0.5],
            [3.78, 0.5],
            [4.16, 0.98],
            [2.48, 1.66],
            [-3.94, 1.66],
            [-4.1, 1.18],
          ],
          3.04,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // Front hull «Малахит» ERA blocks + armored crew capsule periscopes & headlights
      const malakhitGeo = new THREE.BoxGeometry(0.42, 0.14, 0.42);
      const malakhitSeamGeo = new THREE.BoxGeometry(0.4, 0.04, 0.4);
      for (const row of [
        { y: 1.48, z: 2.86 },
        { y: 1.23, z: 3.48 },
      ]) {
        for (const ex of [-1.06, -0.53, 0, 0.53, 1.06]) {
          const eg = new THREE.Group();
          eg.position.set(ex, row.y, row.z);
          eg.rotation.x = 0.4;
          add(malakhitGeo, hullMat, 0, 0.02, 0, eg);
          add(malakhitSeamGeo, darkMat, 0, -0.07, 0, eg);
          this.hullGroup.add(eg);
        }
      }
      add(new THREE.BoxGeometry(0.48, 0.1, 0.4), darkMat, -0.64, 1.69, 2.26);
      add(new THREE.BoxGeometry(0.48, 0.1, 0.4), darkMat, 0.64, 1.69, 2.26);
      add(new THREE.BoxGeometry(0.24, 0.16, 0.18), metalMat, 1.18, 1.24, 3.84);
      add(new THREE.BoxGeometry(0.24, 0.16, 0.18), metalMat, -1.18, 1.24, 3.84);
      // Engine deck louvers
      add(new THREE.BoxGeometry(2.38, 0.09, 2.25), darkMat, 0, 1.69, -2.52);

      // Fenders, heavy side skirts with front/mid «Малахит» ERA tiles & rear slat/cage armor (решётчатые экраны)
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.58, 0.07, 7.98), hullMat, sx * 1.88, 1.22, 0.02);
        add(new THREE.BoxGeometry(0.07, 0.54, 5.45), darkMat, sx * 2.21, 0.9, 1.08);
        // Malakhit ERA blocks on forward & center side skirts
        for (let bi = 0; bi < 6; bi++) {
          add(new THREE.BoxGeometry(0.13, 0.46, 0.78), hullMat, sx * 2.31, 0.91, 3.35 - bi * 0.86);
        }
        // Side slat/cage screens over rear hull engine bay
        const slatFrameTop = new THREE.BoxGeometry(0.06, 0.05, 2.25);
        add(slatFrameTop, metalMat, sx * 2.27, 1.14, -2.76);
        add(slatFrameTop, metalMat, sx * 2.27, 0.68, -2.76);
        for (let si = 0; si < 9; si++) {
          add(new THREE.BoxGeometry(0.05, 0.48, 0.03), metalMat, sx * 2.27, 0.91, -1.78 - si * 0.24);
        }
        // Internal/sponson rear fuel cells (vulnerable weakspot)
        add(new THREE.BoxGeometry(0.32, 0.36, 1.85), fuelMat, sx * 1.68, 1.4, -2.72);
      }
      // Rear hull slat/cage armor grilles across tail plate
      add(new THREE.BoxGeometry(2.3, 0.48, 0.14), darkMat, 0, 1.26, -4.1);
      add(new THREE.BoxGeometry(1.9, 0.34, 0.16), fuelMat, 0, 1.44, -4.12);
      for (let ry = 0; ry < 4; ry++) {
        add(new THREE.BoxGeometry(2.96, 0.03, 0.05), metalMat, 0, 0.78 + ry * 0.16, -4.24);
      }
      for (let rx = -5; rx <= 5; rx++) {
        add(new THREE.BoxGeometry(0.03, 0.56, 0.05), metalMat, rx * 0.28, 1.02, -4.24);
      }

      // 7-road-wheel Armata track assembly
      const t14Tracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.88,
          trackWidth: 0.58,
          beltThickness: 0.055,
          wheelY: 0.49,
          wheelR: 0.41,
          wheelPositionsZ: [-3.06, -2.04, -1.02, 0.0, 1.02, 2.04, 3.06],
          idlerZ: 3.84,
          idlerY: 0.74,
          idlerR: 0.28,
          sprocketZ: -3.88,
          sprocketY: 0.71,
          sprocketR: 0.3,
          returnRollersZ: [-2.6, -0.6, 1.4],
          returnRollerR: 0.11,
          sprocketTeeth: 12,
          fenderY: 1.22,
          mudguardFrontZ: 4.18,
          mudguardRearZ: -4.16,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...t14Tracks.tracks);
      this.wheels.push(...t14Tracks.wheels);

      // Narrow, elongated, faceted unmanned turret + protective shroud + Afghanit mortars + roof panoramic sight
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.68, 0.1);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;
      add(new THREE.CylinderGeometry(1.26, 1.34, 0.07, 20), darkMat, 0, 0.035, -0.05, tg);

      // Narrow inner unmanned gun cradle core + sleek faceted protective outer shell (кожух)
      const unmannedCore = new THREE.Mesh(
        prism(
          [
            [-2.58, 0.08],
            [1.36, 0.08],
            [1.64, 0.42],
            [1.12, 0.86],
            [-2.38, 0.86],
            [-2.68, 0.48],
          ],
          1.98,
        ),
        hullMat,
      );
      tg.add(unmannedCore);

      // Faceted stealth side cheeks + Malakhit turret ERA panels + protective upper shroud hood
      const cheekFacetGeo = prism(
        [
          [-0.25, 0.1],
          [1.34, 0.38],
          [-0.1, 0.8],
        ],
        0.58,
      );
      for (const sx of [-1, 1]) {
        const ch = new THREE.Mesh(cheekFacetGeo, hullMat);
        ch.position.set(sx * 0.78, 0.04, 0.94);
        ch.rotation.y = -sx * 0.24;
        tg.add(ch);
        // Slanted faceted side shroud plates
        const sideCasing = add(new THREE.BoxGeometry(0.16, 0.58, 3.08), hullMat, sx * 1.07, 0.48, -0.45, tg);
        sideCasing.rotation.z = sx * 0.18;
        // Malakhit turret flank ERA tiles
        for (let ti = 0; ti < 3; ti++) {
          const tEra = add(new THREE.BoxGeometry(0.1, 0.36, 0.64), darkMat, sx * 1.2, 0.48, 0.42 - ti * 0.74, tg);
          tEra.rotation.z = sx * 0.18;
        }
        // КАЗ «Афганит» angled interceptor mortar clusters mounted UNDER the turret collar
        const mortarRack = new THREE.Group();
        mortarRack.position.set(sx * 1.18, 0.12, 0.62);
        mortarRack.rotation.y = sx * 0.28;
        add(new THREE.BoxGeometry(0.24, 0.14, 0.62), darkMat, 0, 0, 0, mortarRack);
        for (let mi = -2; mi <= 2; mi++) {
          const tube = new THREE.CylinderGeometry(0.042, 0.046, 0.34, 8);
          tube.rotateX(Math.PI / 2.2);
          add(tube, metalMat, sx * 0.04, 0.02, mi * 0.11, mortarRack);
        }
        tg.add(mortarRack);

        // Afghanit millimeter-wave AESA radar panels on turret bevels
        const afgRadar = add(new THREE.BoxGeometry(0.12, 0.24, 0.38), darkMat, sx * 1.15, 0.54, 1.04, tg);
        afgRadar.rotation.y = sx * 0.38;
      }

      // Rear turret bustle casing & antenna
      add(new THREE.BoxGeometry(1.88, 0.46, 0.56), darkMat, 0, 0.46, -2.54, tg);
      add(new THREE.CylinderGeometry(0.024, 0.024, 2.85, 4), metalMat, 0.88, 1.82, -2.18, tg);

      // Prominent central-roof rotating panoramic commander sight mast on the very top of the unmanned turret
      add(new THREE.CylinderGeometry(0.24, 0.29, 0.28, 12), hullMat, 0, 0.98, -0.18, tg);
      add(new THREE.CylinderGeometry(0.2, 0.22, 0.26, 12), darkMat, 0, 1.22, -0.18, tg);
      add(new THREE.BoxGeometry(0.24, 0.16, 0.28), metalMat, 0, 1.24, -0.06, tg);
      // Gunner multi-channel sight housing beside mantlet
      add(new THREE.BoxGeometry(0.36, 0.26, 0.42), darkMat, 0.62, 0.88, 0.92, tg);

      // Sloped armored gun mantlet & long 125mm 2А82-1М smoothbore WITHOUT bore evacuator (без эжектора)
      add(new THREE.BoxGeometry(0.68, 0.5, 0.52), hullMat, 0, 0.44, 1.56, tg);
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.44, 1.68);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      const barrelGeo = new THREE.CylinderGeometry(0.094, 0.118, 6.22, 14);
      barrelGeo.rotateX(Math.PI / 2);
      add(barrelGeo, hullMat, 0, 0, 3.16, this.barrelGroup);

      // Characteristic sleek thermal shroud sleeves (no bulging bore evacuator on 2А82-1М)
      const sleeve = new THREE.CylinderGeometry(0.156, 0.156, 1.32, 12);
      sleeve.rotateX(Math.PI / 2);
      add(sleeve, darkMat, 0, 0, 0.68, this.barrelGroup);

      const shroudMid = new THREE.CylinderGeometry(0.136, 0.136, 2.2, 12);
      shroudMid.rotateX(Math.PI / 2);
      add(shroudMid, darkMat, 0, 0, 2.62, this.barrelGroup);

      const shroudFwd = new THREE.CylinderGeometry(0.122, 0.122, 1.95, 12);
      shroudFwd.rotateX(Math.PI / 2);
      add(shroudFwd, hullMat, 0, 0, 4.82, this.barrelGroup);

      const mtip = new THREE.CylinderGeometry(0.114, 0.104, 0.24, 12);
      mtip.rotateX(Math.PI / 2);
      add(mtip, metalMat, 0, 0, 6.18, this.barrelGroup);
      add(new THREE.CylinderGeometry(0.02, 0.02, 0.18, 6), metalMat, 0, 0.14, 6.15, this.barrelGroup);

      // Coaxial PKTM beside mantlet
      const mgPipe = new THREE.CylinderGeometry(0.028, 0.034, 0.96, 8);
      mgPipe.rotateX(Math.PI / 2);
      add(mgPipe, metalMat, 0.34, 0.02, 0.68, this.gunPivot);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.34, 0.02, 1.22);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 6.34);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.06, 1.02);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 1.9, -0.25);
      tg.add(this.binocObj);
    } else if (isK2) {
      // K2 Black Panther: compact low-profile angular hull, long sharp turret with rear autoloader bustle,
      // KCPS/KGCS panoramic roof optics, millimeter-wave radar & long 120mm CN08 L/55 cannon in ROK 4-tone camo
      const hull = new THREE.Mesh(
        prism(
          [
            [-3.52, 0.5],
            [3.22, 0.5],
            [3.66, 0.94],
            [1.95, 1.54],
            [-3.42, 1.54],
            [-3.54, 1.12],
          ],
          2.96,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // Glacis ERA armor tiles, driver optics, rear powerpack louvers, rear fuel cells
      add(new THREE.BoxGeometry(2.42, 0.16, 0.84), darkMat, 0, 1.32, 2.66);
      add(new THREE.BoxGeometry(0.56, 0.1, 0.42), darkMat, 0.52, 1.57, 1.78);
      add(new THREE.BoxGeometry(0.22, 0.14, 0.16), metalMat, 1.12, 1.22, 3.3);
      add(new THREE.BoxGeometry(0.22, 0.14, 0.16), metalMat, -1.12, 1.22, 3.3);
      add(new THREE.BoxGeometry(2.18, 0.08, 1.92), darkMat, 0, 1.57, -2.28);
      add(new THREE.BoxGeometry(1.86, 0.34, 0.14), fuelMat, 0, 1.24, -3.52);

      // Fenders + modular ROK side armor skirts + rear sponson fuel tanks
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.56, 0.07, 6.82), hullMat, sx * 1.82, 1.19, 0.02);
        add(new THREE.BoxGeometry(0.08, 0.48, 6.65), hullMat, sx * 2.14, 0.9, 0.0);
        for (let bi = 0; bi < 6; bi++) {
          add(new THREE.BoxGeometry(0.11, 0.44, 0.96), bi < 3 ? hullMat : darkMat, sx * 2.21, 0.9, 2.45 - bi * 0.98);
        }
        add(new THREE.BoxGeometry(0.3, 0.32, 1.62), fuelMat, sx * 1.6, 1.32, -2.42);
      }

      const k2Tracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.82,
          trackWidth: 0.56,
          beltThickness: 0.055,
          wheelY: 0.49,
          wheelR: 0.41,
          wheelPositionsZ: [-2.68, -1.64, -0.6, 0.44, 1.48, 2.52],
          idlerZ: 3.26,
          idlerY: 0.72,
          idlerR: 0.28,
          sprocketZ: -3.3,
          sprocketY: 0.69,
          sprocketR: 0.3,
          returnRollersZ: [-2.15, -0.1, 1.95],
          returnRollerR: 0.11,
          sprocketTeeth: 12,
          fenderY: 1.19,
          mudguardFrontZ: 3.58,
          mudguardRearZ: -3.54,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...k2Tracks.tracks);
      this.wheels.push(...k2Tracks.wheels);

      // Sharp low-profile angular turret with elongated rear autoloader bustle
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.58, 0.04);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;
      add(new THREE.CylinderGeometry(1.36, 1.42, 0.07, 20), darkMat, 0, 0.035, -0.04, tg);

      const tBody = new THREE.Mesh(
        prism(
          [
            [-2.82, 0.08],
            [1.14, 0.08],
            [1.64, 0.44],
            [0.98, 0.94],
            [-2.74, 0.94],
            [-2.88, 0.5],
          ],
          2.84,
        ),
        hullMat,
      );
      tg.add(tBody);

      // Arrowhead frontal cheek armor + side turret composite modules + LWR/smoke pods
      const k2CheekGeo = prism(
        [
          [-0.2, 0.1],
          [1.36, 0.44],
          [0.12, 0.9],
        ],
        1.0,
      );
      for (const sx of [-1, 1]) {
        const wc = new THREE.Mesh(k2CheekGeo, hullMat);
        wc.position.set(sx * 0.9, 0.02, 1.02);
        wc.rotation.y = -sx * 0.22;
        tg.add(wc);
        add(new THREE.BoxGeometry(0.18, 0.62, 2.55), hullMat, sx * 1.52, 0.5, -0.58, tg);
        add(new THREE.BoxGeometry(0.24, 0.22, 0.42), darkMat, sx * 1.62, 0.56, 0.25, tg);
        add(new THREE.BoxGeometry(0.12, 0.12, 0.16), metalMat, sx * 1.55, 0.88, 0.85, tg); // LWR sensor
      }

      // Panoramic KCPS commander sight, KGCS primary sight, radar aperture, hatches, roof K6 12.7mm MG, rear bustle rack
      add(new THREE.BoxGeometry(0.74, 0.52, 0.48), hullMat, 0, 0.46, 1.58, tg);
      add(new THREE.CylinderGeometry(0.24, 0.27, 0.36, 12), darkMat, 0.62, 1.12, 0.36, tg);
      add(new THREE.BoxGeometry(0.42, 0.32, 0.44), darkMat, -0.58, 1.08, 0.92, tg);
      add(new THREE.BoxGeometry(0.56, 0.14, 0.16), metalMat, 0, 0.98, 1.32, tg); // mm-wave radar panel
      add(new THREE.CylinderGeometry(0.32, 0.36, 0.16, 12), hullMat, 0.52, 1.0, -0.32, tg);
      add(new THREE.CylinderGeometry(0.28, 0.32, 0.14, 12), hullMat, -0.52, 0.98, -0.32, tg);
      const k6Barrel = new THREE.CylinderGeometry(0.024, 0.028, 1.0, 8);
      k6Barrel.rotateX(Math.PI / 2);
      add(k6Barrel, metalMat, 0.52, 1.24, 0.22, tg);
      add(new THREE.BoxGeometry(2.2, 0.46, 0.38), darkMat, 0, 0.52, -2.92, tg);
      add(new THREE.CylinderGeometry(0.022, 0.022, 2.75, 4), metalMat, 1.04, 1.78, -2.18, tg);
      add(new THREE.CylinderGeometry(0.022, 0.022, 2.65, 4), metalMat, -1.04, 1.74, -2.18, tg);

      // Long 120mm CN08 L/55 smoothbore cannon with thermal shroud & bore evacuator
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.46, 1.68);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      const barrelGeo = new THREE.CylinderGeometry(0.09, 0.114, 6.05, 12);
      barrelGeo.rotateX(Math.PI / 2);
      add(barrelGeo, hullMat, 0, 0, 3.08, this.barrelGroup);

      const sleeve = new THREE.CylinderGeometry(0.16, 0.16, 1.2, 12);
      sleeve.rotateX(Math.PI / 2);
      add(sleeve, darkMat, 0, 0, 0.65, this.barrelGroup);

      const evac = new THREE.CylinderGeometry(0.17, 0.17, 0.86, 12);
      evac.rotateX(Math.PI / 2);
      add(evac, hullMat, 0, 0, 3.02, this.barrelGroup);

      const mtip = new THREE.CylinderGeometry(0.112, 0.102, 0.22, 12);
      mtip.rotateX(Math.PI / 2);
      add(mtip, metalMat, 0, 0, 6.04, this.barrelGroup);
      add(new THREE.CylinderGeometry(0.022, 0.022, 0.2, 6), metalMat, 0, 0.15, 6.0, this.barrelGroup);

      const mgPipe = new THREE.CylinderGeometry(0.026, 0.032, 0.92, 8);
      mgPipe.rotateX(Math.PI / 2);
      add(mgPipe, metalMat, 0.33, 0.02, 0.68, this.gunPivot);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.33, 0.02, 1.2);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 6.18);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.04, 1.08);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 1.88, -0.35);
      tg.add(this.binocObj);
    } else if (isPtSau) {
      // Anti-Tank SPG (ПТ-САУ): squat low-profile turretless hull with massive steeply sloped fixed casemate,
      // long 130mm gun mounted in frontal embrasure, and textured dark-green barrel camo netting.
      const lowerHull = new THREE.Mesh(
        prism(
          [
            [-3.52, 0.50],
            [3.22, 0.50],
            [3.68, 0.94],
            [2.48, 1.24],
            [-3.38, 1.24],
            [-3.54, 0.98],
          ],
          2.92,
        ),
        hullMat,
      );
      this.hullGroup.add(lowerHull);

      // Massive fixed sloped armored casemate (рубка) mounted directly on hullGroup
      const casemate = new THREE.Mesh(
        prism(
          [
            [-2.24, 1.20],
            [2.46, 1.20],
            [1.36, 2.24],
            [-1.78, 2.20],
          ],
          2.68,
        ),
        hullMat,
      );
      this.hullGroup.add(casemate);

      // Sloped side cheek armor plates on the fixed casemate
      const sideCheekGeo = prism(
        [
          [-2.02, 1.22],
          [2.16, 1.22],
          [1.24, 2.12],
          [-1.62, 2.10],
        ],
        0.16,
      );
      for (const sx of [-1, 1]) {
        const sc = new THREE.Mesh(sideCheekGeo, hullMat);
        sc.position.set(sx * 1.36, 0, 0);
        sc.rotation.z = -sx * 0.14;
        this.hullGroup.add(sc);
      }

      // Armored frontal glacis details, tow shackles, spare track links, headlights & engine deck grille
      add(new THREE.BoxGeometry(1.75, 0.14, 0.36), darkMat, 0, 1.06, 3.38);
      add(new THREE.BoxGeometry(0.24, 0.18, 0.18), metalMat, 1.12, 1.26, 3.05);
      add(new THREE.BoxGeometry(0.24, 0.18, 0.18), metalMat, -1.12, 1.26, 3.05);
      add(new THREE.BoxGeometry(2.15, 0.08, 1.38), darkMat, 0, 1.26, -2.72);

      // Fenders, lightweight mudguards & vulnerable external rear fuel drums
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.56, 0.07, 6.82), hullMat, sx * 1.82, 1.15, 0.02);
        add(new THREE.BoxGeometry(0.32, 0.36, 1.65), fuelMat, sx * 1.62, 1.34, -2.55);
      }
      const drumGeo = new THREE.CylinderGeometry(0.26, 0.26, 1.18, 12);
      drumGeo.rotateZ(Math.PI / 2);
      for (const sx of [-1, 1]) {
        add(drumGeo, fuelMat, sx * 0.72, 1.28, -3.50);
      }

      // Continuous tracks + 6 road wheels + idlers + toothed rear sprockets + mudguards
      const sauTracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.82,
          trackWidth: 0.56,
          beltThickness: 0.055,
          wheelY: 0.49,
          wheelR: 0.41,
          wheelPositionsZ: [-2.74, -1.66, -0.58, 0.50, 1.54, 2.54],
          idlerZ: 3.30,
          idlerY: 0.72,
          idlerR: 0.28,
          sprocketZ: -3.34,
          sprocketY: 0.69,
          sprocketR: 0.30,
          sprocketTeeth: 12,
          fenderY: 1.15,
          mudguardFrontZ: 3.62,
          mudguardRearZ: -3.58,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...sauTracks.tracks);
      this.wheels.push(...sauTracks.wheels);

      // Casemate roof details: commander cupola, gunner periscope sight, NSVT 12.7mm roof MG, rear hatch & whip antenna
      add(new THREE.CylinderGeometry(0.35, 0.4, 0.2, 12), hullMat, 0.62, 2.30, -0.45);
      add(new THREE.CylinderGeometry(0.28, 0.32, 0.14, 12), hullMat, -0.62, 2.28, -0.42);
      add(new THREE.BoxGeometry(0.34, 0.22, 0.38), darkMat, -0.42, 2.32, 0.92);
      const nsvtBarrel = new THREE.CylinderGeometry(0.025, 0.032, 0.98, 8);
      nsvtBarrel.rotateX(Math.PI / 2);
      add(nsvtBarrel, metalMat, 0.62, 2.48, 0.18);
      add(new THREE.CylinderGeometry(0.024, 0.024, 2.65, 4), metalMat, -1.05, 3.35, -1.45);
      add(new THREE.BoxGeometry(1.18, 0.54, 0.26), darkMat, 0, 1.72, -2.02); // rear casemate service door

      // Fixed casemate frontal embrasure collar (never rotates as a turret; turretGroup only cradles horizontal ±12° gun traverse)
      add(new THREE.BoxGeometry(1.24, 0.78, 0.42), darkMat, 0, 1.50, 1.88);
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.44, 1.62);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;

      // Armored ball-mantlet sleeve inside casemate embrasure
      const mantletShield = new THREE.CylinderGeometry(0.38, 0.46, 0.68, 14);
      mantletShield.rotateZ(Math.PI / 2);
      add(mantletShield, hullMat, 0, 0.02, 0.22, tg);
      add(new THREE.BoxGeometry(0.84, 0.56, 0.48), hullMat, 0, 0.02, 0.22, tg);

      // Very long heavy 130mm anti-tank cannon + double-baffle muzzle brake
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.02, 0.36);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      const gunSteelMat = new THREE.MeshStandardMaterial({
        color: 0x353832,
        roughness: 0.36,
        metalness: 0.78,
      });

      const barrelGeo = new THREE.CylinderGeometry(0.095, 0.125, 6.25, 14);
      barrelGeo.rotateX(Math.PI / 2);
      add(barrelGeo, gunSteelMat, 0, 0, 3.12, this.barrelGroup);

      const breechCollar = new THREE.CylinderGeometry(0.185, 0.195, 0.92, 12);
      breechCollar.rotateX(Math.PI / 2);
      add(breechCollar, darkMat, 0, 0, 0.46, this.barrelGroup);

      const fumeExtractor = new THREE.CylinderGeometry(0.158, 0.158, 0.78, 12);
      fumeExtractor.rotateX(Math.PI / 2);
      add(fumeExtractor, gunSteelMat, 0, 0, 2.75, this.barrelGroup);

      // Heavy slotted double-baffle muzzle brake left clear of camo netting
      const muzzleBrake = new THREE.BoxGeometry(0.34, 0.26, 0.48);
      add(muzzleBrake, darkMat, 0, 0, 6.26, this.barrelGroup);
      const muzzleRing = new THREE.CylinderGeometry(0.128, 0.118, 0.18, 12);
      muzzleRing.rotateX(Math.PI / 2);
      add(muzzleRing, gunSteelMat, 0, 0, 6.02, this.barrelGroup);

      // Procedural barrel camouflage netting sleeves + draped scrim collars (when camoNetting is enabled)
      if (this.spec.camoNetting) {
        const netMat = new THREE.MeshStandardMaterial({
          map: camoNetTexture(),
          alphaTest: 0.38,
          side: THREE.DoubleSide,
          roughness: 0.96,
          metalness: 0.02,
          flatShading: true,
        });
        netMat.color.setRGB(this.tint[0], this.tint[1], this.tint[2]);

        const sleeveSections: Array<{ z: number; len: number; rTop: number; rBot: number; rotZ: number }> = [
          { z: 1.55, len: 1.35, rTop: 0.20, rBot: 0.23, rotZ: 0.2 },
          { z: 3.15, len: 1.55, rTop: 0.185, rBot: 0.21, rotZ: 1.1 },
          { z: 4.82, len: 1.48, rTop: 0.175, rBot: 0.195, rotZ: 2.0 },
        ];
        for (const sec of sleeveSections) {
          const wrapGeo = new THREE.CylinderGeometry(sec.rTop, sec.rBot, sec.len, 9, 4, true);
          wrapGeo.rotateX(Math.PI / 2);
          const posAttr = wrapGeo.getAttribute('position') as THREE.BufferAttribute;
          for (let vi = 0; vi < posAttr.count; vi++) {
            const px = posAttr.getX(vi);
            const py = posAttr.getY(vi);
            const pz = posAttr.getZ(vi);
            const ripple = 1 + 0.14 * Math.sin(pz * 7.5 + px * 9.0) + 0.09 * Math.cos(py * 11.0 - pz * 5.0);
            posAttr.setXY(vi, px * ripple, py * ripple - 0.025);
          }
          wrapGeo.computeVertexNormals();
          const wrapMesh = add(wrapGeo, netMat, 0, 0, sec.z, this.barrelGroup);
          wrapMesh.rotation.z = sec.rotZ;
        }
        // Ragged camouflage fringe rings along the barrel so silhouette breaks up from every angle
        for (let ci = 0; ci < 7; ci++) {
          const cz = 1.05 + ci * 0.72;
          const cuffGeo = new THREE.CylinderGeometry(0.24 - ci * 0.008, 0.21 - ci * 0.006, 0.22, 8, 1, true);
          cuffGeo.rotateX(Math.PI / 2);
          const cuff = add(cuffGeo, netMat, 0, -0.015, cz, this.barrelGroup);
          cuff.rotation.z = ci * 0.85;
        }
      }

      // Coaxial MG barrel beside mantlet embrasure
      const sauMgPipe = new THREE.CylinderGeometry(0.028, 0.034, 0.92, 8);
      sauMgPipe.rotateX(Math.PI / 2);
      add(sauMgPipe, metalMat, 0.34, 0.02, 0.62, this.gunPivot);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.34, 0.02, 1.15);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 6.52);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(-0.42, 0.88, -0.45);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 1.38, -0.85);
      tg.add(this.binocObj);
    } else if (isSu14) {
      // СУ-14-2 ("Бронесарай"): elongated T-35 heavy hull + towering boxy closed casemate + massive 152/203mm howitzer
      const lowerHull = new THREE.Mesh(
        prism(
          [
            [-4.42, 0.48],
            [4.12, 0.48],
            [4.42, 0.92],
            [3.28, 1.3],
            [-4.32, 1.3],
            [-4.45, 0.96],
          ],
          3.04,
        ),
        hullMat,
      );
      this.hullGroup.add(lowerHull);

      // Towering boxy closed "Bronesary" casemate with slight upper bevel
      const casemate = new THREE.Mesh(
        prism(
          [
            [-3.18, 1.28],
            [2.12, 1.28],
            [1.92, 3.26],
            [-2.96, 3.26],
          ],
          2.88,
        ),
        hullMat,
      );
      this.hullGroup.add(casemate);

      // Side armor skirts, fenders, handrails along tall casemate walls, rear exhausts & roof hatches
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.56, 0.08, 8.75), hullMat, sx * 1.88, 1.24, 0.02);
        add(new THREE.BoxGeometry(0.08, 0.34, 8.4), hullMat, sx * 2.18, 0.98, 0.0);
        // Grab rails on towering casemate sides
        add(new THREE.CylinderGeometry(0.028, 0.028, 3.8, 6), metalMat, sx * 1.5, 2.55, -0.45).rotation.x = Math.PI / 2;
        add(new THREE.CylinderGeometry(0.028, 0.028, 3.8, 6), metalMat, sx * 1.5, 1.92, -0.45).rotation.x = Math.PI / 2;
        // Rear exhaust pipes
        const exh = new THREE.CylinderGeometry(0.11, 0.11, 0.72, 8);
        exh.rotateX(Math.PI / 2);
        add(exh, darkMat, sx * 0.85, 1.38, -4.35);
      }
      // Roof commander hatch, crew ventilators & rear service doors
      add(new THREE.CylinderGeometry(0.38, 0.42, 0.18, 12), hullMat, 0.68, 3.34, 0.35);
      add(new THREE.CylinderGeometry(0.32, 0.36, 0.14, 12), hullMat, -0.68, 3.32, 0.25);
      add(new THREE.BoxGeometry(1.5, 0.12, 0.85), darkMat, 0, 3.32, -1.65);
      add(new THREE.BoxGeometry(1.25, 1.15, 0.22), darkMat, 0, 2.05, -3.12);
      add(new THREE.BoxGeometry(2.15, 0.1, 1.1), darkMat, 0, 1.34, -3.72); // rear engine grille

      // Soviet red stars on huge casemate flanks
      addEmblem('ussr_star', 1.46, 2.32, -0.45, Math.PI / 2, this.hullGroup, 0.82);
      addEmblem('ussr_star', -1.46, 2.32, -0.45, -Math.PI / 2, this.hullGroup, 0.82);

      // T-35 elongated 8-road-wheel suspension + return rollers
      const su14Tracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.88,
          trackWidth: 0.56,
          beltThickness: 0.06,
          wheelY: 0.44,
          wheelR: 0.36,
          wheelPositionsZ: [-3.4, -2.42, -1.44, -0.46, 0.52, 1.5, 2.48, 3.44],
          idlerZ: 4.18,
          idlerY: 0.78,
          idlerR: 0.31,
          sprocketZ: -4.22,
          sprocketY: 0.76,
          sprocketR: 0.32,
          returnRollersZ: [-2.6, -0.9, 0.8, 2.5],
          returnRollerR: 0.11,
          sprocketTeeth: 14,
          fenderY: 1.24,
          mudguardFrontZ: 4.48,
          mudguardRearZ: -4.48,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...su14Tracks.tracks);
      this.wheels.push(...su14Tracks.wheels);

      // Massive frontal gun collar (fixed casemate traverse ±10°)
      add(new THREE.BoxGeometry(1.48, 1.04, 0.52), darkMat, 0, 2.3, 1.98);
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 2.28, 1.88);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;

      add(new THREE.BoxGeometry(1.18, 0.86, 0.58), hullMat, 0, 0.02, 0.24, tg);

      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.02, 0.42);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      // Heavy recoil cradle & recuperator cylinders above/below howitzer tube
      const cradleGeo = new THREE.BoxGeometry(0.58, 0.48, 1.65);
      add(cradleGeo, darkMat, 0, -0.14, 0.88, this.gunPivot);
      const recoilCyl = new THREE.CylinderGeometry(0.11, 0.11, 1.85, 10);
      recoilCyl.rotateX(Math.PI / 2);
      add(recoilCyl, metalMat, 0, 0.25, 0.98, this.barrelGroup);
      add(recoilCyl, metalMat, 0, -0.25, 0.98, this.barrelGroup);

      // Massive thick 152/203mm howitzer barrel
      const suBarrel = new THREE.CylinderGeometry(0.155, 0.185, 5.45, 14);
      suBarrel.rotateX(Math.PI / 2);
      add(suBarrel, hullMat, 0, 0, 2.75, this.barrelGroup);
      const suMuzzleRing = new THREE.CylinderGeometry(0.205, 0.195, 0.36, 14);
      suMuzzleRing.rotateX(Math.PI / 2);
      add(suMuzzleRing, metalMat, 0, 0, 5.42, this.barrelGroup);

      // Hull bow DT machine gun
      const dtPipe = new THREE.CylinderGeometry(0.024, 0.03, 0.78, 8);
      dtPipe.rotateX(Math.PI / 2);
      add(dtPipe, metalMat, 0.82, 1.48, 2.38);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.82, -0.8, 0.92);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 5.65);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(-0.68, 1.15, -0.5);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 1.35, -0.95);
      tg.add(this.binocObj);
    } else if (isMarder) {
      // САУ «Мардер» II: compact Pz. II hull in Dunkelgrau + thin sloped open-top/open-rear casemate + 75mm PaK 40/2
      const hull = new THREE.Mesh(
        prism(
          [
            [-2.58, 0.45],
            [2.32, 0.45],
            [2.64, 0.88],
            [1.68, 1.18],
            [-2.48, 1.18],
            [-2.62, 0.88],
          ],
          2.32,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // Thin sloped open-top/open-rear casemate armor plates
      const wallThick = 0.1;
      const sideWallGeo = prism(
        [
          [-1.32, 1.16],
          [1.24, 1.16],
          [0.62, 2.4],
          [-1.18, 2.26],
        ],
        wallThick,
      );
      for (const sx of [-1, 1]) {
        const sw = new THREE.Mesh(sideWallGeo, hullMat);
        sw.position.set(sx * 1.07, 0, 0);
        sw.rotation.z = sx * 0.08;
        this.hullGroup.add(sw);
      }
      // Front sloped shield plate with gun embrasure cutout gap (left + right + lower apron)
      const frontApron = new THREE.Mesh(
        prism(
          [
            [1.14, 1.16],
            [1.28, 1.16],
            [1.04, 1.62],
            [0.9, 1.62],
          ],
          2.16,
        ),
        hullMat,
      );
      this.hullGroup.add(frontApron);
      for (const sx of [-1, 1]) {
        const cheek = new THREE.Mesh(
          prism(
            [
              [0.9, 1.6],
              [1.04, 1.6],
              [0.62, 2.4],
              [0.48, 2.4],
            ],
            0.72,
          ),
          hullMat,
        );
        cheek.position.set(sx * 0.72, 0, 0);
        this.hullGroup.add(cheek);
      }

      // Open compartment visible interior: dark floor, brass shells in ammo rack, crew optics & seat
      add(new THREE.BoxGeometry(1.96, 0.08, 2.25), darkMat, 0, 1.22, -0.15);
      const brassMat = new THREE.MeshStandardMaterial({ color: 0xc89b3c, roughness: 0.32, metalness: 0.8 });
      for (let i = 0; i < 4; i++) {
        const sh = new THREE.CylinderGeometry(0.055, 0.055, 0.56, 8);
        add(sh, brassMat, -0.78 + i * 0.14, 1.54, -0.65);
        add(sh, brassMat, 0.78 - i * 0.14, 1.54, -0.65);
      }
      add(new THREE.BoxGeometry(0.42, 0.45, 0.36), darkMat, 0.55, 1.48, -0.15); // seat
      add(new THREE.BoxGeometry(0.28, 0.24, 0.34), metalMat, -0.52, 2.02, 0.32); // gunner optics

      // Exterior Pz. II details: spare track links on front glacis, toolboxes on fenders & Balkenkreuz decals
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.48, 0.06, 5.15), hullMat, sx * 1.46, 1.08, 0.0);
        add(new THREE.BoxGeometry(0.28, 0.22, 1.25), darkMat, sx * 1.38, 1.2, -1.55);
      }
      add(new THREE.BoxGeometry(1.38, 0.12, 0.28), darkMat, 0, 1.04, 2.42);
      add(new THREE.BoxGeometry(1.65, 0.08, 1.15), darkMat, 0, 1.22, -1.92);
      addEmblem('germany_cross', 1.14, 1.78, 0.05, Math.PI / 2, this.hullGroup, 0.54);
      addEmblem('germany_cross', -1.14, 1.78, 0.05, -Math.PI / 2, this.hullGroup, 0.54);

      const marderTracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.46,
          trackWidth: 0.48,
          beltThickness: 0.05,
          wheelY: 0.42,
          wheelR: 0.34,
          wheelPositionsZ: [-2.02, -1.0, 0.02, 1.04, 2.04],
          idlerZ: 2.48,
          idlerY: 0.65,
          idlerR: 0.25,
          sprocketZ: -2.5,
          sprocketY: 0.63,
          sprocketR: 0.26,
          returnRollersZ: [-1.45, 0.0, 1.45],
          returnRollerR: 0.09,
          sprocketTeeth: 12,
          fenderY: 1.08,
          mudguardFrontZ: 2.68,
          mudguardRearZ: -2.68,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...marderTracks.tracks);
      this.wheels.push(...marderTracks.wheels);

      // Fixed casemate traverse mount ±14° with exposed internal PaK 40 breech block
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.68, 0.92);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;

      add(new THREE.BoxGeometry(0.76, 0.66, 0.12), hullMat, 0, 0.05, 0.12, tg);

      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.04, 0.14);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      // Exposed bright steel breech inside open fighting compartment
      const brightSteel = new THREE.MeshStandardMaterial({ color: 0x6b7078, roughness: 0.32, metalness: 0.82 });
      add(new THREE.BoxGeometry(0.32, 0.34, 0.72), brightSteel, 0, 0.0, -0.42, this.barrelGroup);
      add(new THREE.CylinderGeometry(0.08, 0.08, 0.92, 8), darkMat, 0, -0.16, 0.25, this.gunPivot).rotation.x = Math.PI / 2;

      // Long slender 75mm PaK 40/2 barrel + dual-chamber muzzle brake
      const pakBarrel = new THREE.CylinderGeometry(0.068, 0.092, 4.75, 12);
      pakBarrel.rotateX(Math.PI / 2);
      add(pakBarrel, darkMat, 0, 0, 2.38, this.barrelGroup);
      const pakCollar = new THREE.CylinderGeometry(0.12, 0.13, 0.68, 10);
      pakCollar.rotateX(Math.PI / 2);
      add(pakCollar, hullMat, 0, 0, 0.35, this.barrelGroup);
      add(new THREE.BoxGeometry(0.24, 0.2, 0.36), darkMat, 0, 0, 4.78, this.barrelGroup); // dual-baffle muzzle brake

      const mg34 = new THREE.CylinderGeometry(0.022, 0.028, 0.85, 8);
      mg34.rotateX(Math.PI / 2);
      add(mg34, metalMat, 0.42, 0.25, 0.35, this.gunPivot);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.42, 0.25, 0.82);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 5.02);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(-0.48, 0.56, -0.45);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 0.98, -0.8);
      tg.add(this.binocObj);
    } else if (isGctAuf1) {
      // GCT AUF1 (AMX-30 AuF1): French AMX-30 hull + giant boxy 360° autoloader turret + 155mm CN 155 F1
      const hull = new THREE.Mesh(
        prism(
          [
            [-3.42, 0.5],
            [3.12, 0.5],
            [3.54, 0.96],
            [2.32, 1.56],
            [-3.28, 1.56],
            [-3.46, 1.18],
          ],
          2.94,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.56, 0.07, 6.75), hullMat, sx * 1.82, 1.18, 0.0);
        add(new THREE.BoxGeometry(0.06, 0.28, 6.1), hullMat, sx * 2.12, 0.96, -0.05);
      }
      add(new THREE.BoxGeometry(2.1, 0.08, 1.48), darkMat, 0, 1.6, -2.55); // AMX-30 rear grille
      add(new THREE.BoxGeometry(0.24, 0.16, 0.18), metalMat, 1.05, 1.24, 3.12);
      add(new THREE.BoxGeometry(0.24, 0.16, 0.18), metalMat, -1.05, 1.24, 3.12);

      const aufTracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.82,
          trackWidth: 0.56,
          beltThickness: 0.055,
          wheelY: 0.48,
          wheelR: 0.4,
          wheelPositionsZ: [-2.58, -1.32, -0.06, 1.2, 2.44],
          idlerZ: 3.24,
          idlerY: 0.74,
          idlerR: 0.28,
          sprocketZ: -3.28,
          sprocketY: 0.71,
          sprocketR: 0.3,
          returnRollersZ: [-2.0, 0.0, 2.0],
          returnRollerR: 0.11,
          sprocketTeeth: 12,
          fenderY: 1.18,
          mudguardFrontZ: 3.52,
          mudguardRearZ: -3.5,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...aufTracks.tracks);
      this.wheels.push(...aufTracks.wheels);

      // Giant boxy French 360° turret with massive rear autoloader bustle
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.56, -0.35);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;

      const aufTurret = new THREE.Mesh(
        prism(
          [
            [-3.12, 0.04],
            [1.68, 0.04],
            [1.92, 0.85],
            [1.54, 1.64],
            [-3.08, 1.62],
          ],
          3.06,
        ),
        hullMat,
      );
      tg.add(aufTurret);
      // Side stowage baskets & Galix smoke launcher pods
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.22, 0.55, 2.85), darkMat, sx * 1.62, 0.92, -1.15, tg);
        add(new THREE.BoxGeometry(0.24, 0.26, 0.48), metalMat, sx * 1.58, 0.98, 0.85, tg);
      }
      // Roof commander cupola + AA 12.7mm MG + rear loader doors + French tricolor
      add(new THREE.CylinderGeometry(0.38, 0.42, 0.22, 12), hullMat, 0.72, 1.72, 0.25, tg);
      add(new THREE.CylinderGeometry(0.32, 0.35, 0.16, 12), hullMat, -0.72, 1.7, 0.2, tg);
      add(new THREE.BoxGeometry(1.45, 0.95, 0.18), darkMat, 0, 0.85, -3.14, tg);
      const m2Pipe = new THREE.CylinderGeometry(0.028, 0.035, 1.05, 8);
      m2Pipe.rotateX(Math.PI / 2);
      add(m2Pipe, metalMat, 0.72, 1.92, 0.78, tg);
      addEmblem('france_tricolor', 1.56, 0.92, 0.25, Math.PI / 2, tg, 0.56);
      addEmblem('france_tricolor', -1.56, 0.92, 0.25, -Math.PI / 2, tg, 0.56);

      add(new THREE.BoxGeometry(1.06, 0.78, 0.55), hullMat, 0, 0.84, 1.85, tg);
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.84, 1.92);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      // 155mm CN 155 F1 gun with mid bore evacuator & massive double-baffle muzzle brake
      const cnBarrel = new THREE.CylinderGeometry(0.115, 0.145, 5.95, 14);
      cnBarrel.rotateX(Math.PI / 2);
      add(cnBarrel, hullMat, 0, 0, 2.98, this.barrelGroup);
      const cnSleeve = new THREE.CylinderGeometry(0.19, 0.2, 1.05, 12);
      cnSleeve.rotateX(Math.PI / 2);
      add(cnSleeve, darkMat, 0, 0, 0.52, this.barrelGroup);
      const cnEvac = new THREE.CylinderGeometry(0.175, 0.175, 0.85, 12);
      cnEvac.rotateX(Math.PI / 2);
      add(cnEvac, hullMat, 0, 0, 2.85, this.barrelGroup);
      add(new THREE.BoxGeometry(0.42, 0.28, 0.54), darkMat, 0, 0, 6.02, this.barrelGroup);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.72, 1.92, 1.35);
      tg.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 6.32);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.65, 1.15);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 2.1, -0.4);
      tg.add(this.binocObj);
    } else if (isKoalitsiya) {
      // 2С35 «Коалиция-СВ»: dark modern Russian camo, T-90 hull with ERA + huge unmanned turret + ultra-long 152mm 2A88
      const hull = new THREE.Mesh(
        prism(
          [
            [-3.52, 0.5],
            [3.22, 0.5],
            [3.74, 1.0],
            [2.42, 1.66],
            [-3.38, 1.66],
            [-3.56, 1.24],
          ],
          3.04,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // Glacis Relikt ERA bricks + front side skirts + rear fuel drums
      for (let i = -2; i <= 2; i++) {
        add(new THREE.BoxGeometry(0.54, 0.16, 0.65), hullMat, i * 0.56, 1.44, 2.88).rotation.x = 0.42;
      }
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.58, 0.08, 7.15), hullMat, sx * 1.86, 1.18, 0.02);
        add(new THREE.BoxGeometry(0.1, 0.46, 6.55), hullMat, sx * 2.18, 0.94, 0.05);
        add(new THREE.BoxGeometry(0.14, 0.36, 2.4), darkMat, sx * 2.24, 1.0, 2.1);
      }
      add(new THREE.BoxGeometry(2.25, 0.08, 1.45), darkMat, 0, 1.7, -2.75);

      const koalTracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.86,
          trackWidth: 0.58,
          beltThickness: 0.055,
          wheelY: 0.49,
          wheelR: 0.41,
          wheelPositionsZ: [-2.74, -1.66, -0.58, 0.5, 1.58, 2.66],
          idlerZ: 3.42,
          idlerY: 0.74,
          idlerR: 0.28,
          sprocketZ: -3.44,
          sprocketY: 0.71,
          sprocketR: 0.3,
          returnRollersZ: [-2.2, -0.4, 1.4],
          returnRollerR: 0.11,
          sprocketTeeth: 12,
          fenderY: 1.18,
          mudguardFrontZ: 3.68,
          mudguardRearZ: -3.62,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...koalTracks.tracks);
      this.wheels.push(...koalTracks.wheels);

      // Huge elongated angular unmanned turret with rear bustle & Kord RCWS
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.66, -0.15);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;

      const koalTurret = new THREE.Mesh(
        prism(
          [
            [-3.28, 0.04],
            [1.62, 0.04],
            [2.02, 0.68],
            [1.48, 1.52],
            [-3.18, 1.5],
          ],
          3.1,
        ),
        hullMat,
      );
      tg.add(koalTurret);
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.16, 0.58, 3.6), darkMat, sx * 1.62, 0.78, -0.65, tg);
        add(new THREE.BoxGeometry(0.24, 0.26, 0.52), metalMat, sx * 1.6, 0.92, 1.05, tg); // Tucha smoke pods
      }
      // Roof autoloader loading hatches + Kord 12.7mm RCWS + Russian tricolor
      add(new THREE.BoxGeometry(1.15, 0.12, 1.15), darkMat, -0.55, 1.56, -1.65, tg);
      add(new THREE.BoxGeometry(1.15, 0.12, 1.15), darkMat, 0.65, 1.56, -1.65, tg);
      add(new THREE.BoxGeometry(0.48, 0.38, 0.62), darkMat, 0.65, 1.7, 0.55, tg); // RCWS turret
      const kordPipe = new THREE.CylinderGeometry(0.028, 0.035, 1.05, 8);
      kordPipe.rotateX(Math.PI / 2);
      add(kordPipe, metalMat, 0.65, 1.76, 1.28, tg);
      addEmblem('russia_tricolor', 1.68, 0.85, 0.45, Math.PI / 2, tg, 0.56);
      addEmblem('russia_tricolor', -1.68, 0.85, 0.45, -Math.PI / 2, tg, 0.56);

      add(new THREE.BoxGeometry(1.12, 0.78, 0.65), hullMat, 0, 0.82, 1.88, tg);
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.82, 1.96);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      // Ultra-long 152mm 2A88 gun + thermal shroud + muzzle velocity radar sensor box + massive muzzle brake
      const g2a88 = new THREE.CylinderGeometry(0.11, 0.145, 7.25, 14);
      g2a88.rotateX(Math.PI / 2);
      add(g2a88, hullMat, 0, 0, 3.62, this.barrelGroup);
      const g2Shroud = new THREE.CylinderGeometry(0.185, 0.195, 1.45, 12);
      g2Shroud.rotateX(Math.PI / 2);
      add(g2Shroud, darkMat, 0, 0, 0.72, this.barrelGroup);
      const g2Evac = new THREE.CylinderGeometry(0.17, 0.17, 0.95, 12);
      g2Evac.rotateX(Math.PI / 2);
      add(g2Evac, hullMat, 0, 0, 3.45, this.barrelGroup);
      add(new THREE.BoxGeometry(0.28, 0.2, 0.36), metalMat, 0, 0.25, 0.95, this.gunPivot); // ballistic radar sensor
      add(new THREE.BoxGeometry(0.46, 0.3, 0.58), darkMat, 0, 0, 7.3, this.barrelGroup); // slotted muzzle brake

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.65, 1.76, 1.85);
      tg.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 7.62);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.62, 1.25);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 2.05, -0.35);
      tg.add(this.binocObj);
    } else if (isArcher) {
      // САУ «Archer» FH77BW L52: articulated 6x6 wheeled chassis (NO tracks!), front armored Volvo cab + rear unmanned gun turret
      // Chassis frame spine + rear hydraulic stabilizer spades
      add(new THREE.BoxGeometry(2.38, 0.58, 9.05), darkMat, 0, 0.96, -0.05);
      add(new THREE.BoxGeometry(1.18, 0.52, 0.95), darkMat, 0, 0.98, 1.35); // articulated center joint
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.45, 0.65, 0.52), metalMat, sx * 0.85, 0.85, -4.65); // deployable spades
      }

      // Low-profile sloped front armored Volvo cab (y up to 2.34 so forward 155mm barrel clears cleanly overhead)
      const cab = new THREE.Mesh(
        prism(
          [
            [1.92, 1.24],
            [4.48, 1.24],
            [4.54, 1.72],
            [3.92, 2.32],
            [2.02, 2.34],
          ],
          2.76,
        ),
        hullMat,
      );
      this.hullGroup.add(cab);
      // Armored dark glass windshield & side door windows
      const glassMat = new THREE.MeshStandardMaterial({ color: 0x162228, roughness: 0.18, metalness: 0.65 });
      const wind = add(new THREE.BoxGeometry(2.32, 0.42, 0.08), glassMat, 0, 2.02, 4.18);
      wind.rotation.x = -0.68;
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.08, 0.36, 0.82), glassMat, sx * 1.38, 1.98, 3.12);
        add(new THREE.BoxGeometry(0.18, 0.24, 0.12), metalMat, sx * 1.48, 1.88, 3.85); // side mirror
      }
      // Roof Protector RCWS on front cab roof edge (side offset so gun clears)
      add(new THREE.BoxGeometry(0.42, 0.32, 0.48), darkMat, 0.82, 2.48, 2.85);
      const protPipe = new THREE.CylinderGeometry(0.025, 0.032, 0.95, 8);
      protPipe.rotateX(Math.PI / 2);
      add(protPipe, metalMat, 0.82, 2.52, 3.45);
      addEmblem('sweden_crown', 1.4, 1.56, 2.75, Math.PI / 2, this.hullGroup, 0.48);
      addEmblem('sweden_crown', -1.4, 1.56, 2.75, -Math.PI / 2, this.hullGroup, 0.48);

      // 6 large off-road 6x6 rugged wheels (front axle steerable, NO tank tracks!)
      const tireGeo = new THREE.CylinderGeometry(0.64, 0.64, 0.46, 18);
      tireGeo.rotateZ(Math.PI / 2);
      const rimGeo = new THREE.CylinderGeometry(0.37, 0.37, 0.48, 12);
      rimGeo.rotateZ(Math.PI / 2);
      const hubGeo = new THREE.CylinderGeometry(0.16, 0.16, 0.52, 10);
      hubGeo.rotateZ(Math.PI / 2);
      const archerAxlesZ = [3.22, -1.42, -3.45];
      for (let ai = 0; ai < archerAxlesZ.length; ai++) {
        const wz = archerAxlesZ[ai];
        // Axle beam
        add(new THREE.CylinderGeometry(0.11, 0.11, 2.45, 8), darkMat, 0, 0.64, wz).rotation.z = Math.PI / 2;
        for (const sx of [-1, 1]) {
          const pivot = new THREE.Group();
          pivot.position.set(sx * 1.44, 0.64, wz);
          this.hullGroup.add(pivot);
          if (ai === 0) {
            this._steerableWheels.push(pivot);
          }
          const tire = new THREE.Mesh(tireGeo, darkMat);
          const rim = new THREE.Mesh(rimGeo, hullMat);
          const hub = new THREE.Mesh(hubGeo, metalMat);
          tire.add(rim);
          tire.add(hub);
          pivot.add(tire);
          this.wheels.push({
            mesh: tire,
            side: sx,
            radius: 0.64,
            z: wz,
            restY: 0.64,
            isRoadWheel: true,
          });
        }
      }

      // Rear unmanned automated armored turret house (elevated so 155mm L52 barrel clears front cab cleanly)
      add(new THREE.CylinderGeometry(1.18, 1.24, 0.66, 16), darkMat, 0, 1.56, -1.45);
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.88, -1.45);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;

      const archerTurret = new THREE.Mesh(
        prism(
          [
            [-2.95, 0.04],
            [1.68, 0.04],
            [1.92, 0.85],
            [1.45, 1.66],
            [-2.85, 1.64],
          ],
          2.68,
        ),
        hullMat,
      );
      tg.add(archerTurret);
      add(new THREE.BoxGeometry(1.45, 0.16, 1.85), darkMat, 0, 1.72, -1.15, tg); // automated ammo cassette hatch
      addEmblem('sweden_crown', 1.36, 0.88, -0.35, Math.PI / 2, tg, 0.56);
      addEmblem('sweden_crown', -1.36, 0.88, -0.35, -Math.PI / 2, tg, 0.56);

      add(new THREE.BoxGeometry(0.95, 0.72, 0.52), hullMat, 0, 0.76, 1.78, tg);
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.76, 1.84);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      // Very long 155mm L52 barrel with thermal jacket & massive multi-baffle muzzle brake
      const l52Barrel = new THREE.CylinderGeometry(0.11, 0.14, 7.05, 14);
      l52Barrel.rotateX(Math.PI / 2);
      add(l52Barrel, hullMat, 0, 0, 3.52, this.barrelGroup);
      const l52Collar = new THREE.CylinderGeometry(0.18, 0.19, 1.25, 12);
      l52Collar.rotateX(Math.PI / 2);
      add(l52Collar, darkMat, 0, 0, 0.62, this.barrelGroup);
      add(new THREE.BoxGeometry(0.44, 0.28, 0.56), darkMat, 0, 0, 7.08, this.barrelGroup);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.82, 0.64, 5.45);
      tg.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 7.38);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.68, 1.05);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 2.05, -0.4);
      tg.add(this.binocObj);
    } else if (isKatyusha) {
      // BM-13 «Катюша» on 3-axle ZIS-6 6x6 truck in Red Army 4БО protective green
      // Chassis C-beams, crossmembers, front bumper & rear stabilizer jacks
      add(new THREE.BoxGeometry(0.18, 0.24, 7.65), darkMat, -0.48, 0.72, -0.02);
      add(new THREE.BoxGeometry(0.18, 0.24, 7.65), darkMat, 0.48, 0.72, -0.02);
      add(new THREE.BoxGeometry(2.14, 0.22, 0.24), darkMat, 0, 0.66, 3.86); // front bumper
      add(new THREE.BoxGeometry(0.14, 0.14, 0.22), metalMat, -0.58, 0.66, 4.02); // tow hook L
      add(new THREE.BoxGeometry(0.14, 0.14, 0.22), metalMat, 0.58, 0.66, 4.02); // tow hook R
      add(new THREE.BoxGeometry(0.14, 0.68, 0.14), darkMat, -0.82, 0.56, -3.72); // rear jack L
      add(new THREE.BoxGeometry(0.14, 0.68, 0.14), darkMat, 0.82, 0.56, -3.72); // rear jack R
      add(new THREE.BoxGeometry(0.55, 0.36, 0.92), darkMat, 0.84, 0.78, -0.05); // side fuel tank

      // ZIS-6 rounded hood, vertical radiator grille & curved front fenders (wings)
      const hood = new THREE.Mesh(
        prism(
          [
            [1.62, 0.88],
            [3.62, 0.88],
            [3.56, 1.58],
            [3.22, 1.78],
            [1.62, 1.84],
          ],
          1.16,
        ),
        hullMat,
      );
      this.hullGroup.add(hood);
      add(new THREE.BoxGeometry(1.06, 0.74, 0.14), darkMat, 0, 1.28, 3.62); // radiator core
      for (let gi = -3; gi <= 3; gi++) {
        add(new THREE.BoxGeometry(0.04, 0.66, 0.06), metalMat, gi * 0.13, 1.28, 3.69);
      }
      add(new THREE.CylinderGeometry(0.055, 0.055, 0.08, 10), metalMat, 0, 1.66, 3.55); // radiator cap
      // Side engine louvers
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.04, 0.38, 1.15), darkMat, sx * 0.59, 1.32, 2.65);
      }

      // Swept curved front fenders / wings + running boards
      const fenderGeo = prism(
        [
          [1.82, 0.92],
          [2.25, 1.16],
          [2.78, 1.22],
          [3.38, 1.14],
          [3.65, 0.78],
          [3.52, 0.72],
          [3.28, 1.04],
          [2.78, 1.12],
          [2.25, 1.06],
          [1.82, 0.82],
        ],
        0.54,
      );
      for (const sx of [-1, 1]) {
        const fender = new THREE.Mesh(fenderGeo, hullMat);
        fender.position.set(sx * 0.88, 0, 0);
        this.hullGroup.add(fender);
        add(new THREE.BoxGeometry(0.42, 0.07, 1.48), darkMat, sx * 0.96, 0.82, 1.12); // running board
      }

      // Iconic ZIS-6 round headlights on fender stalks
      const lampHousingGeo = new THREE.CylinderGeometry(0.145, 0.12, 0.22, 14);
      lampHousingGeo.rotateX(Math.PI / 2);
      const lampLensGeo = new THREE.CylinderGeometry(0.125, 0.125, 0.04, 14);
      lampLensGeo.rotateX(Math.PI / 2);
      const lampLensMat = new THREE.MeshStandardMaterial({
        color: 0xfff3c8,
        emissive: 0xffd98a,
        emissiveIntensity: 0.72,
        roughness: 0.16,
        metalness: 0.25,
      });
      for (const sx of [-1, 1]) {
        add(new THREE.CylinderGeometry(0.03, 0.03, 0.18, 8), darkMat, sx * 0.84, 1.18, 3.36);
        add(lampHousingGeo, hullMat, sx * 0.84, 1.31, 3.4);
        add(lampLensGeo, lampLensMat, sx * 0.84, 1.31, 3.51);
      }

      // ZIS-6 boxy steel cab with doors, armored window shutters (бронещитки) & white stars
      const cab = new THREE.Mesh(
        prism(
          [
            [0.42, 0.88],
            [1.66, 0.88],
            [1.66, 2.38],
            [0.44, 2.38],
          ],
          1.98,
        ),
        hullMat,
      );
      this.hullGroup.add(cab);
      add(new THREE.BoxGeometry(2.04, 0.09, 1.34), hullMat, 0, 2.41, 1.06); // cab roof cap
      // Recessed dark cab windshield & door glass behind armored shutters
      const glassMat = new THREE.MeshStandardMaterial({ color: 0x141d22, roughness: 0.2, metalness: 0.6 });
      add(new THREE.BoxGeometry(1.66, 0.42, 0.06), glassMat, 0, 2.02, 1.66);
      // Protective armored windshield shutter (4БО plate with two horizontal armored vision slits)
      const frontShutter = add(new THREE.BoxGeometry(1.74, 0.46, 0.07), hullMat, 0, 2.06, 1.72);
      frontShutter.rotation.x = -0.22;
      add(new THREE.BoxGeometry(0.56, 0.065, 0.09), darkMat, -0.44, 2.04, 1.73).rotation.x = -0.22;
      add(new THREE.BoxGeometry(0.56, 0.065, 0.09), darkMat, 0.44, 2.04, 1.73).rotation.x = -0.22;
      for (const sx of [-1, 1]) {
        // Side door recessed glass + armored protective shutter with vision slit + side mirror
        add(new THREE.BoxGeometry(0.06, 0.36, 0.72), glassMat, sx * 0.99, 2.0, 1.05);
        const sideShutter = add(new THREE.BoxGeometry(0.07, 0.4, 0.76), hullMat, sx * 1.02, 2.02, 1.05);
        sideShutter.rotation.z = sx * -0.18;
        add(new THREE.BoxGeometry(0.09, 0.06, 0.44), darkMat, sx * 1.03, 2.0, 1.05).rotation.z = sx * -0.18;
        add(new THREE.BoxGeometry(0.14, 0.18, 0.08), metalMat, sx * 1.12, 1.94, 1.62); // mirror
        // White Star emblem on cab doors
        addEmblem('white_star', sx * 1.01, 1.38, 1.06, sx > 0 ? Math.PI / 2 : -Math.PI / 2, this.hullGroup, 0.44);
      }

      // 3 axles, 6x6 heavy truck wheels (steerable front single wheels + tandem dual rear wheels, NO tank tracks!)
      const frontTireGeo = new THREE.CylinderGeometry(0.52, 0.52, 0.34, 18);
      frontTireGeo.rotateZ(Math.PI / 2);
      const rearTireGeo = new THREE.CylinderGeometry(0.52, 0.52, 0.54, 18);
      rearTireGeo.rotateZ(Math.PI / 2);
      const wheelRimGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.36, 12);
      wheelRimGeo.rotateZ(Math.PI / 2);
      const rearRimGeo = new THREE.CylinderGeometry(0.28, 0.28, 0.56, 12);
      rearRimGeo.rotateZ(Math.PI / 2);
      const hubGeo = new THREE.CylinderGeometry(0.12, 0.12, 0.59, 10);
      hubGeo.rotateZ(Math.PI / 2);
      const zisAxlesZ = [2.8, -1.35, -2.58];
      for (let ai = 0; ai < zisAxlesZ.length; ai++) {
        const wz = zisAxlesZ[ai];
        add(new THREE.CylinderGeometry(0.1, 0.1, 2.1, 8), darkMat, 0, 0.52, wz).rotation.z = Math.PI / 2;
        for (const sx of [-1, 1]) {
          const pivot = new THREE.Group();
          pivot.position.set(sx * (ai === 0 ? 1.04 : 1.1), 0.52, wz);
          this.hullGroup.add(pivot);
          if (ai === 0) {
            this._steerableWheels.push(pivot);
          }
          const tire = new THREE.Mesh(ai === 0 ? frontTireGeo : rearTireGeo, darkMat);
          const rim = new THREE.Mesh(ai === 0 ? wheelRimGeo : rearRimGeo, hullMat);
          const hub = new THREE.Mesh(hubGeo, metalMat);
          if (ai === 0) hub.scale.set(0.64, 1, 1);
          tire.add(rim);
          tire.add(hub);
          pivot.add(tire);
          this.wheels.push({
            mesh: tire,
            side: sx,
            radius: 0.52,
            z: wz,
            restY: 0.52,
            isRoadWheel: true,
          });
        }
      }

      // Rear flatbed platform + side boards + white stars on cargo sides
      add(new THREE.BoxGeometry(2.36, 0.18, 4.18), hullMat, 0, 1.04, -1.78);
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.1, 0.36, 4.12), hullMat, sx * 1.15, 1.28, -1.78);
        addEmblem('white_star', sx * 1.21, 1.28, -1.85, sx > 0 ? Math.PI / 2 : -Math.PI / 2, this.hullGroup, 0.34);
      }

      // Turntable pedestal for BM-13 elevating rail launcher
      add(new THREE.CylinderGeometry(0.76, 0.84, 0.36, 16), darkMat, 0, 1.29, -1.65);
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.48, -1.65);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;

      // Twin elevating support A-frame stanchions + elevation gear arc
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.14, 1.16, 0.24), hullMat, sx * 0.72, 0.62, -0.05, tg);
        add(new THREE.BoxGeometry(0.12, 0.16, 1.55), metalMat, sx * 0.72, 0.12, 0.0, tg);
      }
      add(new THREE.CylinderGeometry(0.55, 0.55, 0.08, 14, 1, false, 0, Math.PI), metalMat, 0, 0.48, 0.1, tg).rotation.z = Math.PI / 2;

      // Elevating truss launcher assembly (positioned above cab height 2.42m so rails swing & elevate freely)
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 1.18, -0.05);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);
      const bg = this.barrelGroup;

      // Welded steel truss side frames & cross-beams
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.08, 0.34, 4.45), hullMat, sx * 1.06, 0, 0.35, bg);
        for (let bz = -1.55; bz <= 2.35; bz += 0.95) {
          add(new THREE.BoxGeometry(0.06, 0.38, 0.08), metalMat, sx * 1.06, 0, bz, bg);
        }
      }
      for (const cz of [-1.6, -0.45, 0.75, 1.95]) {
        add(new THREE.BoxGeometry(2.16, 0.09, 0.11), metalMat, 0, 0.0, cz, bg);
        add(new THREE.BoxGeometry(2.16, 0.06, 0.08), darkMat, 0, 0.18, cz, bg);
      }

      // 10 steel guide rails (5 upper + 5 lower) + 10 removable M-13 rockets!
      const railGeo = new THREE.BoxGeometry(0.075, 0.055, 4.85);
      const rocketBodyGeo = new THREE.CylinderGeometry(0.062, 0.062, 1.42, 10);
      rocketBodyGeo.rotateX(Math.PI / 2);
      const rocketNoseGeo = new THREE.ConeGeometry(0.064, 0.38, 10);
      rocketNoseGeo.rotateX(Math.PI / 2);
      const rocketNozzleGeo = new THREE.CylinderGeometry(0.044, 0.056, 0.16, 10);
      rocketNozzleGeo.rotateX(Math.PI / 2);
      const rocketFinGeo = new THREE.BoxGeometry(0.18, 0.015, 0.24);
      const rocketMat = new THREE.MeshStandardMaterial({ color: 0x4d5b34, roughness: 0.45, metalness: 0.42 });
      const noseMat = new THREE.MeshStandardMaterial({ color: 0x8e2a20, roughness: 0.42, metalness: 0.45 });

      const railColsX = [-0.84, -0.42, 0, 0.42, 0.84];
      const railRowsY = [0.22, -0.14];
      let rIdx = 0;
      for (let row = 0; row < railRowsY.length; row++) {
        for (let col = 0; col < railColsX.length; col++) {
          const rx = railColsX[col];
          const ry = railRowsY[row];
          add(railGeo, darkMat, rx, ry - 0.08, 0.42, bg);
          const rocketGrp = new THREE.Group();
          rocketGrp.position.set(rx, ry, 0.55);
          const body = new THREE.Mesh(rocketBodyGeo, rocketMat);
          const nose = new THREE.Mesh(rocketNoseGeo, noseMat);
          nose.position.z = 0.9;
          const nozzle = new THREE.Mesh(rocketNozzleGeo, metalMat);
          nozzle.position.z = -0.78;
          const finH = new THREE.Mesh(rocketFinGeo, metalMat);
          finH.position.z = -0.62;
          const finV = new THREE.Mesh(rocketFinGeo, metalMat);
          finV.rotation.z = Math.PI / 2;
          finV.position.z = -0.62;
          rocketGrp.add(body, nose, nozzle, finH, finV);
          rocketGrp.visible = rIdx < this._katyushaRocketsRemaining;
          bg.add(rocketGrp);
          this._katyushaRockets.push(rocketGrp);
          rIdx++;
        }
      }

      // No machine gun on BM-13 Katyusha; mgMuzzle kept harmlessly on turret pivot
      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0, 0.5, 1.5);
      tg.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0.1, 2.95);
      bg.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.68, 1.2);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 2.2, 0.2);
      tg.add(this.binocObj);
    } else if (isPaladin) {
      // M109A6 «Paladin»: US CARC Tan aluminum hull, folded front travel lock, large rear boxy turret + 155mm M284
      const hull = new THREE.Mesh(
        prism(
          [
            [-3.42, 0.5],
            [3.12, 0.5],
            [3.54, 0.98],
            [2.32, 1.6],
            [-3.28, 1.6],
            [-3.46, 1.18],
          ],
          3.0,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // Folded front barrel travel lock A-frame on glacis + rear spades + side fenders
      add(new THREE.BoxGeometry(0.16, 0.12, 0.95), darkMat, -0.45, 1.65, 2.85).rotation.y = 0.25;
      add(new THREE.BoxGeometry(0.16, 0.12, 0.95), darkMat, 0.45, 1.65, 2.85).rotation.y = -0.25;
      add(new THREE.BoxGeometry(0.65, 0.18, 0.22), darkMat, 0, 1.72, 3.25);
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.56, 0.07, 6.78), hullMat, sx * 1.84, 1.18, 0.0);
        add(new THREE.BoxGeometry(0.42, 0.48, 0.36), darkMat, sx * 0.98, 0.94, -3.52); // rear recoil spades
      }
      add(new THREE.BoxGeometry(2.05, 0.08, 1.25), darkMat, 0, 1.64, 2.05);
      addEmblem('usa_star', 0, 1.65, 2.95, 0, this.hullGroup, 0.56).rotation.x = -Math.PI / 2 + 0.35;

      const palTracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.84,
          trackWidth: 0.56,
          beltThickness: 0.055,
          wheelY: 0.48,
          wheelR: 0.4,
          wheelPositionsZ: [-2.82, -1.92, -1.02, -0.12, 0.78, 1.68, 2.58],
          idlerZ: 3.32,
          idlerY: 0.74,
          idlerR: 0.28,
          sprocketZ: -3.36,
          sprocketY: 0.71,
          sprocketR: 0.3,
          sprocketTeeth: 12,
          fenderY: 1.18,
          mudguardFrontZ: 3.54,
          mudguardRearZ: -3.5,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...palTracks.tracks);
      this.wheels.push(...palTracks.wheels);

      // Large rear-shifted angular 360° Paladin turret with bustle stowage basket & M2HB HMG
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.6, -0.45);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;

      const palTurret = new THREE.Mesh(
        prism(
          [
            [-2.95, 0.04],
            [1.62, 0.04],
            [1.82, 0.78],
            [1.45, 1.56],
            [-2.85, 1.54],
          ],
          2.96,
        ),
        hullMat,
      );
      tg.add(palTurret);
      add(new THREE.BoxGeometry(2.55, 0.62, 0.72), darkMat, 0, 1.18, -3.12, tg); // bustle basket
      add(new THREE.CylinderGeometry(0.36, 0.4, 0.22, 12), hullMat, 0.68, 1.66, 0.35, tg);
      const palM2 = new THREE.CylinderGeometry(0.028, 0.035, 1.08, 8);
      palM2.rotateX(Math.PI / 2);
      add(palM2, metalMat, 0.68, 1.84, 0.88, tg);
      add(new THREE.CylinderGeometry(0.022, 0.022, 2.5, 4), metalMat, -1.12, 2.68, -2.15, tg);
      add(new THREE.CylinderGeometry(0.022, 0.022, 2.5, 4), metalMat, 1.12, 2.68, -2.15, tg);
      addEmblem('usa_star', 1.5, 0.88, 0.25, Math.PI / 2, tg, 0.58);
      addEmblem('usa_star', -1.5, 0.88, 0.25, -Math.PI / 2, tg, 0.58);

      add(new THREE.BoxGeometry(1.04, 0.74, 0.52), hullMat, 0, 0.78, 1.75, tg);
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.78, 1.82);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      // 155mm M284 howitzer with bore evacuator & large twin-baffle muzzle brake
      const m284 = new THREE.CylinderGeometry(0.115, 0.145, 5.85, 14);
      m284.rotateX(Math.PI / 2);
      add(m284, hullMat, 0, 0, 2.92, this.barrelGroup);
      const m284Collar = new THREE.CylinderGeometry(0.185, 0.195, 0.96, 12);
      m284Collar.rotateX(Math.PI / 2);
      add(m284Collar, darkMat, 0, 0, 0.48, this.barrelGroup);
      const m284Evac = new THREE.CylinderGeometry(0.175, 0.175, 0.84, 12);
      m284Evac.rotateX(Math.PI / 2);
      add(m284Evac, hullMat, 0, 0, 2.82, this.barrelGroup);
      add(new THREE.BoxGeometry(0.42, 0.28, 0.54), darkMat, 0, 0, 5.9, this.barrelGroup);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.68, 1.84, 1.45);
      tg.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 6.22);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.62, 1.12);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 2.02, -0.45);
      tg.add(this.binocObj);
    } else {
      // Classic T-55 low-profile hull with sharply sloped frontal glacis
      const hull = new THREE.Mesh(
        prism(
          [
            [-3.25, 0.52],
            [3.15, 0.52],
            [3.52, 0.98],
            [2.15, 1.66],
            [-2.65, 1.68],
            [-3.25, 1.38],
          ],
          2.9,
        ),
        hullMat,
      );
      this.hullGroup.add(hull);

      // Engine deck louver, driver hatch, splash guard on glacis, headlights
      add(new THREE.BoxGeometry(2.15, 0.08, 1.65), darkMat, 0, 1.7, -1.95);
      add(new THREE.BoxGeometry(0.7, 0.1, 0.55), darkMat, 0.65, 1.72, 1.9);
      const waveBreaker = add(new THREE.BoxGeometry(2.4, 0.08, 0.14), darkMat, 0, 1.36, 2.75);
      waveBreaker.rotation.x = 0.45;
      add(new THREE.BoxGeometry(0.24, 0.18, 0.18), metalMat, 1.05, 1.44, 2.95);
      add(new THREE.BoxGeometry(0.24, 0.18, 0.18), metalMat, -1.05, 1.44, 2.95);

      // Side fenders + side trim rails strictly clear of track edge & below fender
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.56, 0.07, 6.5), hullMat, sx * 1.78, 1.15, 0.02);
        add(new THREE.BoxGeometry(0.06, 0.32, 5.5), hullMat, sx * 2.09, 0.94, -0.15);
      }

      // External side-rear fender fuel tanks (iconic T-55 feature, vulnerable weakspot)
      for (const sx of [-1, 1]) {
        add(new THREE.BoxGeometry(0.32, 0.4, 1.9), fuelMat, sx * 1.62, 1.39, -2.18);
      }
      // Dual rear cylindrical external fuel drums (vulnerable weakspot)
      const drumGeo = new THREE.CylinderGeometry(0.27, 0.27, 1.18, 12);
      drumGeo.rotateZ(Math.PI / 2);
      for (const sx of [-1, 1]) {
        add(drumGeo, fuelMat, sx * 0.72, 1.32, -3.32);
      }
      // Unditching log on rear deck
      const logGeo = new THREE.CylinderGeometry(0.14, 0.14, 2.55, 8);
      logGeo.rotateZ(Math.PI / 2);
      add(logGeo, new THREE.MeshStandardMaterial({ color: 0x5c4730, roughness: 0.95 }), 0, 1.0, -3.32);

      // Continuous T-55 tracks + 5 road wheels (front gap) + idlers + toothed sprocket + mudguards
      const t55Tracks = buildTankTracks(
        this.hullGroup,
        {
          trackX: 1.78,
          trackWidth: 0.56,
          beltThickness: 0.055,
          wheelY: 0.49,
          wheelR: 0.41,
          wheelPositionsZ: [-2.52, -1.42, -0.32, 0.78, 2.32],
          idlerZ: 3.16,
          idlerY: 0.72,
          idlerR: 0.28,
          sprocketZ: -3.2,
          sprocketY: 0.69,
          sprocketR: 0.3,
          sprocketTeeth: 12,
          fenderY: 1.15,
          mudguardFrontZ: 3.48,
          mudguardRearZ: -3.4,
        },
        { hullMat, darkMat, metalMat },
      );
      this.tracks.push(...t55Tracks.tracks);
      this.wheels.push(...t55Tracks.wheels);

      // Cast hemispherical T-55 turret ("frying pan" dome silhouette)
      this.turretGroup = new THREE.Group();
      this.turretGroup.position.set(0, 1.69, 0.05);
      this.hullGroup.add(this.turretGroup);
      const tg = this.turretGroup;

      add(new THREE.CylinderGeometry(1.3, 1.34, 0.07, 18), darkMat, 0, 0.035, -0.05, tg);

      const domePts = [
        new THREE.Vector2(0.0, 0.0),
        new THREE.Vector2(1.42, 0.0),
        new THREE.Vector2(1.48, 0.2),
        new THREE.Vector2(1.36, 0.56),
        new THREE.Vector2(1.05, 0.84),
        new THREE.Vector2(0.55, 0.95),
        new THREE.Vector2(0.0, 0.96),
      ];
      const domeGeo = new THREE.LatheGeometry(domePts, 18);
      domeGeo.scale(0.95, 1.0, 1.18);
      const dome = new THREE.Mesh(domeGeo, hullMat);
      dome.position.set(0, 0.07, -0.08);
      tg.add(dome);
      add(new THREE.CylinderGeometry(0.36, 0.4, 0.26, 12), hullMat, 0.48, 1.02, -0.35, tg); // commander cupola
      add(new THREE.CylinderGeometry(0.28, 0.32, 0.18, 12), hullMat, -0.48, 0.98, -0.32, tg); // loader hatch
      add(new THREE.BoxGeometry(0.06, 0.06, 0.72), metalMat, -0.48, 1.18, -0.08, tg); // DShK MG
      add(new THREE.CylinderGeometry(0.025, 0.025, 3.0, 4), metalMat, 0.9, 2.0, -1.35, tg); // whip antenna
      add(new THREE.BoxGeometry(0.88, 0.62, 0.45), hullMat, 0, 0.48, 1.48, tg); // mantlet
      // Luna IR searchlight next to gun mantlet
      const irLight = new THREE.CylinderGeometry(0.18, 0.18, 0.26, 10);
      irLight.rotateX(Math.PI / 2);
      add(irLight, darkMat, -0.68, 0.58, 1.48, tg);

      // 100mm D-10T2S gun barrel with bore evacuator (эжектор)
      this.gunPivot = new THREE.Group();
      this.gunPivot.position.set(0, 0.5, 1.58);
      tg.add(this.gunPivot);
      this.barrelGroup = new THREE.Group();
      this.gunPivot.add(this.barrelGroup);

      const barrelGeo = new THREE.CylinderGeometry(0.088, 0.105, 4.35, 12);
      barrelGeo.rotateX(Math.PI / 2);
      add(barrelGeo, metalMat, 0, 0, 2.25, this.barrelGroup);

      const sleeve = new THREE.CylinderGeometry(0.15, 0.15, 0.75, 12);
      sleeve.rotateX(Math.PI / 2);
      add(sleeve, darkMat, 0, 0, 0.38, this.barrelGroup);

      // Bore evacuator near muzzle (signature T-55 barrel detail)
      const evac = new THREE.CylinderGeometry(0.145, 0.145, 0.72, 12);
      evac.rotateX(Math.PI / 2);
      add(evac, hullMat, 0, 0, 3.65, this.barrelGroup);

      // Coaxial PKT machine gun barrel beside D-10T2S mantlet
      const t55MgPipe = new THREE.CylinderGeometry(0.026, 0.032, 0.88, 8);
      t55MgPipe.rotateX(Math.PI / 2);
      add(t55MgPipe, metalMat, 0.33, 0.02, 0.58, this.gunPivot);

      this.mgMuzzle = new THREE.Object3D();
      this.mgMuzzle.position.set(0.33, 0.02, 1.08);
      this.gunPivot.add(this.mgMuzzle);

      this.muzzle = new THREE.Object3D();
      this.muzzle.position.set(0, 0, 4.55);
      this.barrelGroup.add(this.muzzle);

      this.sightObj = new THREE.Object3D();
      this.sightObj.position.set(0, 1.12, 0.95);
      tg.add(this.sightObj);
      this.binocObj = new THREE.Object3D();
      this.binocObj.position.set(0, 1.95, -0.35);
      tg.add(this.binocObj);
    }

    this._fineDetails = [];
    this._shadowMeshes = [];
    const wheelSet = new Set<THREE.Object3D>(this.wheels.map((w) => w.mesh));
    const trackGeoSet = new Set<THREE.BufferGeometry>(this.tracks.flatMap((t) => (t.anim ? [t.anim.geometry] : [])));
    const sizeTmp = new THREE.Vector3();

    this.hullGroup.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = true;
      this._shadowMeshes.push(mesh);
      if (wheelSet.has(mesh)) {
        this._fineDetails.push(mesh);
        return;
      }
      if ((mesh.geometry && trackGeoSet.has(mesh.geometry)) || mesh.parent === this.barrelGroup) return;
      if (mesh.geometry) {
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        if (mesh.geometry.boundingBox) {
          mesh.geometry.boundingBox.getSize(sizeTmp);
          const smallCube = sizeTmp.x < 0.85 && sizeTmp.y < 0.85 && sizeTmp.z < 0.85;
          const thinPole = sizeTmp.x < 0.11 && sizeTmp.z < 0.11;
          if (smallCube || thinPole) {
            this._fineDetails.push(mesh);
          }
        }
      }
    });

    // Thermal Gen-2 red fuel-tank highlight overlay meshes (depthTest: false so visible through cover/smoke)
    const fuelBoxes = getFuelBoxesForTank(this.spec.id);
    if (fuelBoxes.length > 0) {
      this._thermalFuelMat = new THREE.MeshBasicMaterial({
        color: 0xff2222,
        transparent: true,
        opacity: 0.78,
        depthTest: false,
        depthWrite: false,
        fog: false,
      });
      this._thermalFuelGroup = new THREE.Group();
      this._thermalFuelGroup.visible = false;
      this._thermalFuelGroup.renderOrder = 997;
      for (const fb of fuelBoxes) {
        const sx = Math.max(0.1, fb.max.x - fb.min.x);
        const sy = Math.max(0.1, fb.max.y - fb.min.y);
        const sz = Math.max(0.1, fb.max.z - fb.min.z);
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), this._thermalFuelMat);
        mesh.position.set((fb.min.x + fb.max.x) * 0.5, (fb.min.y + fb.max.y) * 0.5, (fb.min.z + fb.max.z) * 0.5);
        mesh.renderOrder = 997;
        this._thermalFuelGroup.add(mesh);
      }
      this.hullGroup.add(this._thermalFuelGroup);
    }

    // Bright red X-ray recon silhouette + outline contour visible through cover (BM-13 Katyusha Recon [F])
    {
      const rGrp = new THREE.Group();
      rGrp.visible = false;
      rGrp.renderOrder = 999;
      const fillMat = new THREE.MeshBasicMaterial({
        color: 0xff2b20,
        transparent: true,
        opacity: 0.28,
        depthTest: false,
        depthWrite: false,
        fog: false,
      });
      const edgeMat = new THREE.LineBasicMaterial({
        color: 0xff3b30,
        transparent: true,
        opacity: 0.96,
        depthTest: false,
        depthWrite: false,
        fog: false,
      });
      const hullBoxes = getHullBoxesForTank(this.spec.id);
      for (let bi = 0; bi < hullBoxes.length; bi++) {
        const hb = hullBoxes[bi];
        if (hb.part === 'trackL' || hb.part === 'trackR' || hb.part === 'fuel') continue;
        const sx = Math.max(0.4, hb.max.x - hb.min.x);
        const sy = Math.max(0.4, hb.max.y - hb.min.y);
        const sz = Math.max(0.4, hb.max.z - hb.min.z);
        const boxGeo = new THREE.BoxGeometry(sx, sy, sz);
        const fillMesh = new THREE.Mesh(boxGeo, fillMat);
        fillMesh.position.set((hb.min.x + hb.max.x) * 0.5, (hb.min.y + hb.max.y) * 0.5, (hb.min.z + hb.max.z) * 0.5);
        fillMesh.renderOrder = 998;
        const edgeMesh = new THREE.LineSegments(new THREE.EdgesGeometry(boxGeo), edgeMat);
        edgeMesh.position.copy(fillMesh.position);
        edgeMesh.renderOrder = 999;
        rGrp.add(fillMesh, edgeMesh);
      }
      if (!this.spec.turretless) {
        const tb = new THREE.BoxGeometry(2.5, 0.95, 2.9);
        const tFill = new THREE.Mesh(tb, fillMat);
        tFill.position.set(0, 2.05, 0);
        tFill.renderOrder = 998;
        const tEdge = new THREE.LineSegments(new THREE.EdgesGeometry(tb), edgeMat);
        tEdge.position.copy(tFill.position);
        tEdge.renderOrder = 999;
        rGrp.add(tFill, tEdge);
      }
      this._reconGroup = rGrp;
      this.hullGroup.add(rGrp);
    }

    // Active defensive perimeter shield aura (Afghanit for T-14 / Trophy Reflect for SEPv3)
    if (isT14 || isM1A2SepV3) {
      const shieldHex = isT14 ? 0x42f0ff : 0xffcb45;
      this._shieldRingMat = new THREE.MeshBasicMaterial({
        color: shieldHex,
        transparent: true,
        opacity: 0.72,
        depthWrite: false,
      });
      this._shieldDomeMat = new THREE.MeshBasicMaterial({
        color: shieldHex,
        transparent: true,
        opacity: 0.16,
        wireframe: true,
        depthWrite: false,
      });
      this._shieldGroup = new THREE.Group();
      this._shieldGroup.visible = false;
      const ringGeo = new THREE.TorusGeometry(4.6, 0.075, 8, 48);
      ringGeo.rotateX(Math.PI / 2);
      const ringMesh = new THREE.Mesh(ringGeo, this._shieldRingMat);
      ringMesh.position.set(0, 1.18, 0);
      this._shieldGroup.add(ringMesh);
      const upperRingGeo = new THREE.TorusGeometry(3.45, 0.045, 6, 36);
      upperRingGeo.rotateX(Math.PI / 2);
      const upperRingMesh = new THREE.Mesh(upperRingGeo, this._shieldRingMat);
      upperRingMesh.position.set(0, 2.32, 0);
      this._shieldGroup.add(upperRingMesh);
      const domeGeo = new THREE.SphereGeometry(4.62, 18, 8, 0, Math.PI * 2, 0, Math.PI * 0.45);
      const domeMesh = new THREE.Mesh(domeGeo, this._shieldDomeMat);
      domeMesh.position.set(0, 0.45, 0);
      this._shieldGroup.add(domeMesh);
      this.hullGroup.add(this._shieldGroup);
    }

    // Lightweight 3-part low-poly LOD proxy for distant tanks (>= 190m effective distance)
    this._lodBaseHex = isMaus || isMarder
      ? 0x484c52
      : isPtSau
        ? 0x2e3e24
        : isSu14 || isKatyusha
          ? 0x414f2b
          : isKoalitsiya
            ? 0x1f2b18
            : isArcher
              ? 0x2d4129
              : isAbramsModern || isPaladin
                ? 0xc2ae83
                : isT14
                  ? 0x5c6348
                  : isK2
                    ? 0x4c5838
                    : isMerkava4
                      ? 0x8d8a79
                      : isChallenger2
                        ? 0x4a5337
                        : isLeclerc || isGctAuf1
                          ? 0x3c4d2b
                          : isLeopard2A7V
                            ? 0x35452a
                            : isLeopard2A4
                              ? 0x435032
                              : isM60 || isM1A1
                                ? 0x585c3a
                                : 0x46542e;
    this._lodMat = new THREE.MeshLambertMaterial({ color: this._lodBaseHex });
    this._lodMat.color.r *= this.tint[0];
    this._lodMat.color.g *= this.tint[1];
    this._lodMat.color.b *= this.tint[2];
    this._lodProxy = new THREE.Group();
    const hullW = isMaus ? 3.7 : isMarder ? 2.65 : isArcher ? 2.75 : isKatyusha ? 2.35 : 3.35;
    const hullH = isMaus ? 1.7 : isPtSau ? 0.92 : isSu14 ? 0.95 : isMarder ? 0.85 : isArcher ? 1.05 : isKatyusha ? 0.8 : 1.25;
    const hullL = isMaus || isSu14 ? 8.8 : isArcher ? 9.0 : isKatyusha ? 7.6 : isMarder ? 5.3 : isT14 ? 8.1 : 6.9;
    const lodHull = new THREE.Mesh(new THREE.BoxGeometry(hullW, hullH, hullL), this._lodMat);
    lodHull.position.set(0, hullH * 0.5 + 0.38, 0);
    this._lodProxy.add(lodHull);

    if (isPtSau || isSu14 || isMarder) {
      const cw = isSu14 ? 2.9 : isMarder ? 2.2 : 2.75;
      const ch = isSu14 ? 2.0 : isMarder ? 1.2 : 1.05;
      const cl = isSu14 ? 5.2 : isMarder ? 2.4 : 3.85;
      const cy = isSu14 ? 2.28 : isMarder ? 1.8 : 1.72;
      const cz = isSu14 ? -0.52 : isMarder ? -0.05 : 0.18;
      const lodCasemate = new THREE.Mesh(new THREE.BoxGeometry(cw, ch, cl), this._lodMat);
      lodCasemate.position.set(0, cy, cz);
      this._lodProxy.add(lodCasemate);
    } else if (isArcher) {
      const lodCab = new THREE.Mesh(new THREE.BoxGeometry(2.75, 1.1, 2.45), this._lodMat);
      lodCab.position.set(0, 1.78, 3.25);
      this._lodProxy.add(lodCab);
    } else if (isKatyusha) {
      const lodCab = new THREE.Mesh(new THREE.BoxGeometry(2.0, 1.45, 1.4), this._lodMat);
      lodCab.position.set(0, 1.65, 1.05);
      this._lodProxy.add(lodCab);
    }

    const isCasemateLod = isPtSau || isSu14 || isMarder;
    this._lodTurret = new THREE.Group();
    this._lodTurret.position.set(
      0,
      isMaus
        ? 2.23
        : isPtSau
          ? 1.44
          : isSu14
            ? 2.28
            : isMarder
              ? 1.68
              : isArcher
                ? 1.88
                : isKatyusha
                  ? 1.48
                  : isGctAuf1
                    ? 1.56
                    : isPaladin
                      ? 1.6
                      : isK2
                        ? 1.58
                        : isAbramsModern
                          ? 1.71
                          : isT14
                            ? 1.68
                            : 1.66,
      isPtSau
        ? 1.62
        : isSu14
          ? 1.88
          : isMarder
            ? 0.92
            : isArcher
              ? -1.45
              : isKatyusha
                ? -1.65
                : isGctAuf1 || isPaladin
                  ? -0.4
                  : isKoalitsiya
                    ? -0.15
                    : isMerkava4
                      ? -0.45
                      : isT14
                        ? 0.1
                        : 0.05,
    );
    const lodTurBox = new THREE.Mesh(
      new THREE.BoxGeometry(
        isMaus ? 2.8 : isCasemateLod ? 0.95 : isT14 ? 2.05 : isArcher ? 2.65 : isKatyusha ? 2.15 : 2.95,
        isMaus ? 1.1 : isCasemateLod ? 0.65 : isKatyusha ? 0.52 : isGctAuf1 || isKoalitsiya || isArcher || isPaladin ? 1.55 : 0.78,
        isMaus ? 3.8 : isCasemateLod ? 0.75 : isKatyusha ? 4.4 : isGctAuf1 || isKoalitsiya || isArcher || isPaladin ? 4.6 : 3.1,
      ),
      this._lodMat,
    );
    lodTurBox.position.set(
      0,
      isCasemateLod ? 0.04 : isKatyusha ? 1.18 : isGctAuf1 || isKoalitsiya || isArcher || isPaladin ? 0.8 : 0.42,
      isCasemateLod ? 0.15 : isKatyusha ? 0.3 : isGctAuf1 || isKoalitsiya || isArcher || isPaladin ? -0.65 : -0.15,
    );
    this._lodTurret.add(lodTurBox);

    this._lodGun = new THREE.Group();
    this._lodGun.position.set(
      0,
      isCasemateLod ? 0.02 : isKatyusha ? 1.18 : isGctAuf1 || isKoalitsiya || isArcher || isPaladin ? 0.8 : 0.44,
      isCasemateLod ? 0.36 : 1.75,
    );
    const bLen = isKatyusha ? 0.5 : isKoalitsiya || isArcher ? 7.1 : isPtSau || isGctAuf1 || isPaladin ? 6.0 : isSu14 ? 5.4 : isMaus || isT14 ? 5.2 : 4.7;
    const lodBarrelGeo = new THREE.CylinderGeometry(0.11, 0.13, bLen, 6);
    lodBarrelGeo.rotateX(Math.PI / 2);
    const lodBarrel = new THREE.Mesh(lodBarrelGeo, this._lodMat);
    lodBarrel.position.set(0, 0, bLen * 0.5);
    this._lodGun.add(lodBarrel);
    this._lodTurret.add(this._lodGun);

    this._lodProxy.add(this._lodTurret);
    this._lodProxy.visible = false;
    this.root.add(this._lodProxy);
    this._lodTier = 'high';
    this._castShadows = true;
  }

  get lodTier(): TankLodTier {
    return this._lodTier;
  }

  setDetailLevel(tier: TankLodTier, castShadows: boolean): void {
    if (this._lodTier === tier && this._castShadows === castShadows) return;
    this._lodTier = tier;
    if (tier === 'culled') {
      this.root.visible = false;
      return;
    }
    this.root.visible = true;
    const isLow = tier === 'low';
    this.hullGroup.visible = !isLow;
    this._lodProxy.visible = isLow;
    if (!isLow) {
      const showFine = tier === 'high';
      for (let i = 0; i < this._fineDetails.length; i++) {
        this._fineDetails[i].visible = showFine;
      }
      if (this._castShadows !== castShadows) {
        this._castShadows = castShadows;
        for (let i = 0; i < this._shadowMeshes.length; i++) {
          this._shadowMeshes[i].castShadow = castShadows;
        }
      }
    }
    if (isLow) {
      this._lodTurret.rotation.y = this.turretYaw;
      this._lodGun.rotation.x = -this.gunElev;
    }
  }

  private _sampleGround(dt: number, snap: boolean): void {
    const x = this.root.position.x;
    const z = this.root.position.z;
    const isMaus = this.spec.id === 'maus';
    const isT62M = this.spec.id === 't62m';
    const isT72B3 = this.spec.id === 't72b3';
    const isLeopard2A4 = this.spec.id === 'leopard2a4';
    const isM1A1 = this.spec.id === 'm1a1';
    const isZtz96a = this.spec.id === 'ztz96a';
    const isT90M = this.spec.id === 't90m';
    const isMerkava4 = this.spec.id === 'merkava4';
    const isChallenger2 = this.spec.id === 'challenger2';
    const isLeclerc = this.spec.id === 'leclerc';
    const isLeopard2A7V = this.spec.id === 'leopard2a7v';
    const isK2 = this.spec.id === 'k2';
    const isM1A2Sep = this.spec.id === 'm1a2sep' || this.spec.id === 'm1a2sepv3';
    const isT14 = this.spec.id === 't14armata';
    const isPtSau = this.spec.id === 'pt_sau';
    const isSu14 = this.spec.id === 'su14_2';
    const isMarder = this.spec.id === 'marder_ii';
    const isGctAuf1 = this.spec.id === 'gct_auf1';
    const isKoalitsiya = this.spec.id === 'koalitsiya_sv';
    const isArcher = this.spec.id === 'archer';
    const isKatyusha = this.spec.id === 'katyusha';
    const isPaladin = this.spec.id === 'm109a6_paladin';
    const L = isMaus
      ? 4.4
      : isArcher
        ? 4.45
        : isKatyusha
          ? 3.85
          : isSu14
            ? 4.35
            : isT14
              ? 4.02
              : isLeopard2A7V
                ? 3.75
                : isM1A2Sep || isKoalitsiya
                  ? 3.68
                  : isChallenger2
                    ? 3.7
                    : isMerkava4
                      ? 3.62
                      : isK2 || isPtSau || isLeopard2A4 || isGctAuf1 || isPaladin
                        ? 3.55
                        : isMarder
                          ? 2.65
                          : isLeclerc || isT62M || isZtz96a
                            ? 3.5
                            : isT72B3
                              ? 3.4
                              : isM1A1
                                ? 3.6
                                : isT90M
                                  ? 3.45
                                  : 3.2;
    const W = isMaus ? 1.95 : isM1A2Sep ? 1.85 : isMarder ? 1.45 : isArcher ? 1.62 : isKatyusha ? 1.25 : 1.8;
    const pose = computeHullGroundPose(x, z, this.heading, L, W, this.world.heightAt);
    this.slope = pose.slope;
    this._crestFlex = pose.crestFlex;
    if (snap) {
      this._pitchUp = pose.pitchUp;
      this._rollLeftUp = pose.rollLeftUp;
      this.root.position.y = pose.targetY;
    } else {
      const k = Math.min(1, dt * 8);
      this._pitchUp += (pose.pitchUp - this._pitchUp) * k;
      this._rollLeftUp += (pose.rollLeftUp - this._rollLeftUp) * k;
      this.root.position.y += (pose.targetY - this.root.position.y) * Math.min(1, dt * 14);
    }
  }

  /** Snap height and hull tilt to the terrain (for tanks posed from network data). */
  alignToGround(): void {
    this._sampleGround(0, true);
    this._applyPose();
  }

  private _applyPose(): void {
    const baseTurretY =
      this.spec.id === 'maus'
        ? 2.23
        : this.spec.id === 'pt_sau'
          ? 1.44
          : this.spec.id === 'su14_2'
            ? 2.28
            : this.spec.id === 'marder_ii'
              ? 1.68
              : this.spec.id === 'gct_auf1'
                ? 1.56
                : this.spec.id === 'koalitsiya_sv'
                  ? 1.66
                  : this.spec.id === 'archer'
                    ? 1.88
                    : this.spec.id === 'katyusha'
                      ? 1.48
                      : this.spec.id === 'm109a6_paladin'
                        ? 1.6
                        : this.spec.id === 'm60a3'
                          ? 1.91
                          : this.spec.id === 'leopard2a4' ||
                              this.spec.id === 't72b3' ||
                              this.spec.id === 't62m' ||
                              this.spec.id === 'leopard2a7v'
                            ? 1.67
                            : this.spec.id === 'm1a1' || this.spec.id === 'm1a2sep' || this.spec.id === 'm1a2sepv3'
                              ? 1.71
                              : this.spec.id === 't14armata' || this.spec.id === 'merkava4'
                                ? 1.68
                                : this.spec.id === 'ztz96a'
                                  ? 1.6
                                  : this.spec.id === 't90m'
                                    ? 1.66
                                    : this.spec.id === 'challenger2'
                                      ? 1.69
                                      : this.spec.id === 'leclerc'
                                        ? 1.55
                                        : this.spec.id === 'k2'
                                          ? 1.58
                                          : 1.69;
    this.root.rotation.set(-this._pitchUp, this.heading, this._rollLeftUp);
    this.hullGroup.rotation.x = this._springX;
    this.turretGroup.rotation.y = this.turretYaw;
    this.turretGroup.position.y = baseTurretY + this._turretLift;
    this.turretGroup.rotation.z = this._wreckTilt;
    this.gunPivot.rotation.x = -this.gunElev - (this.stats.stabilized ? this._springX : 0);
    this.barrelGroup.position.z = this.spec.id === 'katyusha' ? 0 : -0.55 * this.recoil * this.recoil;
    if (this._lodProxy && this._lodProxy.visible) {
      this._lodTurret.rotation.y = this.turretYaw;
      this._lodTurret.position.y = baseTurretY + this._turretLift;
      this._lodTurret.rotation.z = this._wreckTilt;
      this._lodGun.rotation.x = -this.gunElev;
    }
  }

  update(dt: number, input: TankInput | null, fx: Particles | null): void {
    const st = this.stats;
    let ctrl: TankInput = input || { throttle: 0, steer: 0, brake: true };
    if (!this.alive) {
      ctrl = { throttle: 0, steer: 0, brake: true };
      this._wreckFx(dt, fx);
    }
    if (this.immobT > 0) {
      this.immobT = Math.max(0, this.immobT - dt);
      ctrl = { throttle: 0, steer: 0, brake: true };
    }
    if (this.gunDownT > 0) this.gunDownT = Math.max(0, this.gunDownT - dt);
    if (this.shootAndScootT > 0) this.shootAndScootT = Math.max(0, this.shootAndScootT - dt);
    if (this.recentShotT > 0) this.recentShotT = Math.max(0, this.recentShotT - dt);

    const overdrive = this.alive ? getOverdriveMultipliers(this.abilityState, st.ability) : { speedMult: 1, accelMult: 1, active: false };
    const scootActive = this.alive && this.shootAndScootT > 0 && st.shootAndScoot;
    const scootSpeedMult = scootActive ? st.shootAndScoot!.speedMult : 1;
    const scootTurnMult = scootActive ? st.shootAndScoot!.turnMult : 1;
    const effectiveMaxSpeed = st.maxSpeed * overdrive.speedMult * scootSpeedMult;

    const v = this.speed;
    const thr = ctrl.throttle;
    let a = 0;
    let fric = false;

    // Scale engine thrust proportionally for higher-top-speed & quick-start tanks
    const speedScale = Math.max(1, st.maxSpeed / (50 / 3.6));
    const accelBoost = (st.accelBoost ?? 1) * overdrive.accelMult * scootSpeedMult;
    const pivotBoost = (st.pivotBoost ?? 1) * scootTurnMult;
    if (thr > 0) {
      if (v < -0.5) {
        a = 10 * accelBoost;
        fric = true;
      } else {
        a = 4.6 * speedScale * speedScale * accelBoost * Math.max(0, 1 - Math.pow(Math.max(v, 0) / (effectiveMaxSpeed * 1.07), 2));
      }
    } else if (thr < 0) {
      if (v > 0.5) {
        a = -10 * accelBoost;
        fric = true;
      } else {
        a = -2.8 * accelBoost * Math.max(0, 1 - Math.pow(Math.max(-v, 0) / (st.maxReverse * 1.05), 2));
      }
    } else {
      a = -Math.sign(v) * 1.8;
      fric = true;
    }
    if (ctrl.brake) {
      a = -Math.sign(v) * 14;
      fric = true;
    }
    a -= 0.0028 * v * Math.abs(v);
    const gSlope = (9.81 * this.slope) / Math.sqrt(1 + this.slope * this.slope) * 0.75;
    if (!(st.adaptiveSuspension && gSlope > 0)) {
      a -= gSlope;
    }

    let nv = v + a * dt;
    if (fric && Math.sign(nv) !== Math.sign(v) && (ctrl.brake || Math.abs(this.slope) < 0.2)) nv = 0;
    nv = clamp(nv, -st.maxReverse, effectiveMaxSpeed);
    this.accel = (nv - v) / Math.max(dt, 1e-4);
    this.speed = nv;

    const sAbs = Math.abs(this.speed);
    const speedNorm = Math.min(1, sAbs / Math.max(1, effectiveMaxSpeed));
    const maxRate = (38 * pivotBoost - (38 * pivotBoost - 22) * speedNorm) * DEG;
    const dirSign = sAbs < 1 ? 1 : Math.sign(this.speed);
    const target = ctrl.steer * maxRate * dirSign * (ctrl.brake ? 0.5 : 1);
    this.yawRate += (target - this.yawRate) * Math.min(1, dt * 3.8 * pivotBoost);
    this.heading += this.yawRate * dt;
    this.speed *= 1 - Math.min(0.35, Math.abs(ctrl.steer) * 0.12) * dt;

    const fx_ = Math.sin(this.heading);
    const fz_ = Math.cos(this.heading);
    const p = this.root.position;
    p.x += fx_ * this.speed * dt;
    p.z += fz_ * this.speed * dt;
    const lim = this.world.limit;
    if (Math.abs(p.x) > lim) {
      p.x = clamp(p.x, -lim, lim);
      this.speed *= 0.5;
    }
    if (Math.abs(p.z) > lim) {
      p.z = clamp(p.z, -lim, lim);
      this.speed *= 0.5;
    }

    const isMaus = this.spec.id === 'maus';
    const R = isMaus ? 4.1 : 3.3;
    const Rrock = isMaus ? 3.8 : 2.9;
    const near = this.world.nearby ? this.world.nearby(p.x, p.z, R + 2) : this.world.obstacles;
    for (const o of near) {
      if (o.max.y < p.y + 0.4 || o.min.y > p.y + 3.3) continue;
      if (o.kind === 'rock') {
        const rockX = o.rockX ?? (o.min.x + o.max.x) * 0.5;
        const rockZ = o.rockZ ?? (o.min.z + o.max.z) * 0.5;
        const rockRadius = o.rockRadius ?? Math.max(0.85, (o.max.x - o.min.x) * 0.5);
        const prevSpeed = this.speed;
        const res = resolveRockCircleCollision({
          tankX: p.x,
          tankZ: p.z,
          tankRadius: Rrock,
          tankVx: fx_ * this.speed,
          tankVz: fz_ * this.speed,
          tankSpeed: this.speed,
          rockX,
          rockZ,
          rockRadius,
        });
        if (res.collided) {
          p.x = res.x;
          p.z = res.z;
          this.speed = res.newSpeed;
          if (res.closingSpeed >= ROCK_MIN_IMPACT_SPEED) {
            this._springV -= Math.sign(prevSpeed || 1) * 0.42;
            if (!this._pendingRockImpact || res.closingSpeed > this._pendingRockImpact.closingSpeed) {
              this._pendingRockImpact = {
                x: res.contactX,
                y: p.y + 0.9,
                z: res.contactZ,
                closingSpeed: res.closingSpeed,
              };
            }
          }
        }
        continue;
      }
      if (p.x < o.min.x - R || p.x > o.max.x + R || p.z < o.min.z - R || p.z > o.max.z + R) continue;
      const cx = clamp(p.x, o.min.x, o.max.x);
      const cz = clamp(p.z, o.min.z, o.max.z);
      const dx = p.x - cx;
      const dz = p.z - cz;
      const d2 = dx * dx + dz * dz;
      if (d2 < R * R) {
        if (d2 > 1e-6) {
          const d = Math.sqrt(d2);
          const push = R - d;
          p.x += (dx / d) * push;
          p.z += (dz / d) * push;
        } else {
          const l = p.x - o.min.x;
          const r = o.max.x - p.x;
          const b = p.z - o.min.z;
          const t = o.max.z - p.z;
          const m = Math.min(l, r, b, t);
          if (m === l) p.x = o.min.x - R;
          else if (m === r) p.x = o.max.x + R;
          else if (m === b) p.z = o.min.z - R;
          else p.z = o.max.z + R;
        }
        this.speed *= Math.max(0, 1 - 4 * dt);
      }
    }

    if (this.alive && this.world.knockTreesAt) {
      const treeR = isMaus ? 3.2 : 2.35;
      const knocked = this.world.knockTreesAt(p.x, p.z, treeR, fx_ * this.speed, fz_ * this.speed, this.speed);
      for (let i = 0; i < knocked.length; i++) {
        this._pendingTreeHits.push(knocked[i]);
      }
    }

    this._sampleGround(dt, false);

    const sTarget = -clamp(this.accel, -9, 9) * 0.004;
    const acc = -70 * (this._springX - sTarget) - 9 * this._springV;
    this._springV += acc * dt;
    this._springX += this._springV * dt;

    if (this.reloadTimer > 0) this.reloadTimer = Math.max(0, this.reloadTimer - dt);
    if (this.alive) {
      stepMgState(this.mgState, st.mg, dt);
      if (this.apsState) stepApsState(this.apsState, dt);
      if (this.abilityState) stepAbilityState(this.abilityState, dt);
      if (this.secondaryAbilityState) stepAbilityState(this.secondaryAbilityState, dt);
    }
    this.recoil = Math.max(0, this.recoil - dt * 2.2);

    const hw = isMaus ? 1.9 : 1.75;
    const vl = this.speed - this.yawRate * hw;
    const vr = this.speed + this.yawRate * hw;
    this._trackPhase += (Math.abs(this.speed) + Math.abs(this.yawRate) * hw) * dt * 1.35;
    if (this._steerableWheels.length > 0) {
      const targetSteerAngle = clamp(ctrl.steer * 0.42, -0.42, 0.42);
      this._steerVisual += (targetSteerAngle - this._steerVisual) * Math.min(1, dt * 8);
      for (let wi = 0; wi < this._steerableWheels.length; wi++) {
        this._steerableWheels[wi].rotation.y = this._steerVisual;
      }
    }
    if (this.root.visible && this._lodTier !== 'low') {
      for (const t of this.tracks) {
        const vt = t.sign > 0 ? vl : vr;
        t.tex.offset.x += (vt * dt * t.tex.repeat.x) / t.perimeter;
      }
      if (this._lodTier === 'high') {
        for (const w of this.wheels) {
          w.mesh.rotation.x += ((w.side > 0 ? vl : vr) * dt) / w.radius;
        }
        if (this.tracks.length > 0) {
          updateTrackSuspensionAndFlex(this.tracks, this.wheels, {
            phase: this._trackPhase,
            speed: this.speed,
            accel: this.accel,
            yawRate: this.yawRate,
            crestFlex: this._crestFlex,
            alive: this.alive,
          });
        }
      }
    }

    if (fx && this.root.visible && this._lodTier !== 'low') {
      const dustRate = overdrive.active ? 26 : 16;
      this._dust += Math.min(1.4, (sAbs + Math.abs(this.yawRate) * 8) / 10) * dustRate * dt;
      while (this._dust >= 1) {
        this._dust -= 1;
        const back = this.speed >= 0 ? -3.0 : 3.0;
        const side = Math.random() < 0.5 ? 1.75 : -1.75;
        const cs = Math.cos(this.heading);
        const sn = Math.sin(this.heading);
        fx.emit({
          x: p.x + fx_ * back + cs * side,
          y: p.y + 0.3,
          z: p.z + fz_ * back - sn * side,
          vx: (Math.random() - 0.5) * 1.5,
          vy: 0.6 + Math.random() * 1.2,
          vz: (Math.random() - 0.5) * 1.5,
          life: 1.1 + Math.random() * 0.8,
          s0: overdrive.active ? 1.15 : 0.8,
          s1: overdrive.active ? 4.2 : 3.2,
          r: 0.5,
          g: 0.45,
          b: 0.34,
          a: overdrive.active ? 0.42 : 0.32,
          drag: 1.0,
          grav: 0.3,
        });
      }
    }

    this._stepGalixAndShieldVisuals(dt, fx, overdrive.active);

    this._applyPose();
  }

  triggerGalixPodAnim(): void {
    this._galixAnimT = 0.72;
    this._springV += 0.92;
  }

  /** Step non-driving systems (APS, abilities, reload, shields, wreck FX) for network-driven remote tanks. */
  stepRemoteSystems(dt: number, fx: Particles | null): void {
    if (dt <= 0) return;
    const st = this.stats;
    if (!this.alive) {
      this._wreckFx(dt, fx);
    }
    if (this.immobT > 0) this.immobT = Math.max(0, this.immobT - dt);
    if (this.gunDownT > 0) this.gunDownT = Math.max(0, this.gunDownT - dt);
    if (this.shootAndScootT > 0) this.shootAndScootT = Math.max(0, this.shootAndScootT - dt);
    if (this.recentShotT > 0) this.recentShotT = Math.max(0, this.recentShotT - dt);
    if (this.reloadTimer > 0) this.reloadTimer = Math.max(0, this.reloadTimer - dt);
    if (this.alive) {
      stepMgState(this.mgState, st.mg, dt);
      if (this.apsState) stepApsState(this.apsState, dt);
      if (this.abilityState) stepAbilityState(this.abilityState, dt);
      if (this.secondaryAbilityState) stepAbilityState(this.secondaryAbilityState, dt);
    }
    this.recoil = Math.max(0, this.recoil - dt * 2.2);
    const overdrive = this.alive ? getOverdriveMultipliers(this.abilityState, st.ability) : { speedMult: 1, accelMult: 1, active: false };
    this._stepGalixAndShieldVisuals(dt, fx, overdrive.active);
    this._applyPose();
  }

  private _stepGalixAndShieldVisuals(dt: number, fx: Particles | null, overdriveActive: boolean): void {
    const st = this.stats;
    const p = this.root.position;
    const fx_ = Math.sin(this.heading);
    const fz_ = Math.cos(this.heading);

    if (this._galixAnimT > 0 && dt > 0) {
      this._galixAnimT = Math.max(0, this._galixAnimT - dt);
      const phase = this._galixAnimT / 0.72;
      const recoilWave = Math.sin(phase * Math.PI) * phase;
      for (let i = 0; i < this._galixPods.length; i++) {
        const gp = this._galixPods[i];
        gp.mesh.position.set(
          gp.baseX - gp.sx * 0.08 * recoilWave,
          gp.baseY - 0.05 * recoilWave,
          gp.baseZ - 0.09 * recoilWave,
        );
      }
      if (this._galixAnimT === 0) {
        for (let i = 0; i < this._galixPods.length; i++) {
          const gp = this._galixPods[i];
          gp.mesh.position.set(gp.baseX, gp.baseY, gp.baseZ);
        }
      }
    }

    if (fx && overdriveActive && this.alive && this.root.visible && this._lodTier !== 'low' && dt > 0) {
      this._overdriveEmitAcc += dt;
      while (this._overdriveEmitAcc >= 0.045) {
        this._overdriveEmitAcc -= 0.045;
        const cs = Math.cos(this.heading);
        const sn = Math.sin(this.heading);
        for (const sx of [-0.72, 0.72]) {
          const ex = p.x + fx_ * -3.55 + cs * sx;
          const ey = p.y + 1.28;
          const ez = p.z + fz_ * -3.55 - sn * sx;
          fx.emit({
            additive: true,
            x: ex,
            y: ey,
            z: ez,
            vx: -fx_ * 8.5 + (Math.random() - 0.5) * 1.4,
            vy: 0.4 + Math.random() * 1.1,
            vz: -fz_ * 8.5 + (Math.random() - 0.5) * 1.4,
            life: 0.22 + Math.random() * 0.12,
            s0: 0.65,
            s1: 0.15,
            r: 0.45,
            g: 0.85,
            b: 1.0,
            a: 0.9,
          });
          fx.emit({
            x: ex - fx_ * 0.2,
            y: ey + 0.05,
            z: ez - fz_ * 0.2,
            vx: -fx_ * 5.2 + (Math.random() - 0.5) * 1.6,
            vy: 0.8 + Math.random() * 1.2,
            vz: -fz_ * 5.2 + (Math.random() - 0.5) * 1.6,
            life: 0.55 + Math.random() * 0.25,
            s0: 0.9,
            s1: 2.8,
            r: 0.78,
            g: 0.84,
            b: 0.9,
            a: 0.44,
            drag: 1.5,
          });
        }
      }
    } else if (!overdriveActive || !this.alive) {
      this._overdriveEmitAcc = 0;
    }

    if (this._shieldGroup) {
      const shieldActive =
        this.alive &&
        (isAfghanitActive(this.abilityState, st.ability) || isTrophyReflectActive(this.abilityState, st.ability));
      this._shieldGroup.visible = shieldActive;
      if (shieldActive) {
        this._shieldAnimT += dt;
        this._shieldGroup.rotation.y += dt * 1.65;
        const pulse = 0.55 + 0.35 * Math.sin(this._shieldAnimT * 8.5);
        if (this._shieldRingMat) this._shieldRingMat.opacity = pulse;
        if (this._shieldDomeMat) this._shieldDomeMat.opacity = 0.08 + pulse * 0.14;
      }
    }
  }

  applyRemoteState(
    pose: {
      x: number;
      z: number;
      heading: number;
      speed: number;
      turretYaw: number;
      gunElev: number;
      mgYaw?: number;
      mgElev?: number;
      alive: boolean;
      hp: number;
      shieldActive?: boolean;
      tankId?: string;
    },
    dt: number,
    fx: Particles | null,
  ): void {
    if (pose.tankId && pose.tankId !== this.spec.id) {
      this.reset(pose.x, pose.z, pose.heading, pose.tankId);
    }
    if (!pose.alive && this.alive) {
      this.destroy(false);
    } else if (pose.alive && !this.alive) {
      this.reset(pose.x, pose.z, pose.heading, pose.tankId);
    }

    this.hp = Math.max(0, Math.min(this.maxHp, pose.hp));
    const p = this.root.position;
    const dx = pose.x - p.x;
    const dz = pose.z - p.z;
    const distSq = dx * dx + dz * dz;
    const alpha = distSq > 625 ? 1 : Math.min(1, dt * 14);

    p.x += dx * alpha;
    p.z += dz * alpha;
    const wrapDiff = (target: number, current: number) => {
      let d = (target - current) % (Math.PI * 2);
      if (d > Math.PI) d -= Math.PI * 2;
      if (d < -Math.PI) d += Math.PI * 2;
      return d;
    };
    this.heading += wrapDiff(pose.heading, this.heading) * alpha;
    this.turretYaw += wrapDiff(pose.turretYaw, this.turretYaw) * alpha;
    this.gunElev += (pose.gunElev - this.gunElev) * alpha;
    if (typeof pose.mgYaw === 'number') {
      this.mgYaw += wrapDiff(pose.mgYaw, this.mgYaw) * alpha;
    } else {
      this.mgYaw = this.turretYaw;
    }
    if (typeof pose.mgElev === 'number') {
      this.mgElev += (pose.mgElev - this.mgElev) * alpha;
    } else {
      this.mgElev = this.gunElev;
    }
    this.speed = pose.speed;

    if (!this.alive) {
      this._wreckFx(dt, fx);
    }
    this._sampleGround(dt, alpha >= 1);
    this.recoil = Math.max(0, this.recoil - dt * 2.2);

    const hw = this.spec.id === 'maus' ? 1.9 : 1.75;
    this._trackPhase += Math.abs(this.speed) * dt * 1.35;
    if (this.root.visible && this._lodTier !== 'low') {
      for (const t of this.tracks) {
        t.tex.offset.x += (this.speed * dt * t.tex.repeat.x) / t.perimeter;
      }
      if (this._lodTier === 'high') {
        for (const w of this.wheels) {
          w.mesh.rotation.x += (this.speed * dt) / w.radius;
        }
        if (this.tracks.length > 0) {
          updateTrackSuspensionAndFlex(this.tracks, this.wheels, {
            phase: this._trackPhase,
            speed: this.speed,
            accel: 0,
            yawRate: 0,
            crestFlex: this._crestFlex,
            alive: this.alive,
          });
        }
      }
    }
    if (this.alive && fx && this.root.visible && this._lodTier !== 'low' && Math.abs(this.speed) > 1.2) {
      this._dust += Math.min(1.4, Math.abs(this.speed) / 10) * 14 * dt;
      const fx_ = Math.sin(this.heading);
      const fz_ = Math.cos(this.heading);
      const cs = Math.cos(this.heading);
      const sn = Math.sin(this.heading);
      while (this._dust >= 1) {
        this._dust -= 1;
        const back = this.speed >= 0 ? -3.0 : 3.0;
        const side = Math.random() < 0.5 ? 1.75 : -1.75;
        fx.emit({
          x: p.x + fx_ * back + cs * side,
          y: p.y + 0.3,
          z: p.z + fz_ * back - sn * side,
          vx: (Math.random() - 0.5) * 1.5,
          vy: 0.6 + Math.random() * 1.2,
          vz: (Math.random() - 0.5) * 1.5,
          life: 1.0 + Math.random() * 0.6,
          s0: 0.8,
          s1: 3.0,
          r: 0.5,
          g: 0.45,
          b: 0.34,
          a: 0.3,
          drag: 1.0,
          grav: 0.3,
        });
      }
    }
    if (this._shieldGroup) {
      const shieldActive = Boolean(this.alive && (pose.shieldActive ?? false));
      this._shieldGroup.visible = shieldActive;
      if (shieldActive) {
        this._shieldAnimT += dt;
        this._shieldGroup.rotation.y += dt * 1.65;
        const pulse = 0.55 + 0.35 * Math.sin(this._shieldAnimT * 8.5);
        if (this._shieldRingMat) this._shieldRingMat.opacity = pulse;
        if (this._shieldDomeMat) this._shieldDomeMat.opacity = 0.08 + pulse * 0.14;
      }
    }
    this._applyPose();
  }

  updateTurret(dt: number, aimYaw: number, aimElev: number): void {
    if (!this.alive) return;
    const st = this.stats;
    const casemateLim = st.casemateTraverseRad;
    const next = stepTurretAngles({
      alive: this.alive,
      turretYaw: this.turretYaw,
      gunElev: this.gunElev,
      heading: this.heading,
      pitchUp: this._pitchUp,
      rollLeftUp: this._rollLeftUp,
      aimYaw,
      aimElev,
      traverseRate: st.traverseRate,
      elevMin: st.elevMin,
      elevMax: st.elevMax,
      elevRate: st.elevRate,
      dt,
      yawMin: typeof casemateLim === 'number' ? -casemateLim : undefined,
      yawMax: typeof casemateLim === 'number' ? casemateLim : undefined,
    });
    this.turretYaw = next.turretYaw;
    this.gunElev = next.gunElev;
    if (!this._mgIndependent) {
      this.mgYaw = this.turretYaw;
      this.mgElev = this.gunElev;
    }
    this._applyPose();
  }

  updateMgAim(aimYaw: number, aimElev: number): void {
    if (!this.alive) return;
    this._mgIndependent = true;
    const next = resolveMgAim({
      alive: this.alive,
      heading: this.heading,
      pitchUp: this._pitchUp,
      rollLeftUp: this._rollLeftUp,
      aimYaw,
      aimElev,
      prevYaw: this.mgYaw,
      prevElev: this.mgElev,
    });
    this.mgYaw = next.mgYaw;
    this.mgElev = next.mgElev;
  }

  immobilize(sec: number): void {
    this.immobT = Math.max(this.immobT, sec);
  }
  disableGun(sec: number): void {
    this.gunDownT = Math.max(this.gunDownT, sec);
  }

  destroy(crit: boolean): void {
    if (!this.alive) return;
    this.alive = false;
    this.hp = 0;
    this._burn = 26;
    this.setThermalHighlight(false, false);
    this.setReconHighlight(false, false);
    this.hullMat.color.setRGB(0.12, 0.11, 0.1);
    if (this._lodMat) this._lodMat.color.setRGB(0.12, 0.11, 0.1);
    if (!this.spec.turretless) {
      this._turretVel = crit ? 15.5 : 4;
      this._wreckTilt = crit ? 0.42 : 0.08;
    } else {
      this._turretVel = 0;
      this._wreckTilt = 0;
    }
  }

  private _syncEmissiveOverlay(): void {
    if (this._reconActive) {
      this.hullMat.emissive.setHex(0xff2b20);
      this.hullMat.emissiveIntensity = 1.15;
      if (this._lodMat) {
        this._lodMat.emissive.setHex(0xff2b20);
        this._lodMat.emissiveIntensity = 1.25;
      }
      if (this._reconGroup) this._reconGroup.visible = true;
      if (this._thermalFuelGroup) this._thermalFuelGroup.visible = false;
      return;
    }
    if (this._reconGroup) this._reconGroup.visible = false;
    if (this._thermalActive) {
      this.hullMat.emissive.setHex(0xff8a2a);
      this.hullMat.emissiveIntensity = 1.2;
      if (this._lodMat) {
        this._lodMat.emissive.setHex(0xff8a2a);
        this._lodMat.emissiveIntensity = 1.25;
      }
      if (this._thermalFuelGroup) this._thermalFuelGroup.visible = true;
      return;
    }
    this.hullMat.emissive.setHex(0);
    this.hullMat.emissiveIntensity = 0;
    if (this._lodMat) {
      this._lodMat.emissive.setHex(0);
      this._lodMat.emissiveIntensity = 0;
    }
    if (this._thermalFuelGroup) this._thermalFuelGroup.visible = false;
  }

  setThermalHighlight(active: boolean, isEnemy: boolean): void {
    const show = Boolean(active && isEnemy && this.alive);
    if (this._thermalActive === show) return;
    this._thermalActive = show;
    this._syncEmissiveOverlay();
  }

  setReconHighlight(active: boolean, isEnemy: boolean): void {
    const show = Boolean(active && isEnemy && this.alive);
    if (this._reconActive === show) return;
    this._reconActive = show;
    this._syncEmissiveOverlay();
  }

  get katyushaRocketsRemaining(): number {
    return this._katyushaRocketsRemaining;
  }

  setKatyushaRocketsRemaining(count: number): void {
    const clamped = Math.max(0, Math.min(10, Math.floor(count)));
    this._katyushaRocketsRemaining = clamped;
    for (let i = 0; i < this._katyushaRockets.length; i++) {
      this._katyushaRockets[i].visible = i < clamped;
    }
  }

  syncAfterCollision(): void {
    const lim = this.world.limit;
    this.root.position.x = clamp(this.root.position.x, -lim, lim);
    this.root.position.z = clamp(this.root.position.z, -lim, lim);
    this._sampleGround(0, true);
    this._applyPose();
    this.root.updateMatrixWorld(true);
  }

  reset(x: number, z: number, heading: number, specId?: string): void {
    const prevId = this.spec.id;
    if (specId) {
      this.spec = getTankSpec(specId);
      this.stats = this.spec;
      this.maxHp = this.spec.maxHp;
    }
    this._katyushaRocketsRemaining = this.spec.salvoCount ?? 10;
    if (this.spec.id !== prevId) {
      this._disposeHull();
      this._build();
    } else {
      this.setKatyushaRocketsRemaining(this._katyushaRocketsRemaining);
    }
    this.damagers.clear();
    this.alive = true;
    this.hp = this.maxHp;
    this._burn = 0;
    this.immobT = 0;
    this.gunDownT = 0;
    this._turretLift = 0;
    this._turretVel = 0;
    this._wreckTilt = 0;
    this._galixAnimT = 0;
    this._overdriveEmitAcc = 0;
    this._shieldAnimT = 0;
    if (this._shieldGroup) this._shieldGroup.visible = false;
    this.setThermalHighlight(false, false);
    this.setReconHighlight(false, false);
    this.hullMat.color.setRGB(this.tint[0], this.tint[1], this.tint[2]);
    if (this._lodMat) {
      this._lodMat.color.setHex(this._lodBaseHex);
      this._lodMat.color.r *= this.tint[0];
      this._lodMat.color.g *= this.tint[1];
      this._lodMat.color.b *= this.tint[2];
    }
    this.heading = heading;
    this.speed = 0;
    this.yawRate = 0;
    this.turretYaw = 0;
    this.gunElev = 0;
    this.mgYaw = 0;
    this.mgElev = 0;
    this._mgIndependent = false;
    this.reloadTimer = 0;
    this._lastReloadDuration = this.stats.reload;
    this.recoil = 0;
    this.shootAndScootT = 0;
    this.recentShotT = 0;
    this._steerVisual = 0;
    this.mgState = createMgState(this.stats.mg);
    this.apsState = this.stats.aps ? createApsState() : null;
    if (this.stats.ability) {
      this.abilityState = this.abilityState ?? createAbilityState();
      resetAbilityState(this.abilityState);
    } else {
      this.abilityState = null;
    }
    if (this.stats.secondaryAbility) {
      this.secondaryAbilityState = this.secondaryAbilityState ?? createAbilityState();
      resetAbilityState(this.secondaryAbilityState);
    } else {
      this.secondaryAbilityState = null;
    }
    this._pendingRockImpact = null;
    this._pendingTreeHits.length = 0;
    this._springX = 0;
    this._springV = 0;
    this._trackPhase = 0;
    this._crestFlex = 0;
    this.root.position.set(x, 0, z);
    this._sampleGround(0, true);
    if (this.tracks.length > 0) {
      updateTrackSuspensionAndFlex(this.tracks, this.wheels, {
        phase: 0,
        speed: 0,
        accel: 0,
        yawRate: 0,
        crestFlex: this._crestFlex,
        alive: true,
      });
    }
    this._applyPose();
    this.root.updateMatrixWorld(true);
  }

  private _wreckFx(dt: number, fx: Particles | null): void {
    if (this._turretVel !== 0 || this._turretLift > 0) {
      this._turretLift += this._turretVel * dt;
      this._turretVel -= 22 * dt;
      if (this._turretLift <= 0) {
        this._turretLift = 0;
        this._turretVel = 0;
      }
    }
    if (!fx || !this.root.visible) return;
    this._burn = Math.max(0, this._burn - dt);
    this._smokeAcc += dt * (this._burn > 0 ? 22 : 6);
    const p = this.root.position;
    while (this._smokeAcc >= 1) {
      this._smokeAcc -= 1;
      const ox = (Math.random() - 0.5) * 1.6;
      const oz = (Math.random() - 0.5) * 2.4 - 1;
      const cs = Math.cos(this.heading);
      const sn = Math.sin(this.heading);
      const x = p.x + cs * ox + sn * oz;
      const z = p.z - sn * ox + cs * oz;
      const y = p.y + 2.2 + this._turretLift;
      fx.emit({
        x,
        y,
        z,
        vx: (Math.random() - 0.5) * 1.2,
        vy: 3 + Math.random() * 3,
        vz: (Math.random() - 0.5) * 1.2,
        life: 2.5 + Math.random() * 2,
        s0: 1.4,
        s1: 6 + Math.random() * 3,
        r: 0.1,
        g: 0.1,
        b: 0.1,
        a: 0.6,
        drag: 0.4,
        grav: 0.8,
      });
      if (this._burn > 0 && Math.random() < 0.7) {
        fx.emit({
          additive: true,
          x,
          y: y - 0.3,
          z,
          vx: Math.random() - 0.5,
          vy: 2 + Math.random() * 2,
          vz: Math.random() - 0.5,
          life: 0.5 + Math.random() * 0.3,
          s0: 1.8,
          s1: 0.5,
          r: 1,
          g: 0.45,
          b: 0.1,
          a: 0.9,
          drag: 1,
        });
      }
    }
  }

  get ready(): boolean {
    return this.reloadTimer <= 0;
  }
  get reloadFraction(): number {
    return 1 - this.reloadTimer / Math.max(0.1, this._lastReloadDuration || this.stats.reload);
  }
  startReload(duration = this.stats.reload): void {
    const dur = Math.max(0.1, duration);
    this.reloadTimer = dur;
    this._lastReloadDuration = dur;
  }

  getGalixPodWorldOrigins(): THREE.Vector3[] {
    this.root.updateMatrixWorld(true);
    if (this._galixPods.length > 0) {
      return this._galixPods.map((gp) => gp.mesh.getWorldPosition(new THREE.Vector3()));
    }
    const base = new THREE.Vector3(this.root.position.x, this.root.position.y + 2.2, this.root.position.z);
    return [base];
  }

  activateAbility(): AbilityActivationResult {
    if (!this.alive || !this.abilityState || !this.stats.ability) {
      return { activated: false, type: this.stats.ability?.type ?? null, spawnSmoke: false, primed: false };
    }
    const res = activateAbility(this.abilityState, this.stats.ability);
    if (res.activated && res.spawnSmoke) {
      this._galixAnimT = 0.72;
      this._springV += 0.92;
    }
    return res;
  }

  activateSecondaryAbility(): AbilityActivationResult {
    if (!this.alive || !this.secondaryAbilityState || !this.stats.secondaryAbility) {
      return { activated: false, type: this.stats.secondaryAbility?.type ?? null, spawnSmoke: false, primed: false };
    }
    return activateAbility(this.secondaryAbilityState, this.stats.secondaryAbility);
  }

  consumeKstam(): ConsumedKstamLaunch {
    if (!this.alive) return { launched: false, damage: 0, splashRadius: 0 };
    return consumeKstamLaunch(this.abilityState, this.stats.ability);
  }

  fire() {
    if (!this.alive || this.gunDownT > 0 || this.reloadTimer > 0) return null;
    const barrage = getBarrageMultipliers(this.secondaryAbilityState, this.stats.secondaryAbility);
    const reloadDur = this.stats.reload * barrage.reloadMult;
    this.recoil = 1;
    this._springV -= 0.35;
    this.recentShotT = 4.5;
    if (this.stats.shootAndScoot) {
      this.shootAndScootT = this.stats.shootAndScoot.duration;
    }
    const pos = new THREE.Vector3();
    const dir = new THREE.Vector3();
    this.muzzleWorld(pos);
    this.gunDirection(dir);
    const primed = consumePrimedShot(this.abilityState, this.stats.ability, this.stats.muzzleVelocity);
    if (primed.active) {
      if (primed.shellType === 'COALITION_BARRAGE' || primed.shellType === 'ARCHER_MRSI') {
        const bCount = primed.burstCount ?? 3;
        const bInterval = primed.burstInterval ?? 0.8;
        const totalWait = reloadDur + Math.max(0, bCount - 1) * bInterval;
        this.reloadTimer = totalWait;
        this._lastReloadDuration = totalWait;
        return {
          pos,
          dir,
          speed: primed.muzzleVelocity,
          caliber: this.stats.caliber,
          penetrationMm: Math.round(this.stats.penetrationMm * barrage.penMult),
          maxRange: this.stats.maxRange,
          type: primed.shellType,
          gunDamage: primed.damage,
          isHe: true,
          splashDamage: primed.splashDamage ?? 30,
          splashRadius: primed.splashRadius ?? 5,
          burstCount: bCount,
          burstInterval: bInterval,
        };
      }
      if (primed.shellType === 'PALADIN_EXCALIBUR') {
        this.reloadTimer = reloadDur;
        this._lastReloadDuration = reloadDur;
        return {
          pos,
          dir,
          speed: primed.muzzleVelocity,
          caliber: this.stats.caliber,
          penetrationMm: Math.round(this.stats.penetrationMm * primed.penMult * barrage.penMult),
          maxRange: this.stats.maxRange,
          type: 'PALADIN_EXCALIBUR',
          gunDamage: primed.damage,
          isHe: true,
          splashDamage: primed.splashDamage ?? 50,
          splashRadius: primed.splashRadius ?? 5,
          pinpoint: true,
        };
      }
      this.reloadTimer = reloadDur;
      this._lastReloadDuration = reloadDur;
      if (primed.shellType === 'AMBUSH_AP') {
        return {
          pos,
          dir,
          speed: primed.muzzleVelocity,
          caliber: this.stats.caliber,
          penetrationMm: Math.round(this.stats.penetrationMm * primed.penMult * barrage.penMult),
          maxRange: this.stats.maxRange,
          type: 'AMBUSH_AP',
          gunDamage: primed.damage,
        };
      }
      return {
        pos,
        dir,
        speed: primed.muzzleVelocity,
        caliber: this.stats.caliber,
        penetrationMm: 9999,
        maxRange: this.stats.maxRange,
        type: 'DM63',
        gunDamage: primed.damage,
        fixedDamage: primed.damage,
        ignoreArmor: true,
        ignoreAps: true,
      };
    }
    this.reloadTimer = reloadDur;
    this._lastReloadDuration = reloadDur;
    const isHe = Boolean((this.stats.splashDamage ?? 0) > 0 && (this.stats.splashRadius ?? 0) > 0);
    return {
      pos,
      dir,
      speed: this.stats.muzzleVelocity,
      caliber: this.stats.caliber,
      penetrationMm: Math.round(this.stats.penetrationMm * barrage.penMult),
      maxRange: this.stats.maxRange,
      type: isHe ? 'HE' : 'AP',
      gunDamage: this.stats.gunDamage,
      isHe,
      splashDamage: this.stats.splashDamage ?? 0,
      splashRadius: this.stats.splashRadius ?? 0,
    };
  }

  fireMg() {
    if (!this.alive || this.stats.noMg) return null;
    const mg = this.stats.mg;
    if (!tryFireMg(this.mgState, mg)) return null;
    const pos = new THREE.Vector3();
    const dir = new THREE.Vector3();
    this.mgMuzzleWorld(pos);
    this.mgDirection(dir);
    const sp = mg.spread;
    if (sp > 0) {
      dir.x += (Math.random() * 2 - 1) * sp;
      dir.y += (Math.random() * 2 - 1) * sp;
      dir.z += (Math.random() * 2 - 1) * sp;
      dir.normalize();
    }
    return {
      pos,
      dir,
      speed: mg.muzzleVelocity,
      caliber: 0.012,
      penetrationMm: 18,
      maxRange: mg.maxRange,
      type: 'MG' as const,
      mgDamage: mg.damage,
    };
  }

  reloadMg(): boolean {
    if (!this.alive || this.stats.noMg) return false;
    return startMgReload(this.mgState, this.stats.mg);
  }

  muzzleWorld(out: THREE.Vector3): THREE.Vector3 {
    this.muzzle.updateWorldMatrix(true, false);
    return this.muzzle.getWorldPosition(out);
  }
  mgPivotWorld(out: THREE.Vector3): THREE.Vector3 {
    this.hullGroup.updateWorldMatrix(true, false);
    const roofY = this.turretGroup.position.y + 0.72;
    return this.hullGroup.localToWorld(out.set(0, roofY, 0));
  }
  mgDirection(out: THREE.Vector3): THREE.Vector3 {
    if (!this._mgIndependent) {
      return this.gunDirection(out);
    }
    this.hullGroup.updateWorldMatrix(true, false);
    this.hullGroup.getWorldQuaternion(this._mgQuat);
    this._mgYawQuat.setFromAxisAngle(this._mgAxisY, this.mgYaw);
    this._mgPitchQuat.setFromAxisAngle(this._mgAxisX, -this.mgElev);
    this._mgQuat.multiply(this._mgYawQuat).multiply(this._mgPitchQuat);
    return out.set(0, 0, 1).applyQuaternion(this._mgQuat).normalize();
  }
  mgMuzzleWorld(out: THREE.Vector3): THREE.Vector3 {
    if (!this._mgIndependent) {
      const obj = this.mgMuzzle || this.muzzle;
      obj.updateWorldMatrix(true, false);
      return obj.getWorldPosition(out);
    }
    this.mgPivotWorld(this._mgPivotTmp);
    this.mgDirection(this._mgDirTmp);
    return out.copy(this._mgPivotTmp).addScaledVector(this._mgDirTmp, 1.05);
  }
  flameMuzzleWorld(out: THREE.Vector3): THREE.Vector3 {
    const obj = this.flameMuzzle || this.muzzle;
    obj.updateWorldMatrix(true, false);
    return obj.getWorldPosition(out);
  }
  gunDirection(out: THREE.Vector3): THREE.Vector3 {
    this.muzzle.updateWorldMatrix(true, false);
    this.muzzle.getWorldQuaternion(_qTmp);
    return out.set(0, 0, 1).applyQuaternion(_qTmp).normalize();
  }
  gunPivotWorld(out: THREE.Vector3): THREE.Vector3 {
    this.gunPivot.updateWorldMatrix(true, false);
    return this.gunPivot.getWorldPosition(out);
  }
  sightWorld(out: THREE.Vector3): THREE.Vector3 {
    this.sightObj.updateWorldMatrix(true, false);
    return this.sightObj.getWorldPosition(out);
  }
  binocWorld(out: THREE.Vector3): THREE.Vector3 {
    this.binocObj.updateWorldMatrix(true, false);
    return this.binocObj.getWorldPosition(out);
  }
  consumeRockImpact(): { x: number; y: number; z: number; closingSpeed: number } | null {
    const imp = this._pendingRockImpact;
    this._pendingRockImpact = null;
    return imp;
  }
  consumeTreeHits(): KnockedTreeEvent[] {
    if (this._pendingTreeHits.length === 0) return [];
    const copy = this._pendingTreeHits.slice();
    this._pendingTreeHits.length = 0;
    return copy;
  }
  get turretWorldYaw(): number {
    return this.heading + this.turretYaw;
  }
}
