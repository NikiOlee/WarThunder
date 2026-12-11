import { ClientPeer, HostPeer } from './rtc';
import { cancelQueue, leaveMatchCleanup, setMatchStatus, subscribeMatch } from './social';
import { isMatchJoinable } from './matchGuard';
import type {
  AirRaidNetSnapshot,
  MatchDoc,
  NetAbilityType,
  NetMessage,
  NetMode,
  NetPlayerInfo,
  NetTeam,
  RaidNetEvent,
  ShotNetData,
  TankNetState,
} from './types';
import type { NetHooks } from '../game/netplay';
import { t } from '../game/i18n';

interface EngineNetApi {
  startMatch(cfg: {
    matchId: string;
    mode: NetMode;
    mapId: string;
    players: NetPlayerInfo[];
    localUid: string;
    isHost: boolean;
    targetKills: number;
  }): void;
  stopMatch(): void;
  applyRemoteState(s: TankNetState): void;
  applyLocalState(s: TankNetState): void;
  applyBotState(
    index: number,
    s: { x: number; y: number; z: number; heading: number; turretYaw: number; gunElev: number; hp: number; alive: boolean },
  ): void;
  setTeamScores(a: number, b: number): void;
  endMatch(winner: NetTeam): void;
  fireRemoteShot(uid: string, shot: ShotNetData, isMg: boolean): void;
  showShot(uid: string | null, shot: ShotNetData, isMg: boolean): void;
  showAbility?(uid: string, ability: NetAbilityType): void;
  showImpact(x: number, y: number, z: number): void;
  showHit(asVictim: boolean, result: string, damage: number, destroyed: boolean): void;
  showAssist(): void;
  removePlayer(uid: string): void;
  setConnectionLabel(text: string): void;
  getLocalState(): TankNetState;
  getPlayerState(uid: string): TankNetState | null;
  getBotStates(): Array<{
    index: number;
    x: number;
    y: number;
    z: number;
    heading: number;
    turretYaw: number;
    gunElev: number;
    hp: number;
    alive: boolean;
  }>;
  getScores(): [number, number];
  getAirRaidSnapshot?(): AirRaidNetSnapshot | null;
  applyAirRaidSnapshot?(raid: AirRaidNetSnapshot): void;
  showRaidEvent?(ev: RaidNetEvent): void;
  isActive(): boolean;
  isHost(): boolean;
}

function engine(): EngineNetApi | null {
  const root = (window as unknown as { IRONSKY?: { net?: EngineNetApi } }).IRONSKY;
  return root?.net ?? null;
}

export type NetBattleStatus = 'idle' | 'signaling' | 'waiting' | 'starting' | 'live' | 'ended' | 'failed';

export interface NetBattleSnapshot {
  status: NetBattleStatus;
  matchId: string | null;
  mode: NetMode | null;
  message: string;
  players: NetPlayerInfo[];
  connected: string[];
  localTeam: NetTeam | null;
  latencyMs: number;
  isHost: boolean;
}

// Longer than the 18 s peer timeout, so the host does not start without a slow joiner.
const HOST_START_TIMEOUT_MS = 20_000;
const START_DELAY_MS = 1_600;
const SNAPSHOT_INTERVAL_MS = 66;
const CLIENT_SEND_INTERVAL_MS = 50;

export class NetBattleController {
  private status: NetBattleStatus = 'idle';
  private message = '';
  private match: MatchDoc | null = null;
  private matchId: string | null = null;
  private localUid = '';
  private isHost = false;
  private unsubMatch: (() => void) | null = null;
  private peers = new Map<string, HostPeer | ClientPeer>();
  private connected = new Set<string>();
  private remoteStates = new Map<string, TankNetState>();
  private localState: TankNetState | null = null;
  private activePlayers: NetPlayerInfo[] = [];
  private snapshotTimer: ReturnType<typeof setInterval> | null = null;
  private sendTimer: ReturnType<typeof setInterval> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private startTimer: ReturnType<typeof setTimeout> | null = null;
  private hostStartTimer: ReturnType<typeof setTimeout> | null = null;
  private lastClientSend = 0;
  private latencyMs = 0;
  private seq = 0;
  private ended = false;
  private winner: NetTeam | null = null;
  private started = false;
  private dismissedMatches = new Set<string>();
  private listener: ((snap: NetBattleSnapshot) => void) | null = null;

