import * as THREE from 'three';
import { Tank } from './tank';
import type { Particles } from './ballistics';
import type { GameWorld } from './world';
import {
  activateAbility,
  getOverdriveMultipliers,
  isAfghanitActive,
  isTrophyReflectActive,
  type AbilityActivationResult,
  type TankAbilitySpec,
  type TankAbilityState,
} from './abilities';
import type { NetAbilityType, NetTeam, RaidNetEvent, ShotNetData, TankNetState } from '../net/types';

export interface NetHooks {
  /** Called every rendered frame with the local player's authoritative state. */
  onLocalState?(state: TankNetState): void;
  /** Called when the local player fires a shell / MG burst / missile. */
  onLocalShot?(shot: ShotNetData, isMg: boolean): void;
  /** Called when the local player triggers a synced ability (shield / overdrive). */
  onLocalAbility?(ability: NetAbilityType): void;
  /** Called when the local player's tank is destroyed. */
  onLocalDeath?(): void;
  /** Called when the local player's tank has respawned locally. */
  onLocalRespawn?(state: TankNetState): void;
  /** Called when a match ends on this client (host authoritative). */
  onMatchEnd?(winner: NetTeam): void;
  /** Host only: a remote player earned an assist. */
  onNetAssist?(uid: string): void;
  /** Host only: a shell fired by / at an online player connected or destroyed. */
  onNetHit?(e: {
    shooterUid: string | null;
    targetUid: string | null;
    result: string;
    damage: number;
    destroyed: boolean;
  }): void;
  /** Host only: air raid phase event (start, AA shootdown, detonation) for London online. */
  onNetRaidEvent?(ev: RaidNetEvent): void;
}

export interface RemoteTankSpawn {
  uid: string;
  nickname: string;
  team: NetTeam;
  tankId: string;
  x: number;
  z: number;
  heading: number;
}

const TINT: Record<NetTeam, [number, number, number]> = {
  A: [0.85, 1.05, 1.2],
  B: [1.55, 1.2, 0.8],
};

function wrapPi(a: number): number {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
}

function lerpAngle(a: number, b: number, t: number): number {
  return a + wrapPi(b - a) * t;
}

function nameplate(text: string, isAlly: boolean): THREE.Sprite {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.font = 'bold 30px "Segoe UI", Arial, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineWidth = 6;
  ctx.strokeStyle = 'rgba(0,0,0,0.85)';
  ctx.strokeText(text.slice(0, 18), 128, 34);
  ctx.fillStyle = isAlly ? '#8fe36a' : '#ff8a6a';
  ctx.fillText(text.slice(0, 18), 128, 34);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(
    new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, sizeAttenuation: false, fog: false }),
  );
  sprite.scale.set(0.06, 0.015, 1);
  sprite.position.y = 5.4;
  sprite.renderOrder = 998;
  return sprite;
}

export function shouldFreezeSimulationOnPause(state: string, netActive: boolean): boolean {
  if (state === 'matchEnd') return true;
  if (state === 'pause') return !netActive;
  return false;
}

export const NET_ABILITY_COOLDOWN_TOLERANCE_SEC = 0.6;

export function applyRemoteAbilityActivation(
  state: TankAbilityState | null | undefined,
  spec: TankAbilitySpec | undefined,
  ability: NetAbilityType,
  authoritative: boolean,
): AbilityActivationResult {
  if (!state || !spec || spec.type !== ability) {
    return { activated: false, type: spec?.type ?? null, spawnSmoke: false, primed: false };
  }
  if (authoritative) {
    if (state.cooldownRemaining > NET_ABILITY_COOLDOWN_TOLERANCE_SEC) {
      return { activated: false, type: spec.type, spawnSmoke: false, primed: false };
    }
    if (state.activeRemaining > 0.001) {
      return { activated: false, type: spec.type, spawnSmoke: false, primed: false };
    }
    state.cooldownRemaining = 0;
  } else {
    state.cooldownRemaining = 0;
    state.activeRemaining = 0;
  }
  return activateAbility(state, spec);
}

