/**
 * Shared types for the online layer (friends, parties, matchmaking, netcode).
 * Everything in this file is transport-safe plain data: it is written to
 * Firestore and/or sent over WebRTC data channels.
 */

export type NetMode = 'pvp' | 'coop';
export type NetTeam = 'A' | 'B';

export const NET_MAX_PLAYERS: Record<NetMode, number> = {
  pvp: 4,
  coop: 4,
};

export const NET_TARGET_KILLS: Record<NetMode, number> = {
  pvp: 20,
  coop: 30,
};

export interface NetPlayerInfo {
  uid: string;
  nickname: string;
  tankId: string;
  team: NetTeam;
  slot: number;
}

export interface MatchDoc {
  id: string;
  hostUid: string;
  mode: NetMode;
  mapId: string;
  players: NetPlayerInfo[];
  memberUids: string[];
  /** Uids of team A, used by the rules to protect the team chat. */
  teamA: string[];
  status: 'forming' | 'live' | 'ended';
  createdAt: number;
  updatedAt: number;
  seed: number;
  targetKills: number;
}

export interface FriendEntry {
  requestId: string;
  uid: string;
  nickname: string;
  online: boolean;
  inMatch: boolean;
  partyId: string;
  lastSeen: number;
}

export interface FriendRequestEntry {
  id: string;
  from: string;
  fromNick: string;
  to: string;
  toNick: string;
  status: 'pending' | 'accepted' | 'declined';
  createdAt: number;
  updatedAt: number;
}

export interface PartyMember {
  uid: string;
  nickname: string;
  tankId: string;
  ready: boolean;
}

export interface PartyDoc {
  id: string;
  leaderUid: string;
  members: PartyMember[];
  memberUids: string[];
  mode: NetMode;
  mapId: string;
  maxPlayers: number;
  status: 'lobby' | 'queued' | 'matched';
  matchId: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface PartyInvite {
  id: string;
  partyId: string;
  fromUid: string;
  fromNick: string;
  toUid: string;
  toNick: string;
  createdAt: number;
}

export interface QueueDoc {
  uid: string;
  nickname: string;
  mode: NetMode;
  partyId: string;
  tankId: string;
  mapId: string;
  joinedAt: number;
  status: 'waiting' | 'matched' | 'cancelled';
  matchId: string | null;
  updatedAt: number;
}

export interface PresenceDoc {
  uid: string;
  nickname: string;
  online: boolean;
  partyId: string;
  matchId: string;
  lastSeen: number;
}

/* ------------------------------------------------------------------ */
/* Netcode payloads                                                    */
/* ------------------------------------------------------------------ */

export type NetAbilityType = 'galix_overdrive' | 'afghanit_shield' | 'trophy_reflect' | 'katyusha_overdrive';

export interface TankNetState {
  uid: string;
  team: NetTeam;
  x: number;
  y: number;
  z: number;
  heading: number;
  turretYaw: number;
  gunElev: number;
  hp: number;
  maxHp: number;
  alive: boolean;
  kills: number;
  deaths: number;
  assists: number;
  /** Set by a client once after it respawned so the host can restore HP. */
  respawn?: boolean;
  /** Active protective shield replicated from host authoritative state. */
  shield?: 'afghanit' | 'trophy_reflect' | null;
  /** Active GALIX overdrive state replicated from host authoritative state. */
  overdrive?: boolean;
  /** Remaining track immobilization timer (seconds) from host authoritative state. */
  immobT?: number;
  /** Remaining gun barrel disable timer (seconds) from host authoritative state. */
  gunDownT?: number;
}

export interface ShotNetData {
  x: number;
  y: number;
  z: number;
  dx: number;
  dy: number;
  dz: number;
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
  isMg?: boolean;
  kind?: 'ballistic' | 'amp' | 'kstam' | 'katyusha';
  targetUid?: string | null;
  targetBotIndex?: number | null;
  targetX?: number;
  targetY?: number;
  targetZ?: number;
  splashRadius?: number;
  splashDamage?: number;
  isHe?: boolean;
  maxFlightTime?: number;
  customGravity?: number;
  pinpoint?: boolean;
  salvoId?: number;
  flightTime?: number;
}

export interface RaidPlaneNetState {
  id: number;
  role: 'exact' | 'predictive' | 'area';
  variant: 'he111' | 'ju88';
  state: 'approaching' | 'egress' | 'crashing' | 'crashed';
  x: number;
  y: number;
  z: number;
  heading: number;
  pitch: number;
  roll: number;
  altitude: number;
  crashVx: number;
  crashVy: number;
  crashVz: number;
  crashTargetX: number;
  crashTargetGroundY: number;
  crashTargetZ: number;
  aaUnderFire: boolean;
}

export interface RaidBombNetState {
  id: number;
  kind: 'bomb' | 'rocket' | 'crash';
  x: number;
  groundY: number;
  z: number;
  radius: number;
  fuseTotal: number;
  fuseRemaining: number;
  startHeight: number;
}

export interface AirRaidNetSnapshot {
  started: boolean;
  retreating: boolean;
  survivalRemainingSec?: number;
  planes: RaidPlaneNetState[];
  bombs: RaidBombNetState[];
}

export type RaidNetEvent =
  | { kind: 'start' }
  | { kind: 'aa-down'; role: 'exact' | 'predictive' | 'area'; left: number; x: number; y: number; z: number }
  | {
      kind: 'explode';
      x: number;
      groundY: number;
      z: number;
      radius: number;
      crash: boolean;
      hitUids: string[];
      killedUids: string[];
    };

export type NetMessage =
  | { t: 'hello'; uid: string; nickname: string; tankId: string }
  | { t: 'client-state'; state: TankNetState }
  | { t: 'shot'; uid: string; shot: ShotNetData }
  | { t: 'ability'; uid: string; ability: NetAbilityType }
  | {
      t: 'snapshot';
      seq: number;
      time: number;
      players: TankNetState[];
      bots: Array<{ index: number; x: number; y: number; z: number; heading: number; turretYaw: number; gunElev: number; hp: number; alive: boolean }>;
      scores: [number, number];
      ended: boolean;
      winner: NetTeam | null;
      raid?: AirRaidNetSnapshot;
    }
  | { t: 'raid-ev'; ev: RaidNetEvent }
  | { t: 'hit'; uid: string; killer: string | null; result: string; damage: number; destroyed: boolean }
  | { t: 'assist'; uid: string }
  | { t: 'impact'; x: number; y: number; z: number }
  | { t: 'respawn'; uid: string; x: number; z: number; heading: number }
  | { t: 'start'; delayMs: number; targetKills: number; mapId: string; mode: NetMode; players: NetPlayerInfo[] }
  | { t: 'match-end'; winner: NetTeam; scores: [number, number] }
  | { t: 'ping'; at: number }
  | { t: 'pong'; at: number };

export interface NetStartConfig {
  matchId: string;
  mode: NetMode;
  mapId: string;
  players: NetPlayerInfo[];
  localUid: string;
  isHost: boolean;
  targetKills: number;
}

export type NetConnectionState = 'idle' | 'signaling' | 'connecting' | 'live' | 'failed' | 'closed';