  snapshot(): NetBattleSnapshot {
    const me = this.activePlayers.find((p) => p.uid === this.localUid) || null;
    return {
      status: this.status,
      matchId: this.matchId,
      mode: this.match?.mode ?? null,
      message: this.message,
      players: this.activePlayers,
      connected: [...this.connected],
      localTeam: me?.team ?? null,
      latencyMs: this.latencyMs,
      isHost: this.isHost,
    };
  }

  private emit(): void {
    this.listener?.(this.snapshot());
  }

  private setStatus(status: NetBattleStatus, message = ''): void {
    this.status = status;
    if (message) this.message = message;
    this.emit();
  }

  setListener(fn: ((snap: NetBattleSnapshot) => void) | null): void {
    this.listener = fn;
  }

  /* ---------------------------------------------------------------- */

  joinMatch(matchId: string, localUid: string): void {
    if (this.dismissedMatches.has(matchId)) return;
    if (this.matchId === matchId && this.status !== 'idle' && this.status !== 'ended') return;
    this.leave(true);
    this.matchId = matchId;
    this.localUid = localUid;
    this.setStatus('signaling', t('netErrConnectingMatch'));
    this.unsubMatch = subscribeMatch(matchId, (match) => {
      if (!match) {
        if (this.hostStartTimer) {
          clearTimeout(this.hostStartTimer);
          this.hostStartTimer = null;
        }
        this.setStatus('failed', t('netErrMatchGone'));
        return;
      }
      const first = !this.match;
      if (first && !isMatchJoinable(match, this.localUid, Date.now())) {
        this.dismissedMatches.add(matchId);
        this.leave(true);
        this.emit();
        return;
      }
      if (!first && !this.started && match.status === 'ended') {
        this.dismissedMatches.add(matchId);
        this.leave(true);
        this.emit();
        return;
      }
      this.match = match;
      this.activePlayers = match.players;
      this.isHost = match.hostUid === this.localUid;
      this.emit();
      if (first) this.connectPeers();
    });
  }

  private connectPeers(): void {
    const match = this.match;
    if (!match) return;
    if (this.isHost) {
      const others = match.players.filter((p) => p.uid !== this.localUid);
      if (others.length === 0) {
        this.hostStart();
        return;
      }
      this.hostStartTimer = setTimeout(() => this.hostStart(), HOST_START_TIMEOUT_MS);
      for (const p of others) {
        const peer = new HostPeer(match.id, this.localUid, p.uid, this.peerCallbacks(p.uid));
        this.peers.set(p.uid, peer);
        void peer.connect().catch(() => this.dropPeer(p.uid, t('netErrOfferFailed')));
      }
    } else {
      const host = match.hostUid;
      const peer = new ClientPeer(match.id, this.localUid, host, this.peerCallbacks(host));
      this.peers.set(host, peer);
      void peer.connect().catch(() => this.dropPeer(host, t('netErrHostConnectFailed')));
    }
  }

  private peerCallbacks(uid: string) {
    return {
      onMessage: (from: string, msg: NetMessage) => this.onMessage(from, msg),
      onOpen: (from: string) => this.onPeerOpen(from),
      onClose: (from: string) => this.onPeerClose(from),
      onError: (from: string, err: string) => this.dropPeer(from, err),
    };
  }

  private onPeerOpen(uid: string): void {
    const peer = this.peers.get(uid);
    peer?.markOpen();
    this.connected.add(uid);
    this.emit();
    peer?.send({ t: 'hello', uid: this.localUid, nickname: '', tankId: '' });
    if (this.isHost) this.maybeHostStart();
    else this.setStatus('waiting', t('netErrPeerConnectedWaiting'));
  }

  private onPeerClose(uid: string): void {
    this.connected.delete(uid);
    this.peers.delete(uid);
    this.emit();
    if (this.isHost && !this.started) {
      this.activePlayers = this.activePlayers.filter((p) => p.uid !== uid);
      this.maybeHostStart();
    } else if (this.isHost && this.started) {
      engine()?.removePlayer(uid);
    } else if (!this.isHost && this.started && !this.ended) {
      this.setStatus('failed', t('netErrHostLost'));
    }
  }