export function syncVisualShieldAndOverdriveFromNetState(
  state: TankAbilityState | null | undefined,
  spec: TankAbilitySpec | undefined,
  netState: Pick<TankNetState, 'alive' | 'shield' | 'overdrive'>,
): void {
  if (!state || !spec) return;
  if (!netState.alive) {
    state.activeRemaining = 0;
    return;
  }
  if (spec.type === 'afghanit_shield') {
    if (netState.shield === 'afghanit') state.activeRemaining = Math.max(state.activeRemaining, 0.25);
    else if (netState.shield !== undefined) state.activeRemaining = 0;
  } else if (spec.type === 'trophy_reflect') {
    if (netState.shield === 'trophy_reflect') state.activeRemaining = Math.max(state.activeRemaining, 0.25);
    else if (netState.shield !== undefined) state.activeRemaining = 0;
  } else if (spec.type === 'galix_overdrive' || spec.type === 'katyusha_overdrive') {
    if (netState.overdrive === true) state.activeRemaining = Math.max(state.activeRemaining, 0.25);
    else if (netState.overdrive === false) state.activeRemaining = 0;
  }
}

export class RemoteTankRig {
  readonly tank: Tank;
  readonly uid: string;
  target: TankNetState | null = null;
  lastPacketAt = 0;
  pendingRespawnUntil = 0;
  respawnOrigin: { x: number; z: number } | null = null;
  private plate: THREE.Sprite | null = null;
  private localTeam: NetTeam;
  /** True on the host: health/alive are simulated locally, not taken from packets. */
  private authoritative: boolean;

  constructor(
    scene: THREE.Scene,
    world: GameWorld,
    info: RemoteTankSpawn,
    addTarget: (t: Tank) => void,
    authoritative = false,
    localTeam: NetTeam = 'A',
  ) {
    this.uid = info.uid;
    this.authoritative = authoritative;
    this.localTeam = localTeam;
    this.tank = new Tank(scene, world, {
      x: info.x,
      z: info.z,
      heading: info.heading,
      team: info.team,
      name: info.nickname,
      tint: TINT[info.team],
      specId: info.tankId,
    });
    this.tank.isPlayer = false;
    this.tank.isBot = false;
    this.tank.name = info.nickname;
    addTarget(this.tank);
    this.plate = nameplate(info.nickname, info.team === localTeam);
    this.tank.root.add(this.plate);
    this.syncPlate(localTeam, false);
  }

  syncPlate(localTeam: NetTeam = this.localTeam, showEnemyMarkers = false): void {
    this.localTeam = localTeam;
    if (!this.plate) return;
    const isAlly = this.tank.team === localTeam;
    this.plate.visible = this.tank.alive && (isAlly || showEnemyMarkers);
  }

  /** Interpolate the visual tank toward the last received network state. */
  update(dt: number, snap = false, showEnemyMarkers = false, fx: Particles | null = null): void {
    const target = this.target;
    const t = this.tank;
    if (!target) {
      t.stepRemoteSystems(dt, fx);
      this.syncPlate(this.localTeam, showEnemyMarkers);
      return;
    }

    if (!this.authoritative) {
      if (target.alive && !t.alive) {
        t.reset(target.x, target.z, target.heading, t.spec.id);
      } else if (!target.alive && t.alive) {
        t.hp = 0;
        t.destroy(false);
      }
      t.matchKills = target.kills;
      t.matchDeaths = target.deaths;
      t.matchAssists = target.assists;
      if (target.alive) {
        t.hp = target.hp;
        if (typeof target.immobT === 'number') {
          t.immobT = target.immobT > 0 ? Math.max(t.immobT, target.immobT) : t.immobT <= 0.45 ? 0 : t.immobT;
        }
        if (typeof target.gunDownT === 'number') {
          t.gunDownT = target.gunDownT > 0 ? Math.max(t.gunDownT, target.gunDownT) : t.gunDownT <= 0.45 ? 0 : t.gunDownT;
        }
      }
      syncVisualShieldAndOverdriveFromNetState(t.abilityState, t.spec.ability, target);
    }

    if (this.authoritative && this.respawnOrigin) {
      if (
        performance.now() >= this.pendingRespawnUntil ||
        Math.hypot(target.x - this.respawnOrigin.x, target.z - this.respawnOrigin.z) <= 8
      ) {
        this.respawnOrigin = null;
        this.pendingRespawnUntil = 0;
      }
    }

    const goalX = this.authoritative && this.respawnOrigin ? this.respawnOrigin.x : target.x;
    const goalZ = this.authoritative && this.respawnOrigin ? this.respawnOrigin.z : target.z;
    const k = snap ? 1 : 1 - Math.exp(-dt * 14);
    const p = t.root.position;
    p.x += (goalX - p.x) * k;
    p.z += (goalZ - p.z) * k;
    p.y += ((target.y || p.y) - p.y) * Math.min(1, k * 1.5);
    t.heading = lerpAngle(t.heading, target.heading, k);
    t.turretYaw = lerpAngle(t.turretYaw, target.turretYaw, k);
    t.gunElev += (target.gunElev - t.gunElev) * k;
    t.speed = 0;

    // Re-apply the pose (turret rotation, suspension, ground contact).
    t.update(0, { throttle: 0, steer: 0, brake: true }, null);
    // With dt = 0 update() does not change the tilt, so align explicitly.
    t.alignToGround();
    t.updateTurret(0, t.turretYaw, t.gunElev);
    // Step non-driving systems (APS cooldown, shield durations/pulse, wreck FX) with real dt.
    t.stepRemoteSystems(dt, fx);
    t.root.updateMatrixWorld(true);
    this.syncPlate(this.localTeam, showEnemyMarkers);
  }

