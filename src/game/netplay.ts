import * as THREE from 'three';
import { Tank } from './tank';
import type { GameWorld } from './world';
import type { NetTeam, RaidNetEvent, ShotNetData, TankNetState } from '../net/types';

export interface NetHooks {
  /** Called every rendered frame with the local player's authoritative state. */
  onLocalState?(state: TankNetState): void;
  /** Called when the local player fires a shell / MG burst. */
  onLocalShot?(shot: ShotNetData, isMg: boolean): void;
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
  update(dt: number, snap = false, showEnemyMarkers = false): void {
    const target = this.target;
    const t = this.tank;
    if (!target) {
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
      if (target.alive) t.hp = target.hp;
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
    isMg,
  };
}