  private dropPeer(uid: string, reason: string): void {
    const peer = this.peers.get(uid);
    peer?.close();
    this.peers.delete(uid);
    this.connected.delete(uid);
    if (this.isHost && !this.started) {
      this.activePlayers = this.activePlayers.filter((p) => p.uid !== uid);
      this.message = t('netErrPlayerDisconnected', { reason });
      this.emit();
      this.maybeHostStart();
    } else if (!this.isHost) {
      this.setStatus('failed', reason);
    }
  }

  private maybeHostStart(): void {
    if (!this.isHost || this.started || !this.match) return;
    const others = this.activePlayers.filter((p) => p.uid !== this.localUid);
    const allConnected = others.every((p) => this.connected.has(p.uid));
    if (allConnected) this.hostStart();
  }

  private hostStart(): void {
    if (this.started || this.ended || !this.match) return;
    if (this.match.status === 'ended' || this.dismissedMatches.has(this.match.id)) return;
    this.started = true;
    if (this.hostStartTimer) {
      clearTimeout(this.hostStartTimer);
      this.hostStartTimer = null;
    }
    const players = this.activePlayers.filter(
      (p) => p.uid === this.localUid || this.connected.has(p.uid),
    );
    this.activePlayers = players;
    const mapId = this.match.mapId || 'hills';
    const startMsg: NetMessage = {
      t: 'start',
      delayMs: START_DELAY_MS,
      targetKills: this.match.targetKills,
      mapId,
      mode: this.match.mode,
      players,
    };
    this.broadcast(startMsg);
    this.setStatus('starting', t('netStatusStarting'));
    void setMatchStatus(this.match.id, 'live');
    this.startTimer = setTimeout(() => {
      this.beginEngine(players, mapId);
      this.startHostLoop();
    }, START_DELAY_MS);
  }

  private beginEngine(players: NetPlayerInfo[], mapId: string): void {
    const api = engine();
    if (!api) {
      this.setStatus('failed', t('netErrEngineNotReady'));
      return;
    }
    api.startMatch({
      matchId: this.matchId || '',
      mode: this.match?.mode || 'pvp',
      mapId,
      players,
      localUid: this.localUid,
      isHost: this.isHost,
      targetKills: this.match?.targetKills || 20,
    });
    this.setStatus('live', '');
  }

  private startHostLoop(): void {
    if (this.snapshotTimer) clearInterval(this.snapshotTimer);
    this.snapshotTimer = setInterval(() => this.pushSnapshot(), SNAPSHOT_INTERVAL_MS);
  }

  private pushSnapshot(): void {
    const api = engine();
    if (!api) return;
    const localState = api.getLocalState() || this.localState;
    if (!localState) return;
    this.localState = localState;
    const players: TankNetState[] = [localState];
    for (const uid of this.remoteStates.keys()) {
      if (uid === this.localUid) continue;
      if (!this.activePlayers.some((p) => p.uid === uid)) continue;
      // Never echo client-reported HP back: send the host's authoritative state.
      const st = api.getPlayerState(uid);
      if (st) players.push(st);
    }
    const [a, b] = api.getScores();
    const raid = api.getAirRaidSnapshot?.() ?? undefined;
    this.broadcast({
      t: 'snapshot',
      seq: ++this.seq,
      time: Date.now(),
      players,
      bots: api.getBotStates(),
      scores: [a, b],
      ended: this.ended,
      winner: this.winner,
      ...(raid ? { raid } : {}),
    });
  }

  private broadcast(msg: NetMessage): void {
    for (const peer of this.peers.values()) {
      if (peer.isOpen) peer.send(msg);
    }
  }

  private sendHost(msg: NetMessage): void {
    if (this.isHost) {
      this.broadcast(msg);
      return;
    }
    const hostUid = this.match?.hostUid;
    const peer = hostUid ? this.peers.get(hostUid) : null;
    if (peer?.isOpen) peer.send(msg);
  }