  markRespawned(x: number, z: number, heading: number): void {
    this.pendingRespawnUntil = performance.now() + 1400;
    this.respawnOrigin = { x, z };
    this.target = {
      uid: this.uid,
      team: this.tank.team,
      x,
      y: this.tank.root.position.y,
      z,
      heading,
      turretYaw: heading,
      gunElev: 0,
      hp: Math.max(0, this.tank.hp),
      maxHp: this.tank.maxHp,
      alive: this.tank.alive,
      kills: this.tank.matchKills,
      deaths: this.tank.matchDeaths,
      assists: this.tank.matchAssists,
    };
  }

  setAlive(alive: boolean): void {
    if (alive && !this.tank.alive) {
      this.tank.reset(this.tank.root.position.x, this.tank.root.position.z, this.tank.heading, this.tank.spec.id);
    } else if (!alive && this.tank.alive) {
      this.tank.hp = 0;
      this.tank.destroy(false);
    }
  }

  dispose(scene: THREE.Scene): void {
    if (this.plate) {
      this.tank.root.remove(this.plate);
      this.plate.material.map?.dispose();
      this.plate.material.dispose();
      this.plate = null;
    }
    scene.remove(this.tank.root);
  }
}

export function readTankNetState(tank: Tank, uid: string): TankNetState {
  const shield: TankNetState['shield'] = !tank.alive
    ? null
    : isAfghanitActive(tank.abilityState, tank.spec.ability)
      ? 'afghanit'
      : isTrophyReflectActive(tank.abilityState, tank.spec.ability)
        ? 'trophy_reflect'
        : null;
  const overdrive = tank.alive ? getOverdriveMultipliers(tank.abilityState, tank.spec.ability).active : false;
  return {
    uid,
    team: tank.team,
    x: tank.root.position.x,
    y: tank.root.position.y,
    z: tank.root.position.z,
    heading: tank.heading,
    turretYaw: tank.turretYaw,
    gunElev: tank.gunElev,
    hp: Math.max(0, tank.hp),
    maxHp: tank.maxHp,
    alive: tank.alive,
    kills: tank.matchKills,
    deaths: tank.matchDeaths,
    assists: tank.matchAssists,
    shield,
    overdrive,
    immobT: tank.alive && tank.immobT > 0 ? Number(tank.immobT.toFixed(2)) : 0,
    gunDownT: tank.alive && tank.gunDownT > 0 ? Number(tank.gunDownT.toFixed(2)) : 0,
  };
}

export function readShotNetData(shot: {
  pos: THREE.Vector3;
  dir: THREE.Vector3;
  speed: number;
  caliber: number;
  penetrationMm: number;
  maxRange: number;
  gunDamage?: number;
  fixedDamage?: number;
  ignoreArmor?: boolean;
  ignoreAps?: boolean;
  type?: string;
  mgDamage?: number;
  isHe?: boolean;
  splashDamage?: number;
  splashRadius?: number;
  maxFlightTime?: number;
  customGravity?: number;
  pinpoint?: boolean;
}): ShotNetData {
  return {
    x: shot.pos.x,
    y: shot.pos.y,
    z: shot.pos.z,
    dx: shot.dir.x,
    dy: shot.dir.y,
    dz: shot.dir.z,
    speed: shot.speed,
    caliber: shot.caliber,
    penetrationMm: shot.penetrationMm,
    maxRange: shot.maxRange,
    gunDamage: shot.gunDamage,
    fixedDamage: shot.fixedDamage,
    ignoreArmor: shot.ignoreArmor,
    ignoreAps: shot.ignoreAps,
    type: shot.type,
    mgDamage: shot.mgDamage,
    isHe: shot.isHe,
    splashDamage: shot.splashDamage,
    splashRadius: shot.splashRadius,
    maxFlightTime: shot.maxFlightTime,
    customGravity: shot.customGravity,
    pinpoint: shot.pinpoint,
    kind: 'ballistic',
  };
}