  private onMessage(from: string, msg: NetMessage): void {
    const api = engine();
    switch (msg.t) {
      case 'hello':
        this.connected.add(from);
        this.emit();
        break;
      case 'start': {
        if (this.isHost || this.started) break;
        this.started = true;
        this.activePlayers = msg.players;
        this.setStatus('starting', t('netStatusStarting'));
        this.startTimer = setTimeout(() => {
          this.beginEngine(msg.players, msg.mapId);
          this.startClientLoop();
        }, msg.delayMs);
        break;
      }
      case 'client-state':
        if (this.isHost && api) {
          // The sender is identified by its channel, not by the payload.
          const state = { ...msg.state, uid: from };
          this.remoteStates.set(from, state);
          api.applyRemoteState(state);
        }
        break;
      case 'shot':
        if (this.isHost) {
          api?.fireRemoteShot(from, msg.shot, !!msg.shot.isMg);
          for (const [peerUid, peer] of this.peers) {
            if (peer.isOpen && peerUid !== from) peer.send({ ...msg, uid: from });
          }
        } else {
          api?.showShot(msg.uid, msg.shot, !!msg.shot.isMg);
        }
        break;
      case 'ability':
        if (this.isHost) {
          api?.showAbility?.(from, msg.ability);
          for (const [peerUid, peer] of this.peers) {
            if (peer.isOpen && peerUid !== from) peer.send({ t: 'ability', uid: from, ability: msg.ability });
          }
        } else {
          api?.showAbility?.(msg.uid, msg.ability);
        }
        break;
      case 'snapshot': {
        if (this.isHost || !api) break;
        for (const st of msg.players) {
          if (st.uid === this.localUid) api.applyLocalState(st);
          else api.applyRemoteState(st);
        }
        for (const b of msg.bots) api.applyBotState(b.index, b);
        api.setTeamScores(msg.scores[0], msg.scores[1]);
        if (msg.raid) api.applyAirRaidSnapshot?.(msg.raid);
        if (msg.ended && msg.winner && !this.ended) {
          this.ended = true;
          this.winner = msg.winner;
          if (this.matchId) this.dismissedMatches.add(this.matchId);
          if (this.localUid) void cancelQueue(this.localUid);
          api.endMatch(msg.winner);
          this.setStatus('ended', t('netStatusEnded'));
        }
        break;
      }
      case 'raid-ev':
        if (!this.isHost) api?.showRaidEvent?.(msg.ev);
        break;
      case 'hit': {
        if (this.isHost || !api) break;
        if (msg.uid === this.localUid) api.showHit(true, msg.result, msg.damage, msg.destroyed);
        else if (msg.killer === this.localUid) api.showHit(false, msg.result, msg.damage, msg.destroyed);
        break;
      }
      case 'assist':
        if (!this.isHost && msg.uid === this.localUid) api?.showAssist();
        break;
      case 'impact':
        if (!this.isHost) api?.showImpact(msg.x, msg.y, msg.z);
        break;
      case 'match-end':
        if (!this.isHost) {
          this.ended = true;
          this.winner = msg.winner;
          if (this.matchId) this.dismissedMatches.add(this.matchId);
          if (this.localUid) void cancelQueue(this.localUid);
          api?.setTeamScores(msg.scores[0], msg.scores[1]);
          api?.endMatch(msg.winner);
          this.setStatus('ended', t('netStatusEnded'));
        }
        break;
      case 'ping':
        if (this.isHost) this.sendTo(from, { t: 'pong', at: msg.at });
        break;
      case 'pong':
        this.latencyMs = Math.max(0, Date.now() - msg.at);
        this.emit();
        break;
      case 'respawn':
        break;
    }
  }

  private startClientLoop(): void {
    if (this.sendTimer) clearInterval(this.sendTimer);
    this.sendTimer = setInterval(() => {
      if (!this.localState) return;
      const nowMs = performance.now();
      if (nowMs - this.lastClientSend < CLIENT_SEND_INTERVAL_MS) return;
      this.lastClientSend = nowMs;
      this.sendHost({ t: 'client-state', state: this.localState });
    }, 16);

    this.pingTimer = setInterval(() => {
      this.sendHost({ t: 'ping', at: Date.now() });
    }, 3_000);
    this.sendHost({ t: 'ping', at: Date.now() });
  }

  /* ---------------------------------------------------------------- */
  /* Engine hooks                                                      */
  /* ---------------------------------------------------------------- */

  handleLocalState(state: TankNetState): void {
    this.localState = state;
    if (this.isHost) return;
    if (this.status !== 'live') return;
    const nowMs = performance.now();
    if (nowMs - this.lastClientSend < CLIENT_SEND_INTERVAL_MS) return;
    this.lastClientSend = nowMs;
    this.sendHost({ t: 'client-state', state });
  }

  handleLocalShot(shot: ShotNetData, isMg: boolean): void {
    if (this.status !== 'live') return;
    this.sendHost({ t: 'shot', uid: this.localUid, shot: { ...shot, isMg } });
  }

  handleLocalAbility(ability: NetAbilityType): void {
    if (this.status !== 'live') return;
    this.sendHost({ t: 'ability', uid: this.localUid, ability });
  }

  handleNetHit(e: {
    shooterUid: string | null;
    targetUid: string | null;
    result: string;
    damage: number;
    destroyed: boolean;
  }): void {
    if (!this.isHost) return;
    const payload: NetMessage = {
      t: 'hit',
      uid: e.targetUid || '',
      killer: e.shooterUid,
      result: e.result,
      damage: e.damage,
      destroyed: e.destroyed,
    };
    if (e.targetUid && e.targetUid !== this.localUid) this.sendTo(e.targetUid, payload);
    if (e.shooterUid && e.shooterUid !== this.localUid && e.shooterUid !== e.targetUid) {
      this.sendTo(e.shooterUid, payload);
    }
  }

  handleNetAssist(uid: string): void {
    if (this.isHost) this.sendTo(uid, { t: 'assist', uid });
  }

  handleNetRaidEvent(ev: RaidNetEvent): void {
    if (this.isHost) this.broadcast({ t: 'raid-ev', ev });
  }

  handleLocalRespawn(): void {
    if (this.localState) this.handleLocalState({ ...this.localState, respawn: true });
  }

  handleMatchEnd(winner: NetTeam): void {
    if (!this.isHost || this.ended) return;
    this.ended = true;
    this.winner = winner;
    if (this.matchId) this.dismissedMatches.add(this.matchId);
    if (this.localUid) void cancelQueue(this.localUid);
    const scores = engine()?.getScores() || [0, 0];
    this.broadcast({ t: 'match-end', winner, scores: [scores[0], scores[1]] });
    if (this.matchId) void setMatchStatus(this.matchId, 'ended');
    this.setStatus('ended', t('netStatusEnded'));
  }

  private sendTo(uid: string, msg: NetMessage): void {
    const peer = this.peers.get(uid);
    if (peer?.isOpen) peer.send(msg);
  }

  /* ---------------------------------------------------------------- */

  leave(silent = false): void {
    if (this.snapshotTimer) clearInterval(this.snapshotTimer);
    if (this.sendTimer) clearInterval(this.sendTimer);
    if (this.pingTimer) clearInterval(this.pingTimer);
    if (this.startTimer) clearTimeout(this.startTimer);
    if (this.hostStartTimer) clearTimeout(this.hostStartTimer);
    this.snapshotTimer = null;
    this.sendTimer = null;
    this.pingTimer = null;
    this.startTimer = null;
    this.hostStartTimer = null;

    for (const peer of this.peers.values()) peer.close();
    this.peers.clear();
    this.connected.clear();
    this.remoteStates.clear();
    this.localState = null;
    this.unsubMatch?.();
    this.unsubMatch = null;

    const api = engine();
    if (api?.isActive()) api.stopMatch();

    if (this.matchId && (this.ended || !silent)) {
      this.dismissedMatches.add(this.matchId);
    }
    if (this.matchId && this.localUid) void leaveMatchCleanup(this.matchId, this.localUid);
    else if (this.localUid) void cancelQueue(this.localUid);

    this.match = null;
    this.matchId = null;
    this.activePlayers = [];
    this.started = false;
    this.ended = false;
    this.winner = null;
    this.seq = 0;
    this.latencyMs = 0;
    this.isHost = false;
    this.status = 'idle';
    this.message = '';
    if (!silent) this.emit();
  }
}

const controller = new NetBattleController();

export function getNetBattle(): NetBattleController {
  return controller;
}

export function createNetHooks(): NetHooks {
  return {
    onLocalState: (s) => controller.handleLocalState(s),
    onLocalShot: (shot, isMg) => controller.handleLocalShot(shot, isMg),
    onLocalAbility: (ability) => controller.handleLocalAbility(ability),
    onLocalDeath: () => undefined,
    onLocalRespawn: () => controller.handleLocalRespawn(),
    onMatchEnd: (winner) => controller.handleMatchEnd(winner),
    onNetHit: (e) => controller.handleNetHit(e),
    onNetAssist: (uid) => controller.handleNetAssist(uid),
    onNetRaidEvent: (ev) => controller.handleNetRaidEvent(ev),
  };
}