export function ampShotToNetData(params: {
  pos: { x: number; y: number; z: number };
  dir: { x: number; y: number; z: number };
  damage: number;
  splashDamage: number;
  splashRadius: number;
  targetUid: string | null;
  targetBotIndex: number | null;
  targetPos: { x: number; y: number; z: number };
}): ShotNetData {
  return {
    x: params.pos.x,
    y: params.pos.y,
    z: params.pos.z,
    dx: params.dir.x,
    dy: params.dir.y,
    dz: params.dir.z,
    speed: 135,
    caliber: 0.12,
    penetrationMm: 9999,
    maxRange: 2500,
    gunDamage: params.damage,
    fixedDamage: params.damage,
    ignoreArmor: true,
    ignoreAps: true,
    type: 'AMP',
    kind: 'amp',
    targetUid: params.targetUid,
    targetBotIndex: params.targetBotIndex,
    targetX: params.targetPos.x,
    targetY: params.targetPos.y,
    targetZ: params.targetPos.z,
    splashRadius: params.splashRadius,
    splashDamage: params.splashDamage,
  };
}

export function kstamShotToNetData(params: {
  pos: { x: number; y: number; z: number };
  dir: { x: number; y: number; z: number };
  damage: number;
  splashRadius: number;
  targetUid: string | null;
  targetBotIndex: number | null;
  targetPos: { x: number; y: number; z: number };
}): ShotNetData {
  return {
    x: params.pos.x,
    y: params.pos.y,
    z: params.pos.z,
    dx: params.dir.x,
    dy: params.dir.y,
    dz: params.dir.z,
    speed: 120,
    caliber: 0.12,
    penetrationMm: 9999,
    maxRange: 2500,
    gunDamage: params.damage,
    fixedDamage: params.damage,
    ignoreArmor: true,
    ignoreAps: true,
    type: 'KSTAM',
    kind: 'kstam',
    targetUid: params.targetUid,
    targetBotIndex: params.targetBotIndex,
    targetX: params.targetPos.x,
    targetY: params.targetPos.y,
    targetZ: params.targetPos.z,
    splashRadius: params.splashRadius,
  };
}

export function katyushaShotToNetData(params: {
  pos: { x: number; y: number; z: number };
  dir: { x: number; y: number; z: number };
  targetUid: string | null;
  targetBotIndex: number | null;
  targetPos: { x: number; y: number; z: number };
  flightTime: number;
  salvoId: number;
}): ShotNetData {
  return {
    x: params.pos.x,
    y: params.pos.y,
    z: params.pos.z,
    dx: params.dir.x,
    dy: params.dir.y,
    dz: params.dir.z,
    speed: 140,
    caliber: 0.132,
    penetrationMm: 9999,
    maxRange: 10000,
    gunDamage: 120,
    ignoreArmor: true,
    ignoreAps: true,
    type: 'KATYUSHA',
    kind: 'katyusha',
    targetUid: params.targetUid,
    targetBotIndex: params.targetBotIndex,
    targetX: params.targetPos.x,
    targetY: params.targetPos.y,
    targetZ: params.targetPos.z,
    splashRadius: 50,
    splashDamage: 50,
    flightTime: params.flightTime,
    salvoId: params.salvoId,
  };
}

export function shotFromNetData(data: ShotNetData, isMg: boolean) {
  return {
    pos: new THREE.Vector3(data.x, data.y, data.z),
    dir: new THREE.Vector3(data.dx, data.dy, data.dz).normalize(),
    speed: data.speed,
    caliber: data.caliber,
    penetrationMm: data.penetrationMm,
    maxRange: data.maxRange,
    gunDamage: data.gunDamage,
    fixedDamage: data.fixedDamage,
    ignoreArmor: data.ignoreArmor,
    ignoreAps: data.ignoreAps,
    type: data.type,
    mgDamage: data.mgDamage,
    isHe: data.isHe,
    splashDamage: data.splashDamage,
    splashRadius: data.splashRadius,
    maxFlightTime: data.maxFlightTime,
    customGravity: data.customGravity,
    isMg,
  };
}
