import * as THREE from 'three';
import { createWorld, type GameWorld } from './world';
import { createCityWorld } from './city';
import { createLondonWorld, type LondonWorld } from './london';
import { createParisWorld } from './paris';
import { createMoscowWorld } from './moscow';
import {
  AIR_RAID_CONFIG,
  BOMBARDMENT_DURATION_SEC,
  createAirRaidConfigForPlayers,
  createAirRaidState,
  isBombardmentMode,
  isLondonMap,
  isTankCaughtInBomb,
  resolveMapAndModeOnMapChange,
  resolveMapAndModeOnModeChange,
  stepAirRaid,
  stepBombStrikes,
  stepCutscene,
  type AirRaidState,
  type AirRaidTarget,
  type BombStrike,
  type RaidAircraft,
} from './bombardment';
import { Tank } from './tank';
import { BallisticsSystem, G, DRAG_K, SUBSTEP } from './ballistics';
import { Bot, pickRandomBotTankId, setMap } from './bots';
import { JuggernautBoss, BOSS_RAM_DISTANCE } from './boss';
import { settings, onSettings, setSetting, setTutorialSettings, applySettingsPatch, keyName, type GameSettings, type TutorialDepth } from './settings';
import {
  BENCHMARK_DURATION_SEC,
  BENCHMARK_STRESS_GRAPHICS,
  BenchmarkCollector,
  buildGraphicsProfile,
  sampleBenchmarkCameraPose,
  type BenchmarkProfileId,
} from './benchmark';
import { isMgExhausted } from './machineGun';
import { audio } from './audio';
import { resolveVoiceCueForHit, resolveVoiceCueForMiss } from './voice';
import { HitCam } from './hitcam';
import { Minimap } from './minimap';
import { GameConsole, type ConsoleGameAPI } from './console';
import { createUI } from './ui';
import { attachTouchControls } from './touchControls';
import { getSelectedTankId, DEFAULT_TANK_ID } from './tanks';
import {
  NET_ABILITY_COOLDOWN_TOLERANCE_SEC,
  RemoteTankRig,
  ampShotToNetData,
  applyRemoteAbilityActivation,
  katyushaShotToNetData,
  kstamShotToNetData,
  readShotNetData,
  readTankNetState,
  shouldFreezeSimulationOnPause,
  shotFromNetData,
  type NetHooks,
} from './netplay';
import type {
  AirRaidNetSnapshot,
  NetAbilityType,
  NetMode,
  NetStartConfig,
  NetTeam,
  RaidNetEvent,
  ShotNetData,
  TankNetState,
} from '../net/types';
import { addSilver, computeKillReward, getSilver } from './economy';
import {
  DEFAULT_MODE_ID,
  evaluateMatchState,
  evaluateRoundState,
  evaluateSurvivalState,
  formatCountdown,
  getModeDef,
  sortScoreboardRows,
  type GameModeDef,
  type ScoreboardRow,
} from './modes';
import { resolveTankCollisionPair } from './collision';
import { shouldApplyRockDamage } from './envCollision';
import { isShotIntoSky, SKY_EASTER_MSG } from './damage';
import {
  canActivateAbility,
  computeGalixArcPosition,
  computeKatyushaHomingFlightTime,
  createSmokeRing,
  findNearestEnemyIndex,
  isKatyushaReconActive,
  isKatyushaReconEnemyInRange,
  isKatyushaTargetInDeadZone,
  isThermalActive,
  pruneSmokeClouds,
  solveArtilleryVelocity,
  stepKstamLock,
  type SmokeCloud,
} from './abilities';
import { createHangarShowcase } from './hangarStage';
import { createMenuShowcase } from './menuStage';
import {
  applyMenuOrbitDrag,
  applyMenuOrbitZoom,
  createMenuOrbitState,
  resolveMenuCameraPose,
  stepMenuOrbitState,
  type ResolvedOrbitCameraPose,
} from './menuOrbit';
import { recordPlayerDeath, recordPlayerHit, recordPlayerKill, recordPlayerShot } from './playerSkill';
import { recordMatchHistory } from './matchHistory';
import { applyDocumentLanguage, getLanguage, getMapText, getModeText, t } from './i18n';
import { getAccountSnapshot, recordMatchViaServer, subscribeAccount, claimTutorialRewardSilver, TUTORIAL_REWARD_SILVER } from '../firebase/accountStore';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { VisibilityController, resolveTankLod } from './visibility';
import { createFiringRangeWorld, FIRING_RANGE_SPAWN, FIRING_RANGE_TARGETS, type RangeTargetSpot } from './firingRange';
import {
  advanceTutorialTick,
  applyTutorialEvent,
  createTutorialSession,
  formatTutorialStepView,
  getCurrentTutorialStep,
  resolveStepVehicle,
  skipTutorialStep,
  type TutorialEvent,
  type TutorialHudTarget,
  type TutorialSession,
  type TutorialStepDef,
} from './tutorial';

const DEG = Math.PI / 180;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const wrapPi = (a: number) => {
  a = (a + Math.PI) % (Math.PI * 2);
  if (a < 0) a += Math.PI * 2;
  return a - Math.PI;
};

function detectSoftwareGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return false;
  }
}

export function initGame(mountEl: HTMLElement, netHooks: NetHooks = {}): () => void {
  const isSoftwareGl = detectSoftwareGl();

  const renderer = new THREE.WebGLRenderer({
    antialias: !isSoftwareGl,
    powerPreference: 'high-performance',
    preserveDrawingBuffer: isSoftwareGl,
  });
  renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 1.5));
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = !isSoftwareGl;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  mountEl.innerHTML = '';
  mountEl.appendChild(renderer.domElement);

  const onWebglContextLost = (e: Event) => {
    e.preventDefault();
  };
  const onWebglContextRestored = () => {
    applyGraphics();
    idleFrames = 0;
  };
  renderer.domElement.addEventListener('webglcontextlost', onWebglContextLost);
  renderer.domElement.addEventListener('webglcontextrestored', onWebglContextRestored);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xd2dde6);
  scene.fog = new THREE.Fog(0xcbd8e2, 450, 2600);
  const camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.3, 4500);
  audio.setListener(camera);

  const MAPS = [
    {
      id: 'hills',
      name: 'Холмы',
      desc: 'Открытая местность: холмы, рощи, лощины и небольшой городок. Дальние дистанции, укрытия за рельефом.',
      build: createWorld,
    },
    {
      id: 'city',
      name: 'Город',
      desc: 'Солнечный мегаполис: центральный парк с фонтаном, жилые многоэтажки и стеклянные башни на востоке, промзона с градирнями и контейнерами на западе. Широкие проспекты, прострелы и плотный городской бой.',
      build: createCityWorld,
    },
    {
      id: 'london',
      name: 'Лондон',
      desc: 'Лондон времён Блица 1940 года: разрушенные кирпичные кварталы, телефонные будки, противотанковые ежи и ночные налёты Люфтваффе.',
      build: createLondonWorld,
    },
    {
      id: 'paris',
      name: 'Париж',
      desc: 'Солнечный Париж: бульвары и османовские кварталы, Сена с каменными мостами, Эйфелева башня, Триумфальная арка на площади Звезды и Лувр со стеклянной пирамидой.',
      build: createParisWorld,
    },
    {
      id: 'moscow',
      name: 'Москва',
      desc: 'Заснеженная Москва: Красная площадь с кремлёвской стеной и Спасской башней, храм Василия Блаженного, ГУМ, сталинская высотка, панельные кварталы и замёрзшая река.',
      build: createMoscowWorld,
    },
    {
      id: 'firing_range',
      name: 'Учебный полигон',
      desc: 'Специализированный полигон для обучения вождению, стрельбе, разбору брони и спецтехнике.',
      build: createFiringRangeWorld,
    },
  ];

  let selectedMap = 'hills';
  let currentMap = 'hills';
  let world: GameWorld = createWorld(scene);
  setMap(world);

  const tank = new Tank(scene, world, {
    x: world.spawnPlayer.x,
    z: world.spawnPlayer.z,
    heading: 0,
    team: 'A',
    name: t('sbPlayerSelf', { name: 'Т-55' }),
    specId: getSelectedTankId(),
  });
  tank.isPlayer = true;

  const ballistics = new BallisticsSystem(scene, world);
  ballistics.addTarget(tank);

  const hangarShowcase = createHangarShowcase(renderer, isSoftwareGl);
  const previewTank = new Tank(hangarShowcase.scene, hangarShowcase.world, {
    x: 0,
    z: 0,
    heading: 0,
    specId: getSelectedTankId(),
  });
  previewTank.setDetailLevel('high', !isSoftwareGl);

  const menuShowcase = createMenuShowcase(renderer, isSoftwareGl);
  const menuTank = new Tank(menuShowcase.scene, menuShowcase.world, {
    x: 0,
    z: 0,
    heading: 0.22,
    specId: getSelectedTankId(),
  });
  menuTank.setDetailLevel('high', !isSoftwareGl);
  menuTank.turretYaw = 0.28;
  menuTank.root.updateMatrixWorld(true);

  const vis = new VisibilityController();

  function updateTankVisibilityAndLod() {
    vis.updateFromCamera(camera);
    if (hangarOpen) {
      previewTank.setDetailLevel('high', !isSoftwareGl);
      return;
    }
    if (state === 'menu') {
      menuTank.setDetailLevel('high', !isSoftwareGl);
      return;
    }
    const playerInSniper = state === 'play' && !spectating && mode === 'sniper' && !tank.spec.artillerySight;
    for (let i = 0; i < allTanksList.length; i++) {
      const tk = allTanksList[i];
      if (tk === tank && !spectating) {
        if (playerInSniper) {
          tk.setDetailLevel('culled', false);
          vis.stats.culledTanks++;
        } else {
          tk.setDetailLevel('high', true);
          vis.stats.visibleTanks++;
        }
        continue;
      }
      const p = tk.root.position;
      const rad = tk.isBoss ? 6.6 : 5.2;
      const inFrustum = vis.isSphereVisible(p.x, p.y + 1.5, p.z, rad);
      const effDist = vis.effectiveDistanceTo(p.x, p.y + 1.5, p.z);
      const tier = resolveTankLod(inFrustum, effDist, 1250);
      tk.setDetailLevel(tier, effDist < 115);
      if (tier === 'culled') {
        vis.stats.culledTanks++;
      } else {
        vis.stats.visibleTanks++;
        if (tier === 'low') vis.stats.lowLodTanks++;
        else if (tier === 'medium') vis.stats.medLodTanks++;
      }
    }
  }

  const bots: Bot[] = [];
  let boss: JuggernautBoss | null = null;
  let jugVictoryT = 0;
  const tankIds = new Map<Tank, string>();
  let nextTankSeq = 1;
  const getTankId = (t: Tank) => {
    let id = tankIds.get(t);
    if (!id) {
      id = t.isPlayer ? 'player' : `bot_${nextTankSeq++}`;
      tankIds.set(t, id);
    }
    return id;
  };
  getTankId(tank);

  function syncBoss(want: boolean) {
    if (want && !boss) {
      boss = new JuggernautBoss(scene, world, ballistics);
      getTankId(boss.tank);
    } else if (!want && boss) {
      boss.dispose();
      scene.remove(boss.tank.root);
      ballistics.targets = ballistics.targets.filter((t) => t !== boss!.tank);
      boss = null;
      $('bossBar').classList.add('hidden');
    }
  }

  const allTanksList: Tank[] = [];
  const teamATanks: Tank[] = [];
  const teamBTanks: Tank[] = [];
  const nonBossTanks: Tank[] = [];
  const aliveAlliesCache: Tank[] = [];

  let netActive = false;
  let netIsHost = false;
  let netLocalUid = '';
  let netLocalNickname = '';
  let netMode: NetMode = 'pvp';
  let netTankIdOverride: string | null = null;
  let netRespawnRequested = false;
  let netPrevOfflineMode: string = DEFAULT_MODE_ID;
  let netLocalSlot = 0;
  let netPlayerOrder: string[] = [];
  const remoteRigs = new Map<string, RemoteTankRig>();

  function isLondonCoopOnline(): boolean {
    return netActive && netMode === 'coop' && isLondonMap(currentMap);
  }

  function isAirRaidModeActive(): boolean {
    return isLondonWorld(world) && (isBombardmentMode(currentModeId) || netActive);
  }

  function isSurvivalModeActive(modeDef: GameModeDef): boolean {
    return !!(modeDef.survivalSeconds && modeDef.survivalSeconds > 0) || isLondonCoopOnline();
  }

  function getSurvivalDurationSec(modeDef: GameModeDef): number {
    return isLondonCoopOnline() ? AIR_RAID_CONFIG.phaseDurationSec : (modeDef.survivalSeconds ?? 0);
  }

  function canRespawnInMode(modeDef: GameModeDef): boolean {
    return isLondonCoopOnline() ? false : modeDef.respawns;
  }

  function canSpectateInMode(modeDef: GameModeDef): boolean {
    return isLondonCoopOnline() ? true : modeDef.spectatorOnDeath;
  }

  function getAirRaidOrderedTanks(): Tank[] {
    if (!netActive) return [tank];
    const ordered: Tank[] = [];
    const seen = new Set<Tank>();
    for (let i = 0; i < netPlayerOrder.length; i++) {
      const uid = netPlayerOrder[i];
      const tk = uid === netLocalUid ? tank : remoteRigs.get(uid)?.tank;
      if (tk && !seen.has(tk)) {
        seen.add(tk);
        ordered.push(tk);
      }
    }
    if (!seen.has(tank)) {
      seen.add(tank);
      ordered.push(tank);
    }
    for (const rig of remoteRigs.values()) {
      if (!seen.has(rig.tank)) {
        seen.add(rig.tank);
        ordered.push(rig.tank);
      }
    }
    return ordered;
  }

  function rebuildTankLists() {
    allTanksList.length = 0;
    teamATanks.length = 0;
    teamBTanks.length = 0;
    nonBossTanks.length = 0;
    allTanksList.push(tank);
    (tank.team === 'A' ? teamATanks : teamBTanks).push(tank);
    nonBossTanks.push(tank);
    for (let i = 0; i < bots.length; i++) {
      const bt = bots[i].tank;
      allTanksList.push(bt);
      nonBossTanks.push(bt);
      if (bt.team === 'A') teamATanks.push(bt);
      else teamBTanks.push(bt);
    }
    for (const rig of remoteRigs.values()) {
      allTanksList.push(rig.tank);
      nonBossTanks.push(rig.tank);
      if (rig.tank.team === 'A') teamATanks.push(rig.tank);
      else teamBTanks.push(rig.tank);
    }
    if (boss) {
      allTanksList.push(boss.tank);
      if (boss.tank.team === 'A') teamATanks.push(boss.tank);
      else teamBTanks.push(boss.tank);
    }
  }

  function countAlive(list: Tank[]): number {
    let n = 0;
    for (let i = 0; i < list.length; i++) if (list[i].alive) n++;
    return n;
  }

  interface RangeDummyEntry {
    bot: Bot;
    spot: RangeTargetSpot;
    respawnAt: number;
  }
  const rangeDummyMap = new Map<RangeTargetSpot['id'], RangeDummyEntry>();
  const tankRangeId = new WeakMap<Tank, RangeTargetSpot['id']>();

  function syncTeamRoster(modeDef: GameModeDef) {
    if (modeDef.id === 'tutorial_range') {
      syncBoss(false);
      for (let i = bots.length - 1; i >= 0; i--) {
        scene.remove(bots[i].tank.root);
        ballistics.targets = ballistics.targets.filter((t) => t !== bots[i].tank);
        bots.splice(i, 1);
      }
      rangeDummyMap.clear();
      const spots = Object.values(FIRING_RANGE_TARGETS);
      for (let i = 0; i < spots.length; i++) {
        const spot = spots[i];
        const b = new Bot(scene, world, ballistics, 'B', i, spot.specId);
        getTankId(b.tank);
        tankRangeId.set(b.tank, spot.id);
        bots.push(b);
        rangeDummyMap.set(spot.id, { bot: b, spot, respawnAt: 0 });
      }
      rebuildTankLists();
      syncMarkers();
      return;
    }
    rangeDummyMap.clear();
    syncBoss(!!modeDef.boss);
    let wantAllies = Math.max(0, modeDef.teamSize - 1);
    let wantEnemies = modeDef.boss ? 0 : Math.max(0, modeDef.enemyCount ?? modeDef.teamSize);
    if (netActive) {
      // Online matches fill teams with real players; only non-London coop uses AI bots.
      wantAllies = 0;
      wantEnemies = netMode === 'coop' && !isLondonMap(currentMap) ? 3 : 0;
    }

    const removeExtra = (team: 'A' | 'B', keep: number) => {
      let seen = 0;
      for (let i = 0; i < bots.length; ) {
        if (bots[i].team !== team) {
          i++;
          continue;
        }
        seen++;
        if (seen > keep) {
          scene.remove(bots[i].tank.root);
          ballistics.targets = ballistics.targets.filter((t) => t !== bots[i].tank);
          bots.splice(i, 1);
        } else {
          i++;
        }
      }
    };

    removeExtra('A', wantAllies);
    removeExtra('B', wantEnemies);

    while (bots.filter((b) => b.team === 'A').length < wantAllies) {
      const idx = bots.filter((b) => b.team === 'A').length + 1;
      const b = new Bot(scene, world, ballistics, 'A', idx);
      getTankId(b.tank);
      bots.push(b);
    }
    while (bots.filter((b) => b.team === 'B').length < wantEnemies) {
      const idx = bots.filter((b) => b.team === 'B').length;
      const specId = modeDef.randomEnemyTanks ? pickRandomBotTankId() : DEFAULT_TANK_ID;
      const b = new Bot(scene, world, ballistics, 'B', idx, specId);
      getTankId(b.tank);
      bots.push(b);
    }
    rebuildTankLists();
    syncMarkers();
  }

  const SNIPER_FOV = [14, 7, 3.5];
  const BINOC_FOV = [18, 9, 4.5];
  const flags = { ai: true, timeScale: 1, fps: false, svCheats: false, enemyHighlight: false };
  function syncMarkers() {
    for (let i = 0; i < bots.length; i++) {
      bots[i].syncMarker(tank.team, flags.enemyHighlight);
    }
    for (const rig of remoteRigs.values()) {
      rig.syncPlate(tank.team, flags.enemyHighlight);
    }
  }
  function enforceCheatsOff() {
    flags.svCheats = false;
    tank.god = false;
    flags.ai = true;
    flags.timeScale = 1;
    flags.enemyHighlight = false;
    syncMarkers();
  }

  syncTeamRoster(getModeDef(DEFAULT_MODE_ID));
  const allTanks = () => allTanksList.slice();
  const tanksOf = (team: 'A' | 'B') => (team === 'A' ? teamATanks.slice() : teamBTanks.slice());

  let composer: EffectComposer | null = null;
  let renderPass: RenderPass | null = null;
  let bloomPass: UnrealBloomPass | null = null;
  let gradePass: ShaderPass | null = null;
  if (!isSoftwareGl) {
    try {
      const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType });
      composer = new EffectComposer(renderer, rt);
      renderPass = new RenderPass(scene, camera);
      composer.addPass(renderPass);
      bloomPass = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.45, 0.55, 1.0);
      composer.addPass(bloomPass);
      gradePass = new ShaderPass({
        uniforms: { tDiffuse: { value: null }, sat: { value: 1 }, tint: { value: new THREE.Vector3(1, 1, 1) } },
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader:
          'uniform sampler2D tDiffuse; uniform float sat; uniform vec3 tint; varying vec2 vUv; void main(){ vec4 c = texture2D(tDiffuse, vUv); if (any(isnan(c.rgb)) || any(isinf(c.rgb))) c.rgb = vec3(0.0); c.rgb = clamp(c.rgb, vec3(0.0), vec3(8.0)); float l = dot(c.rgb, vec3(0.2126, 0.7152, 0.0722)); gl_FragColor = vec4(mix(vec3(l), c.rgb, sat) * tint, c.a); }',
      });
      composer.addPass(gradePass);
      composer.addPass(new OutputPass());
    } catch {
      composer = null;
      renderPass = null;
    }
  }
  let state: 'menu' | 'play' | 'pause' | 'matchEnd' | 'benchmark' = 'menu';
  let cachedSceneEnv: THREE.Texture | null = scene.environment;
  let idleFrames = 0;
  let hangarOpen = false;
  let battleStarted = false;
  let currentModeId = DEFAULT_MODE_ID;
  let matchEnded = false;
  let matchRecorded = false;
  let survivalRemaining = 0;
  let survivalElapsed = 0;
  let teamAKills = 0;
  let teamBKills = 0;
  let teamARounds = 0;
  let teamBRounds = 0;
  let roundNum = 1;
  let roundPhase: 'active' | 'intermission' = 'active';
  let roundEndT = 0;
  let pendingRoundMatchWinner: { winner: 'A' | 'B'; victorySilver: number } | null = null;
  let spectating = false;
  let spectateIdx = 0;
  let spectateTarget: Tank | null = null;
  let simTime = 0;
  let tutorialSession: TutorialSession | null = null;
  let tutPrevModeId: string = DEFAULT_MODE_ID;
  let tutPrevMapId = 'hills';
  let tutCollapsed = false;
  let tutHintPulseEnd = 0;
  let tutApsShootTimer = 1.4;
  let tutSmokeRefreshTimer = 0;
  const tutLastPos = new THREE.Vector3();
  let tutHasLastPos = false;
  let tutLastHullHeading = 0;
  let tutLastTurretYaw = 0;
  let tutCardCacheKey = '';
  let tutSpotEls: HTMLElement[] = [];
  let tutArrowCacheKey = '';
  let tutLastCardHeight = -1;
  let tutTypeFullText = '';
  let tutTypeSourceKey = '';
  let tutTypeShown = 0;
  let tutTypeTimer = 0;
  let tutHintForced = false;
  const tutPrefersReducedMotion =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false;
  let cutsceneActive = false;
  let cutsceneElapsed = 0;
  let cutsceneBomberSfxPlayed = false;
  const bombStrikes: BombStrike[] = [];
  let airRaidState: AirRaidState = createAirRaidState();
  let bombersRetreating = false;
  const smokeClouds: SmokeCloud[] = [];
  let smokeEmitAcc = 0;
  interface GalixGrenadeFlight {
    mesh: THREE.Mesh;
    sx: number;
    sy: number;
    sz: number;
    ex: number;
    ey: number;
    ez: number;
    age: number;
    duration: number;
    trailAcc: number;
  }
  const galixGrenades: GalixGrenadeFlight[] = [];
  const galixCanisterGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.34, 8);
  const galixCanisterMat = new THREE.MeshStandardMaterial({
    color: 0x3b4436,
    roughness: 0.55,
    metalness: 0.45,
    emissive: new THREE.Color(0x50d4ff),
    emissiveIntensity: 0.45,
  });
  function clearGalixGrenades() {
    for (let i = 0; i < galixGrenades.length; i++) {
      scene.remove(galixGrenades[i].mesh);
    }
    galixGrenades.length = 0;
  }
  const ramCooldowns = new Map<string, number>();
  const rockCooldowns = new Map<string, number>();
  let matchSilverEarned = 0;
  let matchShots = 0;
  let matchHits = 0;
  let matchPens = 0;
  let matchDamageDealt = 0;
  let scoreboardOpen = false;
  let mode: 'third' | 'sniper' | 'binoc' = 'third';
  let zoomIdx = 0;
  let fovCur = 60;
  let camDist = 14;
  let ballComp = false;
  let kick = 0;
  let shake = 0;
  let locked = false;
  let fallback = false;
  let mouseDown = false;
  let fireQueued = false;
  let kills = 0;
  let playerDeadT = 0;
  let msgT = 0;
  let lastSkyMsgTime = -10;
  let menuAngle = 0;
  let menuTime = 0;
  const menuOrbit = createMenuOrbitState(0.58, 0.22, 11.4);
  const menuCamPose: ResolvedOrbitCameraPose = resolveMenuCameraPose(
    menuOrbit,
    menuShowcase.heightAt,
    menuShowcase.cameraColliders,
  );
  let menuOrbitPointerId: number | null = null;
  let menuOrbitLastX = 0;
  let menuOrbitLastY = 0;
  let consoleOpen = false;
  const keys: Record<string, boolean> = Object.create(null);
  const cam = { yaw: 0, pitch: 0.2 };
  const aim = { yaw: 0, elev: 0, point: new THREE.Vector3(), range: null as number | null };
  const mgAim = { yaw: 0, elev: 0 };
  let binocFrozen = false;
  let kstamHolding = false;
  let kstamLockProg = 0;
  let kstamLockTarget: Tank | null = null;
  let kstamLockedAnnounced = false;
  let kstamTickAcc = 0;
  let lastThermalOn = false;
  let touchCtl: ReturnType<typeof attachTouchControls> | null = null;
  const isArtilleryMode = () => mode === 'sniper' && Boolean(tank.spec.artillerySight);
  let artyAlt = 78;
  const artyTarget = new THREE.Vector3();
  let artyViewYaw = 0;
  let artyLastFlightT = 0;
  let artyLastSpread = 0;
  const artyAimGroup = new THREE.Group();
  const artySpreadGeo = new THREE.RingGeometry(0.88, 1.0, 48);
  artySpreadGeo.rotateX(-Math.PI / 2);
  const artySpreadMat = new THREE.MeshBasicMaterial({
    color: 0xffd27a,
    transparent: true,
    opacity: 0.78,
    side: THREE.DoubleSide,
    depthWrite: false,
    depthTest: false,
  });
  const artySpreadRing = new THREE.Mesh(artySpreadGeo, artySpreadMat);
  const artySplashGeo = new THREE.RingGeometry(0.92, 1.0, 48);
  artySplashGeo.rotateX(-Math.PI / 2);
  const artySplashMat = new THREE.MeshBasicMaterial({
    color: 0xff6a4a,
    transparent: true,
    opacity: 0.52,
    side: THREE.DoubleSide,
    depthWrite: false,
    depthTest: false,
  });
  const artySplashRing = new THREE.Mesh(artySplashGeo, artySplashMat);
  const artyCenterGeo = new THREE.CircleGeometry(0.65, 20);
  artyCenterGeo.rotateX(-Math.PI / 2);
  const artyCenterDot = new THREE.Mesh(artyCenterGeo, artySpreadMat);
  artyAimGroup.add(artySpreadRing, artySplashRing, artyCenterDot);
  artyAimGroup.renderOrder = 950;
  artyAimGroup.visible = false;
  scene.add(artyAimGroup);
  interface PendingArtilleryBurst {
    fireAt: number;
    owner: Tank;
    targetPos: THREE.Vector3;
    flightTime: number;
    spreadRad: number;
    shot: {
      speed: number;
      caliber: number;
      penetrationMm: number;
      maxRange: number;
      type: string;
      gunDamage?: number;
      isHe?: boolean;
      splashDamage?: number;
      splashRadius?: number;
      pinpoint?: boolean;
    };
  }
  const pendingArtilleryBursts: PendingArtilleryBurst[] = [];
  interface PendingKatyushaSalvo {
    owner: Tank;
    targetPos: THREE.Vector3;
    targetTank: Tank | null;
    remaining: number;
    nextFireAt: number;
    interval: number;
    flightTime: number;
    spreadRad: number;
    salvoId: number;
    homing: boolean;
  }
  let pendingKatyushaSalvo: PendingKatyushaSalvo | null = null;
  let wasKatyushaReloading = false;
  let lastKatyushaWarnAt = -10;
  let katyushaLockedTarget: Tank | null = null;

  const hitcam = new HitCam($<HTMLCanvasElement>('hitcam'));
  const minimap = new Minimap($<HTMLCanvasElement>('minimap'));
  minimap.setWorld(world);

  function syncVisualGrade() {
    const expBias = settings.exposureBias || 1;
    const satBias = settings.colorSaturation || 1;
    if (hangarOpen) {
      renderer.toneMappingExposure = hangarShowcase.world.exposure * expBias;
      if (gradePass) {
        gradePass.uniforms.sat.value = hangarShowcase.world.grade.sat * satBias;
        gradePass.uniforms.tint.value.set(...hangarShowcase.world.grade.tint);
      }
    } else if (state === 'menu') {
      renderer.toneMappingExposure = menuShowcase.world.exposure * expBias;
      if (gradePass) {
        gradePass.uniforms.sat.value = menuShowcase.world.grade.sat * satBias;
        gradePass.uniforms.tint.value.set(...menuShowcase.world.grade.tint);
      }
    } else {
      renderer.toneMappingExposure = world.exposure * expBias;
      if (gradePass) {
        gradePass.uniforms.sat.value = world.grade.sat * satBias;
        gradePass.uniforms.tint.value.set(...world.grade.tint);
      }
    }
  }

  function applyGraphics() {
    idleFrames = 0;
    const sun = world.sun;
    const dprCap = settings.dprCap || 1.5;
    const pr = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, dprCap) * settings.resolution;
    renderer.setPixelRatio(pr);
    renderer.setSize(innerWidth, innerHeight);
    if (composer) {
      composer.setPixelRatio(pr);
      composer.setSize(innerWidth, innerHeight);
    }
    sun.castShadow = !isSoftwareGl && settings.shadows !== 'off';
    menuShowcase.world.sun.castShadow = !isSoftwareGl && settings.shadows !== 'off';
    hangarShowcase.world.sun.castShadow = !isSoftwareGl && settings.shadows !== 'off';

    const shadowSizes: Record<GameSettings['shadows'], number> = {
      off: 512,
      low: 512,
      medium: 1024,
      high: 2048,
      ultra: 4096,
    };
    const ms = shadowSizes[settings.shadows] || 1024;
    const nextShadowType =
      settings.shadowType === 'basic'
        ? THREE.BasicShadowMap
        : settings.shadowType === 'pcf'
          ? THREE.PCFShadowMap
          : THREE.PCFSoftShadowMap;
    const shadowTypeChanged = !isSoftwareGl && renderer.shadowMap.type !== nextShadowType;
    if (shadowTypeChanged) {
      renderer.shadowMap.type = nextShadowType;
      renderer.shadowMap.needsUpdate = true;
    }
    const disposeShadowMap = (light: THREE.DirectionalLight) => {
      if (light.shadow.map) {
        light.shadow.map.dispose();
        (light.shadow as { map: THREE.WebGLRenderTarget | null }).map = null;
      }
    };
    if (!isSoftwareGl && (sun.shadow.mapSize.x !== ms || shadowTypeChanged || !sun.castShadow)) {
      sun.shadow.mapSize.set(ms, ms);
      disposeShadowMap(sun);
    }
    if (!isSoftwareGl && (shadowTypeChanged || !menuShowcase.world.sun.castShadow)) {
      disposeShadowMap(menuShowcase.world.sun);
      renderer.shadowMap.needsUpdate = true;
    }
    if (!isSoftwareGl && (shadowTypeChanged || !hangarShowcase.world.sun.castShadow)) {
      disposeShadowMap(hangarShowcase.world.sun);
      renderer.shadowMap.needsUpdate = true;
    }
    if (bloomPass) bloomPass.strength = settings.bloom;
    world.setGrass(settings.grass);
    const f = ({ low: 0.4, medium: 0.7, high: 1, ultra: 1.28 } as const)[settings.drawDist] || 1;
    (scene.fog as THREE.Fog).far = world.fogFar * f;
    (scene.fog as THREE.Fog).near = world.fogNear * Math.min(1, f);
    vis.setLodScale(settings.lodScale);
    ballistics.fx.setDensity(settings.particles);
    if (cachedSceneEnv) {
      scene.environment = settings.envReflections ? cachedSceneEnv : null;
    }
    syncVisualGrade();
    $('fps').style.display = flags.fps || settings.showFps ? 'block' : 'none';
    $('vignette').style.display = settings.vignette ? 'block' : 'none';
    $('help').style.display = settings.hints && settings.controlMode !== 'touch' ? 'block' : 'none';
    $('hitcam').dataset.on = settings.hitcam ? '1' : '0';
    if (!settings.hitcam) hitcam.hide();
    updateHelp();
    if (state !== 'menu') resizeScope();
  }

  function updateHelp() {
    const K = settings.keys;
    const lang = getLanguage();
    const n = (c: string) => keyName(c, lang).toUpperCase();
    if (lang === 'sr') {
      $('help').innerHTML =
        `<b>${n(K.forward)}/${n(K.back)}</b> gas/rikverc &nbsp; <b>${n(K.left)}/${n(K.right)}</b> skretanje &nbsp; <b>${n(K.brake)}</b> kočnica<br>` +
        `<b>MIŠ</b> nišan &nbsp; <b>LKM</b> top &nbsp; <b>${n(K.mg)}</b> mitraljez &nbsp; <b>R</b> pojas &nbsp; <b>${n(K.ability)}</b> sposobnost<br>` +
        `<b>${n(K.sniper)}</b> nišan &nbsp; <b>${n(K.binoc)}</b> dvogled &nbsp; <b>${n(K.comp)}</b> računar &nbsp; <b>TAB</b> rezultat &nbsp; <b>ESC</b> pauza`;
    } else if (lang === 'en') {
      $('help').innerHTML =
        `<b>${n(K.forward)}/${n(K.back)}</b> throttle/reverse &nbsp; <b>${n(K.left)}/${n(K.right)}</b> steer &nbsp; <b>${n(K.brake)}</b> brake<br>` +
        `<b>MOUSE</b> aim &nbsp; <b>LMB</b> cannon &nbsp; <b>${n(K.mg)}</b> machine gun &nbsp; <b>R</b> reload MG &nbsp; <b>${n(K.ability)}</b> ability<br>` +
        `<b>${n(K.sniper)}</b> scope &nbsp; <b>${n(K.binoc)}</b> binoculars &nbsp; <b>${n(K.comp)}</b> ballistic comp &nbsp; <b>TAB</b> scoreboard &nbsp; <b>ESC</b> pause`;
    } else {
      $('help').innerHTML =
        `<b>${n(K.forward)}/${n(K.back)}</b> газ/реверс &nbsp; <b>${n(K.left)}/${n(K.right)}</b> поворот &nbsp; <b>${n(K.brake)}</b> тормоз<br>` +
        `<b>МЫШЬ</b> прицел &nbsp; <b>ЛКМ</b> орудие &nbsp; <b>${n(K.mg)}</b> пулемёт &nbsp; <b>R</b> лента &nbsp; <b>${n(K.ability)}</b> способность<br>` +
        `<b>${n(K.sniper)}</b> прицел &nbsp; <b>${n(K.binoc)}</b> бинокль &nbsp; <b>${n(K.comp)}</b> вычисл. &nbsp; <b>TAB</b> счёт &nbsp; <b>ESC</b> пауза`;
    }
  }

  const GFX_KEYS = new Set([
    'fpsLimit',
    'shadows',
    'shadowType',
    'post',
    'bloom',
    'grass',
    'drawDist',
    'resolution',
    'dprCap',
    'lodScale',
    'particles',
    'envReflections',
    'colorSaturation',
    'exposureBias',
    'vignette',
    'showFps',
    'hitcam',
    'hints',
    'keys',
    'controlMode',
    'touchSens',
    'language',
    '*',
  ]);
  function getPlayerTankDisplayName(): string {
    const nick = getAccountSnapshot().profile?.nickname;
    return nick ? `${nick} (${tank.spec.name})` : t('sbPlayerSelf', { name: tank.spec.name });
  }

  const unsubSettings = onSettings((k) => {
    if (k === 'language' || k === '*') {
      if (k === 'language') {
        ui.noteAuthLanguageChange();
      }
      applyDocumentLanguage();
      ui.updateAllStaticTexts();
      updateHelp();
      tank.name = getPlayerTankDisplayName();
      if (k === '*') {
        if (state === 'menu' && !hangarOpen) {
          ui.syncOnboarding();
        }
      } else if (ui.currentScreen) {
        ui.show(ui.currentScreen);
      }
    }
    if (k === 'controlMode' || k === '*') {
      document.body.dataset.control = settings.controlMode;
      touchCtl?.reset();
      if (settings.controlMode === 'touch') {
        if (document.pointerLockElement) document.exitPointerLock();
        if (state === 'play') locked = true;
      } else if (state === 'play') {
        locked = document.pointerLockElement === renderer.domElement || fallback || isSoftwareGl;
      }
    }
    if (k === 'language' || k === 'controlMode' || k === 'keys' || k === '*') {
      updateTutorialCardUi(true);
    }
    if (GFX_KEYS.has(k)) applyGraphics();
  });

  function applyMenuShowcaseLook() {
    syncVisualGrade();
  }

  function clampShowcaseYaw(tk: Tank, desiredYaw: number, scale = 0.78): number {
    const lim = tk.spec.casemateTraverseRad;
    return lim ? clamp(desiredYaw, -lim * scale, lim * scale) : desiredYaw;
  }

  function syncMenuTank(tankId: string) {
    menuTank.reset(0, 0, 0.22, tankId);
    menuTank.setDetailLevel('high', !isSoftwareGl);
    const lim = menuTank.spec.casemateTraverseRad;
    menuTank.turretYaw = lim
      ? clampShowcaseYaw(menuTank, Math.sin(menuTime * 0.42) * 0.16)
      : 0.28 + Math.sin(menuTime * 0.42) * 0.14;
    if (menuTank.spec.id === 'katyusha') menuTank.gunElev = 0.34;
    menuTank.root.updateMatrixWorld(true);
  }

  function applyMapLook() {
    world.createEnvironment(renderer);
    cachedSceneEnv = scene.environment;
    scene.environment = settings.envReflections ? cachedSceneEnv : null;
    (scene.background as THREE.Color).setHex(world.background);
    (scene.fog as THREE.Fog).color.setHex(world.fogColor);
    syncVisualGrade();
  }

  function loadMap(id: string) {
    const def = MAPS.find((x) => x.id === id);
    if (!def || id === currentMap) {
      selectedMap = id;
      return;
    }
    const old = world;
    world = def.build(scene);
    currentMap = selectedMap = id;
    setMap(world);
    ballistics.setWorld(world);
    tank.world = world;
    for (const b of bots) {
      b.world = world;
      b.tank.world = world;
    }
    if (boss) {
      boss.world = world;
      boss.tank.world = world;
    }
    old.dispose();
    if (state !== 'menu' || hangarOpen) applyMapLook();
    else applyMenuShowcaseLook();
    applyGraphics();
    smokeClouds.length = 0;
    clearGalixGrenades();
    playerDeadT = 0;
    deadEl.style.display = 'none';
    spectating = false;
    spectateTarget = null;
    spectateIdx = 0;
    $('spectatorBar').classList.add('hidden');
    hudCache.specVisible = false;
    tank.reset(world.spawnPlayer.x, world.spawnPlayer.z, 0, getSelectedTankId());
    for (const b of bots) b.respawn();
    if (boss) boss.respawn();
    minimap.setWorld(world);
    battleStarted = false;
  }

  function isLondonWorld(w: GameWorld): w is LondonWorld {
    return 'setBlitzAtmosphere' in w;
  }

  function hideCutsceneOverlay() {
    document.body.classList.remove('cutscene-active');
    const ov = $('cutsceneOverlay');
    if (ov) ov.classList.add('hidden');
    const top = $('cutsceneTopCaption');
    const cen = $('cutsceneCenterCaption');
    if (top) {
      top.textContent = '';
      top.style.opacity = '0';
    }
    if (cen) {
      cen.textContent = '';
      cen.style.opacity = '0';
    }
  }

  function syncCutsceneDom(cs: ReturnType<typeof stepCutscene>) {
    const ov = $('cutsceneOverlay');
    const top = $('cutsceneTopCaption');
    const cen = $('cutsceneCenterCaption');
    if (cs.phase === 'combat') {
      hideCutsceneOverlay();
      return;
    }
    document.body.classList.add('cutscene-active');
    if (ov) ov.classList.remove('hidden');
    if (top) {
      top.textContent = cs.topCaptionKey ? t(cs.topCaptionKey) : '';
      top.style.opacity = cs.topCaptionAlpha.toFixed(3);
    }
    if (cen) {
      cen.textContent = cs.centerCaptionKey ? t(cs.centerCaptionKey) : '';
      cen.style.opacity = cs.centerCaptionAlpha.toFixed(3);
    }
  }

  function emitAirBombExplosion(x: number, groundY: number, z: number, radius: number) {
    const scale = Math.max(0.8, radius / 8);
    ballistics.fx.emit({
      additive: true,
      x,
      y: groundY + 1.4,
      z,
      life: 0.55,
      s0: 6 * scale,
      s1: 22 * scale,
      r: 1,
      g: 0.62,
      b: 0.16,
      a: 1,
    });
    for (let k = 0; k < 10; k++) {
      const ang = (k / 10) * Math.PI * 2 + Math.random() * 0.4;
      const spd = (4 + Math.random() * 10) * scale;
      ballistics.fx.emit({
        additive: k < 5,
        x: x + Math.cos(ang) * 1.6,
        y: groundY + 0.8 + Math.random() * 1.2,
        z: z + Math.sin(ang) * 1.6,
        vx: Math.cos(ang) * spd,
        vy: 5 + Math.random() * 12,
        vz: Math.sin(ang) * spd,
        life: k < 5 ? 0.55 + Math.random() * 0.25 : 1.45 + Math.random() * 0.8,
        s0: k < 5 ? 2.4 * scale : 3.2 * scale,
        s1: k < 5 ? 7.5 * scale : 13.5 * scale,
        r: k < 5 ? 1 : 0.18,
        g: k < 5 ? 0.48 : 0.14,
        b: k < 5 ? 0.12 : 0.13,
        a: k < 5 ? 0.95 : 0.82,
        grav: k < 5 ? -10 : 1.5,
      });
    }
  }

  function updateModeScoreHud() {
    const activeMode = getModeDef(currentModeId);
    const isTut = activeMode.id === 'tutorial_range';
    const isBomb = isBombardmentMode(activeMode.id);
    const isCoopLondon = isLondonCoopOnline();
    const aliveStr = isBomb
      ? t('aliveSolo')
      : isCoopLondon
        ? String(countAlive(teamATanks))
        : countAlive(teamATanks) + ' v ' + countAlive(teamBTanks);
    $('alive').textContent = aliveStr;
    hudCache.alive = aliveStr;
    const isSurvival = isSurvivalModeActive(activeMode);
    document.body.classList.toggle('bombardment-active', isBomb || isCoopLondon);
    $('modeScore').classList.toggle('bombardment-mode', isBomb || isCoopLondon);
    $('modeScoreTeams').classList.toggle('hidden', isSurvival || isTut);
    $('modeScoreSurvival').classList.toggle('hidden', !isSurvival);

    const isB = tank.team === 'B';
    const myKills = isB ? teamBKills : teamAKills;
    const oppKills = isB ? teamAKills : teamBKills;
    const myRounds = isB ? teamBRounds : teamARounds;
    const oppRounds = isB ? teamARounds : teamBRounds;

    if (isTut) {
      $('modeTitleHud').textContent = t('tutHudModeLabel');
    } else if (isSurvival) {
      $('modeTitleHud').textContent = getModeText(activeMode.id).name.toUpperCase();
      const timerTxt = formatCountdown(survivalRemaining);
      const urgent = survivalRemaining <= 30;
      $('survivalTimerHud').textContent = timerTxt;
      $('survivalTimerHud').classList.toggle('urgent', urgent);
      const fragsLabel = t('hudFragsVal', { n: kills });
      $('survivalKillsHud').textContent = fragsLabel;
      hudCache.survivalTimer = timerTxt;
      hudCache.survivalUrgent = urgent;
      hudCache.survivalKills = fragsLabel;
    } else if (activeMode.roundsToWin > 0) {
      $('modeTitleHud').textContent = t('hudRoundTitle', {
        mode: getModeText(activeMode.id).name.toUpperCase(),
        round: roundNum,
      });
      $('teamAKills').textContent = String(myRounds);
      $('teamBKills').textContent = String(oppRounds);
      $('modeGoalHud').textContent = `/ ${activeMode.roundsToWin}`;
    } else if (activeMode.boss) {
      $('modeTitleHud').textContent = getModeText(activeMode.id).name.toUpperCase();
      $('teamAKills').textContent = String(myKills);
      $('teamBKills').textContent = String(oppKills);
      $('modeGoalHud').textContent = t('hudGoalDestroyMaus');
    } else if (activeMode.targetKills > 0) {
      $('modeTitleHud').textContent = getModeText(activeMode.id).name.toUpperCase();
      $('teamAKills').textContent = String(myKills);
      $('teamBKills').textContent = String(oppKills);
      $('modeGoalHud').textContent = `/ ${activeMode.targetKills}`;
    } else {
      $('modeTitleHud').textContent = getModeText(activeMode.id).name.toUpperCase();
      $('teamAKills').textContent = String(myKills);
      $('teamBKills').textContent = String(oppKills);
      $('modeGoalHud').textContent = t('hudGoalFreeBattle');
    }
  }

  function showRoundBanner(text: string | null, color = '#ffd27a') {
    const elB = $('roundBanner');
    if (!text) {
      elB.classList.add('hidden');
      return;
    }
    elB.textContent = text;
    elB.style.color = color;
    elB.classList.remove('hidden');
  }

  function startRound(isFirstRound: boolean) {
    const activeMode = getModeDef(currentModeId);
    const chosenTankId = netTankIdOverride || getSelectedTankId();
    ballistics.clear();
    pendingArtilleryBursts.length = 0;
    pendingKatyushaSalvo = null;
    wasKatyushaReloading = false;
    katyushaLockedTarget = null;
    artyAimGroup.visible = false;
    smokeClouds.length = 0;
    clearGalixGrenades();
    smokeEmitAcc = 0;
    ramCooldowns.clear();
    rockCooldowns.clear();
    if (isFirstRound) world.resetTrees?.();
    const playerSpawn = netActive
      ? (tank.team === 'A' ? world.spawnA(netLocalSlot % 6) : world.spawnB(netLocalSlot % 6))
      : (tank.team === 'A' ? world.spawnPlayer : world.spawnB(0));
    const h0 = playerSpawn.heading || 0;
    tank.reset(playerSpawn.x, playerSpawn.z, h0, chosenTankId);
    tank.name = netActive && netLocalNickname ? netLocalNickname : getPlayerTankDisplayName();
    if (isFirstRound) {
      tank.matchKills = 0;
      tank.matchDeaths = 0;
      tank.matchAssists = 0;
      survivalRemaining = getSurvivalDurationSec(activeMode);
      survivalElapsed = 0;
    }
    $('mv').textContent = String(tank.stats.muzzleVelocity);
    if (boss) {
      boss.respawn();
      boss.tank.matchKills = 0;
      boss.tank.matchDeaths = 0;
      boss.tank.matchAssists = 0;
    }
    jugVictoryT = 0;
    $('victoryBanner').classList.add('hidden');
    if (activeMode.id === 'tutorial_range') {
      resetTutorialBots(getCurrentTutorialStep(tutorialSession));
      tutLastPos.copy(tank.root.position);
      tutHasLastPos = true;
      tutLastHullHeading = tank.heading;
      tutLastTurretYaw = tank.turretWorldYaw;
      tutApsShootTimer = 1.4;
      tutSmokeRefreshTimer = 0;
    } else {
      for (const b of bots) {
        b.respawn({
          randomTank: !!(activeMode.randomEnemyTanks && b.team === 'B'),
          avoidPos: activeMode.survivalSeconds && b.team === 'B' ? tank.root.position : undefined,
        });
        if (isFirstRound) {
          b.tank.matchKills = 0;
          b.tank.matchDeaths = 0;
          b.tank.matchAssists = 0;
        }
      }
      syncMarkers();
    }
    spectating = false;
    spectateTarget = null;
    spectateIdx = 0;
    $('spectatorBar').classList.add('hidden');
    hudCache.specVisible = false;
    $('bossBar').classList.add('hidden');
    hudCache.bossVisible = false;
    playerDeadT = 0;
    $('dead').style.display = 'none';
    aim.yaw = h0;
    aim.elev = 0;
    mgAim.yaw = h0;
    mgAim.elev = 0;
    cam.yaw = h0;
    cam.pitch = 0.2;
    mode = 'third';
    fovCur = settings.fov;
    binocFrozen = false;
    kstamHolding = false;
    kstamLockProg = 0;
    kstamLockTarget = null;
    kstamLockedAnnounced = false;
    kstamTickAcc = 0;
    clearThermalVisuals();
    el.kstamReticle.classList.add('hidden');
    hitcam.hide();
    roundPhase = 'active';
    roundEndT = 0;
    pendingRoundMatchWinner = null;
    showRoundBanner(null);
    msgT = 0;
    lastSkyMsgTime = -10;
    $('msg').style.opacity = '0';
    $('msg').textContent = '';
    updateModeScoreHud();
    minimap.update(allTanksList, tank, cam.yaw, spectateTarget, 0, true);
    bombStrikes.length = 0;
    airRaidState = createAirRaidState();
    bombersRetreating = false;
    if (isFirstRound && !netActive && isLondonMap(currentMap) && isBombardmentMode(currentModeId)) {
      cutsceneActive = true;
      cutsceneElapsed = 0;
      cutsceneBomberSfxPlayed = false;
      if (isLondonWorld(world)) {
        world.setBlitzAtmosphere(0);
        world.updateCutsceneBombers(0, 0, false);
        world.syncBombVisuals([], simTime);
      }
    } else {
      cutsceneActive = false;
      cutsceneElapsed = 0;
      cutsceneBomberSfxPlayed = false;
      hideCutsceneOverlay();
      if (isLondonWorld(world)) {
        world.setBlitzAtmosphere(1);
        world.updateCutsceneBombers(1, 0, false);
        world.syncBombVisuals([], simTime);
      }
    }
    if (activeMode.roundsToWin > 0) {
      showMsg(t('msgRoundToast', { round: roundNum }), '#ffd27a');
    }
  }

  function syncBattleMusic() {
    const activeMode = getModeDef(currentModeId);
    if (state === 'play' && !matchEnded && activeMode.boss && boss && boss.alive) {
      audio.music('boss');
    } else if (state === 'play') {
      audio.music('off');
    }
  }

  function newBattle() {
    const activeMode = getModeDef(currentModeId);
    syncTeamRoster(activeMode);
    if (!activeMode.allowCheats || !flags.svCheats) {
      enforceCheatsOff();
    }
    kills = 0;
    teamAKills = 0;
    teamBKills = 0;
    teamARounds = 0;
    teamBRounds = 0;
    roundNum = 1;
    matchSilverEarned = 0;
    matchShots = 0;
    matchHits = 0;
    matchPens = 0;
    matchDamageDealt = 0;
    matchEnded = false;
    matchRecorded = false;
    setScoreboardOpen(false);
    $('silverToasts').innerHTML = '';
    $('feed').innerHTML = '';
    startRound(true);
    battleStarted = true;
    syncBattleMusic();
  }

  function spawnBot(team: 'A' | 'B') {
    const idx = bots.filter((b) => b.team === team).length + (team === 'A' ? 1 : 0);
    const b = new Bot(scene, world, ballistics, team, idx);
    getTankId(b.tank);
    const fwd = new THREE.Vector3(Math.sin(cam.yaw), 0, Math.cos(cam.yaw));
    const base =
      team === 'A'
        ? tank.root.position.clone().addScaledVector(fwd, -12)
        : aim.range
          ? aim.point.clone()
          : tank.root.position.clone().addScaledVector(fwd, 80);
    b.tank.reset(
      clamp(base.x + (Math.random() - 0.5) * 30, -450, 450),
      clamp(base.z + (Math.random() - 0.5) * 30, -450, 450),
      team === 'A' ? cam.yaw : cam.yaw + Math.PI,
      DEFAULT_TANK_ID,
    );
    bots.push(b);
    rebuildTankLists();
    syncMarkers();
  }

  function removeBots(team: 'A' | 'B' | null) {
    let n = 0;
    for (let i = bots.length - 1; i >= 0; i--) {
      if (team && bots[i].team !== team) continue;
      scene.remove(bots[i].tank.root);
      ballistics.targets = ballistics.targets.filter((t) => t !== bots[i].tank);
      bots.splice(i, 1);
      n++;
    }
    if (n > 0) rebuildTankLists();
    return n;
  }

  function hitTank(targetTank: Tank, type: string) {
    if (type === 'tracks') targetTank.immobilize(10);
    else if (type === 'gun') targetTank.disableGun(10);
    else if (type === 'fuel' || type === 'crit') {
      if (!targetTank.alive) return;
      targetTank.destroy(true);
      const p = targetTank.root.position;
      ballistics.fx.emit({ additive: true, x: p.x, y: p.y + 2, z: p.z, life: 0.8, s0: 10, s1: 30, r: 1, g: 0.6, b: 0.2, a: 1 });
      audio.play(type === 'fuel' ? 'fuelExplosion' : 'bigexplosion', p);
      handleTankDestroyed(targetTank, null, type === 'fuel' ? t('suffixFuel') : '');
    }
  }

  const game: ConsoleGameAPI = {
    get tank() {
      return tank;
    },
    get bots() {
      return bots;
    },
    get world() {
      return world;
    },
    ballistics,
    flags,
    audio,
    settings,
    allTanks,
    spawnBot,
    removeBots,
    hitTank,
    newBattle,
    consoleKey: () => settings.keys.console,
    set: (k: keyof GameSettings, v: unknown) => setSetting(k, v as never),
    showFps: (on: boolean) => {
      $('fps').style.display = on ? 'block' : 'none';
    },
    onConsole: (open: boolean) => {
      consoleOpen = open;
      if (open) {
        for (const k in keys) keys[k] = false;
        mouseDown = false;
        fireQueued = false;
        if (document.pointerLockElement) document.exitPointerLock();
      } else if (state === 'play') {
        tryLock();
      }
    },
    canOpen: () => state !== 'menu' && getModeDef(currentModeId).allowConsole,
    allowCheats: () => getModeDef(currentModeId).allowCheats,
    enforceCheatsOff,
    syncMarkers,
  };
  const gcon = new GameConsole($('console'), game);

  let lockTries = 0;
  let everLocked = false;
  let lockTimer: ReturnType<typeof setTimeout> | undefined;

  function canRequestLockNow(): boolean {
    if (typeof navigator === 'undefined') return true;
    const ua = (navigator as Navigator & { userActivation?: { isActive?: boolean } }).userActivation;
    return !ua || ua.isActive !== false;
  }

  function tryLock() {
    if (settings.controlMode === 'touch' || isSoftwareGl || fallback) {
      locked = true;
      return;
    }
    const el = renderer.domElement;
    if (!el.requestPointerLock) {
      enableFallback();
      return;
    }
    if (!canRequestLockNow()) return;
    clearTimeout(lockTimer);
    try {
      const r = el.requestPointerLock() as unknown as Promise<void> | undefined;
      if (r && r.catch) r.catch(() => {});
    } catch {
      // Wait for explicit user click/key gesture instead of polling timers
    }
  }
  function enableFallback() {
    fallback = true;
    locked = true;
  }

  function startPlay(fresh: boolean) {
    if (document.body.dataset.auth && document.body.dataset.auth !== 'authenticated' && document.body.dataset.auth !== 'guest') {
      return;
    }
    audio.init();
    audio.resume();
    menuOrbit.dragging = false;
    menuOrbitPointerId = null;
    document.body.style.cursor = '';
    if (fresh || !battleStarted || matchEnded) newBattle();
    if (tank.alive) {
      playerDeadT = 0;
      deadEl.style.display = 'none';
      spectating = false;
      spectateTarget = null;
      $('spectatorBar').classList.add('hidden');
      hudCache.specVisible = false;
    }
    state = 'play';
    hangarOpen = false;
    document.body.classList.remove('menu');
    document.body.classList.add('play');
    updateModeScoreHud();
    document.body.dataset.state = 'playing';
    ui.show(null);
    syncBattleMusic();
    resizeScope();
    applyMapLook();
    if (isLondonWorld(world)) {
      const csNow = cutsceneActive ? stepCutscene(cutsceneElapsed) : null;
      world.setBlitzAtmosphere(csNow ? csNow.skyCrimson : 1);
    }
    applyGraphics();
    minimap.update(allTanksList, tank, cam.yaw, spectateTarget, 0, true);
    if (cutsceneActive) {
      const csInit = stepCutscene(cutsceneElapsed);
      syncCutsceneDom(csInit);
      if (engineReady) {
        applyCutsceneCamera(csInit, 0);
        updateTankVisibilityAndLod();
        world.update(camera.position, tank.root.position, 0, vis);
        render();
      }
    } else {
      hideCutsceneOverlay();
      if (engineReady) {
        updateCamera(0);
        updateTankVisibilityAndLod();
        world.update(camera.position, tank.root.position, 0, vis);
        updateHud(0);
        render();
      }
    }
    tryLock();
  }

  function openPause() {
    if (state !== 'play') return;
    state = 'pause';
    hideCutsceneOverlay();
    setScoreboardOpen(false);
    mouseDown = false;
    fireQueued = false;
    kstamHolding = false;
    kstamLockProg = 0;
    kstamLockTarget = null;
    kstamLockedAnnounced = false;
    clearThermalVisuals();
    touchCtl?.reset();
    locked = false;
    for (const k in keys) keys[k] = false;
    audio.engineSilence();
    audio.stopVoice();
    audio.music('off');
    document.body.dataset.state = 'paused';
    ui.show('pause');
    updateTutorialCardUi(true);
  }

  function resumeGame() {
    if (matchEnded) return;
    if (tank.alive) {
      playerDeadT = 0;
      deadEl.style.display = 'none';
      spectating = false;
      spectateTarget = null;
      $('spectatorBar').classList.add('hidden');
      hudCache.specVisible = false;
    }
    state = 'play';
    document.body.dataset.state = 'playing';
    ui.show(null);
    updateTutorialCardUi(true);
    if (cutsceneActive) {
      syncCutsceneDom(stepCutscene(cutsceneElapsed));
    }
    syncBattleMusic();
    tryLock();
  }

  function toMenu() {
    const wasMatchEnded = matchEnded;
    state = 'menu';
    hangarOpen = false;
    idleFrames = 0;
    hideCutsceneOverlay();
    cutsceneActive = false;
    cutsceneElapsed = 0;
    cutsceneBomberSfxPlayed = false;
    if (gcon.open) gcon.close();
    setScoreboardOpen(false);
    spectating = false;
    spectateTarget = null;
    spectateIdx = 0;
    $('spectatorBar').classList.add('hidden');
    hudCache.specVisible = false;
    playerDeadT = 0;
    deadEl.style.display = 'none';
    msgT = 0;
    $('msg').style.opacity = '0';
    $('msg').textContent = '';
    hitcam.hide();
    mode = 'third';
    artyAimGroup.visible = false;
    pendingArtilleryBursts.length = 0;
    pendingKatyushaSalvo = null;
    wasKatyushaReloading = false;
    katyushaLockedTarget = null;
    zoomIdx = 0;
    binocFrozen = false;
    fovCur = settings.fov;
    menuAngle = 0;
    if (wasMatchEnded) {
      matchEnded = false;
      battleStarted = false;
      bombStrikes.length = 0;
      airRaidState = createAirRaidState();
      bombersRetreating = false;
      if (isLondonWorld(world)) {
        world.syncRaidAircraft([], simTime, 0, false, false);
        world.syncBombVisuals([], simTime);
      }
      roundPhase = 'active';
      roundEndT = 0;
      pendingRoundMatchWinner = null;
      showRoundBanner(null);
      jugVictoryT = 0;
      $('victoryBanner').classList.add('hidden');
      $('bossBar').classList.add('hidden');
      hudCache.bossVisible = false;
      ballistics.clear();
      smokeClouds.length = 0;
      clearGalixGrenades();
      tank.reset(world.spawnPlayer.x, world.spawnPlayer.z, 0, getSelectedTankId());
      tank.name = getPlayerTankDisplayName();
      const activeMode = getModeDef(currentModeId);
      for (const b of bots) {
        b.respawn({ randomTank: !!(activeMode.randomEnemyTanks && b.team === 'B') });
      }
      if (boss) boss.respawn();
    }
    if (!getModeDef(currentModeId).allowCheats) enforceCheatsOff();
    $('bossBar').classList.add('hidden');
    hudCache.bossVisible = false;
    document.body.classList.remove(
      'play',
      'bombardment-active',
      'thermal-active',
      'cutscene-active',
      'benchmark-active',
      'tutorial-active',
      'tut-collapsed',
    );
    document.body.classList.add('menu');
    document.body.dataset.state = 'title';
    clearTutorialSpotlight();
    $('tutorialCard')?.classList.add('hidden');
    $('tutCommanderBox')?.classList.add('hidden');
    $('tutCommanderBox')?.classList.remove('typing');
    if (currentModeId === 'tutorial_range' || tutorialSession) {
      tutorialSession = null;
      tutCardCacheKey = '';
      tutTypeFullText = '';
      tutTypeSourceKey = '';
      tutTypeShown = 0;
      battleStarted = false;
      currentModeId = tutPrevModeId !== 'tutorial_range' ? tutPrevModeId : DEFAULT_MODE_ID;
      const restoreMapId = tutPrevMapId && tutPrevMapId !== 'firing_range' ? tutPrevMapId : 'hills';
      if (currentMap !== restoreMapId) {
        loadMap(restoreMapId);
      } else {
        selectedMap = restoreMapId;
      }
      applyModeSelection(currentModeId);
      tank.reset(world.spawnPlayer.x, world.spawnPlayer.z, 0, getSelectedTankId());
      tank.name = getPlayerTankDisplayName();
    }
    mouseDown = false;
    fireQueued = false;
    menuOrbit.dragging = false;
    menuOrbitPointerId = null;
    document.body.style.cursor = '';
    kstamHolding = false;
    kstamLockProg = 0;
    kstamLockTarget = null;
    kstamLockedAnnounced = false;
    clearThermalVisuals();
    touchCtl?.reset();
    if (document.pointerLockElement) document.exitPointerLock();
    fallback = false;
    locked = false;
    audio.engineSilence();
    audio.stopVoice();
    audio.music('menu');
    tank.root.visible = true;
    camera.fov = camera.aspect < 0.85 ? 58 : 48;
    camera.updateProjectionMatrix();
    syncMenuTank(getSelectedTankId());
    applyMenuShowcaseLook();
    applyGraphics();
    menuCamera(0);
    ui.show('main');
    if (engineReady) render();
  }

  let engineReady = false;

  function clearTutorialSpotlight() {
    for (const el of tutSpotEls) {
      el.classList.remove('tut-highlight');
    }
    tutSpotEls = [];
    $('tutTargetArrow')?.classList.add('hidden');
    tutArrowCacheKey = '';
  }

  function resolveHudTargetElement(target: TutorialHudTarget): HTMLElement | null {
    if (!target) return null;
    if (target === 'crosshair') return $('crosshair');
    if (target === 'gunMark') {
      const g = $('gunMark');
      return g && g.style.display !== 'none' ? g : $('crosshair');
    }
    if (target === 'mgMark') {
      const m = $('mgMark');
      return m && m.style.display !== 'none' ? m : null;
    }
    if (target === 'hp') return $('hp');
    if (target === 'status') return $('status');
    if (target === 'hitcam') {
      const hc = $('hitcam');
      if (hc && hc.style.display !== 'none') return hc;
      const ws = $('weakspotHud');
      return ws && !ws.classList.contains('hidden') ? ws : null;
    }
    if (target === 'weakspotHud') {
      const ws = $('weakspotHud');
      return ws && !ws.classList.contains('hidden') ? ws : $('reloadRing');
    }
    if (target === 'minimap') return $('minimap');
    if (target === 'rangeBox') return $('rangeBox');
    if (target === 'mgHud') return $('mgHud');
    if (target === 'abilityBadge') {
      const ab = $('abilityBadge');
      return ab && !ab.classList.contains('hidden') ? ab : $('reloadRing');
    }
    if (target === 'ability2Badge') {
      const ab2 = $('ability2Badge');
      return ab2 && !ab2.classList.contains('hidden') ? ab2 : $('reloadRing');
    }
    if (target === 'apsBadge') {
      const aps = $('apsBadge');
      return aps && !aps.classList.contains('hidden') ? aps : $('abilityBadge');
    }
    if (target === 'reloadRing') return $('reloadRing');
    if (target === 'joy') return $('touchJoyBase');
    if (target === 'fire') return $('tBtnFire');
    if (target === 'sniper') return $('tBtnSniper');
    if (target === 'binoc') return $('tBtnBinoc');
    if (target === 'zoom') {
      const z = $('tBtnZoom');
      return z && !z.classList.contains('hidden') ? z : $('tBtnSniper');
    }
    if (target === 'mg') return $('tBtnMg');
    if (target === 'mgReload') return $('tBtnMgReload');
    if (target === 'ability') {
      const ab = $('tBtnAbility');
      return ab && !ab.classList.contains('hidden') ? ab : $('tBtnFire');
    }
    if (target === 'kstam') {
      const k = $('tBtnKstamLock');
      if (k && !k.classList.contains('hidden')) return k;
      const ab = $('tBtnAbility');
      return ab && !ab.classList.contains('hidden') ? ab : $('tBtnFire');
    }
    return null;
  }

  function isReticleHudTarget(target: TutorialHudTarget): boolean {
    return target === 'crosshair' || target === 'gunMark' || target === 'mgMark';
  }

  function syncTutorialTargetArrow(reticleEl: HTMLElement | null) {
    const arrowEl = $('tutTargetArrow');
    if (!arrowEl) return;
    if (!reticleEl || reticleEl.classList.contains('hidden') || reticleEl.style.display === 'none') {
      if (tutArrowCacheKey !== 'hidden') {
        arrowEl.classList.add('hidden');
        tutArrowCacheKey = 'hidden';
      }
      return;
    }

    let cx = Math.round(innerWidth * 0.5);
    let cy = Math.round(innerHeight * 0.5);
    if (reticleEl.id !== 'crosshair') {
      const leftVal = parseFloat(reticleEl.style.left);
      const topVal = parseFloat(reticleEl.style.top);
      if (Number.isFinite(leftVal) && Number.isFinite(topVal)) {
        cx = Math.round(leftVal);
        cy = Math.round(topVal);
      } else {
        const rect = reticleEl.getBoundingClientRect();
        if (rect.width > 0 || rect.height > 0) {
          cx = Math.round(rect.left + rect.width * 0.5);
          cy = Math.round(rect.top + rect.height * 0.5);
        }
      }
    }

    cx = Math.max(24, Math.min(Math.max(24, innerWidth - 44), cx));
    cy = Math.max(46, Math.min(Math.max(46, innerHeight - 24), cy));
    const key = `${cx}|${cy}`;
    if (key !== tutArrowCacheKey) {
      tutArrowCacheKey = key;
      arrowEl.style.transform = `translate3d(${cx}px, ${cy}px, 0) rotate(-135deg)`;
    }
    arrowEl.classList.remove('hidden');
  }

  function syncTutorialSpotlight(targets: TutorialHudTarget[]) {
    if (state !== 'play' || !tutorialSession || tutorialSession.finished || currentModeId !== 'tutorial_range') {
      clearTutorialSpotlight();
      return;
    }
    const nextEls: HTMLElement[] = [];
    let reticleEl: HTMLElement | null = null;
    for (const target of targets) {
      const el = resolveHudTargetElement(target);
      if (!el || el.classList.contains('hidden')) continue;
      if (isReticleHudTarget(target) || isReticleHudTarget(el.id as TutorialHudTarget)) {
        if (!reticleEl) reticleEl = el;
        continue;
      }
      if (!nextEls.includes(el)) {
        nextEls.push(el);
      }
    }
    for (const prevEl of tutSpotEls) {
      if (!nextEls.includes(prevEl)) {
        prevEl.classList.remove('tut-highlight');
      }
    }
    for (const el of nextEls) {
      if (!el.classList.contains('tut-highlight')) {
        el.classList.add('tut-highlight');
      }
    }
    tutSpotEls = nextEls;
    syncTutorialTargetArrow(reticleEl);
  }

  function hideRangeDummy(entry: RangeDummyEntry) {
    entry.bot.tank.alive = false;
    entry.bot.tank.hp = 0;
    entry.bot.tank.root.visible = false;
    entry.bot.syncMarker(tank.team, false);
    entry.respawnAt = 0;
  }

  function resetRangeDummy(entry: RangeDummyEntry) {
    entry.bot.tank.reset(entry.spot.x, entry.spot.z, entry.spot.heading, entry.spot.specId);
    entry.bot.tank.name = `${entry.bot.tank.spec.name}`;
    entry.bot.tank.root.visible = true;
    entry.bot.syncMarker(tank.team, flags.enemyHighlight);
    entry.respawnAt = 0;
  }

  function isRangeDummyActiveForStep(spotId: RangeTargetSpot['id'], step: TutorialStepDef | null): boolean {
    if (spotId === 'aps_shooter') return Boolean(step?.apsDemoShooter);
    if (spotId === 'close_light') return !step?.apsDemoShooter;
    if (spotId === 'duel_bot') return step?.duelMode === 'passive' || step?.duelMode === 'active';
    if (spotId === 'medium_static') return !(step?.duelMode === 'passive' || step?.duelMode === 'active');
    return true;
  }

  function resetTutorialBots(step: TutorialStepDef | null) {
    for (const entry of rangeDummyMap.values()) {
      if (isRangeDummyActiveForStep(entry.spot.id, step)) {
        resetRangeDummy(entry);
      } else {
        hideRangeDummy(entry);
      }
    }
  }

  function syncTutorialTargetsForStep(step: TutorialStepDef | null) {
    for (const entry of rangeDummyMap.values()) {
      const shouldBeActive = isRangeDummyActiveForStep(entry.spot.id, step);
      if (!shouldBeActive) {
        hideRangeDummy(entry);
      } else if (!entry.bot.tank.root.visible || !entry.bot.tank.alive) {
        resetRangeDummy(entry);
      }
    }
  }

  function syncTutorialVehicle() {
    if (!tutorialSession) return;
    const step = getCurrentTutorialStep(tutorialSession);
    if (!step) return;
    const wantTankId = resolveStepVehicle(step, tutorialSession.originTankId, tutorialSession.flags);
    if (tank.spec.id === wantTankId) return;
    const px = tank.alive ? tank.root.position.x : FIRING_RANGE_SPAWN.x;
    const pz = tank.alive ? tank.root.position.z : FIRING_RANGE_SPAWN.z;
    const ph = tank.alive ? tank.heading : FIRING_RANGE_SPAWN.heading;
    pendingArtilleryBursts.length = 0;
    pendingKatyushaSalvo = null;
    wasKatyushaReloading = false;
    katyushaLockedTarget = null;
    kstamHolding = false;
    kstamLockProg = 0;
    kstamLockTarget = null;
    kstamLockedAnnounced = false;
    clearThermalVisuals();
    tank.reset(px, pz, ph, wantTankId);
    tank.name = getPlayerTankDisplayName();
    $('mv').textContent = String(tank.stats.muzzleVelocity);
    if (mode === 'sniper' && !tank.spec.artillerySight) {
      setMode('third');
    } else if (tank.spec.artillerySight && mode !== 'third') {
      setMode('third');
    }
    aim.yaw = cam.yaw;
    aim.elev = 0;
    tutLastHullHeading = tank.heading;
    tutLastTurretYaw = tank.turretWorldYaw;
    tutLastPos.copy(tank.root.position);
  }

  function syncTypewriterDom() {
    const descTextEl = $('tutDescText');
    const cursorEl = $('tutTypeCursor');
    const cmdBox = $('tutCommanderBox');
    const hintBox = $('tutHintBox');
    const typing = tutTypeShown < tutTypeFullText.length;
    if (descTextEl) {
      descTextEl.textContent = tutTypeFullText.slice(0, tutTypeShown);
    }
    if (cursorEl) {
      cursorEl.classList.toggle('hidden', !typing);
    }
    if (cmdBox) {
      cmdBox.classList.toggle('typing', typing);
    }
    if (hintBox) {
      hintBox.classList.toggle('revealed', !typing || tutHintForced);
    }
  }

  function stepTutorialTypewriter(dt: number) {
    if (!tutorialSession || currentModeId !== 'tutorial_range' || state !== 'play') return;
    if (tutTypeShown >= tutTypeFullText.length) {
      syncTypewriterDom();
      return;
    }
    const stepDone = tutorialSession.progress >= tutorialSession.goalTarget;
    const charsPerSec = stepDone ? 260 : 78;
    tutTypeTimer += dt * charsPerSec;
    const nextShown = Math.min(tutTypeFullText.length, Math.max(tutTypeShown, Math.floor(tutTypeTimer)));
    if (nextShown !== tutTypeShown) {
      tutTypeShown = nextShown;
    }
    syncTypewriterDom();
  }

  function updateTutorialCardUi(force = false) {
    const card = $('tutorialCard');
    const cmdBox = $('tutCommanderBox');
    if (!card) return;
    if (!tutorialSession || currentModeId !== 'tutorial_range' || state !== 'play') {
      card.classList.add('hidden');
      cmdBox?.classList.add('hidden');
      cmdBox?.classList.remove('typing');
      document.body.classList.remove('tut-collapsed');
      if (tutLastCardHeight !== -1) {
        tutLastCardHeight = -1;
        document.body.style.removeProperty('--tut-card-h');
      }
      clearTutorialSpotlight();
      return;
    }
    const view = formatTutorialStepView(tutorialSession, settings.controlMode, getLanguage(), settings);
    if (!view) {
      card.classList.add('hidden');
      cmdBox?.classList.add('hidden');
      cmdBox?.classList.remove('typing');
      document.body.classList.remove('tut-collapsed');
      if (tutLastCardHeight !== -1) {
        tutLastCardHeight = -1;
        document.body.style.removeProperty('--tut-card-h');
      }
      clearTutorialSpotlight();
      return;
    }
    card.classList.remove('hidden');
    cmdBox?.classList.remove('hidden');
    card.classList.toggle('collapsed', tutCollapsed);
    document.body.classList.toggle('tut-collapsed', tutCollapsed);
    card.classList.toggle('done', view.justCompleted);

    const textSourceKey = `${view.step.id}|${getLanguage()}|${settings.controlMode}`;
    if (textSourceKey !== tutTypeSourceKey || tutTypeFullText !== view.desc) {
      tutTypeSourceKey = textSourceKey;
      tutTypeFullText = view.desc;
      tutTypeShown = tutPrefersReducedMotion ? view.desc.length : 0;
      tutTypeTimer = tutTypeShown;
      tutHintForced = false;
      syncTypewriterDom();
    }

    const cacheKey = `${view.step.id}|${view.progress}|${view.goalTarget}|${view.activeTankId}|${getLanguage()}|${settings.controlMode}|${tutCollapsed ? '1' : '0'}`;
    const cacheChanged = force || cacheKey !== tutCardCacheKey;
    if (cacheChanged) {
      tutCardCacheKey = cacheKey;
      $('tutStepBadge').textContent = t('tutStepBadge', { cur: view.stepNumber, total: view.totalSteps });
      $('tutVehicleBadge').textContent = t('tutVehicleLabel', { tank: view.activeTankName });
      $('tutTitle').textContent = view.title;
      $('tutHintBox').textContent = view.hint;
      const pct = Math.round((Math.min(view.progress, view.goalTarget) / Math.max(1, view.goalTarget)) * 100);
      $('tutProgressFill').style.width = `${pct}%`;
      $('tutProgressTxt').textContent = `${Math.min(view.progress, view.goalTarget)} / ${view.goalTarget}`;
      const bCollapse = $('bTutCollapse');
      const bHint = $('bTutHint');
      const bSkip = $('bTutSkipStep');
      const bExit = $('bTutExit');
      bCollapse.textContent = tutCollapsed ? t('tutBtnExpand') : t('tutBtnCollapse');
      bHint.textContent = t('tutBtnHint');
      bSkip.textContent = t('tutBtnSkipStep');
      bExit.textContent = t('tutBtnExit');
      bCollapse.dataset.hotkey = t('tutHotkeyCollapse');
      bHint.dataset.hotkey = t('tutHotkeyHint');
      bSkip.dataset.hotkey = t('tutHotkeySkipStep');
      bExit.dataset.hotkey = t('tutHotkeyExit');
      const cmdTag = $('tutCommanderTag');
      if (cmdTag) cmdTag.textContent = t('tutCommanderName');
    }
    if (tutCollapsed) {
      if (tutLastCardHeight !== -1) {
        tutLastCardHeight = -1;
        document.body.style.removeProperty('--tut-card-h');
      }
    } else if (cacheChanged || tutTypeShown === tutTypeFullText.length || tutTypeShown % 12 === 0) {
      const h = card.offsetHeight;
      if (h > 0 && h !== tutLastCardHeight) {
        tutLastCardHeight = h;
        document.body.style.setProperty('--tut-card-h', `${h}px`);
      }
    }
    syncTutorialSpotlight(view.hudTargets);
  }

  function onTutorialStepEntered() {
    if (!tutorialSession) return;
    const step = getCurrentTutorialStep(tutorialSession);
    syncTutorialVehicle();
    syncTutorialTargetsForStep(step);
    tutApsShootTimer = 1.2;
    tutSmokeRefreshTimer = 0;
    tutHintForced = false;
    if (
      settings.controlMode === 'touch' &&
      step &&
      step.id === 'cmd_recon_comp'
    ) {
      ballComp = true;
      applyTutorialEvent(tutorialSession, { type: 'comp_toggle', enabled: true });
    }
    updateTutorialCardUi(true);
    audio.ui('tick');
  }

  function emitTutorialEvent(ev: TutorialEvent) {
    if (!tutorialSession || currentModeId !== 'tutorial_range' || state !== 'play') return;
    const hadGalix = tutorialSession.flags.usedGalix;
    const changed = applyTutorialEvent(tutorialSession, ev);
    if (!hadGalix && tutorialSession.flags.usedGalix) {
      syncTutorialVehicle();
    }
    if (changed) {
      updateTutorialCardUi(true);
      if (tutorialSession.progress >= tutorialSession.goalTarget) {
        showMsg(t('tutStepDoneToast'), '#8fe36a');
        audio.ui('tick');
      }
    }
  }

  function startTutorial(_depth?: TutorialDepth) {
    if (currentModeId !== 'tutorial_range') {
      tutPrevModeId = currentModeId;
      tutPrevMapId = selectedMap !== 'firing_range' ? selectedMap : 'hills';
    }
    netActive = false;
    document.body.dataset.net = '0';
    tank.team = 'A';
    tutorialSession = createTutorialSession('standard', getSelectedTankId());
    tutCollapsed = false;
    tutCardCacheKey = '';
    tutTypeSourceKey = '';
    tutTypeFullText = '';
    tutTypeShown = 0;
    tutTypeTimer = 0;
    setTutorialSettings({ depth: 'standard', skipped: false });
    if (currentMap !== 'firing_range') {
      loadMap('firing_range');
    }
    applyModeSelection('tutorial_range');
    document.body.classList.add('tutorial-active');
    document.body.classList.remove('tut-collapsed');
    startPlay(true);
    onTutorialStepEntered();
  }

  function exitTutorialToMenu() {
    toMenu();
  }

  function completeTutorialCourse() {
    if (!tutorialSession) return;
    const finishedDepth = tutorialSession.depth;
    tutorialSession = null;
    tutCardCacheKey = '';
    tutTypeSourceKey = '';
    tutTypeFullText = '';
    tutTypeShown = 0;
    clearTutorialSpotlight();
    $('tutorialCard')?.classList.add('hidden');
    $('tutCommanderBox')?.classList.add('hidden');
    $('tutCommanderBox')?.classList.remove('typing');
    document.body.classList.remove('tutorial-active', 'tut-collapsed');

    toMenu();
    ui.refreshSilver();

    void claimTutorialRewardSilver(finishedDepth, TUTORIAL_REWARD_SILVER)
      .then((res) => {
        ui.refreshSilver();
        if (res.granted && res.silverAwarded > 0) {
          audio.ui('silver');
        } else {
          audio.ui('victory');
        }
        ui.showTutorialComplete({
          depth: finishedDepth,
          rewardGranted: res.granted,
          rewardSilver: res.silverAwarded,
        });
      })
      .catch(() => {
        ui.showTutorialComplete({
          depth: finishedDepth,
          rewardGranted: false,
          rewardSilver: 0,
        });
      });
  }

  function stepTutorialRange(dt: number) {
    const activeStep = getCurrentTutorialStep(tutorialSession);
    for (const entry of rangeDummyMap.values()) {
      const b = entry.bot;
      if (!isRangeDummyActiveForStep(entry.spot.id, activeStep)) {
        if (b.tank.root.visible) hideRangeDummy(entry);
        continue;
      }
      if (!b.tank.alive) {
        const keepDeadExam =
          entry.spot.id === 'duel_bot' &&
          (activeStep?.id === 'std_ability_duel' || activeStep?.id === 'det_final_exam') &&
          Boolean(tutorialSession?.flags.botKilled);
        if (!keepDeadExam && entry.respawnAt > 0 && simTime >= entry.respawnAt) {
          resetRangeDummy(entry);
        } else {
          b.syncMarker(tank.team, flags.enemyHighlight);
          continue;
        }
      }

      if (entry.spot.id === 'moving_far') {
        const phase = simTime * 0.45;
        const x = Math.sin(phase) * 95;
        const vx = Math.cos(phase) * 95 * 0.45;
        b.tank.heading = vx >= 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
        b.tank.update(dt, { throttle: 0, steer: 0, brake: true }, ballistics.fx);
        b.tank.root.position.x = x;
        b.tank.root.position.z = entry.spot.z;
        b.tank.root.position.y = world.heightAt(x, entry.spot.z);
        b.tank.speed = Math.abs(vx);
        b.tank.syncAfterCollision();
        b.tank.root.updateMatrixWorld(true);
        b.syncMarker(tank.team, flags.enemyHighlight);
      } else if (entry.spot.id === 'aps_shooter') {
        b.tank.update(dt, { throttle: 0, steer: 0, brake: true }, ballistics.fx);
        const dx = tank.root.position.x - b.tank.root.position.x;
        const dz = tank.root.position.z - b.tank.root.position.z;
        const dist = Math.hypot(dx, dz);
        const aimYaw = Math.atan2(dx, dz);
        b.tank.updateTurret(dt, aimYaw, 0.01);
        b.tank.root.updateMatrixWorld(true);
        b.syncMarker(tank.team, flags.enemyHighlight);
        if (tank.alive && dist >= 25 && !tutorialSession?.flags.apsIntercepted) {
          tutApsShootTimer -= dt;
          if (tutApsShootTimer <= 0) {
            tutApsShootTimer = 2.4;
            const muzzle = new THREE.Vector3();
            b.tank.muzzleWorld(muzzle);
            const targetPt = new THREE.Vector3(tank.root.position.x, tank.root.position.y + 1.25, tank.root.position.z);
            const dir = targetPt.sub(muzzle).normalize();
            b.tank.recoil = 0.65;
            audio.play('cannon', muzzle, 0.75, false);
            ballistics.fire({
              pos: muzzle,
              dir,
              speed: 95,
              caliber: 0.115,
              penetrationMm: 180,
              maxRange: 500,
              gunDamage: 10,
              customGravity: 0.01,
              suppressMissVoice: true,
              owner: b.tank,
            });
            showMsg(t('tutApsIncomingMsg', { ability: keyName(settings.keys.ability, getLanguage()).toUpperCase() }), '#78f0ff');
          }
        }
      } else if (entry.spot.id === 'duel_bot' && activeStep?.duelMode === 'active') {
        b.update(dt, teamATanks, ballistics.fx, {
          respawns: false,
          botRespawns: false,
          allowBotAccuracy: false,
          allies: teamBTanks,
          smokeClouds,
          simTime,
          playerTeam: tank.team,
          showEnemyMarkers: flags.enemyHighlight,
        });
      } else if (entry.spot.id === 'duel_bot' && activeStep?.duelMode === 'passive') {
        b.tank.update(dt, { throttle: 0, steer: 0, brake: true }, ballistics.fx);
        b.tank.updateTurret(dt, entry.spot.heading + Math.sin(simTime * 0.65) * 0.4, 0);
        b.tank.root.updateMatrixWorld(true);
        b.syncMarker(tank.team, flags.enemyHighlight);
      } else {
        b.tank.update(dt, { throttle: 0, steer: 0, brake: true }, ballistics.fx);
        b.tank.root.updateMatrixWorld(true);
        b.syncMarker(tank.team, flags.enemyHighlight);
      }
    }

    if (activeStep?.smokeScreenTarget && tutorialSession?.flags.usedGalix) {
      tutSmokeRefreshTimer -= dt;
      if (tutSmokeRefreshTimer <= 0) {
        tutSmokeRefreshTimer = 5.5;
        const sx = FIRING_RANGE_TARGETS.medium_static.x;
        const sz = FIRING_RANGE_TARGETS.medium_static.z;
        const sy = world.heightAt(sx, sz) + 1.0;
        smokeClouds.push(...createSmokeRing(sx, sy, sz, simTime, 7, 15, 11));
      }
    }

    if (activeStep?.apsDemoShooter && tank.alive) {
      tank.hp = Math.max(tank.hp, Math.ceil(tank.maxHp * 0.55));
    }
  }

  function stepTutorialLogic(dt: number, isPausedOnline: boolean) {
    if (!tutorialSession || currentModeId !== 'tutorial_range' || state !== 'play') return;

    if (!isPausedOnline && tank.alive) {
      if (!tutHasLastPos) {
        tutLastPos.copy(tank.root.position);
        tutLastHullHeading = tank.heading;
        tutLastTurretYaw = tank.turretWorldYaw;
        tutHasLastPos = true;
      } else {
        const dist = Math.hypot(tank.root.position.x - tutLastPos.x, tank.root.position.z - tutLastPos.z);
        const hullTurn = Math.abs(wrapPi(tank.heading - tutLastHullHeading));
        const turretTurn = Math.abs(wrapPi(tank.turretWorldYaw - tutLastTurretYaw));
        tutLastPos.copy(tank.root.position);
        tutLastHullHeading = tank.heading;
        tutLastTurretYaw = tank.turretWorldYaw;
        const pitchRad = Math.abs(tank.root.rotation.x || 0);
        const altDelta = tank.root.position.y - world.heightAt(FIRING_RANGE_SPAWN.x, FIRING_RANGE_SPAWN.z);
        const bearingDiffDeg = (wrapPi(tank.heading - tank.turretWorldYaw) * 180) / Math.PI;
        if (dist > 0.001 || hullTurn > 0.001 || turretTurn > 0.001 || pitchRad > 0.02 || altDelta > 0.5) {
          emitTutorialEvent({
            type: 'move',
            distance: dist,
            hullTurnRad: hullTurn,
            turretTurnRad: turretTurn,
            pitchRad,
            altitudeDelta: altDelta,
            bearingDiffDeg,
          });
        }
      }
    }

    stepTutorialTypewriter(dt);

    if (tutorialSession.progress >= tutorialSession.goalTarget && tutTypeShown < tutTypeFullText.length) {
      updateTutorialCardUi(false);
      return;
    }

    const adv = advanceTutorialTick(tutorialSession, dt);
    if (adv.completedCourse) {
      completeTutorialCourse();
      return;
    }
    if (adv.advanced) {
      onTutorialStepEntered();
      return;
    }

    updateTutorialCardUi(false);
  }

  const onTutCollapse = () => {
    audio.ui('click');
    tutCollapsed = !tutCollapsed;
    updateTutorialCardUi(true);
  };
  const onTutExit = () => {
    audio.ui('click');
    exitTutorialToMenu();
  };
  const onTutHint = () => {
    if (!tutorialSession) return;
    audio.ui('click');
    tutHintForced = true;
    tutTypeShown = tutTypeFullText.length;
    tutTypeTimer = tutTypeFullText.length;
    syncTypewriterDom();
    tutHintPulseEnd = simTime + 4.5;
    const view = formatTutorialStepView(tutorialSession, settings.controlMode, getLanguage(), settings);
    if (view) {
      syncTutorialSpotlight(view.hudTargets);
      showMsg(view.hint, '#ffd27a');
    }
  };
  const onTutSkipStep = () => {
    if (!tutorialSession) return;
    audio.ui('click');
    const finishedNow = skipTutorialStep(tutorialSession);
    if (finishedNow) {
      completeTutorialCourse();
    } else {
      onTutorialStepEntered();
    }
  };
  const onTutDescClick = () => {
    if (!tutorialSession || tutTypeShown >= tutTypeFullText.length) return;
    tutTypeShown = tutTypeFullText.length;
    tutTypeTimer = tutTypeFullText.length;
    syncTypewriterDom();
  };
  $('bTutCollapse')?.addEventListener('click', onTutCollapse);
  $('bTutExit')?.addEventListener('click', onTutExit);
  $('bTutHint')?.addEventListener('click', onTutHint);
  $('bTutSkipStep')?.addEventListener('click', onTutSkipStep);
  $('tutDesc')?.addEventListener('click', onTutDescClick);

  function applyModeSelection(id: string) {
    const def = getModeDef(id);
    currentModeId = def.id;
    if (!def.allowCheats) enforceCheatsOff();
    if (gcon.open) gcon.close();
    battleStarted = false;
    matchEnded = false;
    matchRecorded = false;
    cutsceneActive = false;
    cutsceneElapsed = 0;
    cutsceneBomberSfxPlayed = false;
    bombStrikes.length = 0;
    airRaidState = createAirRaidState();
    bombersRetreating = false;
    survivalRemaining = def.survivalSeconds ?? 0;
    survivalElapsed = 0;
    syncTeamRoster(def);
    if (def.id === 'tutorial_range') {
      resetTutorialBots(getCurrentTutorialStep(tutorialSession));
    } else {
      for (const b of bots) {
        b.respawn({ randomTank: !!(def.randomEnemyTanks && b.team === 'B') });
      }
    }
    updateHelp();
  }

  const ui = createUI({
    play: startPlay,
    resume: resumeGame,
    toMenu,
    started: () => battleStarted,
    maps: MAPS,
    getMap: () => selectedMap,
    setMap: (id: string) => {
      const resolved = resolveMapAndModeOnMapChange(id, currentModeId, DEFAULT_MODE_ID);
      loadMap(resolved.mapId);
      if (resolved.modeId !== currentModeId) {
        applyModeSelection(resolved.modeId);
      }
    },
    getModeId: () => currentModeId,
    setModeId: (id: string) => {
      const resolved = resolveMapAndModeOnModeChange(id, selectedMap);
      if (resolved.mapId !== selectedMap) {
        loadMap(resolved.mapId);
      }
      applyModeSelection(resolved.modeId);
    },
    onSelectTank: (tankId: string) => {
      previewTank.reset(0, 0, 0, tankId);
      previewTank.setDetailLevel('high', !isSoftwareGl);
      previewTank.turretYaw = clampShowcaseYaw(previewTank, Math.sin(menuAngle * 0.55) * 0.24);
      if (previewTank.spec.id === 'katyusha') previewTank.gunElev = 0.34;
      previewTank.root.updateMatrixWorld(true);
      syncMenuTank(tankId);
      if (!battleStarted) {
        tank.reset(world.spawnPlayer.x, world.spawnPlayer.z, 0, tankId);
        tank.name = getPlayerTankDisplayName();
      }
      if (engineReady && hangarOpen) {
        menuCamera(0);
        render();
      }
    },
    onPreviewTank: (tankId: string) => {
      previewTank.reset(0, 0, 0, tankId);
      previewTank.setDetailLevel('high', !isSoftwareGl);
      previewTank.turretYaw = clampShowcaseYaw(previewTank, Math.sin(menuAngle * 0.55) * 0.24);
      if (previewTank.spec.id === 'katyusha') previewTank.gunElev = 0.34;
      previewTank.root.updateMatrixWorld(true);
      if (engineReady && hangarOpen) {
        menuCamera(0);
        render();
      }
    },
    onHangarToggle: (open: boolean) => {
      hangarOpen = open;
      menuOrbit.dragging = false;
      menuOrbitPointerId = null;
      document.body.style.cursor = '';
      if (open) {
        menuAngle = 0.52;
        previewTank.reset(0, 0, 0, getSelectedTankId());
        previewTank.setDetailLevel('high', !isSoftwareGl);
        previewTank.turretYaw = clampShowcaseYaw(previewTank, Math.sin(menuAngle * 0.55) * 0.24);
        if (previewTank.spec.id === 'katyusha') previewTank.gunElev = 0.34;
        previewTank.root.updateMatrixWorld(true);
        syncVisualGrade();
        if (engineReady) {
          camera.fov = 52;
          menuCamera(0);
          render();
        }
      } else {
        syncMenuTank(getSelectedTankId());
        if (!battleStarted) {
          tank.reset(world.spawnPlayer.x, world.spawnPlayer.z, 0, getSelectedTankId());
          tank.name = getPlayerTankDisplayName();
        }
        if (engineReady && state === 'menu') {
          applyMenuShowcaseLook();
          camera.fov = 48;
          menuCamera(0);
          render();
        } else {
          applyMapLook();
        }
      }
    },
    startBenchmark: () => startBenchmark(),
    startTutorial: (depth) => startTutorial(depth),
  });

  applyDocumentLanguage();
  ui.updateAllStaticTexts();

  document.body.dataset.state = 'title';
  document.body.dataset.control = settings.controlMode;
  const bootAuthStatus = getAccountSnapshot().status;
  const bootAuthResolved = bootAuthStatus === 'authenticated' || bootAuthStatus === 'guest';
  if (!settings.languageChosen) {
    ui.show('languageSelect');
  } else if (!bootAuthResolved) {
    ui.show(null);
  } else if (!settings.rulesAccepted) {
    ui.show('rulesAccept');
  } else if (!settings.controlChosen) {
    ui.show('controlSelect');
  } else if (!settings.benchmarkHintSeen) {
    ui.show('benchmarkHint');
  } else if (!settings.tutorial?.completed && !settings.tutorial?.skipped) {
    ui.openTutorialOffer('main', true);
  } else {
    ui.show('main');
  }

  const unlockMenuMusic = () => {
    if (audio.init() && state === 'menu') audio.music('menu');
  };
  const unlockAudioCapture = (e: Event) => {
    if (e instanceof KeyboardEvent) {
      if (
        e.key === 'Shift' ||
        e.key === 'Control' ||
        e.key === 'Alt' ||
        e.key === 'Meta' ||
        e.key === 'Escape' ||
        e.key === 'Tab' ||
        e.key === 'CapsLock'
      ) {
        return;
      }
    }
    if (!audio.ctx) {
      if (audio.init() && state === 'menu') audio.music('menu');
    } else if (audio.ctx.state !== 'running') {
      audio.resume();
    }
  };
  addEventListener('pointerdown', unlockMenuMusic, { once: true });
  addEventListener('pointerdown', unlockAudioCapture, { capture: true, passive: true });
  addEventListener('keydown', unlockAudioCapture, { capture: true, passive: true });

  const onPointerLockChange = () => {
    if (settings.controlMode === 'touch') return;
    locked = document.pointerLockElement === renderer.domElement;
    if (locked) {
      everLocked = true;
      lockTries = 0;
      clearTimeout(lockTimer);
    }
    if (!locked && state === 'play' && !consoleOpen && !fallback && !isSoftwareGl) openPause();
  };
  const onPointerLockError = () => {
    if (settings.controlMode === 'touch' || state !== 'play' || consoleOpen) return;
    // Wait for explicit user click/key gesture instead of retrying in setTimeout without activation.
    if (++lockTries >= 3 && !everLocked && !netActive) {
      enableFallback();
    }
  };
  document.addEventListener('pointerlockchange', onPointerLockChange);
  document.addEventListener('pointerlockerror', onPointerLockError);

  function getAliveAllies(): Tank[] {
    aliveAlliesCache.length = 0;
    const friendlyList = tank.team === 'B' ? teamBTanks : teamATanks;
    for (let i = 0; i < friendlyList.length; i++) {
      const t = friendlyList[i];
      if (t.alive && t !== tank) aliveAlliesCache.push(t);
    }
    return aliveAlliesCache;
  }

  function cycleSpectateTarget(step: number) {
    const allies = getAliveAllies();
    if (allies.length === 0) {
      spectateTarget = null;
      return;
    }
    spectateIdx = (((spectateIdx + step) % allies.length) + allies.length) % allies.length;
    spectateTarget = allies[spectateIdx];
    $('specTargetName').textContent = spectateTarget.name;
    $('specTargetHp').textContent = `(${Math.max(0, Math.round(spectateTarget.hp))}/${spectateTarget.maxHp} ${t('hudHpUnit')})`;
  }

  function spawnGalixSmokeEffect(sourceTank: Tank) {
    const ab = sourceTank.stats.ability;
    const ring = createSmokeRing(
      sourceTank.root.position.x,
      sourceTank.root.position.y,
      sourceTank.root.position.z,
      sourceTank.heading,
      simTime,
      ab?.smokeDuration ?? 8.5,
      ab?.smokeRadius ?? 9.5,
    );
    smokeClouds.push(...ring);

    const c0 = ring[0];
    for (let p = 0; p < 10; p++) {
      ballistics.fx.emit({
        x: c0.x + (Math.random() - 0.5) * 3.0,
        y: c0.y + Math.random() * 1.6,
        z: c0.z + (Math.random() - 0.5) * 3.0,
        vx: (Math.random() - 0.5) * 5.5,
        vy: 2.2 + Math.random() * 2.8,
        vz: (Math.random() - 0.5) * 5.5,
        life: 3.4 + Math.random() * 1.4,
        s0: 5.5,
        s1: 17.5,
        r: 0.86,
        g: 0.88,
        b: 0.91,
        a: 0.84,
        drag: 0.65,
      });
    }

    const origins = sourceTank.getGalixPodWorldOrigins();
    for (let i = 1; i < ring.length; i++) {
      const c = ring[i];
      const orig = origins[(i - 1) % origins.length];
      const mesh = new THREE.Mesh(galixCanisterGeo, galixCanisterMat);
      mesh.position.copy(orig);
      scene.add(mesh);
      galixGrenades.push({
        mesh,
        sx: orig.x,
        sy: orig.y,
        sz: orig.z,
        ex: c.x,
        ey: c.y + 0.4,
        ez: c.z,
        age: 0,
        duration: 0.38 + (i % 2) * 0.05,
        trailAcc: 0,
      });
      ballistics.fx.emit({
        additive: true,
        x: orig.x,
        y: orig.y,
        z: orig.z,
        vx: (c.x - orig.x) * 1.6,
        vy: 3.5,
        vz: (c.z - orig.z) * 1.6,
        life: 0.24,
        s0: 1.35,
        s1: 0.25,
        r: 0.75,
        g: 0.94,
        b: 1.0,
        a: 0.95,
      });
    }
  }

  function triggerPlayerAbility() {
    if (state !== 'play' || !tank.alive || spectating || matchEnded || consoleOpen || scoreboardOpen) return;
    const res = tank.activateAbility();
    if (!res.activated) return;
    if (res.spawnSmoke) {
      spawnGalixSmokeEffect(tank);
      audio.play('galix', tank.root.position, 0.9, true);
      showMsg(t('msgGalixActivated'), '#78f0ff');
    } else if (res.type === 'katyusha_overdrive') {
      audio.play('katyushaBoost', tank.root.position, 0.9, true);
      showMsg(t('msgKatyushaOverdriveActivated'), '#78f0ff');
    } else if (res.type === 'galix_overdrive') {
      audio.play('galix', tank.root.position, 0.9, true);
    } else if (res.type === 'thermal_sight') {
      audio.play('thermal', tank.root.position, 0.85, true);
      showMsg(t('msgThermalActivated'), '#66f4d4');
    } else if (res.type === 'afghanit_shield') {
      audio.play('afghanit', tank.root.position, 0.85, true);
      showMsg(t('msgAfghanitActivated'), '#42f0ff');
    } else if (res.type === 'trophy_reflect') {
      audio.play('trophyReflect', tank.root.position, 0.85, true);
      showMsg(t('msgTrophyReflectActivated'), '#ffcb45');
    } else if (res.type === 'kstam_missile' && res.primed) {
      audio.play('dm63', tank.root.position, 0.55, true);
      showMsg(t('msgKstamPrimed'), '#ffd27a');
    } else if (res.type === 'ambush_ap' && res.primed) {
      audio.play('dm63', tank.root.position, 0.65, true);
      showMsg(t('msgAmbushApPrimed'), '#ffd27a');
    } else if (
      res.primed &&
      (res.type === 'coalition_barrage' || res.type === 'archer_mrsi' || res.type === 'paladin_excalibur')
    ) {
      audio.play('dm63', tank.root.position, 0.7, true);
      const msgKey =
        res.type === 'coalition_barrage'
          ? 'msgCoalitionBarragePrimed'
          : res.type === 'archer_mrsi'
            ? 'msgArcherMrsiPrimed'
            : 'msgPaladinExcaliburPrimed';
      showMsg(t(msgKey), '#ffd27a');
    } else if (res.primed) {
      audio.play('dm63', tank.root.position, 0.65, true);
      showMsg(t('msgDm63Primed'), '#ffd27a');
    }
    if (
      netActive &&
      (res.type === 'galix_overdrive' ||
        res.type === 'katyusha_overdrive' ||
        res.type === 'afghanit_shield' ||
        res.type === 'trophy_reflect')
    ) {
      netHooks.onLocalAbility?.(res.type);
    }
    emitTutorialEvent({ type: 'ability_use', abilityType: res.type ?? '' });
  }

  function triggerPlayerSecondaryAbility() {
    if (state !== 'play' || !tank.alive || spectating || matchEnded || consoleOpen || scoreboardOpen) return;
    const ab2 = tank.spec.secondaryAbility;
    if (!ab2) return;
    if (ab2.type === 'katyusha_recon') {
      const res = tank.activateSecondaryAbility();
      if (!res.activated) return;
      audio.play('thermal', tank.root.position, 0.85, true);
      showMsg(t('msgKatyushaReconActivated'), '#ff5a4a');
      feed(t('msgKatyushaReconActivated'), 'crit');
      return;
    }
    if (ab2.type === 'amp_homing') {
      if (!canActivateAbility(tank.secondaryAbilityState, ab2)) return;
      const idx = findNearestEnemyIndex(
        tank.root.position.x,
        tank.root.position.z,
        tank.team,
        allTanksList.map((tk) => ({
          alive: tk.alive,
          team: tk.team,
          x: tk.root.position.x,
          z: tk.root.position.z,
        })),
      );
      if (idx < 0) {
        showMsg(t('msgAmpNoTarget'), '#ffb43c');
        return;
      }
      const res = tank.activateSecondaryAbility();
      if (!res.activated) return;
      const targetTank = allTanksList[idx];
      tank.muzzleWorld(_gm);
      tank.gunDirection(_gd);
      const ampDmg = ab2.damage ?? 150;
      const ampSplashDmg = ab2.splashDamage ?? 40;
      const ampSplashRad = ab2.splashRadius ?? 5;
      ballistics.fireAmp({
        pos: _gm,
        dir: _gd,
        target: targetTank,
        damage: ampDmg,
        splashDamage: ampSplashDmg,
        splashRadius: ampSplashRad,
        visualOnly: netActive && !netIsHost,
        owner: tank,
      });
      if (netActive) {
        const ids = netTargetIds(targetTank);
        netHooks.onLocalShot?.(
          ampShotToNetData({
            pos: _gm,
            dir: _gd,
            damage: ampDmg,
            splashDamage: ampSplashDmg,
            splashRadius: ampSplashRad,
            targetUid: ids.targetUid,
            targetBotIndex: ids.targetBotIndex,
            targetPos: targetTank.root.position,
          }),
          false,
        );
      }
      kick += mode === 'third' ? 0.015 : 0.003;
      shake = mode === 'third' ? 0.12 : 0;
      showMsg(t('msgAmpFired', { target: targetTank.name }), '#ffcb45');
      return;
    }
    const res = tank.activateSecondaryAbility();
    if (!res.activated) return;
    if (res.type === 'ap_barrage') {
      audio.play('barrage', tank.root.position, 0.85, true);
      showMsg(t('msgBarrageActivated'), '#ff9c42');
    }
  }

  function releaseKstamLock() {
    if (!kstamHolding) return;
    const abSpec = tank.spec.ability;
    const lockDur = abSpec?.lockDuration ?? 1.5;
    const readyToLaunch =
      state === 'play' &&
      tank.alive &&
      !spectating &&
      !matchEnded &&
      abSpec?.type === 'kstam_missile' &&
      tank.abilityState?.primed &&
      kstamLockProg >= lockDur - 1e-4 &&
      kstamLockTarget &&
      kstamLockTarget.alive;

    if (readyToLaunch && kstamLockTarget) {
      const launched = tank.consumeKstam();
      if (launched.launched) {
        tank.muzzleWorld(_gm);
        tank.gunDirection(_gd);
        ballistics.fireKstam({
          pos: _gm,
          dir: _gd,
          target: kstamLockTarget,
          targetPoint: kstamLockTarget.root.position,
          splashRadius: launched.splashRadius,
          damage: launched.damage,
          visualOnly: netActive && !netIsHost,
          owner: tank,
        });
        if (netActive) {
          const ids = netTargetIds(kstamLockTarget);
          netHooks.onLocalShot?.(
            kstamShotToNetData({
              pos: _gm,
              dir: _gd,
              damage: launched.damage,
              splashRadius: launched.splashRadius,
              targetUid: ids.targetUid,
              targetBotIndex: ids.targetBotIndex,
              targetPos: kstamLockTarget.root.position,
            }),
            false,
          );
        }
        kick += mode === 'third' ? 0.015 : 0.003;
        shake = mode === 'third' ? 0.14 : 0;
        showMsg(t('msgKstamFired'), '#45ff7a');
      }
    } else if (kstamLockProg > 0.05) {
      showMsg(t('msgKstamCancelled'), '#ffb43c');
    }
    kstamHolding = false;
    kstamLockProg = 0;
    kstamLockTarget = null;
    kstamLockedAnnounced = false;
    kstamTickAcc = 0;
  }

  const _artyProbeOrig = new THREE.Vector3();
  const _artyDownDir = new THREE.Vector3(0, -1, 0);
  function sampleGroundSurfaceY(wx: number, wz: number): number {
    const gy = world.heightAt(wx, wz);
    _artyProbeOrig.set(wx, gy + 110, wz);
    const hit = world.raycast(_artyProbeOrig, _artyDownDir, 125);
    return hit ? Math.max(gy, hit.point.y) : gy;
  }

  function initArtilleryTarget() {
    const [minH, maxH] = tank.spec.artilleryHeightRange ?? [34, 145];
    artyAlt = clamp(artyAlt || (minH + maxH) * 0.5, minH, maxH);
    artyViewYaw = cam.yaw;
    const dist0 = clamp(aim.range ?? 190, 35, Math.max(80, tank.stats.maxRange * 0.85));
    const tx = tank.root.position.x + Math.sin(artyViewYaw) * dist0;
    const tz = tank.root.position.z + Math.cos(artyViewYaw) * dist0;
    const lim = Math.max(60, world.limit - 10);
    artyTarget.x = clamp(tx, -lim, lim);
    artyTarget.z = clamp(tz, -lim, lim);
    artyTarget.y = sampleGroundSurfaceY(artyTarget.x, artyTarget.z);
  }

  function panArtilleryCursor(dxScreen: number, dyScreen: number) {
    const sens = settings.controlMode === 'touch' ? settings.touchSens : settings.sens;
    const scale = artyAlt * 0.0021 * sens;
    const rightX = -Math.cos(artyViewYaw);
    const rightZ = Math.sin(artyViewYaw);
    const fwdX = Math.sin(artyViewYaw);
    const fwdZ = Math.cos(artyViewYaw);
    const nx = artyTarget.x + rightX * dxScreen * scale - fwdX * dyScreen * scale;
    const nz = artyTarget.z + rightZ * dxScreen * scale - fwdZ * dyScreen * scale;
    const lim = Math.max(60, world.limit - 10);
    let cx = clamp(nx, -lim, lim);
    let cz = clamp(nz, -lim, lim);
    const relX = cx - tank.root.position.x;
    const relZ = cz - tank.root.position.z;
    const dist = Math.hypot(relX, relZ);
    const maxR = Math.max(60, tank.stats.maxRange - 6);
    if (dist > maxR && dist > 1e-4) {
      cx = tank.root.position.x + (relX / dist) * maxR;
      cz = tank.root.position.z + (relZ / dist) * maxR;
    }
    artyTarget.x = cx;
    artyTarget.z = cz;
    artyTarget.y = sampleGroundSurfaceY(cx, cz);
  }

  const _artyShotPos = new THREE.Vector3();
  const _artyShotDir = new THREE.Vector3();
  function fireSolvedArtilleryRound(
    ownerTank: Tank,
    targetPos: THREE.Vector3,
    flightTime: number,
    spreadRad: number,
    shotSpec: {
      speed: number;
      caliber: number;
      penetrationMm: number;
      maxRange: number;
      type: string;
      gunDamage?: number;
      isHe?: boolean;
      splashDamage?: number;
      splashRadius?: number;
      pinpoint?: boolean;
    },
    suppressMissVoice = true,
  ) {
    ownerTank.muzzleWorld(_artyShotPos);
    let tx = targetPos.x;
    let tz = targetPos.z;
    if (spreadRad > 0.05 && !shotSpec.pinpoint) {
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.sqrt(Math.random()) * spreadRad;
      tx += Math.cos(ang) * rad;
      tz += Math.sin(ang) * rad;
    }
    const ty = sampleGroundSurfaceY(tx, tz);
    const sol = solveArtilleryVelocity(
      _artyShotPos.x,
      _artyShotPos.y,
      _artyShotPos.z,
      tx,
      ty,
      tz,
      flightTime,
      G,
      DRAG_K,
    );
    _artyShotDir.set(sol.vx, sol.vy, sol.vz).normalize();
    const fired = {
      pos: _artyShotPos.clone(),
      dir: _artyShotDir.clone(),
      speed: sol.speed,
      caliber: shotSpec.caliber,
      penetrationMm: shotSpec.penetrationMm,
      maxRange: Math.max(shotSpec.maxRange * 1.65, 2200),
      type: shotSpec.type,
      gunDamage: shotSpec.gunDamage,
      isHe: shotSpec.isHe ?? false,
      splashDamage: shotSpec.splashDamage ?? 0,
      splashRadius: shotSpec.splashRadius ?? 0,
      maxFlightTime: 24,
      customGravity: G,
      pinpoint: shotSpec.pinpoint,
    };
    ballistics.fire({
      ...fired,
      owner: ownerTank,
      suppressMissVoice,
      visualOnly: netActive && !netIsHost,
    });
    if (netActive && ownerTank === tank) {
      netHooks.onLocalShot?.(readShotNetData(fired), false);
    }
  }

  const _kLaunchPos = new THREE.Vector3();
  const _kLaunchDir = new THREE.Vector3();
  function findKatyushaReconTarget(): Tank | null {
    if (!isKatyushaReconActive(tank.secondaryAbilityState, tank.spec.secondaryAbility)) return null;
    if (isArtilleryMode()) {
      let best: Tank | null = null;
      let bestHoverDist = 38;
      for (let i = 0; i < allTanksList.length; i++) {
        const cand = allTanksList[i];
        if (!cand.alive || cand.team === tank.team) continue;
        const range = cand.root.position.distanceTo(tank.root.position);
        if (!isKatyushaReconEnemyInRange(range, 60, 10000)) continue;
        const hover = Math.hypot(cand.root.position.x - artyTarget.x, cand.root.position.z - artyTarget.z);
        if (hover < bestHoverDist) {
          bestHoverDist = hover;
          best = cand;
        }
      }
      return best;
    }
    lookDir(_dir, cam.yaw, cam.pitch);
    let best: Tank | null = null;
    let bestDot = 0.955;
    for (let i = 0; i < allTanksList.length; i++) {
      const cand = allTanksList[i];
      if (!cand.alive || cand.team === tank.team) continue;
      const tankDist = cand.root.position.distanceTo(tank.root.position);
      if (!isKatyushaReconEnemyInRange(tankDist, 60, 10000)) continue;
      _candV.set(
        cand.root.position.x - camOrigin.x,
        cand.root.position.y + 1.4 - camOrigin.y,
        cand.root.position.z - camOrigin.z,
      );
      const camDistLen = _candV.length();
      if (camDistLen < 1) continue;
      const dot = (_candV.x * _dir.x + _candV.y * _dir.y + _candV.z * _dir.z) / camDistLen;
      if (dot > bestDot) {
        bestDot = dot;
        best = cand;
      }
    }
    return best;
  }

  function launchSingleKatyushaRocket(
    ownerTank: Tank,
    targetPos: THREE.Vector3,
    targetTank: Tank | null,
    flightTime: number,
    spreadRad: number,
    salvoId: number,
    homing: boolean,
    rocketOrdinal: number,
    remainingAfter: number,
  ) {
    ownerTank.muzzleWorld(_kLaunchPos);
    const rightX = Math.cos(ownerTank.turretWorldYaw);
    const rightZ = -Math.sin(ownerTank.turretWorldYaw);
    const railSlot = ((rocketOrdinal % 5) - 2) * 0.34;
    _kLaunchPos.x += rightX * railSlot;
    _kLaunchPos.z += rightZ * railSlot;
    _kLaunchPos.y += Math.floor(rocketOrdinal / 5) * 0.24;

    const finalPt = targetPos.clone();
    if (homing && targetTank && targetTank.alive) {
      finalPt.set(targetTank.root.position.x, targetTank.root.position.y + 1.15, targetTank.root.position.z);
    } else if (spreadRad > 0.1) {
      const ang = Math.random() * Math.PI * 2;
      const rad = Math.sqrt(Math.random()) * spreadRad;
      finalPt.x += Math.cos(ang) * rad;
      finalPt.z += Math.sin(ang) * rad;
      finalPt.y = sampleGroundSurfaceY(finalPt.x, finalPt.z);
    }

    ownerTank.setKatyushaRocketsRemaining(remainingAfter);
    ownerTank.recoil = 0.55;
    ownerTank.recentShotT = 4.5;
    ballistics.fireKatyushaRocket({
      pos: _kLaunchPos,
      target: homing ? targetTank : null,
      targetPoint: finalPt,
      duration: flightTime,
      salvoId,
      homing,
      visualOnly: netActive && !netIsHost,
      owner: ownerTank,
    });
    if (netActive && ownerTank === tank) {
      _kLaunchDir.subVectors(finalPt, _kLaunchPos);
      _kLaunchDir.y = Math.max(0.55, _kLaunchDir.y + 0.45);
      _kLaunchDir.normalize();
      const ids = netTargetIds(homing ? targetTank : null);
      netHooks.onLocalShot?.(
        katyushaShotToNetData({
          pos: _kLaunchPos,
          dir: _kLaunchDir,
          targetUid: ids.targetUid,
          targetBotIndex: ids.targetBotIndex,
          targetPos: finalPt,
          flightTime,
          salvoId,
        }),
        false,
      );
    }
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (ui.rebinding) return;
    if (
      document.activeElement instanceof HTMLInputElement ||
      document.activeElement instanceof HTMLTextAreaElement ||
      document.activeElement instanceof HTMLSelectElement
    ) {
      if (document.activeElement.id !== 'conIn') return;
    }
    const K = settings.keys;
    if (e.code === K.console && state !== 'menu') {
      e.preventDefault();
      gcon.toggle();
      return;
    }
    if (consoleOpen) return;
    if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Tab'].includes(e.code)) {
      if (state === 'play') e.preventDefault();
    }
    if (e.code === 'Tab') {
      if (state === 'play' && !matchEnded) {
        setScoreboardOpen(true);
      }
      return;
    }
    if (e.code === 'Escape') {
      if (state === 'benchmark') {
        e.preventDefault();
        finishBenchmark(false);
      } else if (state === 'play' && (fallback || isSoftwareGl)) openPause();
      else if (state === 'pause') resumeGame();
      else if (state === 'menu' && hangarOpen) ui.show('main');
      else if (state === 'menu' && ui.currentScreen === 'matchSelect' && !document.querySelector('.net-backdrop, .auth-gate')) {
        ui.show('main');
      }
      return;
    }
    if (
      state === 'menu' &&
      !hangarOpen &&
      ui.currentScreen === 'main' &&
      (!document.body.dataset.auth || document.body.dataset.auth === 'authenticated' || document.body.dataset.auth === 'guest') &&
      !e.repeat &&
      (e.code === 'Enter' || e.code === 'Space') &&
      !(document.activeElement instanceof HTMLButtonElement)
    ) {
      e.preventDefault();
      startPlay(false);
      return;
    }
    if (state !== 'play') return;
    if (
      tutorialSession &&
      currentModeId === 'tutorial_range' &&
      !cutsceneActive &&
      !e.repeat &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey
    ) {
      if (e.code === 'KeyH') {
        e.preventDefault();
        onTutHint();
        return;
      }
      if (e.code === 'KeyN') {
        e.preventDefault();
        onTutSkipStep();
        return;
      }
      if (e.code === 'KeyV') {
        e.preventDefault();
        onTutCollapse();
        return;
      }
      if (e.code === 'KeyM') {
        e.preventDefault();
        onTutExit();
        return;
      }
    }
    if (!locked && !fallback) tryLock();
    if (cutsceneActive) return;
    keys[e.code] = true;
    if (e.repeat) return;
    if (spectating) {
      if (e.code === 'ArrowRight' || e.code === 'KeyD') cycleSpectateTarget(1);
      else if (e.code === 'ArrowLeft' || e.code === 'KeyA') cycleSpectateTarget(-1);
      return;
    }
    if (e.code === K.sniper || (K.sniper === 'ShiftLeft' && e.code === 'ShiftRight')) setMode(mode === 'sniper' ? 'third' : 'sniper');
    else if (e.code === K.binoc) setMode(mode === 'binoc' ? 'third' : 'binoc');
    else if (e.code === K.comp) {
      ballComp = !ballComp;
      emitTutorialEvent({ type: 'comp_toggle', enabled: ballComp });
    }
    else if (e.code === K.post) setSetting('post', !settings.post);
    else if (e.code === K.ability && mode !== 'binoc') triggerPlayerAbility();
    else if (e.code === 'KeyF' && mode !== 'binoc' && tank.spec.secondaryAbility?.key === 'F') triggerPlayerSecondaryAbility();
    else if (e.code === 'KeyG' && mode !== 'binoc' && tank.spec.secondaryAbility && tank.spec.secondaryAbility.key !== 'F') triggerPlayerSecondaryAbility();
    else if (e.code === 'KeyR' && mode !== 'binoc' && !tank.spec.noMg) {
      if (tank.reloadMg()) emitTutorialEvent({ type: 'mg_reload' });
    }
    if (e.code === K.mg && mode !== 'binoc' && !tank.spec.noMg && isMgExhausted(tank.mgState)) {
      showMsg(t('msgMgOutToast'), '#ff6a4a');
    }
  };
  const onKeyUp = (e: KeyboardEvent) => {
    keys[e.code] = false;
    if (e.code === 'Tab') setScoreboardOpen(false);
  };
  const onBlur = () => {
    for (const k in keys) keys[k] = false;
    mouseDown = false;
    fireQueued = false;
    menuOrbit.dragging = false;
    menuOrbitPointerId = null;
    document.body.style.cursor = '';
    releaseKstamLock();
    setScoreboardOpen(false);
  };
  const onMouseMove = (e: MouseEvent) => {
    if (settings.controlMode === 'touch' || !locked || state !== 'play' || cutsceneActive) return;
    if (isArtilleryMode()) {
      panArtilleryCursor(e.movementX, e.movementY);
      return;
    }
    const s = 0.0022 * clamp(fovCur / 60, 0.06, 1) * settings.sens * (mode === 'third' || spectating ? 1 : settings.sensSniper);
    cam.yaw -= e.movementX * s;
    cam.pitch -= e.movementY * s * (settings.invertY ? -1 : 1);
  };
  const onMouseDown = (e: MouseEvent) => {
    if (e.target instanceof Element && e.target.closest('#tutorialCard, #tutCommanderBox')) return;
    if (settings.controlMode === 'touch' || state !== 'play' || consoleOpen) return;
    if (!locked) {
      tryLock();
      return;
    }
    if (cutsceneActive) return;
    if (spectating) {
      if (e.button === 0) cycleSpectateTarget(-1);
      else if (e.button === 2) cycleSpectateTarget(1);
      return;
    }
    if (
      e.button === 2 &&
      tank.alive &&
      mode !== 'binoc' &&
      !scoreboardOpen &&
      tank.spec.ability?.type === 'kstam_missile' &&
      tank.abilityState?.primed
    ) {
      kstamHolding = true;
      kstamLockProg = 0;
      kstamLockTarget = null;
      kstamLockedAnnounced = false;
      kstamTickAcc = 0;
      return;
    }
    if (e.button === 2 && tank.alive && mode !== 'binoc' && !scoreboardOpen && tank.spec.artillerySight) {
      setMode(mode === 'sniper' ? 'third' : 'sniper');
      return;
    }
    if (e.button !== 0) return;
    if (mode === 'binoc') {
      snapTurretToView();
      setMode('third');
      return;
    }
    mouseDown = true;
    fireQueued = true;
  };
  const onMouseUp = (e: MouseEvent) => {
    if (e.button === 0) mouseDown = false;
    else if (e.button === 2) releaseKstamLock();
  };
  const isMenuOrbitAllowed = () => state === 'menu' && !hangarOpen && ui.currentScreen === 'main' && !consoleOpen;
  const onMenuPointerDown = (e: PointerEvent) => {
    if (!isMenuOrbitAllowed()) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.target instanceof Element && e.target.closest('button, input, select, a, .panel, #console')) return;
    menuOrbit.dragging = true;
    menuOrbitPointerId = e.pointerId;
    menuOrbitLastX = e.clientX;
    menuOrbitLastY = e.clientY;
    document.body.style.cursor = 'grabbing';
  };
  const onMenuPointerMove = (e: PointerEvent) => {
    if (!menuOrbit.dragging || e.pointerId !== menuOrbitPointerId) return;
    if (!isMenuOrbitAllowed()) {
      menuOrbit.dragging = false;
      menuOrbitPointerId = null;
      document.body.style.cursor = '';
      return;
    }
    const dx = e.clientX - menuOrbitLastX;
    const dy = e.clientY - menuOrbitLastY;
    menuOrbitLastX = e.clientX;
    menuOrbitLastY = e.clientY;
    applyMenuOrbitDrag(menuOrbit, dx, dy);
  };
  const onMenuPointerUp = (e: PointerEvent) => {
    if (e.pointerId !== menuOrbitPointerId) return;
    menuOrbit.dragging = false;
    menuOrbitPointerId = null;
    document.body.style.cursor = '';
  };
  const onContextMenu = (e: MouseEvent) => e.preventDefault();
  const onWheel = (e: WheelEvent) => {
    if (isMenuOrbitAllowed()) {
      applyMenuOrbitZoom(menuOrbit, e.deltaY);
      return;
    }
    if (state !== 'play' || consoleOpen) return;
    const dir = Math.sign(e.deltaY);
    if (isArtilleryMode()) {
      const [minH, maxH] = tank.spec.artilleryHeightRange ?? [34, 145];
      artyAlt = clamp(artyAlt * (dir > 0 ? 1.12 : 0.89), minH, maxH);
      return;
    }
    if (mode === 'third') camDist = clamp(camDist * (dir > 0 ? 1.1 : 0.9), 7, 32);
    else {
      const n = (mode === 'sniper' ? SNIPER_FOV : BINOC_FOV).length;
      zoomIdx = clamp(zoomIdx + (dir < 0 ? 1 : -1), 0, n - 1);
      emitTutorialEvent({ type: 'zoom', zoomIdx });
    }
  };

  addEventListener('keydown', onKeyDown);
  addEventListener('keyup', onKeyUp);
  addEventListener('blur', onBlur);
  addEventListener('mousemove', onMouseMove);
  addEventListener('mousedown', onMouseDown);
  addEventListener('mouseup', onMouseUp);
  addEventListener('pointerdown', onMenuPointerDown);
  addEventListener('pointermove', onMenuPointerMove);
  addEventListener('pointerup', onMenuPointerUp);
  addEventListener('pointercancel', onMenuPointerUp);
  addEventListener('contextmenu', onContextMenu);
  addEventListener('wheel', onWheel, { passive: true });

  touchCtl = attachTouchControls({
    isTouchGameplayActive: () => state === 'play' && settings.controlMode === 'touch' && !consoleOpen && !matchEnded,
    onLookDelta: (dx, dy) => {
      if (scoreboardOpen) return;
      if (isArtilleryMode()) {
        panArtilleryCursor(dx * 1.4, dy * 1.4);
        return;
      }
      const s = 0.0062 * clamp(fovCur / 60, 0.06, 1) * settings.touchSens * (mode === 'third' || spectating ? 1 : settings.sensSniper);
      cam.yaw -= dx * s;
      cam.pitch -= dy * s * (settings.invertY ? -1 : 1);
    },
    onFireTap: () => {
      if (!spectating && !consoleOpen && !scoreboardOpen) {
        fireQueued = true;
      }
    },
    onBinocTap: () => {
      if (scoreboardOpen || spectating) return;
      if (mode === 'binoc') {
        snapTurretToView();
        setMode('third');
      }
    },
    onToggleSniper: () => {
      if (spectating || scoreboardOpen) return;
      setMode(mode === 'sniper' ? 'third' : 'sniper');
    },
    onToggleBinoc: () => {
      if (spectating || scoreboardOpen) return;
      setMode(mode === 'binoc' ? 'third' : 'binoc');
    },
    onCycleZoom: () => {
      if (spectating || scoreboardOpen || mode === 'third') return;
      if (isArtilleryMode()) {
        const [minH, maxH] = tank.spec.artilleryHeightRange ?? [34, 145];
        const midH = Math.round((minH + maxH) * 0.5);
        artyAlt = Math.abs(artyAlt - minH) < 8 ? midH : Math.abs(artyAlt - midH) < 12 ? maxH : minH;
        return;
      }
      const n = (mode === 'sniper' ? SNIPER_FOV : BINOC_FOV).length;
      zoomIdx = (zoomIdx + 1) % n;
      emitTutorialEvent({ type: 'zoom', zoomIdx });
    },
    onReloadMg: () => {
      if (spectating || scoreboardOpen || mode === 'binoc') return;
      if (tank.reloadMg()) emitTutorialEvent({ type: 'mg_reload' });
    },
    onActivateAbility: () => {
      if (spectating || scoreboardOpen || mode === 'binoc') return;
      triggerPlayerAbility();
    },
    onActivateAbility2: () => {
      if (spectating || scoreboardOpen || mode === 'binoc') return;
      triggerPlayerSecondaryAbility();
    },
    onKstamHoldStart: () => {
      if (
        spectating ||
        scoreboardOpen ||
        mode === 'binoc' ||
        !tank.alive ||
        tank.spec.ability?.type !== 'kstam_missile' ||
        !tank.abilityState?.primed
      ) {
        return;
      }
      kstamHolding = true;
      kstamLockProg = 0;
      kstamLockTarget = null;
      kstamLockedAnnounced = false;
      kstamTickAcc = 0;
    },
    onKstamHoldEnd: () => {
      releaseKstamLock();
    },
    onPause: () => {
      openPause();
    },
    onToggleScoreboard: () => {
      if (state === 'play' && !matchEnded) {
        setScoreboardOpen(!scoreboardOpen);
      }
    },
  });

  const onSbClose = () => setScoreboardOpen(false);
  const onSpecPrev = () => {
    if (spectating) cycleSpectateTarget(-1);
  };
  const onSpecNext = () => {
    if (spectating) cycleSpectateTarget(1);
  };
  $('bSbClose').addEventListener('click', onSbClose);
  $('bSpecPrev').addEventListener('click', onSpecPrev);
  $('bSpecNext').addEventListener('click', onSpecNext);

  function setMode(m: 'third' | 'sniper' | 'binoc') {
    if (m === mode) return;
    mode = m;
    zoomIdx = 0;
    binocFrozen = m === 'binoc';
    if (m === 'sniper' && tank.spec.artillerySight) {
      initArtilleryTarget();
    } else {
      artyAimGroup.visible = false;
    }
    emitTutorialEvent({ type: 'mode', mode: m });
    if (settings.controlMode === 'touch' && tutorialSession && (m === 'sniper' || m === 'binoc')) {
      const curStep = getCurrentTutorialStep(tutorialSession);
      if (
        curStep &&
        (curStep.id === 'brief_ballistic_comp' || curStep.id === 'std_ballistic_range' || curStep.id === 'det_recon_zoom')
      ) {
        ballComp = true;
        emitTutorialEvent({ type: 'comp_toggle', enabled: true });
      }
    }
  }
  function snapTurretToView() {
    binocFrozen = false;
    computeAim(true);
  }

  const _dir = new THREE.Vector3();
  const _rdir = new THREE.Vector3();
  const _pos = new THREE.Vector3();
  const _g = new THREE.Vector3();
  const _t = new THREE.Vector3();
  const camOrigin = new THREE.Vector3();

  function lookDir(out: THREE.Vector3, yaw: number, pitch: number) {
    const cp = Math.cos(pitch);
    return out.set(Math.sin(yaw) * cp, Math.sin(pitch), Math.cos(yaw) * cp);
  }
  function activePlayerMuzzleVelocity(): number {
    if (
      tank.abilityState?.primed &&
      (tank.stats.ability?.type === 'dm63_apfsds' || tank.stats.ability?.type === 'ambush_ap')
    ) {
      return Math.max(tank.stats.muzzleVelocity, tank.stats.ability.velocityBoost ?? 1160);
    }
    return tank.stats.muzzleVelocity;
  }
  function dropAngle(range: number) {
    const t = range / Math.max(1, activePlayerMuzzleVelocity());
    return Math.atan2(0.5 * G * t * t, range);
  }

  function computeAim(force: boolean) {
    if (isArtilleryMode()) {
      aim.point.copy(artyTarget);
      tank.gunPivotWorld(_g);
      _t.subVectors(artyTarget, _g);
      const horiz = Math.hypot(_t.x, _t.z);
      const dist = _t.length();
      aim.range = dist;
      if (tank.spec.id === 'katyusha') {
        katyushaLockedTarget = findKatyushaReconTarget();
        const lockDist = katyushaLockedTarget
          ? katyushaLockedTarget.root.position.distanceTo(tank.root.position)
          : dist;
        artyLastFlightT = katyushaLockedTarget
          ? computeKatyushaHomingFlightTime(lockDist)
          : (tank.spec.salvoFlightTime ?? 2.5);
        artyLastSpread = katyushaLockedTarget ? 1.5 : 14;
        if (horiz > 3) {
          aim.yaw = Math.atan2(_t.x, _t.z);
          aim.elev = clamp(Math.atan2(dist * 0.25 + 14, Math.max(20, dist)), 0.16, 0.72);
        }
        mgAim.yaw = aim.yaw;
        mgAim.elev = 0;
        return;
      }
      katyushaLockedTarget = null;
      const flightT = clamp(dist / 72 + 2.4, 2.5, 9.2);
      artyLastFlightT = flightT;
      const isPinpoint = Boolean(
        tank.abilityState?.primed && tank.spec.ability?.type === 'paladin_excalibur',
      );
      artyLastSpread = isPinpoint
        ? 1.2
        : Math.max(2.5, (tank.spec.artillerySpread ?? 14) * clamp(dist / 500, 0.35, 1.45));
      if (horiz > 3) {
        aim.yaw = Math.atan2(_t.x, _t.z);
        const sol = solveArtilleryVelocity(
          _g.x,
          _g.y,
          _g.z,
          artyTarget.x,
          artyTarget.y,
          artyTarget.z,
          flightT,
          G,
          DRAG_K,
        );
        aim.elev = Math.atan2(sol.vy, Math.max(1, Math.hypot(sol.vx, sol.vz)));
      }
      mgAim.yaw = aim.yaw;
      mgAim.elev = 0;
      return;
    }
    if (binocFrozen && !force) return;
    const hit = world.raycast(camOrigin, _dir, 2500);
    const p = aim.point;
    if (hit) p.copy(hit.point);
    else p.copy(camOrigin).addScaledVector(_dir, 2500);
    if (tank.spec.id === 'katyusha') {
      katyushaLockedTarget = findKatyushaReconTarget();
      if (katyushaLockedTarget) {
        p.set(
          katyushaLockedTarget.root.position.x,
          katyushaLockedTarget.root.position.y + 1.15,
          katyushaLockedTarget.root.position.z,
        );
      }
    } else {
      katyushaLockedTarget = null;
    }
    tank.gunPivotWorld(_g);
    _t.subVectors(p, _g);
    const horiz = Math.hypot(_t.x, _t.z);
    const range = _t.length();
    aim.range = hit ? range : null;
    if (horiz > 3) {
      aim.yaw = Math.atan2(_t.x, _t.z);
      aim.elev = Math.atan2(_t.y, horiz) + (ballComp ? dropAngle(range) : 0);
    }

    tank.mgPivotWorld(_g);
    _t.subVectors(p, _g);
    const mgHoriz = Math.hypot(_t.x, _t.z);
    if (_t.dot(_dir) > 0 && _t.length() > 2.2 && mgHoriz > 0.35) {
      mgAim.yaw = Math.atan2(_t.x, _t.z);
      mgAim.elev = Math.atan2(_t.y, mgHoriz);
    } else {
      mgAim.yaw = cam.yaw;
      mgAim.elev = cam.pitch;
    }
  }

  function updateCamera(dt: number) {
    const activeCamMode = spectating ? 'third' : mode;
    const artyActive = activeCamMode === 'sniper' && Boolean(tank.spec.artillerySight);
    const fovTarget =
      activeCamMode === 'third'
        ? settings.fov
        : artyActive
          ? 58
          : (activeCamMode === 'sniper' ? SNIPER_FOV : BINOC_FOV)[zoomIdx];
    fovCur += (fovTarget - fovCur) * Math.min(1, dt * 10);
    if (Math.abs(camera.fov - fovCur) > 1e-3) {
      camera.fov = fovCur;
      camera.updateProjectionMatrix();
    }

    if (artyActive) {
      artyTarget.y = sampleGroundSurfaceY(artyTarget.x, artyTarget.z);
      camOrigin.set(
        artyTarget.x - Math.sin(artyViewYaw) * artyAlt * 0.24,
        artyTarget.y + artyAlt,
        artyTarget.z - Math.cos(artyViewYaw) * artyAlt * 0.24,
      );
      tank.root.visible = true;
      computeAim(false);
      artyAimGroup.visible = true;
      artyAimGroup.position.set(artyTarget.x, artyTarget.y + 0.38, artyTarget.z);
      artySpreadRing.scale.setScalar(artyLastSpread);
      const isKatyusha = tank.spec.id === 'katyusha';
      const deadZoneBlocked =
        isKatyusha &&
        isKatyushaTargetInDeadZone(
          artyTarget.distanceTo(tank.root.position),
          tank.spec.minFireRange ?? 60,
        );
      artySpreadMat.color.setHex(deadZoneBlocked ? 0xff3b30 : katyushaLockedTarget ? 0x45ff7a : 0xffd27a);
      artySplashMat.color.setHex(deadZoneBlocked ? 0xff3b30 : 0xff6a4a);
      const splashRad = isKatyusha
        ? 50
        : tank.abilityState?.primed && tank.spec.ability?.type === 'paladin_excalibur'
          ? (tank.spec.ability.splashRadius ?? 5)
          : tank.abilityState?.primed && tank.spec.ability?.type === 'archer_mrsi'
            ? (tank.spec.ability.splashRadius ?? 10)
            : (tank.spec.splashRadius ?? 6);
      artySplashRing.visible = splashRad > 0.5;
      if (artySplashRing.visible) artySplashRing.scale.setScalar(splashRad);
      camera.position.copy(camOrigin);
      if (shake > 0.001) {
        camera.position.add(_t.set(Math.random() - 0.5, 0, Math.random() - 0.5).multiplyScalar(shake * 0.6));
      }
      camera.up.set(0, 1, 0);
      camera.lookAt(artyTarget.x, artyTarget.y, artyTarget.z);
      kick *= Math.exp(-6 * dt);
      shake *= Math.exp(-8 * dt);
      return;
    }
    artyAimGroup.visible = false;

    const lo = activeCamMode === 'third' ? -0.95 : -0.58;
    const hi = activeCamMode === 'third' ? 1.35 : activeCamMode === 'sniper' ? 0.65 : 1.35;
    cam.pitch = clamp(cam.pitch, lo, hi);
    if (cam.yaw > Math.PI) cam.yaw -= Math.PI * 2;
    else if (cam.yaw < -Math.PI) cam.yaw += Math.PI * 2;
    lookDir(_dir, cam.yaw, cam.pitch);

    if (spectating && spectateTarget) {
      _pos.copy(spectateTarget.root.position);
      _pos.y += 2.8;
      camOrigin.copy(_pos).addScaledVector(_dir, -camDist);
      camOrigin.y += 1.4;
      const gy = world.heightAt(camOrigin.x, camOrigin.z) + 1.5;
      if (camOrigin.y < gy) camOrigin.y = gy;
      tank.root.visible = true;
    } else if (activeCamMode === 'third') {
      _pos.copy(tank.root.position);
      _pos.y += 2.8;
      camOrigin.copy(_pos).addScaledVector(_dir, -camDist);
      camOrigin.y += 1.4;
      const gy = world.heightAt(camOrigin.x, camOrigin.z) + 1.5;
      if (camOrigin.y < gy) camOrigin.y = gy;
      tank.root.visible = true;
    } else if (activeCamMode === 'sniper') {
      tank.sightWorld(camOrigin);
      tank.root.visible = false;
    } else {
      tank.binocWorld(camOrigin);
      camOrigin.y += 0.5;
      tank.root.visible = true;
    }

    if (!spectating) computeAim(false);

    lookDir(_rdir, cam.yaw, cam.pitch + kick);
    camera.position.copy(camOrigin);
    if (activeCamMode === 'third' && shake > 0.001) {
      camera.position.add(_t.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(shake));
    }
    camera.lookAt(camera.position.x + _rdir.x, camera.position.y + _rdir.y, camera.position.z + _rdir.z);
    kick *= Math.exp(-6 * dt);
    shake *= Math.exp(-8 * dt);
  }

  function applyCutsceneCamera(cs: ReturnType<typeof stepCutscene>, _dt: number) {
    const drop = cs.camDropProgress;
    const skyFov = Math.max(settings.fov, 66);
    const nextFov = skyFov + (settings.fov - skyFov) * drop;
    if (Math.abs(camera.fov - nextFov) > 1e-3) {
      camera.fov = nextFov;
      camera.updateProjectionMatrix();
    }

    const skyYaw = 0.06;
    const skyPitch = 0.54;
    const viewYaw = skyYaw + (cam.yaw - skyYaw) * drop;
    const viewPitch = skyPitch + (cam.pitch - skyPitch) * drop;
    lookDir(_dir, viewYaw, viewPitch);

    // Start low & slightly ahead of tank gazing skyward; lower cleanly behind tank during camera_drop
    const skyOriginX = tank.root.position.x + 2.5;
    const skyOriginY = tank.root.position.y + 4.0;
    const skyOriginZ = tank.root.position.z + 2.0;

    _pos.copy(tank.root.position);
    _pos.y += 2.8;
    lookDir(_rdir, cam.yaw, cam.pitch);
    const combatOriginX = _pos.x - _rdir.x * camDist;
    const combatOriginY = Math.max(_pos.y - _rdir.y * camDist + 1.4, world.heightAt(_pos.x - _rdir.x * camDist, _pos.z - _rdir.z * camDist) + 1.5);
    const combatOriginZ = _pos.z - _rdir.z * camDist;

    camera.position.set(
      skyOriginX + (combatOriginX - skyOriginX) * drop,
      skyOriginY + (combatOriginY - skyOriginY) * drop,
      skyOriginZ + (combatOriginZ - skyOriginZ) * drop,
    );
    camera.lookAt(camera.position.x + _dir.x * 50, camera.position.y + _dir.y * 50, camera.position.z + _dir.z * 50);
    tank.root.visible = true;
  }

  function menuCamera(dt: number) {
    if (hangarOpen) {
      menuAngle += dt * 0.24;
      const p = previewTank.root.position;
      const portrait = camera.aspect < 0.85;
      const dist = portrait ? 13.0 : 11.2;
      const height = (portrait ? 2.85 : 2.35) + Math.sin(menuAngle * 0.5) * 0.28;
      const targetFov = portrait ? 60 : 52;
      camera.fov += (targetFov - camera.fov) * (isSoftwareGl ? 1 : 0.1);
      camera.updateProjectionMatrix();
      const cx = clamp(p.x + Math.sin(menuAngle) * dist, -14.2, 14.2);
      const cy = clamp(p.y + height, 1.5, 7.6);
      const cz = clamp(p.z + Math.cos(menuAngle) * dist, -17.5, 17.5);
      camera.position.set(cx, cy, cz);
      camera.lookAt(p.x, p.y + (portrait ? 0.55 : 2.0), p.z);
      previewTank.root.visible = true;
      return;
    }

    stepMenuOrbitState(menuOrbit, dt, !isSoftwareGl);
    resolveMenuCameraPose(menuOrbit, menuShowcase.heightAt, menuShowcase.cameraColliders, undefined, menuCamPose);
    const targetFov = camera.aspect < 0.85 ? 58 : 48;
    camera.fov += (targetFov - camera.fov) * (isSoftwareGl ? 1 : 0.12);
    camera.updateProjectionMatrix();
    camera.position.set(menuCamPose.x, menuCamPose.y, menuCamPose.z);
    camera.lookAt(menuCamPose.targetX, menuCamPose.targetY, menuCamPose.targetZ);
    menuTank.root.visible = true;
  }

  const scopeCv = $<HTMLCanvasElement>('scope');
  const sctx = scopeCv.getContext('2d')!;
  const scopeState = {
    key: '',
  };
  function resizeScope() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    scopeCv.width = innerWidth * dpr;
    scopeCv.height = innerHeight * dpr;
    sctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    scopeState.key = '';
  }
  resizeScope();

  function drawScope() {
    const W = innerWidth;
    const H = innerHeight;
    const g = sctx;
    const scopeBroken = tank.gunDownT > 0;
    const scopeFracPct = Math.round(tank.reloadFraction * 100);
    const rLabel = scopeBroken ? Math.ceil(tank.gunDownT) + t('hudSecShort') : tank.ready ? t('hudGunReady') : tank.reloadTimer.toFixed(1);
    if (isArtilleryMode()) {
      const distRound = Math.round(aim.range ?? 0);
      const altRound = Math.round(artyAlt);
      const flightRound = artyLastFlightT.toFixed(1);
      const needAlign = tank.spec.turretless && Math.abs(wrapPi(aim.yaw - tank.turretWorldYaw)) > 0.24 ? 1 : 0;
      const isKatyusha = tank.spec.id === 'katyusha';
      const katyushaDead =
        isKatyusha &&
        isKatyushaTargetInDeadZone(
          artyTarget.distanceTo(tank.root.position),
          tank.spec.minFireRange ?? 60,
        )
          ? 1
          : 0;
      const katyushaLockName = katyushaLockedTarget ? katyushaLockedTarget.spec.name : '';
      const key = `ARTY|${W}x${H}|${altRound}|${distRound}|${flightRound}|${scopeBroken ? 1 : 0}|${scopeFracPct}|${rLabel}|${needAlign}|${katyushaDead}|${katyushaLockName}`;
      if (key === scopeState.key) return;
      scopeState.key = key;
      g.clearRect(0, 0, W, H);
      const cx = W / 2;
      const cy = H / 2;
      const br = Math.min(W, H) * 0.28;
      g.strokeStyle = katyushaDead
        ? 'rgba(255, 59, 48, 0.88)'
        : katyushaLockName
          ? 'rgba(255, 80, 64, 0.85)'
          : 'rgba(255, 210, 122, 0.72)';
      g.lineWidth = 2;
      const arm = 22;
      const corners: Array<[number, number, number, number]> = [
        [cx - br, cy - br, 1, 1],
        [cx + br, cy - br, -1, 1],
        [cx - br, cy + br, 1, -1],
        [cx + br, cy + br, -1, -1],
      ];
      for (const [x0, y0, sx, sy] of corners) {
        g.beginPath();
        g.moveTo(x0, y0 + sy * arm);
        g.lineTo(x0, y0);
        g.lineTo(x0 + sx * arm, y0);
        g.stroke();
      }
      const compactArty = W < 640 || H < 480;
      const boxW = Math.min(264, W - 24);
      const boxX = compactArty ? Math.round((W - boxW) * 0.5) : 18;
      const boxY = compactArty ? Math.min(132, Math.max(88, Math.round(H * 0.16))) : 86;
      const extraRow = needAlign || katyushaDead || katyushaLockName ? 1 : 0;
      const boxH = extraRow ? 94 : 76;
      g.fillStyle = 'rgba(12, 16, 14, 0.78)';
      g.fillRect(boxX, boxY, boxW, boxH);
      g.strokeStyle = katyushaDead ? 'rgba(255, 59, 48, 0.75)' : 'rgba(255, 210, 122, 0.45)';
      g.lineWidth = 1;
      g.strokeRect(boxX, boxY, boxW, boxH);
      g.font = compactArty ? 'bold 11px Consolas, monospace' : 'bold 12px Consolas, monospace';
      g.fillStyle = '#ffd27a';
      g.textAlign = 'left';
      g.textBaseline = 'top';
      g.fillText(t('hudArtilleryMode').toUpperCase(), boxX + 10, boxY + 8);
      g.font = compactArty ? '11px Consolas, monospace' : '12px Consolas, monospace';
      g.fillStyle = '#e5ece8';
      g.fillText(`${t('hudArtyDist')} ${distRound} ${t('hudMetersUnit')} · ${t('hudArtyFlight')} ${flightRound}${t('hudSecShort')}`, boxX + 10, boxY + 29);
      g.fillText(`${t('hudArtyAlt')} ${altRound} ${t('hudMetersUnit')} · ${t('hudArtyWheelHint')}`, boxX + 10, boxY + 48);
      if (katyushaDead) {
        g.fillStyle = '#ff4a3a';
        g.fillText(t('msgKatyushaTooClose'), boxX + 10, boxY + 69);
      } else if (katyushaLockName) {
        g.fillStyle = '#ff5a4a';
        g.fillText(t('hudKatyushaLockedTarget', { target: katyushaLockName }), boxX + 10, boxY + 69);
      } else if (needAlign) {
        g.fillStyle = '#ff9c42';
        g.fillText(t('hudArtyTurnHull'), boxX + 10, boxY + 69);
      }

      const rx = cx;
      const ry = H - 72;
      const rr = 19;
      const frac = tank.reloadFraction;
      g.lineWidth = 4;
      g.strokeStyle = 'rgba(255,255,255,0.22)';
      g.beginPath();
      g.arc(rx, ry, rr, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = scopeBroken ? '#ff4a3a' : tank.ready ? '#8fe36a' : '#ffb43c';
      g.beginPath();
      g.arc(rx, ry, rr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (scopeBroken ? 1 : frac));
      g.stroke();
      g.fillStyle = '#fff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.font = 'bold 12px Consolas, monospace';
      g.fillText(rLabel, rx, ry);
      return;
    }

    const fovRound = Math.round(fovCur * 20);
    const key = `${W}x${H}|${mode}|${fovRound}|${scopeBroken ? 1 : 0}|${scopeFracPct}|${rLabel}`;
    if (key === scopeState.key) return;
    scopeState.key = key;
    const cx = W / 2;
    const cy = H / 2;
    const R = Math.min(W, H) * 0.47;
    g.clearRect(0, 0, W, H);
    g.fillStyle = '#000';
    g.beginPath();
    g.rect(0, 0, W, H);
    g.arc(cx, cy, R, 0, Math.PI * 2, true);
    g.fill('evenodd');
    const grad = g.createRadialGradient(cx, cy, R * 0.8, cx, cy, R);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(1, 'rgba(0,0,0,0.7)');
    g.fillStyle = grad;
    g.beginPath();
    g.arc(cx, cy, R, 0, Math.PI * 2);
    g.fill();

    const pxMil = H / (2 * Math.tan((fovCur * Math.PI) / 360)) / 1000;
    g.strokeStyle = 'rgba(0,0,0,0.92)';
    g.fillStyle = 'rgba(0,0,0,0.92)';
    g.lineWidth = 1.5;
    const line = (x1: number, y1: number, x2: number, y2: number) => {
      g.beginPath();
      g.moveTo(x1, y1);
      g.lineTo(x2, y2);
      g.stroke();
    };
    const gap = 7;
    line(cx - R, cy, cx - gap, cy);
    line(cx + gap, cy, cx + R, cy);
    line(cx, cy - R, cx, cy - gap);
    line(cx, cy + gap, cx, cy + R);
    g.beginPath();
    g.arc(cx, cy, 1.6, 0, Math.PI * 2);
    g.fill();

    const step = pxMil >= 8 ? 1 : 5;
    const maxMil = Math.floor((R * 0.97) / pxMil);
    g.font = '11px Consolas, monospace';
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    for (let m = step; m <= maxMil; m += step) {
      const major = m % 10 === 0;
      const len = major ? 9 : 5;
      const d = m * pxMil;
      for (const s of [-1, 1]) {
        line(cx + s * d, cy - len, cx + s * d, cy + len);
        line(cx - len, cy + s * d, cx + len, cy + s * d);
      }
      if (major) {
        g.fillText(String(m), cx + d + 3, cy - 12);
        g.fillText(String(m), cx + 14, cy + d);
      }
    }
    g.lineWidth = 2;
    line(cx - 14, cy + 5 * pxMil, cx + 14, cy + 5 * pxMil);
    g.lineWidth = 1.5;

    const rx = cx;
    const ry = cy + R * 0.88;
    const rr = 17;
    const frac = tank.reloadFraction;
    const broken = tank.gunDownT > 0;
    g.lineWidth = 4;
    g.strokeStyle = 'rgba(255,255,255,0.25)';
    g.beginPath();
    g.arc(rx, ry, rr, 0, Math.PI * 2);
    g.stroke();
    g.strokeStyle = broken ? '#ff4a3a' : tank.ready ? '#8fe36a' : '#ffb43c';
    g.beginPath();
    g.arc(rx, ry, rr, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (broken ? 1 : frac));
    g.stroke();
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.fillText(broken ? Math.ceil(tank.gunDownT) + t('hudSecShort') : tank.ready ? t('hudGunReady') : tank.reloadTimer.toFixed(1), rx, ry);
    g.textAlign = 'left';
    g.fillStyle = '#ffd27a';
    g.font = '13px Consolas, monospace';
    g.fillText(mode === 'sniper' ? t('hudSniper') : t('hudBinoc'), cx - R + 14, cy - R * 0.9 + 40);
  }

  const el = {
    speed: $('speed'),
    gear: $('gear'),
    hull: $('hullBrg'),
    tur: $('turBrg'),
    range: $('range'),
    zoom: $('zoom'),
    comp: $('comp'),
    mode: $('modeLabel'),
    ring: $('reloadRing'),
    rtxt: $('reloadTxt'),
    cross: $('crosshair'),
    gun: $('gunMark'),
    mgMark: $('mgMark'),
    mv: $('mv'),
    hp: $('hpFill'),
    kills: $('kills'),
    alive: $('alive'),
    dmg: $('dmgStat'),
    fps: $('fps'),
    tankTag: $('tankTag'),
    bossBar: $('bossBar'),
    bossFill: $('bossFill'),
    bossHpText: $('bossHpText'),
    bossFlameFill: $('bossFlameFill'),
    bossFlameText: $('bossFlameText'),
    specBar: $('spectatorBar'),
    specName: $('specTargetName'),
    specHp: $('specTargetHp'),
    mgHud: $('mgHud'),
    mgKeyLabel: $('mgKeyLabel'),
    mgAmmo: $('mgAmmo'),
    mgBarFill: $('mgBarFill'),
    mgStateTxt: $('mgStateTxt'),
    apsBadge: $('apsBadge'),
    apsBadgeLbl: $('apsBadgeLbl'),
    apsBadgeState: $('apsBadgeState'),
    abilityBadge: $('abilityBadge'),
    abilityBadgeLbl: $('abilityBadgeLbl'),
    abilityBadgeState: $('abilityBadgeState'),
    ability2Badge: $('ability2Badge'),
    ability2BadgeLbl: $('ability2BadgeLbl'),
    ability2BadgeState: $('ability2BadgeState'),
    weakspotHud: $('weakspotHud'),
    weakspotTarget: $('weakspotTarget'),
    weakspotRows: $('weakspotRows'),
    kstamReticle: $('kstamReticle'),
    kstamTxt: $('kstamTxt'),
    tBtnFire: $('tBtnFire'),
    tFireReloadTxt: $('tFireReloadTxt'),
    tBtnMg: $('tBtnMg'),
    tMgAmmoTxt: $('tMgAmmoTxt'),
    tBtnSniper: $('tBtnSniper'),
    tBtnBinoc: $('tBtnBinoc'),
    tBtnAbility: $('tBtnAbility'),
    tBtnAbility2: $('tBtnAbility2'),
    tBtnKstamLock: $('tBtnKstamLock'),
    tBtnZoom: $('tBtnZoom'),
  };
  el.mv.textContent = String(tank.stats.muzzleVelocity);
  if (el.tankTag) el.tankTag.textContent = tank.spec.name;
  const bearing = (rad: number) => String(Math.round((((-rad / DEG) % 360) + 360) % 360)).padStart(3, '0');
  const _gm = new THREE.Vector3();
  const _gd = new THREE.Vector3();
  const _pr = new THREE.Vector3();
  const _candV = new THREE.Vector3();

  function findSightEnemy(maxDist: number, minDot: number): { target: Tank; dist: number } | null {
    lookDir(_dir, cam.yaw, cam.pitch);
    let best: Tank | null = null;
    let bestScore = -Infinity;
    let bestDist = 0;
    for (let i = 0; i < allTanksList.length; i++) {
      const cand = allTanksList[i];
      if (!cand.alive || cand.team === tank.team) continue;
      _candV.set(cand.root.position.x - camOrigin.x, cand.root.position.y + 1.4 - camOrigin.y, cand.root.position.z - camOrigin.z);
      const dist = _candV.length();
      if (dist < 1 || dist > maxDist) continue;
      const dot = (_candV.x * _dir.x + _candV.y * _dir.y + _candV.z * _dir.z) / dist;
      if (dot < minDot) continue;
      const score = dot * 100 - dist * 0.005;
      if (score > bestScore) {
        bestScore = score;
        best = cand;
        bestDist = dist;
      }
    }
    return best ? { target: best, dist: bestDist } : null;
  }

  function clearThermalVisuals() {
    if (lastThermalOn) {
      lastThermalOn = false;
      document.body.classList.remove('thermal-active');
    }
    for (let i = 0; i < allTanksList.length; i++) {
      allTanksList[i].setThermalHighlight(false, false);
      allTanksList[i].setReconHighlight(false, false);
    }
    if (el.weakspotHud) el.weakspotHud.classList.add('hidden');
    if (hudCache) {
      hudCache.weakspotVisible = false;
      hudCache.kstamVisible = false;
      hudCache.kstamLocked = false;
    }
  }
  let fpsAcc = 0;
  let fpsN = 0;

  const hudCache = {
    speed: '',
    gear: '',
    hull: '',
    tur: '',
    range: '',
    zoom: '',
    comp: '',
    mode: '',
    ringP: '',
    ringLoading: false,
    ringBroken: false,
    rtxt: '',
    hpW: '',
    hpBg: '',
    tankTag: '',
    bossVisible: false,
    bossFillW: '',
    bossHpText: '',
    bossFlameW: '',
    bossFlameOverheat: false,
    bossFlameText: '',
    kills: '',
    alive: '',
    dmg: '',
    crossDisplay: '',
    scopeDisplay: '',
    gunDisplay: '',
    gunSize: '',
    gunMargin: '',
    gunLeft: '',
    gunTop: '',
    mgDisplay: '',
    mgSize: '',
    mgMargin: '',
    mgLeft: '',
    mgTop: '',
    specVisible: false,
    specName: '',
    specHp: '',
    mgHudVisible: true,
    tMgVisible: true,
    mgKey: '',
    mgAmmo: '',
    mgBarW: '',
    mgStateTxt: '',
    mgReloading: false,
    mgEmpty: false,
    apsVisible: false,
    apsReady: true,
    apsLbl: '',
    apsTxt: '',
    abilityVisible: false,
    abilityMode: '',
    abilityLbl: '',
    abilityTxt: '',
    ability2Visible: false,
    ability2Mode: '',
    ability2Lbl: '',
    ability2Txt: '',
    kstamVisible: false,
    kstamLocked: false,
    kstamTxt: '',
    weakspotVisible: false,
    weakspotTarget: '',
    mv: '',
    survivalTimer: '',
    survivalUrgent: false,
    survivalKills: '',
    tFireTxt: '',
    tFireLoading: false,
    tFireBroken: false,
    tMgTxt: '',
    tMgReloading: false,
    tMgEmpty: false,
    tSniperActive: false,
    tBinocActive: false,
    tAbilityVisible: false,
    tAbilityMode: '',
    tAbilityTxt: '',
    tAbility2Visible: false,
    tAbility2Mode: '',
    tAbility2Txt: '',
    tKstamHoldVisible: false,
    tZoomVisible: false,
    tZoomTxt: '',
  };

  const _ip = new THREE.Vector3();
  const _iv = new THREE.Vector3();
  const _ip2 = new THREE.Vector3();
  function predictBallisticImpact(origin: THREE.Vector3, dir: THREE.Vector3, velocity: number, maxR: number, maxSteps = 480): THREE.Vector3 {
    _ip.copy(origin);
    _iv.copy(dir).multiplyScalar(velocity);
    const h = SUBSTEP;
    let dist = 0;
    for (let i = 0; i < maxSteps; i++) {
      _ip2.copy(_ip);
      _iv.y -= G * h;
      if (velocity > 0) {
        const curLen = _iv.length();
        if (curLen > 1e-4) _iv.multiplyScalar(velocity / curLen);
      }
      _ip.addScaledVector(_iv, h);
      dist += velocity * h;
      const hit = world.segmentHit(_ip2, _ip);
      if (hit) return hit.point;
      if (dist >= maxR) return _ip;
      if (Math.abs(_ip.x) > 700 || Math.abs(_ip.z) > 700 || _ip.y < -60) break;
    }
    return _ip;
  }
  function predictImpact(): THREE.Vector3 {
    return predictBallisticImpact(_gm, _gd, activePlayerMuzzleVelocity(), tank.stats.maxRange, 480);
  }
  function predictMgImpact(): THREE.Vector3 {
    return predictBallisticImpact(_gm, _gd, tank.stats.mg.muzzleVelocity, tank.stats.mg.maxRange, 240);
  }

  function updateHud(dt: number) {
    const v = Math.abs(tank.speed);
    const touchThr = settings.controlMode === 'touch' && touchCtl ? touchCtl.state.throttle : 0;
    const thr = clamp((keys[settings.keys.forward] ? 1 : 0) - (keys[settings.keys.back] ? 1 : 0) + touchThr, -1, 1);

    const speedTxt = String(Math.round(v * 3.6));
    if (speedTxt !== hudCache.speed) {
      hudCache.speed = speedTxt;
      el.speed.textContent = speedTxt;
    }

    const gearTxt =
      tank.speed < -0.4 || (v < 0.4 && thr < 0)
        ? 'R'
        : v < 0.4 && thr === 0
          ? 'N'
          : v < 3.5
            ? '1'
            : v < 7
              ? '2'
              : v < 11
                ? '3'
                : v < 17
                  ? '4'
                  : '5';
    if (gearTxt !== hudCache.gear) {
      hudCache.gear = gearTxt;
      el.gear.textContent = gearTxt;
    }

    const hullTxt = bearing(tank.heading);
    if (hullTxt !== hudCache.hull) {
      hudCache.hull = hullTxt;
      el.hull.textContent = hullTxt;
    }

    const turTxt = bearing(tank.turretWorldYaw);
    if (turTxt !== hudCache.tur) {
      hudCache.tur = turTxt;
      el.tur.textContent = turTxt;
    }

    const rangeTxt = aim.range ? Math.round(aim.range) + ' ' + t('hudMetersUnit') : '---';
    if (rangeTxt !== hudCache.range) {
      hudCache.range = rangeTxt;
      el.range.textContent = rangeTxt;
    }

    const zoomTxt = isArtilleryMode()
      ? Math.round(artyAlt) + t('hudMetersUnit')
      : 'x' + (mode === 'third' ? 1 : 60 / fovCur).toFixed(1);
    if (zoomTxt !== hudCache.zoom) {
      hudCache.zoom = zoomTxt;
      el.zoom.textContent = zoomTxt;
    }

    const compTxt = ballComp ? t('hudCompOn') : t('hudCompOff');
    if (compTxt !== hudCache.comp) {
      hudCache.comp = compTxt;
      el.comp.textContent = compTxt;
    }

    const mvTxt = String(Math.round(activePlayerMuzzleVelocity()));
    if (mvTxt !== hudCache.mv) {
      hudCache.mv = mvTxt;
      el.mv.textContent = mvTxt;
    }

    const modeTxt =
      mode === 'third'
        ? t('hudThirdPerson')
        : isArtilleryMode()
          ? t('hudArtilleryMode')
          : mode === 'sniper'
            ? t('hudSniper')
            : binocFrozen
              ? t('hudBinocAim')
              : t('hudBinoc');
    if (modeTxt !== hudCache.mode) {
      hudCache.mode = modeTxt;
      el.mode.textContent = modeTxt;
    }

    const broken = tank.gunDownT > 0;
    const ringP = String(Math.round(tank.reloadFraction * 100));
    if (ringP !== hudCache.ringP) {
      hudCache.ringP = ringP;
      el.ring.style.setProperty('--p', ringP);
    }
    const ringLoading = !tank.ready && !broken;
    if (ringLoading !== hudCache.ringLoading) {
      hudCache.ringLoading = ringLoading;
      el.ring.classList.toggle('loading', ringLoading);
    }
    if (broken !== hudCache.ringBroken) {
      hudCache.ringBroken = broken;
      el.ring.classList.toggle('broken', broken);
    }
    const rtxt = broken ? Math.ceil(tank.gunDownT) + t('hudSecShort') : tank.ready ? t('hudGunReady') : tank.reloadTimer.toFixed(1);
    if (rtxt !== hudCache.rtxt) {
      hudCache.rtxt = rtxt;
      el.rtxt.textContent = rtxt;
    }

    const hpPct = Math.max(0, Math.min(100, (tank.hp / tank.maxHp) * 100));
    const hpW = hpPct.toFixed(1) + '%';
    if (hpW !== hudCache.hpW) {
      hudCache.hpW = hpW;
      el.hp.style.width = hpW;
    }
    const hpBg = hpPct > 60 ? '#8fe36a' : hpPct > 30 ? '#ffb43c' : '#ff4a3a';
    if (hpBg !== hudCache.hpBg) {
      hudCache.hpBg = hpBg;
      el.hp.style.background = hpBg;
    }
    const displayHp = tank.alive && tank.hp > 0 ? Math.ceil(tank.hp) : 0;
    const tagTxt = `${tank.spec.name} · ${displayHp}/${tank.maxHp}`;
    if (el.tankTag && tagTxt !== hudCache.tankTag) {
      hudCache.tankTag = tagTxt;
      el.tankTag.textContent = tagTxt;
    }

    const mgHudVisible = !tank.spec.noMg;
    if (mgHudVisible !== hudCache.mgHudVisible) {
      hudCache.mgHudVisible = mgHudVisible;
      el.mgHud.classList.toggle('hidden', !mgHudVisible);
    }
    const mgSpec = tank.stats.mg;
    const mgSt = tank.mgState;
    if (mgHudVisible) {
      const mgKeyTxt = t('hudMgLabel', { key: keyName(settings.keys.mg).toUpperCase() });
      if (mgKeyTxt !== hudCache.mgKey) {
        hudCache.mgKey = mgKeyTxt;
        el.mgKeyLabel.textContent = mgKeyTxt;
      }
      const mgAmmoTxt = `${mgSt.magAmmo} / ${mgSt.reserveAmmo}`;
      if (mgAmmoTxt !== hudCache.mgAmmo) {
        hudCache.mgAmmo = mgAmmoTxt;
        el.mgAmmo.textContent = mgAmmoTxt;
      }
    }
    const mgReloading = mgHudVisible && mgSt.reloadT > 0;
    const mgEmpty = mgHudVisible && !mgReloading && isMgExhausted(mgSt);
    if (mgHudVisible) {
      if (mgReloading !== hudCache.mgReloading) {
        hudCache.mgReloading = mgReloading;
        el.mgHud.classList.toggle('reloading', mgReloading);
      }
      if (mgEmpty !== hudCache.mgEmpty) {
        hudCache.mgEmpty = mgEmpty;
        el.mgHud.classList.toggle('empty', mgEmpty);
      }
      const mgFrac = mgReloading ? 1 - mgSt.reloadT / Math.max(0.1, mgSpec.reloadTime) : mgSt.magAmmo / Math.max(1, mgSpec.magSize);
      const mgBarW = Math.round(clamp(mgFrac, 0, 1) * 100) + '%';
      if (mgBarW !== hudCache.mgBarW) {
        hudCache.mgBarW = mgBarW;
        el.mgBarFill.style.width = mgBarW;
      }
      const mgTxt = mgReloading
        ? t('hudMgReloading', { t: mgSt.reloadT.toFixed(1) })
        : mgEmpty
          ? t('hudMgOutOfAmmo')
          : mgSt.magAmmo < mgSpec.magSize && mgSt.reserveAmmo > 0
            ? t('hudMgReloadPrompt')
            : t('hudMgReady');
      if (mgTxt !== hudCache.mgStateTxt) {
        hudCache.mgStateTxt = mgTxt;
        el.mgStateTxt.textContent = mgTxt;
      }
    }

    const apsVisible = !!(tank.spec.aps && tank.apsState && !spectating && tank.alive);
    if (apsVisible !== hudCache.apsVisible) {
      hudCache.apsVisible = apsVisible;
      el.apsBadge.classList.toggle('hidden', !apsVisible);
    }
    if (apsVisible && tank.apsState) {
      const apsLbl = t('hudApsName');
      if (apsLbl !== hudCache.apsLbl) {
        hudCache.apsLbl = apsLbl;
        el.apsBadgeLbl.textContent = apsLbl;
      }
      const apsReady = tank.apsState.cooldown <= 0;
      if (apsReady !== hudCache.apsReady) {
        hudCache.apsReady = apsReady;
        el.apsBadge.classList.toggle('ready', apsReady);
        el.apsBadge.classList.toggle('cooling', !apsReady);
      }
      const apsTxt = apsReady ? t('hudApsReady') : t('hudApsCooldown', { t: tank.apsState.cooldown.toFixed(1) });
      if (apsTxt !== hudCache.apsTxt) {
        hudCache.apsTxt = apsTxt;
        el.apsBadgeState.textContent = apsTxt;
      }
    }

    const abSpec = tank.spec.ability;
    const abSt = tank.abilityState;
    const abilityVisible = !!(abSpec && abSt && !spectating && tank.alive);
    if (abilityVisible !== hudCache.abilityVisible) {
      hudCache.abilityVisible = abilityVisible;
      el.abilityBadge.classList.toggle('hidden', !abilityVisible);
    }
    let abMode = 'ready';
    let abStateShort = t('hudAbilityReady');
    if (abSpec && abSt) {
      if ((abSpec.type === 'galix_overdrive' || abSpec.type === 'katyusha_overdrive') && abSt.activeRemaining > 0.01) {
        abMode = 'active';
        abStateShort = t('hudAbilityActive', { t: abSt.activeRemaining.toFixed(1) });
      } else if (abSpec.type === 'thermal_sight' && abSt.activeRemaining > 0.01) {
        abMode = 'active';
        abStateShort = t('hudAbilityThermalActive', { t: abSt.activeRemaining.toFixed(1) });
      } else if (abSpec.type === 'afghanit_shield' && abSt.activeRemaining > 0.01) {
        abMode = 'active';
        abStateShort = t('hudAbilityAfghanitActive', { t: abSt.activeRemaining.toFixed(1) });
      } else if (abSpec.type === 'trophy_reflect' && abSt.activeRemaining > 0.01) {
        abMode = 'active';
        abStateShort = t('hudAbilityTrophyReflectActive', { t: abSt.activeRemaining.toFixed(1) });
      } else if (
        (abSpec.type === 'dm63_apfsds' ||
          abSpec.type === 'kstam_missile' ||
          abSpec.type === 'ambush_ap' ||
          abSpec.type === 'coalition_barrage' ||
          abSpec.type === 'archer_mrsi' ||
          abSpec.type === 'paladin_excalibur') &&
        abSt.primed
      ) {
        abMode = 'primed';
        abStateShort = t('hudAbilityPrimed');
      } else if (abSt.cooldownRemaining > 0.01) {
        abMode = 'cooling';
        abStateShort = t('hudAbilityCooldown', { t: abSt.cooldownRemaining.toFixed(1) });
      }
    }
    if (abilityVisible && abSpec && abSt) {
      const abKeyStr = keyName(settings.keys.ability).toUpperCase();
      const abLbl =
        abSpec.type === 'galix_overdrive'
          ? t('hudAbilityGalix', { key: abKeyStr })
          : abSpec.type === 'katyusha_overdrive'
            ? t('hudAbilityKatyushaOverdrive', { key: abKeyStr })
            : abSpec.type === 'thermal_sight'
              ? t('hudAbilityThermal', { key: abKeyStr })
              : abSpec.type === 'kstam_missile'
                ? t('hudAbilityKstam', { key: abKeyStr })
                : abSpec.type === 'afghanit_shield'
                  ? t('hudAbilityAfghanit', { key: abKeyStr })
                  : abSpec.type === 'trophy_reflect'
                    ? t('hudAbilityTrophyReflect', { key: abKeyStr })
                    : abSpec.type === 'ambush_ap'
                      ? t('hudAbilityAmbushAp', { key: abKeyStr })
                      : abSpec.type === 'coalition_barrage'
                        ? t('hudAbilityCoalitionBarrage', { key: abKeyStr })
                        : abSpec.type === 'archer_mrsi'
                          ? t('hudAbilityArcherMrsi', { key: abKeyStr })
                          : abSpec.type === 'paladin_excalibur'
                            ? t('hudAbilityPaladinExcalibur', { key: abKeyStr })
                            : t('hudAbilityDm63', { key: abKeyStr });
      if (abLbl !== hudCache.abilityLbl) {
        hudCache.abilityLbl = abLbl;
        el.abilityBadgeLbl.textContent = abLbl;
      }
      if (abMode !== hudCache.abilityMode) {
        hudCache.abilityMode = abMode;
        el.abilityBadge.classList.toggle('ready', abMode === 'ready');
        el.abilityBadge.classList.toggle('active', abMode === 'active');
        el.abilityBadge.classList.toggle('primed', abMode === 'primed');
        el.abilityBadge.classList.toggle('cooling', abMode === 'cooling');
      }
      if (abStateShort !== hudCache.abilityTxt) {
        hudCache.abilityTxt = abStateShort;
        el.abilityBadgeState.textContent = abStateShort;
      }
    }

    const ab2Spec = tank.spec.secondaryAbility;
    const ab2St = tank.secondaryAbilityState;
    const ability2Visible = !!(ab2Spec && ab2St && !spectating && tank.alive);
    if (ability2Visible !== hudCache.ability2Visible) {
      hudCache.ability2Visible = ability2Visible;
      el.ability2Badge.classList.toggle('hidden', !ability2Visible);
    }
    let ab2Mode = 'ready';
    let ab2StateShort = t('hudAbilityReady');
    if (ab2Spec && ab2St) {
      if (ab2St.activeRemaining > 0.01) {
        ab2Mode = 'active';
        ab2StateShort =
          ab2Spec.type === 'katyusha_recon'
            ? t('hudAbilityReconActive', { t: ab2St.activeRemaining.toFixed(1) })
            : t('hudAbilityBarrageActive', { t: ab2St.activeRemaining.toFixed(1) });
      } else if (ab2St.cooldownRemaining > 0.01) {
        ab2Mode = 'cooling';
        ab2StateShort = t('hudAbilityCooldown', { t: ab2St.cooldownRemaining.toFixed(1) });
      }
    }
    if (ability2Visible && ab2Spec && ab2St) {
      const ab2KeyStr = ab2Spec.key ?? 'G';
      const ab2Lbl =
        ab2Spec.type === 'amp_homing'
          ? t('hudAbility2Amp', { key: ab2KeyStr })
          : ab2Spec.type === 'katyusha_recon'
            ? t('hudAbility2KatyushaRecon', { key: ab2KeyStr })
            : t('hudAbility2Barrage', { key: ab2KeyStr });
      if (ab2Lbl !== hudCache.ability2Lbl) {
        hudCache.ability2Lbl = ab2Lbl;
        el.ability2BadgeLbl.textContent = ab2Lbl;
      }
      if (ab2Mode !== hudCache.ability2Mode) {
        hudCache.ability2Mode = ab2Mode;
        el.ability2Badge.classList.toggle('ready', ab2Mode === 'ready');
        el.ability2Badge.classList.toggle('active', ab2Mode === 'active');
        el.ability2Badge.classList.toggle('cooling', ab2Mode === 'cooling');
      }
      if (ab2StateShort !== hudCache.ability2Txt) {
        hudCache.ability2Txt = ab2StateShort;
        el.ability2BadgeState.textContent = ab2StateShort;
      }
    }

    const bossVisible = !!(boss && !matchEnded);
    if (bossVisible !== hudCache.bossVisible) {
      hudCache.bossVisible = bossVisible;
      el.bossBar.classList.toggle('hidden', !bossVisible);
    }
    if (bossVisible && boss) {
      const pct = Math.max(0, Math.min(100, (boss.tank.hp / boss.tank.maxHp) * 100));
      const bossW = pct.toFixed(2) + '%';
      if (bossW !== hudCache.bossFillW) {
        hudCache.bossFillW = bossW;
        el.bossFill.style.width = bossW;
      }
      const bossHp = `${Math.max(0, Math.ceil(boss.tank.hp))} / ${boss.tank.maxHp}`;
      if (bossHp !== hudCache.bossHpText) {
        hudCache.bossHpText = bossHp;
        el.bossHpText.textContent = bossHp;
      }

      const heatPct = Math.round(boss.heatState.heat * 100);
      const flameW = heatPct + '%';
      if (flameW !== hudCache.bossFlameW) {
        hudCache.bossFlameW = flameW;
        el.bossFlameFill.style.width = flameW;
      }
      if (boss.heatState.overheated !== hudCache.bossFlameOverheat) {
        hudCache.bossFlameOverheat = boss.heatState.overheated;
        el.bossFlameFill.classList.toggle('overheat', boss.heatState.overheated);
      }
      const flameTxt = boss.heatState.overheated ? t('hudBossOverheat') : t('hudBossFlamePct', { pct: heatPct });
      if (flameTxt !== hudCache.bossFlameText) {
        hudCache.bossFlameText = flameTxt;
        el.bossFlameText.textContent = flameTxt;
      }
    }

    const killsTxt = String(kills);
    if (killsTxt !== hudCache.kills) {
      hudCache.kills = killsTxt;
      el.kills.textContent = killsTxt;
    }
    const aliveTxt = isBombardmentMode(currentModeId)
      ? t('aliveSolo')
      : isLondonCoopOnline()
        ? String(countAlive(teamATanks))
        : countAlive(teamATanks) + ' v ' + countAlive(teamBTanks);
    if (aliveTxt !== hudCache.alive) {
      hudCache.alive = aliveTxt;
      el.alive.textContent = aliveTxt;
    }

    let d = '';
    if (tank.immobT > 0) d += t('hudTrackDamagedRepair', { t: Math.ceil(tank.immobT) });
    if (tank.gunDownT > 0) d += (d ? '<br>' : '') + t('hudBarrelDamagedRepair', { t: Math.ceil(tank.gunDownT) });
    if (boss && boss.playerFire.inFlame) {
      d += (d ? '<br>' : '') + t('hudOnFireDps', { dps: boss.playerFire.directDps });
    } else if (boss && boss.playerFire.burnRemaining > 0) {
      d += (d ? '<br>' : '') + t('hudBurningDps', { t: Math.ceil(boss.playerFire.burnRemaining) });
    }
    if (d !== hudCache.dmg) {
      hudCache.dmg = d;
      el.dmg.innerHTML = d;
    }

    if (flags.fps || settings.showFps) {
      fpsAcc += dt;
      fpsN++;
      if (fpsAcc > 0.5) {
        el.fps.textContent = Math.round(fpsN / fpsAcc) + ' FPS';
        fpsAcc = 0;
        fpsN = 0;
      }
    }

    const crossDisp = !spectating && mode === 'third' ? 'block' : 'none';
    if (crossDisp !== hudCache.crossDisplay) {
      hudCache.crossDisplay = crossDisp;
      el.cross.style.display = crossDisp;
    }

    const scoped = !spectating && mode !== 'third';
    const scopeDisp = scoped ? 'block' : 'none';
    if (scopeDisp !== hudCache.scopeDisplay) {
      hudCache.scopeDisplay = scopeDisp;
      scopeCv.style.display = scopeDisp;
    }
    if (scoped) drawScope();

    if (settings.controlMode === 'touch') {
      if (rtxt !== hudCache.tFireTxt) {
        hudCache.tFireTxt = rtxt;
        el.tFireReloadTxt.textContent = rtxt;
      }
      if (ringLoading !== hudCache.tFireLoading) {
        hudCache.tFireLoading = ringLoading;
        el.tBtnFire.classList.toggle('loading', ringLoading);
      }
      if (broken !== hudCache.tFireBroken) {
        hudCache.tFireBroken = broken;
        el.tBtnFire.classList.toggle('broken', broken);
      }

      if (mgHudVisible !== hudCache.tMgVisible) {
        hudCache.tMgVisible = mgHudVisible;
        el.tBtnMg.classList.toggle('hidden', !mgHudVisible);
      }
      if (mgHudVisible) {
        const tMgTxt = mgReloading ? `${mgSt.reloadT.toFixed(1)}${t('hudSecShort')}` : `${mgSt.magAmmo}/${mgSt.reserveAmmo}`;
        if (tMgTxt !== hudCache.tMgTxt) {
          hudCache.tMgTxt = tMgTxt;
          el.tMgAmmoTxt.textContent = tMgTxt;
        }
        if (mgReloading !== hudCache.tMgReloading) {
          hudCache.tMgReloading = mgReloading;
          el.tBtnMg.classList.toggle('reloading', mgReloading);
        }
        if (mgEmpty !== hudCache.tMgEmpty) {
          hudCache.tMgEmpty = mgEmpty;
          el.tBtnMg.classList.toggle('empty', mgEmpty);
        }
      }

      const sniperActive = mode === 'sniper';
      if (sniperActive !== hudCache.tSniperActive) {
        hudCache.tSniperActive = sniperActive;
        el.tBtnSniper.classList.toggle('active', sniperActive);
      }
      const binocActive = mode === 'binoc';
      if (binocActive !== hudCache.tBinocActive) {
        hudCache.tBinocActive = binocActive;
        el.tBtnBinoc.classList.toggle('active', binocActive);
      }
      if (abilityVisible !== hudCache.tAbilityVisible) {
        hudCache.tAbilityVisible = abilityVisible;
        el.tBtnAbility.classList.toggle('hidden', !abilityVisible);
      }
      if (abilityVisible && abSpec) {
        if (abMode !== hudCache.tAbilityMode) {
          hudCache.tAbilityMode = abMode;
          el.tBtnAbility.classList.toggle('ready', abMode === 'ready');
          el.tBtnAbility.classList.toggle('active', abMode === 'active');
          el.tBtnAbility.classList.toggle('primed', abMode === 'primed');
          el.tBtnAbility.classList.toggle('cooling', abMode === 'cooling');
        }
        const tAbTxt =
          abSpec.type === 'galix_overdrive'
            ? t('tBtnAbilityGalix', { state: abStateShort })
            : abSpec.type === 'katyusha_overdrive'
              ? t('tBtnAbilityKatyushaOverdrive', { state: abStateShort })
              : abSpec.type === 'thermal_sight'
                ? t('tBtnAbilityThermal', { state: abStateShort })
                : abSpec.type === 'kstam_missile'
                  ? t('tBtnAbilityKstam', { state: abStateShort })
                  : abSpec.type === 'afghanit_shield'
                    ? t('tBtnAbilityAfghanit', { state: abStateShort })
                    : abSpec.type === 'trophy_reflect'
                      ? t('tBtnAbilityTrophyReflect', { state: abStateShort })
                      : abSpec.type === 'ambush_ap'
                        ? t('tBtnAbilityAmbushAp', { state: abStateShort })
                        : abSpec.type === 'coalition_barrage'
                          ? t('tBtnAbilityCoalitionBarrage', { state: abStateShort })
                          : abSpec.type === 'archer_mrsi'
                            ? t('tBtnAbilityArcherMrsi', { state: abStateShort })
                            : abSpec.type === 'paladin_excalibur'
                              ? t('tBtnAbilityPaladinExcalibur', { state: abStateShort })
                              : t('tBtnAbilityDm63', { state: abStateShort });
        if (tAbTxt !== hudCache.tAbilityTxt) {
          hudCache.tAbilityTxt = tAbTxt;
          el.tBtnAbility.textContent = tAbTxt;
        }
      }
      if (ability2Visible !== hudCache.tAbility2Visible) {
        hudCache.tAbility2Visible = ability2Visible;
        el.tBtnAbility2.classList.toggle('hidden', !ability2Visible);
      }
      if (ability2Visible && ab2Spec) {
        if (ab2Mode !== hudCache.tAbility2Mode) {
          hudCache.tAbility2Mode = ab2Mode;
          el.tBtnAbility2.classList.toggle('ready', ab2Mode === 'ready');
          el.tBtnAbility2.classList.toggle('active', ab2Mode === 'active');
          el.tBtnAbility2.classList.toggle('cooling', ab2Mode === 'cooling');
        }
        const tAb2Txt =
          ab2Spec.type === 'amp_homing'
            ? t('tBtnAbilityAmp', { state: ab2StateShort })
            : ab2Spec.type === 'katyusha_recon'
              ? t('tBtnAbilityKatyushaRecon', { state: ab2StateShort })
              : t('tBtnAbilityBarrage', { state: ab2StateShort });
        if (tAb2Txt !== hudCache.tAbility2Txt) {
          hudCache.tAbility2Txt = tAb2Txt;
          el.tBtnAbility2.textContent = tAb2Txt;
        }
      }
      const kstamHoldVis = !!(abilityVisible && abSpec?.type === 'kstam_missile' && abSt?.primed);
      if (kstamHoldVis !== hudCache.tKstamHoldVisible) {
        hudCache.tKstamHoldVisible = kstamHoldVis;
        el.tBtnKstamLock.classList.toggle('hidden', !kstamHoldVis);
        el.tBtnKstamLock.textContent = t('tBtnKstamHold');
      }
      const zoomVisible = !spectating && mode !== 'third';
      if (zoomVisible !== hudCache.tZoomVisible) {
        hudCache.tZoomVisible = zoomVisible;
        el.tBtnZoom.classList.toggle('hidden', !zoomVisible);
      }
      if (zoomVisible) {
        const tZoomTxt = t('tBtnZoomVal', { val: zoomTxt });
        if (tZoomTxt !== hudCache.tZoomTxt) {
          hudCache.tZoomTxt = tZoomTxt;
          el.tBtnZoom.textContent = tZoomTxt;
        }
      }
    }

    if (spectating || isArtilleryMode()) {
      if (hudCache.gunDisplay !== 'none') {
        hudCache.gunDisplay = 'none';
        el.gun.style.display = 'none';
      }
      if (hudCache.mgDisplay !== 'none') {
        hudCache.mgDisplay = 'none';
        el.mgMark.style.display = 'none';
      }
      return;
    }

    tank.muzzleWorld(_gm);
    tank.gunDirection(_gd);
    const impact = predictImpact();
    _pr.copy(impact).project(camera);
    if (_pr.z > 1 || _pr.z < -1) {
      if (hudCache.gunDisplay !== 'none') {
        hudCache.gunDisplay = 'none';
        el.gun.style.display = 'none';
      }
    } else {
      if (hudCache.gunDisplay !== 'block') {
        hudCache.gunDisplay = 'block';
        el.gun.style.display = 'block';
      }
      const sz = mode === 'third' ? 18 : 14;
      const szPx = sz + 'px';
      if (szPx !== hudCache.gunSize) {
        hudCache.gunSize = szPx;
        hudCache.gunMargin = -sz / 2 + 'px';
        el.gun.style.width = el.gun.style.height = szPx;
        el.gun.style.marginLeft = el.gun.style.marginTop = hudCache.gunMargin;
      }
      const leftPx = Math.round((_pr.x * 0.5 + 0.5) * innerWidth) + 'px';
      const topPx = Math.round((-_pr.y * 0.5 + 0.5) * innerHeight) + 'px';
      if (leftPx !== hudCache.gunLeft) {
        hudCache.gunLeft = leftPx;
        el.gun.style.left = leftPx;
      }
      if (topPx !== hudCache.gunTop) {
        hudCache.gunTop = topPx;
        el.gun.style.top = topPx;
      }
    }

    if (tank.spec.noMg) {
      if (hudCache.mgDisplay !== 'none') {
        hudCache.mgDisplay = 'none';
        el.mgMark.style.display = 'none';
      }
      return;
    }

    tank.mgMuzzleWorld(_gm);
    tank.mgDirection(_gd);
    const mgImpact = predictMgImpact();
    _pr.copy(mgImpact).project(camera);
    if (_pr.z > 1 || _pr.z < -1) {
      if (hudCache.mgDisplay !== 'none') {
        hudCache.mgDisplay = 'none';
        el.mgMark.style.display = 'none';
      }
    } else {
      if (hudCache.mgDisplay !== 'block') {
        hudCache.mgDisplay = 'block';
        el.mgMark.style.display = 'block';
      }
      const msz = mode === 'third' ? 12 : 10;
      const mszPx = msz + 'px';
      if (mszPx !== hudCache.mgSize) {
        hudCache.mgSize = mszPx;
        hudCache.mgMargin = -msz / 2 + 'px';
        el.mgMark.style.width = el.mgMark.style.height = mszPx;
        el.mgMark.style.marginLeft = el.mgMark.style.marginTop = hudCache.mgMargin;
      }
      const mLeftPx = Math.round((_pr.x * 0.5 + 0.5) * innerWidth) + 'px';
      const mTopPx = Math.round((-_pr.y * 0.5 + 0.5) * innerHeight) + 'px';
      if (mLeftPx !== hudCache.mgLeft) {
        hudCache.mgLeft = mLeftPx;
        el.mgMark.style.left = mLeftPx;
      }
      if (mTopPx !== hudCache.mgTop) {
        hudCache.mgTop = mTopPx;
        el.mgMark.style.top = mTopPx;
      }
    }
  }

  const feedEl = $('feed');
  const msgEl = $('msg');
  const deadEl = $('dead');
  function feed(text: string, cls: string) {
    const d = document.createElement('div');
    d.textContent = text;
    d.className = cls || '';
    feedEl.prepend(d);
    while (feedEl.children.length > 5) feedEl.lastChild?.remove();
    setTimeout(() => d.remove(), 9000);
  }
  function showMsg(text: string, color: string) {
    msgEl.textContent = text;
    msgEl.style.color = color || '#fff';
    msgEl.style.opacity = '1';
    msgT = 2.0;
  }

  function getCombatResultText(result: string): string {
    const map: Record<string, string> = {
      pen: t('msgPen'),
      crit: t('msgCrit'),
      nopen: t('msgNopen'),
      ricochet: t('msgRicochet'),
      track: t('msgTrack'),
      barrel: t('msgBarrel'),
      fuel: t('msgFuel'),
    };
    return map[result] || t('msgPen');
  }
  const RESULT_COL: Record<string, string> = {
    pen: '#ffd27a',
    crit: '#ff6a4a',
    nopen: '#cfd6dd',
    ricochet: '#cfd6dd',
    track: '#ffd27a',
    barrel: '#ffd27a',
    fuel: '#ff4c2a',
  };

  const silverToastsEl = $('silverToasts');
  const scoreboardEl = $('scoreboard');

  function showSilverToast(amount: number, text: string, isBonus = false) {
    const item = document.createElement('div');
    item.className = 'silver-toast' + (isBonus ? ' bonus' : '');
    const amt = document.createElement('span');
    amt.className = 'st-amt';
    amt.textContent = t('hudSilverToast', { amt: amount });
    const msg = document.createElement('span');
    msg.className = 'st-msg';
    msg.textContent = text;
    item.append(amt, msg);
    silverToastsEl.prepend(item);
    while (silverToastsEl.children.length > 4) silverToastsEl.lastChild?.remove();
    setTimeout(() => item.remove(), 4200);
  }

  function renderScoreboard() {
    const activeMode = getModeDef(currentModeId);
    const isB = tank.team === 'B';
    const myTeam: 'A' | 'B' = isB ? 'B' : 'A';
    const oppTeam: 'A' | 'B' = isB ? 'A' : 'B';
    const myKills = isB ? teamBKills : teamAKills;
    const oppKills = isB ? teamAKills : teamBKills;
    const myRounds = isB ? teamBRounds : teamARounds;
    const oppRounds = isB ? teamARounds : teamBRounds;

    $('sbModeName').textContent = getModeText(activeMode.id).name.toUpperCase();
    if (isBombardmentMode(activeMode.id)) {
      $('sbTeamScore').textContent = t('sbSoloSurvival', { time: formatCountdown(survivalRemaining) });
    } else if (isSurvivalModeActive(activeMode)) {
      $('sbTeamScore').textContent = t('sbSurvivalScore', { time: formatCountdown(survivalRemaining), kills });
    } else if (activeMode.roundsToWin > 0) {
      $('sbTeamScore').textContent = t('sbRoundsScore', { round: roundNum, a: myRounds, b: oppRounds, win: activeMode.roundsToWin });
    } else if (activeMode.targetKills > 0) {
      $('sbTeamScore').textContent = t('sbWeVsEnemiesGoal', { a: myKills, b: oppKills, goal: activeMode.targetKills });
    } else if (activeMode.boss) {
      $('sbTeamScore').textContent = boss ? t('sbBossScore', { hp: Math.max(0, Math.round(boss.tank.hp)), max: boss.tank.maxHp }) : '';
    } else {
      $('sbTeamScore').textContent = t('sbWeVsEnemiesTraining', { a: myKills, b: oppKills });
    }

    const rows: ScoreboardRow[] = allTanks().map((tk) => ({
      name: tk.name,
      team: tk.team,
      tankName: tk.spec.name,
      kills: tk.matchKills,
      deaths: tk.matchDeaths,
      assists: tk.matchAssists,
      isPlayer: tk.isPlayer,
      alive: tk.alive,
    }));

    const fillTeam = (containerId: string, team: 'A' | 'B') => {
      const box = $(containerId);
      box.textContent = '';
      const sorted = sortScoreboardRows(rows.filter((r) => r.team === team));
      for (const r of sorted) {
        const row = document.createElement('div');
        row.className = 'sb-row' + (r.isPlayer ? ' me' : '') + (r.alive ? '' : ' dead');
        const nameEl = document.createElement('span');
        nameEl.className = 'sb-name';
        nameEl.textContent = r.name;
        const tankEl = document.createElement('span');
        tankEl.className = 'sb-tank';
        tankEl.textContent = r.tankName;
        const kdEl = document.createElement('span');
        kdEl.className = 'sb-kd';
        kdEl.textContent = `${r.kills} / ${r.deaths} / ${r.assists ?? 0}`;
        row.append(nameEl, tankEl, kdEl);
        box.appendChild(row);
      }
    };
    fillTeam('sbTeamA', myTeam);
    fillTeam('sbTeamB', oppTeam);
  }

  function setScoreboardOpen(open: boolean) {
    scoreboardOpen = open;
    scoreboardEl.classList.toggle('hidden', !open);
    if (open) renderScoreboard();
  }

  function recordCurrentMatch(won: boolean, scoreText: string) {
    if (matchRecorded) return;
    const activeMode = getModeDef(currentModeId);
    if (activeMode.recordHistory === false) return;
    matchRecorded = true;
    const activeMap = MAPS.find((m) => m.id === currentMap);
    recordMatchHistory({
      modeId: activeMode.id,
      modeName: activeMode.name,
      mapId: currentMap,
      mapName: activeMap?.name,
      won,
      tankId: tank.spec.id,
      tankName: tank.spec.name,
      scoreText,
      playerKills: kills,
      playerDeaths: tank.matchDeaths,
      silverEarned: matchSilverEarned,
    });
    if (getAccountSnapshot().status === 'authenticated') {
      void recordMatchViaServer({
        modeId: activeMode.id,
        modeName: activeMode.name,
        mapId: currentMap,
        mapName: activeMap?.name || currentMap,
        won,
        tankId: tank.spec.id,
        tankName: tank.spec.name,
        scoreText,
        playerKills: kills,
        playerDeaths: tank.matchDeaths,
        shotsDelta: matchShots,
        hitsDelta: matchHits,
        pensDelta: matchPens,
        damageDelta: matchDamageDealt,
      })
        .then(() => {
          ui.refreshSilver();
        })
        .catch(() => undefined);
    }
  }

  function finishMatch(winner: 'A' | 'B', victorySilver: number) {
    if (matchEnded) return;
    matchEnded = true;
    if (netActive && netIsHost) netHooks.onMatchEnd?.(winner);
    cutsceneActive = false;
    hideCutsceneOverlay();
    state = 'matchEnd';
    if (gcon.open) gcon.close();
    spectating = false;
    $('spectatorBar').classList.add('hidden');
    hudCache.specVisible = false;
    deadEl.style.display = 'none';
    showRoundBanner(null);
    setScoreboardOpen(false);
    mouseDown = false;
    fireQueued = false;
    kstamHolding = false;
    kstamLockProg = 0;
    kstamLockTarget = null;
    kstamLockedAnnounced = false;
    clearThermalVisuals();
    touchCtl?.reset();
    locked = false;
    for (const k in keys) keys[k] = false;
    if (document.pointerLockElement) document.exitPointerLock();
    audio.engineSilence();
    audio.musicFadeOut(0.45);
    if (victorySilver > 0) {
      addSilver(victorySilver);
      matchSilverEarned += victorySilver;
      ui.refreshSilver();
      audio.ui('victory');
    }
    const activeMode = getModeDef(currentModeId);
    const isRounds = activeMode.roundsToWin > 0;
    const survivalTotalSec = getSurvivalDurationSec(activeMode);
    const isSurvival = survivalTotalSec > 0;
    const myTeamScore = isRounds ? (tank.team === 'B' ? teamBRounds : teamARounds) : (tank.team === 'B' ? teamBKills : teamAKills);
    const oppTeamScore = isRounds ? (tank.team === 'B' ? teamARounds : teamBRounds) : (tank.team === 'B' ? teamAKills : teamBKills);
    const won = winner === tank.team;

    let scoreText: string | undefined;
    let subLabel: string | undefined;
    let scoreLabel = isRounds ? t('meScoreRounds') : t('meScoreTeams');
    let historyScore = `${myTeamScore} : ${oppTeamScore}`;

    if (isSurvival && survivalTotalSec > 0) {
      const totalStr = formatCountdown(survivalTotalSec);
      const survivedStr = won ? totalStr : formatCountdown(Math.min(survivalTotalSec, survivalElapsed));
      scoreLabel = t('meScoreSurvival');
      scoreText = won ? `${totalStr} / ${totalStr}` : `${survivedStr} / ${totalStr}`;
      subLabel = won
        ? t('meSubSurvivalSurvived', { mode: getModeText(activeMode.id).name.toUpperCase(), time: totalStr })
        : t('meSubSurvivalLived', { mode: getModeText(activeMode.id).name.toUpperCase(), time: survivedStr });
      historyScore = t('meScoreSurvivalHistory', { time: won ? totalStr : survivedStr, kills });
    }

    recordCurrentMatch(won, historyScore);

    msgEl.style.opacity = '0';
    msgEl.textContent = '';
    el.kills.textContent = String(kills);
    hudCache.kills = String(kills);
    document.body.dataset.state = 'matchEnd';
    ui.showMatchEnd({
      won,
      modeName: getModeText(activeMode.id).name,
      scoreLabel,
      scoreText,
      subLabel,
      teamAScore: myTeamScore,
      teamBScore: oppTeamScore,
      targetGoal: isRounds ? activeMode.roundsToWin : activeMode.targetKills,
      playerKills: kills,
      playerDeaths: tank.matchDeaths,
      matchSilverEarned,
      victorySilver,
      totalSilver: getSilver(),
    });
  }

  function finishJuggernaut() {
    if (matchEnded) return;
    matchEnded = true;
    audio.musicFadeOut(0.45);
    const reward = getModeDef(currentModeId).victoryRewardSilver;
    addSilver(reward); // сохраняется в localStorage сразу
    matchSilverEarned += reward;
    ui.refreshSilver();
    audio.ui('victory');
    showSilverToast(reward, t('meMausToast'), true);
    recordCurrentMatch(true, t('meMausHistory', { kills }));
    mouseDown = false;
    fireQueued = false;
    touchCtl?.reset();
    setScoreboardOpen(false);
    spectating = false;
    $('spectatorBar').classList.add('hidden');
    hudCache.specVisible = false;
    deadEl.style.display = 'none';
    showRoundBanner(null);
    $('bossBar').classList.add('hidden');
    hudCache.bossVisible = false;
    const vb = $('victoryBanner');
    vb.textContent = t('meBannerVictoryWork');
    vb.classList.remove('hidden');
    jugVictoryT = 1.8;
  }

  function noteDamage(victim: Tank, attacker: Tank | null) {
    if (attacker && attacker !== victim && attacker.team !== victim.team) victim.damagers.add(attacker);
  }

  function announceAssist() {
    showMsg(t('msgAssist'), '#ffd27a');
    const cue = resolveVoiceCueForHit({
      isPlayerOwner: true,
      isPlayerTarget: false,
      isMg: false,
      result: 'pen',
      destroyed: true,
      isBenchmark: false,
    });
    if (cue) audio.playVoice(cue);
  }

  /** Everyone who damaged the target, except the killer, gets an assist. */
  function awardAssists(target: Tank, killer: Tank | null) {
    for (const helper of target.damagers) {
      if (helper === killer || helper.team === target.team) continue;
      helper.matchAssists++;
      if (helper === tank) announceAssist();
      else if (netActive && netIsHost) {
        const uid = netUidOfTank(helper);
        if (uid) netHooks.onNetAssist?.(uid);
      }
    }
    target.damagers.clear();
  }

  function handleTankDestroyed(target: Tank, owner: Tank | null, suffix = '') {
    if (state === 'benchmark') return;
    if (!matchEnded) awardAssists(target, owner);
    if (target.isBoss) {
      target.matchDeaths++;
      if (owner === tank) {
        kills = ++tank.matchKills;
        el.kills.textContent = String(kills);
        hudCache.kills = String(kills);
      }
      feed(`${owner ? owner.name : '?'}  >  ${target.name}${suffix}`, 'ally');
      finishJuggernaut();
      return;
    }
    if (!matchEnded) {
      const activeMode = getModeDef(currentModeId);
      target.matchDeaths++;
      if (owner && owner !== target && owner.team !== target.team) {
        owner.matchKills++;
        if (owner.team === 'A') teamAKills++;
        else teamBKills++;
      }

      const isTut = currentModeId === 'tutorial_range';
      if (target === tank) {
        if (!isTut) recordPlayerDeath();
        if (netActive) netHooks.onLocalDeath?.();
      }

      if (isTut && target !== tank) {
        const rangeId = tankRangeId.get(target);
        if (rangeId) {
          const entry = rangeDummyMap.get(rangeId);
          if (entry) entry.respawnAt = simTime + 2.0;
        }
      }

      if (owner === tank && target.team !== tank.team) {
        if (!isTut) recordPlayerKill();
        kills = tank.matchKills;
        el.kills.textContent = String(kills);
        hudCache.kills = String(kills);
        if (isTut) {
          emitTutorialEvent({ type: 'bot_killed', targetId: tankRangeId.get(target) });
        }
        if (activeMode.silverRewards && !isTut) {
          const reward = computeKillReward(kills);
          addSilver(reward.totalSilver);
          matchSilverEarned += reward.totalSilver;
          ui.refreshSilver();
          showSilverToast(reward.baseSilver, t('meTargetDestroyedToast', { target: target.name }));
          if (reward.streakBonus > 0 && reward.bonusLabel) {
            showSilverToast(reward.streakBonus, reward.bonusLabel, true);
          }
          audio.ui('silver');
        }
      }

      if (activeMode.roundsToWin > 0 && roundPhase === 'active') {
        const aliveA = countAlive(teamATanks);
        const aliveB = countAlive(teamBTanks);
        const rEval = evaluateRoundState(aliveA, aliveB, teamARounds, teamBRounds, activeMode.roundsToWin, activeMode.victoryRewardSilver);
        if (rEval.roundEnded && rEval.roundWinner) {
          teamARounds = rEval.teamARounds;
          teamBRounds = rEval.teamBRounds;
          roundPhase = 'intermission';
          roundEndT = rEval.matchFinished ? 2.0 : 2.5;
          spectating = false;
          $('spectatorBar').classList.add('hidden');
          hudCache.specVisible = false;
          $('dead').style.display = 'none';
          const winTxt = rEval.roundWinner === 'A' ? t('msgRoundWinBanner') : t('msgRoundLossBanner');
          showRoundBanner(t('msgRoundFullBanner', { round: roundNum, res: winTxt, a: teamARounds, b: teamBRounds }), rEval.roundWinner === 'A' ? '#8fe36a' : '#ff6a4a');
          if (rEval.matchFinished && rEval.matchWinner) {
            pendingRoundMatchWinner = { winner: rEval.matchWinner, victorySilver: rEval.victorySilver };
          }
        }
      }

      updateModeScoreHud();
      if (scoreboardOpen) renderScoreboard();

      if (!netActive && activeMode.survivalSeconds && activeMode.survivalSeconds > 0 && target === tank) {
        const line = owner ? `${owner.name}  >  ${target.name}${suffix}` : `${target.name}${suffix}`;
        feed(line, 'ally');
        finishMatch('B', 0);
        return;
      }

      if (isLondonCoopOnline() && netIsHost && target.team === 'A' && countAlive(teamATanks) === 0) {
        const line = owner ? `${owner.name}  >  ${target.name}${suffix}` : `${target.name}${suffix}`;
        feed(line, 'ally');
        finishMatch('B', 0);
        return;
      }

      if (activeMode.targetKills > 0) {
        const evalRes = evaluateMatchState(activeMode, teamAKills, teamBKills);
        if (evalRes.finished && evalRes.winner) {
          finishMatch(evalRes.winner, evalRes.victorySilver);
        }
      }
    }
    const line = owner ? `${owner.name}  >  ${target.name}${suffix}` : `${target.name}${suffix}`;
    feed(line, target.team === tank.team ? 'ally' : 'enemy');
  }

  const collisionById = new Map<string, Tank>();
  const movedSet = new Set<Tank>();
  const ramHitsToApply: Array<{ attacker: Tank; victim: Tank; damage: number }> = [];

  function resolveTankCollisions() {
    const list = nonBossTanks;
    collisionById.clear();
    for (let i = 0; i < list.length; i++) collisionById.set(getTankId(list[i]), list[i]);

    movedSet.clear();
    ramHitsToApply.length = 0;

    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < list.length; i++) {
        for (let j = i + 1; j < list.length; j++) {
          const a = list[i];
          const b = list[j];
          const res = resolveTankCollisionPair(
            {
              id: getTankId(a),
              x: a.root.position.x,
              z: a.root.position.z,
              heading: a.heading,
              speed: a.speed,
              alive: a.alive,
              team: a.team,
            },
            {
              id: getTankId(b),
              x: b.root.position.x,
              z: b.root.position.z,
              heading: b.heading,
              speed: b.speed,
              alive: b.alive,
              team: b.team,
            },
            simTime,
            ramCooldowns,
          );
          if (!res.separated) continue;
          if (res.dxA !== 0 || res.dzA !== 0) {
            a.root.position.x += res.dxA;
            a.root.position.z += res.dzA;
            a.speed *= res.speedFactorA;
            movedSet.add(a);
          }
          if (res.dxB !== 0 || res.dzB !== 0) {
            b.root.position.x += res.dxB;
            b.root.position.z += res.dzB;
            b.speed *= res.speedFactorB;
            movedSet.add(b);
          }
          for (const hit of res.ramHits) {
            const attacker = collisionById.get(hit.attackerId);
            const victim = collisionById.get(hit.victimId);
            if (attacker && victim) ramHitsToApply.push({ attacker, victim, damage: hit.damage });
          }
        }
      }
    }

    for (const t of movedSet) {
      t.syncAfterCollision();
    }

    for (const r of ramHitsToApply) {
      if (!r.victim.alive || r.victim.god) continue;
      r.victim.hp -= r.damage;
      if (r.damage > 0) noteDamage(r.victim, r.attacker);
      const pt = r.victim.root.position;
      audio.play('nopen', pt, 1.0);
      for (let k = 0; k < 8; k++) {
        ballistics.fx.emit({
          additive: true,
          x: pt.x + (Math.random() - 0.5) * 1.5,
          y: pt.y + 1.1,
          z: pt.z + (Math.random() - 0.5) * 1.5,
          vx: (Math.random() - 0.5) * 10,
          vy: 2 + Math.random() * 6,
          vz: (Math.random() - 0.5) * 10,
          life: 0.4,
          s0: 0.35,
          s1: 0.1,
          r: 1,
          g: 0.8,
          b: 0.4,
          a: 1,
          grav: -15,
        });
      }
      if (r.attacker === tank) {
        showMsg(t('msgRamDealt', { dmg: r.damage }), '#ffd27a');
        audio.ui('tick');
      }
      if (r.victim === tank) {
        shake = Math.max(shake, 0.7);
        showMsg(t('msgRamTaken', { dmg: r.damage }), '#ff6a4a');
      }
      if (r.victim.hp <= 0 && r.victim.alive) {
        r.victim.destroy(false);
        audio.play('bigexplosion', pt);
        if (r.attacker === tank && r.victim !== tank && state !== 'benchmark') {
          audio.playVoice('destroy');
        }
        handleTankDestroyed(r.victim, r.attacker, t('suffixRam'));
      }
    }
  }

  function resolveBossRam() {
    if (!boss || !boss.alive || matchEnded) return;
    const bp = boss.tank.root.position;
    for (let i = 0; i < nonBossTanks.length; i++) {
      const v = nonBossTanks[i];
      if (!v.alive) continue;
      const d = Math.hypot(v.root.position.x - bp.x, v.root.position.z - bp.z);
      if (d > BOSS_RAM_DISTANCE) continue;
      // Смертельный таран: любой танк погибает мгновенно (Маус урона не получает) → штатный респавн
      v.hp = 0;
      v.destroy(true);
      const p = v.root.position;
      ballistics.fx.emit({ additive: true, x: p.x, y: p.y + 2, z: p.z, life: 0.8, s0: 10, s1: 30, r: 1, g: 0.6, b: 0.2, a: 1 });
      audio.play('bigexplosion', p);
      if (v === tank) {
        shake = Math.max(shake, 1.1);
        showMsg(t('msgMausCrushed'), '#ff4c2a');
      }
      handleTankDestroyed(v, boss.tank, t('suffixRam'));
    }
  }

  function resolveEnvironmentImpacts() {
    for (let i = 0; i < allTanksList.length; i++) {
      const tk = allTanksList[i];
      const treeHits = tk.consumeTreeHits();
      for (let tIdx = 0; tIdx < treeHits.length; tIdx++) {
        const tr = treeHits[tIdx];
        const pos = tk.root.position;
        audio.play('treefall', pos, 0.75, tk === tank);
        for (let k = 0; k < 7; k++) {
          ballistics.fx.emit({
            x: tr.x + (Math.random() - 0.5) * 1.4,
            y: tr.y + 1.2 + Math.random() * 2.2 * tr.sy,
            z: tr.z + (Math.random() - 0.5) * 1.4,
            vx: (Math.random() - 0.5) * 5.5,
            vy: 1.5 + Math.random() * 4.2,
            vz: (Math.random() - 0.5) * 5.5,
            life: 0.75 + Math.random() * 0.4,
            s0: 0.55,
            s1: 0.25,
            r: 0.24 + Math.random() * 0.1,
            g: 0.36 + Math.random() * 0.14,
            b: 0.16,
            a: 0.85,
            grav: -9,
          });
        }
      }

      const rockImp = tk.consumeRockImpact();
      if (!rockImp || !tk.alive) continue;
      const dmg = shouldApplyRockDamage(getTankId(tk), rockImp.closingSpeed, simTime, rockCooldowns);
      if (dmg <= 0) continue;

      if (!tk.god) {
        tk.hp -= dmg;
      }
      audio.play('rockhit', tk.root.position, 0.9, tk === tank);
      for (let k = 0; k < 9; k++) {
        ballistics.fx.emit({
          additive: k < 4,
          x: rockImp.x + (Math.random() - 0.5) * 0.8,
          y: rockImp.y + Math.random() * 0.6,
          z: rockImp.z + (Math.random() - 0.5) * 0.8,
          vx: (Math.random() - 0.5) * 8,
          vy: 2 + Math.random() * 5,
          vz: (Math.random() - 0.5) * 8,
          life: 0.45 + Math.random() * 0.25,
          s0: k < 4 ? 0.32 : 0.7,
          s1: k < 4 ? 0.08 : 1.9,
          r: k < 4 ? 1 : 0.55,
          g: k < 4 ? 0.76 : 0.52,
          b: k < 4 ? 0.38 : 0.46,
          a: k < 4 ? 1 : 0.6,
          grav: -12,
        });
      }
      if (tk === tank) {
        shake = Math.max(shake, 0.42);
        if (!tk.god) {
          showMsg(t('msgRockImpact', { dmg }), '#ffb86a');
        }
      }
      if (tk.hp <= 0 && tk.alive) {
        tk.destroy(false);
        audio.play('bigexplosion', tk.root.position);
        handleTankDestroyed(tk, null, t('suffixRock'));
      }
    }
  }

  ballistics.onTankHit((e) => {
    const voiceCue = resolveVoiceCueForHit({
      isPlayerOwner: e.owner === tank,
      isPlayerTarget: e.target === tank,
      isMg: !!e.isMg,
      result: e.result,
      destroyed: e.destroyed,
      isBenchmark: state === 'benchmark',
    });
    if (voiceCue && !(e.target === tank && e.destroyed)) {
      audio.playVoice(voiceCue);
    }

    if (netActive && netIsHost) {
      const shooterUid = netUidOfTank(e.owner);
      const targetUid = netUidOfTank(e.target);
      if (shooterUid || targetUid) {
        netHooks.onNetHit?.({
          shooterUid,
          targetUid,
          result: e.result,
          damage: e.damage,
          destroyed: e.destroyed,
        });
      }
    }

    if (e.owner === tank) {
      const isTut = currentModeId === 'tutorial_range';
      if (!e.isMg && e.target.team !== tank.team) {
        const isPen = e.result === 'pen' || e.result === 'crit' || e.result === 'fuel';
        if (!isTut) recordPlayerHit(isPen, e.damage);
        matchHits++;
        if (isPen) matchPens++;
        matchDamageDealt += Math.round(Math.max(0, e.damage));
      }
      if (isTut && e.target !== tank) {
        emitTutorialEvent({
          type: 'hit',
          targetId: tankRangeId.get(e.target),
          result: e.result,
          isMg: !!e.isMg,
          distance: e.owner.root.position.distanceTo(e.target.root.position),
          hpDamage: e.damage,
        });
      }
      if (e.result === 'fuel') {
        showMsg(t('msgFuelDestroyed'), '#ff4c2a');
      } else if (e.destroyed) {
        showMsg(t('msgTargetDestroyed'), '#ff6a4a');
      } else if (!e.isMg && e.damage >= 450) {
        const heavyHitKey = tank.spec.ability?.type === 'kstam_missile' ? 'msgKstamHit' : 'msgDm63Hit';
        showMsg(t(heavyHitKey, { dmg: Math.round(e.damage) }), tank.spec.ability?.type === 'kstam_missile' ? '#45ff7a' : '#78f0ff');
      } else if (!e.isMg) {
        showMsg(getCombatResultText(e.result), RESULT_COL[e.result] || '#ffd27a');
      }
      if (settings.hitcam && !e.isMg) hitcam.show(e);
    }
    if (e.target === tank) {
      if (!e.isMg) {
        shake = Math.max(shake, e.result === 'fuel' ? 1.1 : 0.5);
        showMsg(t('msgYouWereHit', { res: getCombatResultText(e.result) }), '#ff9a7a');
      } else {
        shake = Math.max(shake, 0.06);
      }
    }
    if (e.damage > 0 || e.destroyed) noteDamage(e.target, e.owner);
    if (e.destroyed) {
      const suffix = e.result === 'fuel' ? t('suffixFuel') : e.isMg ? t('suffixMg') : '';
      handleTankDestroyed(e.target, e.owner, suffix);
    }
  });

  ballistics.onMiss((e) => {
    const missCue = resolveVoiceCueForMiss({
      isPlayerOwner: e.owner === tank,
      isPlayerAlive: tank.alive,
      isMg: e.isMg,
      hadTankImpact: e.hadTankImpact,
      suppressMissVoice: e.suppressMissVoice,
      isBenchmark: state === 'benchmark',
    });
    if (missCue) audio.playVoice(missCue);
  });

  ballistics.onApsIntercept((e) => {
    if (netActive && netIsHost) {
      const shooterUid = netUidOfTank(e.owner);
      const targetUid = netUidOfTank(e.target);
      if (shooterUid || targetUid) {
        netHooks.onNetHit?.({
          shooterUid,
          targetUid,
          result: 'aps',
          damage: 0,
          destroyed: false,
        });
      }
    }
    if (e.target === tank) {
      showMsg(t('msgTrophyIntercept'), '#78f0ff');
      shake = Math.max(shake, 0.14);
      emitTutorialEvent({ type: 'aps_intercept' });
    } else if (e.owner === tank) {
      showMsg(t('msgTrophyEnemyBlocked'), '#ffd27a');
    }
  });

  ballistics.onShieldIntercept((e) => {
    if (netActive && netIsHost) {
      const shooterUid = netUidOfTank(e.owner);
      const targetUid = netUidOfTank(e.target);
      if (shooterUid || targetUid) {
        netHooks.onNetHit?.({
          shooterUid,
          targetUid,
          result: e.kind,
          damage: 0,
          destroyed: false,
        });
      }
    }
    if (e.kind === 'afghanit') {
      if (e.target === tank) {
        showMsg(t('msgAfghanitIntercept'), '#42f0ff');
        shake = Math.max(shake, 0.14);
        emitTutorialEvent({ type: 'aps_intercept' });
      } else if (e.owner === tank) {
        showMsg(t('msgAfghanitEnemyBlocked'), '#ffd27a');
      }
    } else if (e.kind === 'trophy_reflect') {
      if (e.target === tank) {
        showMsg(t('msgTrophyReflectBlocked'), '#ffcb45');
        shake = Math.max(shake, 0.14);
        emitTutorialEvent({ type: 'aps_intercept' });
      } else if (e.owner === tank) {
        showMsg(t('msgTrophyReflectedBack'), '#ff6a4a');
      }
    }
  });

  const onResize = () => {
    idleFrames = 0;
    renderer.setSize(innerWidth, innerHeight);
    camera.aspect = innerWidth / innerHeight;
    camera.updateProjectionMatrix();
    resizeScope();
    if (composer) composer.setSize(innerWidth, innerHeight);
  };
  addEventListener('resize', onResize);

  const clock = new THREE.Timer();
  clock.connect(document);
  function render() {
    const activeScene = hangarOpen ? hangarShowcase.scene : state === 'menu' ? menuShowcase.scene : scene;
    if (renderPass) renderPass.scene = activeScene;
    if (composer && settings.post && !isSoftwareGl) {
      try {
        composer.render();
        return;
      } catch {
        // fallback to direct renderer on postprocessing error
      }
    }
    renderer.setRenderTarget(null);
    renderer.render(activeScene, camera);
  }

  applyGraphics();
  if (state === 'menu' && !hangarOpen) {
    applyMenuShowcaseLook();
    camera.fov = 48;
    menuCamera(0);
  } else {
    applyMapLook();
  }
  engineReady = true;

  let lastAuthStatus = getAccountSnapshot().status;
  let lastAccountTankId: string | null = null;
  const unsubAccount = subscribeAccount((accSnap) => {
    if ((accSnap.status === 'authenticated' && accSnap.profile) || accSnap.status === 'guest') {
      const nextSelected = getSelectedTankId();
      tank.name = getPlayerTankDisplayName();
      ui.refreshSilver();
      ui.syncAuthUi();
      if (!battleStarted && lastAccountTankId !== nextSelected) {
        lastAccountTankId = nextSelected;
        syncMenuTank(nextSelected);
        tank.reset(world.spawnPlayer.x, world.spawnPlayer.z, 0, nextSelected);
        tank.name = getPlayerTankDisplayName();
        if (hangarOpen) {
          const targetPreview =
            ui.currentScreen === 'hangar' ? ui.getInspectedTankId() || nextSelected : nextSelected;
          if (previewTank.spec.id !== targetPreview) {
            previewTank.reset(0, 0, 0, targetPreview);
            previewTank.setDetailLevel('high', !isSoftwareGl);
            previewTank.turretYaw = clampShowcaseYaw(previewTank, Math.sin(menuAngle * 0.55) * 0.24);
            previewTank.root.updateMatrixWorld(true);
          }
        }
      }
      const becameSignedIn =
        (accSnap.status === 'authenticated' && lastAuthStatus !== 'authenticated') ||
        (accSnap.status === 'guest' && lastAuthStatus !== 'guest');
      if (state === 'menu' && !hangarOpen) {
        if (becameSignedIn || !ui.currentScreen) {
          ui.syncOnboarding();
        }
        if (ui.currentScreen) {
          ui.show(ui.currentScreen);
        }
      }
      if (
        accSnap.status === 'authenticated' &&
        lastAuthStatus !== 'authenticated' &&
        typeof window !== 'undefined' &&
        new URLSearchParams(window.location.search).get('autostart') === '1' &&
        state === 'menu'
      ) {
        startPlay(true);
      }
    } else {
      lastAccountTankId = null;
      tank.name = getPlayerTankDisplayName();
      ui.refreshSilver();
      ui.syncAuthUi();
      const wasSignedIn = lastAuthStatus === 'authenticated' || lastAuthStatus === 'guest';
      if (state !== 'menu') {
        matchEnded = true;
        battleStarted = false;
        toMenu();
      } else if (wasSignedIn && accSnap.status === 'unauthenticated') {
        ui.show(settings.languageChosen ? null : 'languageSelect');
      } else if (state === 'menu' && !hangarOpen && settings.languageChosen) {
        ui.show(null);
      }
    }
    lastAuthStatus = accSnap.status;
  });

  if (
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('autostart') === '1' &&
    getAccountSnapshot().status === 'authenticated'
  ) {
    startPlay(true);
  }

  let disposed = false;
  let frameId = 0;
  let lastPacedMs = performance.now();

  const benchmark = {
    active: false,
    from: 'main',
    prevSettings: {} as Partial<GameSettings>,
    prevMap: 'hills',
    prevModeId: DEFAULT_MODE_ID,
    prevBattleStarted: false,
    elapsed: 0,
    warmupFrames: 0,
    explosionAcc: 0,
    explosionSeq: 0,
    collector: new BenchmarkCollector(),
  };

  function captureGraphicsSettings(): Partial<GameSettings> {
    return {
      fpsLimit: settings.fpsLimit,
      shadows: settings.shadows,
      shadowType: settings.shadowType,
      post: settings.post,
      bloom: settings.bloom,
      grass: settings.grass,
      drawDist: settings.drawDist,
      resolution: settings.resolution,
      dprCap: settings.dprCap,
      lodScale: settings.lodScale,
      particles: settings.particles,
      envReflections: settings.envReflections,
      colorSaturation: settings.colorSaturation,
      exposureBias: settings.exposureBias,
      vignette: settings.vignette,
      showFps: settings.showFps,
      fov: settings.fov,
    };
  }

  function spawnBenchmarkExplosion(seq: number) {
    const angle = seq * 1.85;
    const rad = 18 + (seq % 4) * 11;
    const ex = Math.cos(angle) * rad;
    const ez = Math.sin(angle * 0.85) * rad;
    const gy = world.heightAt(ex, ez);
    emitAirBombExplosion(ex, gy, ez, 9.5);
    for (let s = 0; s < 4; s++) {
      ballistics.fx.emit({
        x: ex + (Math.random() - 0.5) * 4,
        y: gy + 1.2 + Math.random() * 1.4,
        z: ez + (Math.random() - 0.5) * 4,
        vx: (Math.random() - 0.5) * 2.5,
        vy: 2.2 + Math.random() * 2.5,
        vz: (Math.random() - 0.5) * 2.5,
        life: 3.2 + Math.random() * 1.4,
        s0: 4.5,
        s1: 16.5,
        r: 0.22,
        g: 0.2,
        b: 0.19,
        a: 0.82,
        drag: 0.7,
      });
    }
  }

  function startBenchmark() {
    if (benchmark.active) return;
    benchmark.active = true;
    benchmark.from = ui.from || 'main';
    benchmark.prevSettings = captureGraphicsSettings();
    benchmark.prevMap = selectedMap;
    benchmark.prevModeId = currentModeId;
    benchmark.prevBattleStarted = battleStarted;
    benchmark.elapsed = 0;
    benchmark.warmupFrames = 0;
    benchmark.explosionAcc = 0.5;
    benchmark.explosionSeq = 0;
    benchmark.collector.reset();

    if (gcon.open) gcon.close();
    setScoreboardOpen(false);
    mouseDown = false;
    fireQueued = false;
    touchCtl?.reset();
    if (document.pointerLockElement) document.exitPointerLock();
    locked = false;
    audio.engineSilence();
    audio.stopVoice();
    audio.music('off');

    if (selectedMap !== 'hills') {
      loadMap('hills');
    }
    syncTeamRoster(getModeDef('tdm100'));

    ballistics.clear();
    smokeClouds.length = 0;
    clearGalixGrenades();
    tank.god = true;
    tank.root.visible = false;
    tank.root.position.set(0, -180, 0);

    // Arrange 6 bots across the central hills combat corridor
    let idxA = 0;
    let idxB = 0;
    for (let i = 0; i < bots.length; i++) {
      const b = bots[i];
      b.respawn({ randomTank: true });
      if (b.team === 'A') {
        const bx = -46 + idxA * 38;
        const bz = -68 - (idxA % 2) * 16;
        b.tank.reset(bx, bz, 0.08 * (idxA - 1), b.tank.spec.id);
        idxA++;
      } else {
        const bx = -44 + idxB * 36;
        const bz = 66 + (idxB % 2) * 18;
        b.tank.reset(bx, bz, Math.PI + 0.08 * (idxB - 1), b.tank.spec.id);
        idxB++;
      }
    }

    applySettingsPatch(BENCHMARK_STRESS_GRAPHICS, false);
    state = 'benchmark';
    hangarOpen = false;
    ui.show(null);
    document.body.classList.remove('menu', 'play', 'thermal-active', 'cutscene-active', 'bombardment-active');
    document.body.classList.add('benchmark-active');
    document.body.dataset.state = 'benchmark';

    applyMapLook();
    applyGraphics();

    $('benchmarkHud').classList.remove('hidden');
    $('benchTimerTxt').textContent = t('benchHudProgress', {
      cur: '0.0',
      total: String(BENCHMARK_DURATION_SEC),
    });
    ($('benchBarFill') as HTMLElement).style.width = '0%';
    $('benchLiveFpsVal').textContent = '--';
    $('benchFrameMsVal').textContent = '-- ms';
    $('benchAvgFpsVal').textContent = '--';
    $('benchLowFpsVal').textContent = '--';

    // Immediate opening blast so action begins at t=0
    spawnBenchmarkExplosion(0);
    spawnBenchmarkExplosion(2);
    lastPacedMs = performance.now();
  }

  function finishBenchmark(completed: boolean) {
    if (!benchmark.active) return;
    benchmark.active = false;
    const summary = benchmark.collector.finalize(benchmark.elapsed);
    const restoreFrom = benchmark.from || 'main';
    const restorePrevMap = benchmark.prevMap;
    const restorePrevMode = benchmark.prevModeId;
    const restorePrevStarted = benchmark.prevBattleStarted;

    $('benchmarkHud').classList.add('hidden');
    document.body.classList.remove('benchmark-active');

    ballistics.clear();
    smokeClouds.length = 0;
    clearGalixGrenades();
    playerDeadT = 0;
    deadEl.style.display = 'none';
    spectating = false;
    spectateTarget = null;
    spectateIdx = 0;
    $('spectatorBar').classList.add('hidden');
    hudCache.specVisible = false;
    hitcam.hide();
    mode = 'third';
    zoomIdx = 0;
    binocFrozen = false;
    fovCur = settings.fov;
    hangarOpen = false;
    idleFrames = 0;
    tank.god = false;
    tank.root.visible = true;

    applySettingsPatch(benchmark.prevSettings, false);

    if (currentMap !== restorePrevMap) {
      loadMap(restorePrevMap);
    }
    syncTeamRoster(getModeDef(restorePrevMode));
    battleStarted = restorePrevStarted;
    tank.reset(world.spawnPlayer.x, world.spawnPlayer.z, 0, getSelectedTankId());
    for (const b of bots) b.respawn();

    if (restoreFrom === 'pause' && restorePrevStarted) {
      state = 'pause';
      document.body.classList.remove('menu');
      document.body.classList.add('play');
      document.body.dataset.state = 'paused';
      applyMapLook();
      if (!cutsceneActive && engineReady) {
        updateCamera(0);
        updateTankVisibilityAndLod();
      }
    } else {
      state = 'menu';
      document.body.classList.remove('play', 'bombardment-active', 'thermal-active', 'cutscene-active');
      document.body.classList.add('menu');
      document.body.dataset.state = 'title';
      syncMenuTank(getSelectedTankId());
      applyMenuShowcaseLook();
      camera.fov = camera.aspect < 0.85 ? 58 : 48;
      camera.updateProjectionMatrix();
      menuCamera(0);
    }
    applyGraphics();
    if (engineReady) render();

    if (!completed) {
      ui.openSettings(restoreFrom, 'graphics');
      return;
    }

    ui.showBenchmarkResults(
      summary,
      (profileId: BenchmarkProfileId) => {
        const patch = buildGraphicsProfile(profileId, summary.avgFps);
        applySettingsPatch(patch, true);
        ui.openSettings(restoreFrom, 'graphics');
      },
      () => {
        ui.openSettings(restoreFrom, 'graphics');
      },
    );
  }

  const onBenchStopClick = () => {
    audio.ui('click');
    finishBenchmark(false);
  };
  $('bBenchStop').addEventListener('click', onBenchStopClick);

  function stepBenchmarkFrame(dt: number, rawDt: number) {
    benchmark.elapsed += dt;
    benchmark.warmupFrames++;
    if (benchmark.warmupFrames > 2) {
      benchmark.collector.recordFrame(rawDt);
    }

    simTime += dt;
    benchmark.explosionAcc += dt;
    if (benchmark.explosionAcc >= 1.15) {
      benchmark.explosionAcc -= 1.15;
      benchmark.explosionSeq++;
      spawnBenchmarkExplosion(benchmark.explosionSeq);
    }

    const benchTeamA = bots.filter((b) => b.team === 'A').map((b) => b.tank);
    const benchTeamB = bots.filter((b) => b.team === 'B').map((b) => b.tank);
    for (let i = 0; i < bots.length; i++) {
      const b = bots[i];
      b.update(dt, b.team === 'A' ? benchTeamB : benchTeamA, ballistics.fx, {
        respawns: true,
        botRespawns: true,
        respawnDelay: 3,
        allies: b.team === 'A' ? benchTeamA : benchTeamB,
        smokeClouds,
        simTime,
      });
    }
    ballistics.update(dt);

    const pose = sampleBenchmarkCameraPose(
      benchmark.elapsed / BENCHMARK_DURATION_SEC,
      (x, z) => world.heightAt(x, z),
    );
    camera.fov = 62;
    camera.updateProjectionMatrix();
    camera.position.set(pose.x, pose.y, pose.z);
    camera.lookAt(pose.lookX, pose.lookY, pose.lookZ);

    vis.updateFromCamera(camera);
    for (let i = 0; i < bots.length; i++) {
      const tk = bots[i].tank;
      const p = tk.root.position;
      const inFrustum = vis.isSphereVisible(p.x, p.y + 1.5, p.z, 5.2);
      const effDist = vis.effectiveDistanceTo(p.x, p.y + 1.5, p.z);
      tk.setDetailLevel(resolveTankLod(inFrustum, effDist, 1400), effDist < 140);
    }
    world.update(camera.position, camera.position, dt, vis);
    ballistics.fx.setViewScale(renderer.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360)));

    const live = benchmark.collector.getLiveStats();
    const progPct = clamp((benchmark.elapsed / BENCHMARK_DURATION_SEC) * 100, 0, 100);
    $('benchTimerTxt').textContent = t('benchHudProgress', {
      cur: Math.min(BENCHMARK_DURATION_SEC, benchmark.elapsed).toFixed(1),
      total: String(BENCHMARK_DURATION_SEC),
    });
    ($('benchBarFill') as HTMLElement).style.width = `${progPct.toFixed(1)}%`;
    $('benchLiveFpsVal').textContent = live.liveFps > 0 ? String(live.liveFps) : '--';
    $('benchFrameMsVal').textContent = live.frameTimeMs > 0 ? `${live.frameTimeMs.toFixed(1)} ms` : '-- ms';
    $('benchAvgFpsVal').textContent = live.avgFps > 0 ? String(live.avgFps) : '--';
    $('benchLowFpsVal').textContent = live.onePercentLowFps > 0 ? String(live.onePercentLowFps) : '--';

    render();
    if (benchmark.elapsed >= BENCHMARK_DURATION_SEC) {
      finishBenchmark(true);
    }
  }

  function afterDraw(cb: () => void) {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    if (!gl || !gl.fenceSync) {
      frameId = window.setTimeout(cb, 80);
      return;
    }
    const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const poll = () => {
      if (disposed) {
        if (sync) gl.deleteSync(sync);
        return;
      }
      const st = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
      if (st === gl.UNSIGNALED) {
        frameId = window.setTimeout(poll, 5);
      } else {
        if (sync) gl.deleteSync(sync);
        frameId = window.setTimeout(cb, 80);
      }
    };
    frameId = window.setTimeout(poll, 5);
  }

  function stepFrame() {
    if (disposed) return;
    const nowMs = performance.now();
    if (nowMs < lastPacedMs) lastPacedMs = nowMs;
    if (!isSoftwareGl && settings.fpsLimit > 0 && state !== 'benchmark') {
      const minIntervalMs = 1000 / settings.fpsLimit;
      if (nowMs - lastPacedMs < minIntervalMs - 1.5) {
        scheduleNext();
        return;
      }
      lastPacedMs = nowMs - ((nowMs - lastPacedMs) % minIntervalMs);
    } else {
      lastPacedMs = nowMs;
    }

    clock.update(nowMs);
    const rawDt = clock.getDelta();
    let dt = Math.min(rawDt, 0.05);

    if (state !== 'pause' && state !== 'matchEnd') idleFrames = 0;
    if (state === 'benchmark') {
      stepBenchmarkFrame(dt, rawDt);
      scheduleNext();
      return;
    }
    if (state === 'menu') {
      if (hangarOpen) {
        previewTank.update(dt, { throttle: 0, steer: 0, brake: true }, null);
        previewTank.turretYaw = clampShowcaseYaw(previewTank, Math.sin(menuAngle * 0.55) * 0.24);
        previewTank.root.updateMatrixWorld(true);
        menuCamera(dt);
        vis.updateFromCamera(camera);
      } else {
        menuTime += dt;
        menuTank.update(dt, { throttle: 0, steer: 0, brake: true }, null);
        const menuLim = menuTank.spec.casemateTraverseRad;
        menuTank.turretYaw = menuLim
          ? clampShowcaseYaw(menuTank, Math.sin(menuTime * 0.42) * 0.16)
          : 0.28 + Math.sin(menuTime * 0.42) * 0.14;
        menuTank.root.updateMatrixWorld(true);
        menuShowcase.update(dt, menuTime);
        menuCamera(dt);
        vis.updateFromCamera(camera);
      }
      ballistics.fx.setViewScale(renderer.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360)));
      render();
      scheduleNext();
      return;
    }
    if (shouldFreezeSimulationOnPause(state, netActive)) {
      // Сцена заморожена: перерисовываем только несколько кадров после входа в паузу
      // и после смены настроек/размера окна, дальше кадр не меняется.
      if (idleFrames < 4) {
        idleFrames++;
        hitcam.draw(0);
        render();
      }
      scheduleNext();
      return;
    }
    const isPausedOnline = netActive && state === 'pause';

    const activeMode = getModeDef(currentModeId);
    if ((!activeMode.allowCheats || !flags.svCheats) && (flags.svCheats || tank.god || !flags.ai || flags.timeScale !== 1 || flags.enemyHighlight)) {
      enforceCheatsOff();
    }
    dt *= flags.timeScale;
    simTime += dt;

    if (cutsceneActive) {
      cutsceneElapsed += dt;
      const cs = stepCutscene(cutsceneElapsed);
      syncCutsceneDom(cs);

      if (isLondonWorld(world)) {
        world.setBlitzAtmosphere(cs.skyCrimson);
        world.updateCutsceneBombers(
          cs.bomberFlightProgress,
          dt,
          cs.phase === 'calm_sky' || cs.phase === 'bombers_passing' || cs.phase === 'final_prompt',
        );
        world.syncRaidAircraft(airRaidState.aircraft, simTime, dt, false, false);
        world.syncBombVisuals([], simTime);
      }

      if (cutsceneElapsed >= 1.8 && !cutsceneBomberSfxPlayed) {
        cutsceneBomberSfxPlayed = true;
        audio.play('bomberFlyover', null, 0.92, true);
      }

      tank.update(dt, { throttle: 0, steer: 0, brake: true }, ballistics.fx);
      tank.root.updateMatrixWorld(true);

      if (cs.phase === 'combat') {
        cutsceneActive = false;
        airRaidState = createAirRaidState();
        hideCutsceneOverlay();
        if (isLondonWorld(world)) {
          world.setBlitzAtmosphere(1);
          world.updateCutsceneBombers(1, 0, false);
        }
        updateCamera(dt);
      } else {
        applyCutsceneCamera(cs, dt);
        updateTankVisibilityAndLod();
        world.update(camera.position, tank.root.position, dt, vis);
        ballistics.fx.setViewScale(renderer.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360)));
        audio.engineUpdate(0, 0, false, tank.spec.engineAudio ?? 'diesel');
        render();
        scheduleNext();
        return;
      }
    }

    // Step animated 3D GALIX smoke canister launches along parabolic trajectories
    for (let i = galixGrenades.length - 1; i >= 0; i--) {
      const g = galixGrenades[i];
      g.age += dt;
      const prog = Math.min(1, g.age / g.duration);
      const pos = computeGalixArcPosition(g.sx, g.sy, g.sz, g.ex, g.ey, g.ez, prog, 3.6);
      g.mesh.position.set(pos.x, pos.y, pos.z);
      g.mesh.rotation.x += dt * 16;
      g.mesh.rotation.z += dt * 11;
      g.trailAcc += dt;
      while (g.trailAcc >= 0.025) {
        g.trailAcc -= 0.025;
        ballistics.fx.emit({
          x: pos.x + (Math.random() - 0.5) * 0.2,
          y: pos.y + (Math.random() - 0.5) * 0.2,
          z: pos.z + (Math.random() - 0.5) * 0.2,
          vx: (Math.random() - 0.5) * 1.1,
          vy: 0.7 + Math.random() * 0.9,
          vz: (Math.random() - 0.5) * 1.1,
          life: 0.95 + Math.random() * 0.4,
          s0: 0.75,
          s1: 3.4,
          r: 0.9,
          g: 0.93,
          b: 0.96,
          a: 0.65,
          drag: 1.1,
        });
      }
      if (prog >= 1) {
        // Airburst smoke detonation bloom
        for (let b = 0; b < 7; b++) {
          const ang = (b / 7) * Math.PI * 2 + Math.random() * 0.5;
          const spd = 2.4 + Math.random() * 4.2;
          ballistics.fx.emit({
            x: g.ex + (Math.random() - 0.5) * 1.8,
            y: g.ey + Math.random() * 1.4,
            z: g.ez + (Math.random() - 0.5) * 1.8,
            vx: Math.cos(ang) * spd,
            vy: 1.8 + Math.random() * 2.8,
            vz: Math.sin(ang) * spd,
            life: 3.6 + Math.random() * 1.4,
            s0: 5.4,
            s1: 18.0,
            r: 0.85,
            g: 0.88,
            b: 0.91,
            a: 0.84,
            drag: 0.65,
          });
        }
        ballistics.fx.emit({
          additive: true,
          x: g.ex,
          y: g.ey + 0.5,
          z: g.ez,
          vx: 0,
          vy: 1.2,
          vz: 0,
          life: 0.3,
          s0: 2.2,
          s1: 0.4,
          r: 0.82,
          g: 0.95,
          b: 1.0,
          a: 0.95,
        });
        scene.remove(g.mesh);
        galixGrenades.splice(i, 1);
      }
    }

    pruneSmokeClouds(smokeClouds, simTime);
    for (let i = pendingArtilleryBursts.length - 1; i >= 0; i--) {
      const b = pendingArtilleryBursts[i];
      if (!b.owner.alive) {
        pendingArtilleryBursts.splice(i, 1);
        continue;
      }
      if (simTime >= b.fireAt) {
        b.owner.recoil = 0.85;
        fireSolvedArtilleryRound(b.owner, b.targetPos, b.flightTime, b.spreadRad, b.shot, true);
        pendingArtilleryBursts.splice(i, 1);
      }
    }
    if (pendingKatyushaSalvo) {
      const s = pendingKatyushaSalvo;
      if (!s.owner.alive) {
        pendingKatyushaSalvo = null;
      } else {
        while (pendingKatyushaSalvo && simTime >= s.nextFireAt && s.remaining > 0) {
          const totalCount = s.owner.spec.salvoCount ?? 10;
          const ordinal = totalCount - s.remaining;
          const remainingAfter = s.remaining - 1;
          launchSingleKatyushaRocket(
            s.owner,
            s.targetPos,
            s.targetTank,
            s.flightTime,
            s.spreadRad,
            s.salvoId,
            s.homing,
            ordinal,
            remainingAfter,
          );
          s.remaining = remainingAfter;
          s.nextFireAt += s.interval;
          if (s.remaining <= 0) {
            pendingKatyushaSalvo = null;
            const reloadSec = s.owner.stats.reload;
            s.owner.startReload(reloadSec);
            wasKatyushaReloading = true;
            showMsg(t('msgKatyushaReloading'), '#ff9c42');
            feed(t('msgKatyushaReloading'), 'crit');
          }
        }
      }
    }
    if (tank.spec.id === 'katyusha' && wasKatyushaReloading && tank.reloadTimer <= 0 && tank.alive) {
      wasKatyushaReloading = false;
      tank.setKatyushaRocketsRemaining(tank.spec.salvoCount ?? 10);
      showMsg(t('msgKatyushaReady'), '#8fe36a');
      feed(t('msgKatyushaReady'), '');
    }
    if (smokeClouds.length > 0) {
      smokeEmitAcc += dt;
      if (smokeEmitAcc >= 0.085) {
        smokeEmitAcc = 0;
        for (let i = 0; i < smokeClouds.length; i++) {
          const c = smokeClouds[i];
          const remain = Math.max(0, c.expiresAt - simTime);
          const fadeOut = Math.min(1, remain / 2.2);
          const swirlA = simTime * 1.35 + i * 1.1;
          const tint = 0.82 + (i % 3) * 0.04;
          ballistics.fx.emit({
            x: c.x + (Math.random() - 0.5) * 3.8,
            y: c.y + Math.random() * 2.2,
            z: c.z + (Math.random() - 0.5) * 3.8,
            vx: Math.cos(swirlA) * 2.1 + (Math.random() - 0.5) * 1.8,
            vy: 1.3 + Math.random() * 1.8,
            vz: Math.sin(swirlA) * 2.1 + (Math.random() - 0.5) * 1.8,
            life: 2.8 + Math.random() * 1.4,
            s0: 6.2,
            s1: 19.2,
            r: tint,
            g: tint + 0.02,
            b: tint + 0.04,
            a: 0.78 * fadeOut,
            drag: 0.55,
          });
        }
      }
    }
    const K = settings.keys;
    const touchActive = settings.controlMode === 'touch' && !!touchCtl;
    const input = isPausedOnline
      ? { throttle: 0, steer: 0, brake: true }
      : {
          throttle: clamp((keys[K.forward] ? 1 : 0) - (keys[K.back] ? 1 : 0) + (touchActive ? touchCtl!.state.throttle : 0), -1, 1),
          steer: clamp((keys[K.left] ? 1 : 0) - (keys[K.right] ? 1 : 0) + (touchActive ? touchCtl!.state.steer : 0), -1, 1),
          brake: !!keys[K.brake],
        };
    tank.update(dt, input, ballistics.fx);
    if (!isPausedOnline && tank.alive && !matchEnded) {
      tank.updateTurret(dt, aim.yaw, aim.elev);
      tank.updateMgAim(mgAim.yaw, mgAim.elev);
    }
    tank.root.updateMatrixWorld(true);

    if (netActive) {
      for (const rig of remoteRigs.values()) rig.update(dt, false, flags.enemyHighlight, ballistics.fx);
      const localState = readTankNetState(tank, netLocalUid);
      // Repeat the flag until the host revives us: the state channel is lossy.
      if (netRespawnRequested) localState.respawn = true;
      netHooks.onLocalState?.(localState);
    }

    if (currentModeId === 'tutorial_range') {
      stepTutorialRange(dt);
    } else {
      for (let i = 0; i < bots.length; i++) {
        const b = bots[i];
        // Clients never simulate bots locally: their poses arrive in snapshots.
        if (netActive && !netIsHost) continue;
        if (flags.ai) {
          b.update(dt, b.team === 'A' ? teamBTanks : teamATanks, ballistics.fx, {
            respawns: activeMode.respawns,
            botRespawns: activeMode.respawns || !!activeMode.botRespawnSeconds,
            respawnDelay: activeMode.botRespawnSeconds ?? 14,
            randomTankRespawn: !!activeMode.randomEnemyTanks && b.team === 'B',
            avoidPos: activeMode.survivalSeconds && b.team === 'B' ? tank.root.position : undefined,
            allowBotAccuracy: activeMode.allowBotAccuracy,
            allies: b.team === 'A' ? teamATanks : teamBTanks,
            rushBoss: !!activeMode.boss,
            huntPlayer: !!activeMode.huntPlayer && b.team === 'B',
            smokeClouds,
            simTime,
            playerTeam: tank.team,
            showEnemyMarkers: flags.enemyHighlight,
          });
        } else {
          b.syncMarker(tank.team, flags.enemyHighlight);
          b.tank.update(dt, { throttle: 0, steer: 0, brake: true }, ballistics.fx);
        }
      }
    }

    if (boss && flags.ai) {
      boss.update(
        dt,
        teamATanks,
        ballistics.fx,
        (victim) => {
          if (victim === tank) {
            shake = Math.max(shake, 1.1);
            showMsg(t('msgMausBurned'), '#ff6a4a');
          }
          handleTankDestroyed(victim, boss!.tank, t('suffixFlame'));
        },
        smokeClouds,
        simTime,
      );
    } else if (boss) {
      boss.tank.update(dt, { throttle: 0, steer: 0, brake: true }, ballistics.fx);
    }

    resolveTankCollisions();
    resolveBossRam();
    resolveEnvironmentImpacts();

    if (isAirRaidModeActive() && isLondonWorld(world)) {
      if (!netActive || netIsHost) {
        const orderedTanks = getAirRaidOrderedTanks();
        const raidTargets: AirRaidTarget[] = orderedTanks.map((tk) => ({
          x: tk.root.position.x,
          z: tk.root.position.z,
          heading: tk.heading,
          speed: tk.speed,
          alive: tk.alive,
        }));
        const anyTargetAlive = raidTargets.some((tg) => tg.alive);
        if (!matchEnded && (netActive ? anyTargetAlive : tank.alive)) {
          const raidCfg = createAirRaidConfigForPlayers(orderedTanks.length);
          const raidEv = stepAirRaid(airRaidState, bombStrikes, {
            dt,
            playerX: tank.root.position.x,
            playerZ: tank.root.position.z,
            playerHeading: tank.heading,
            playerSpeed: tank.speed,
            playerAlive: tank.alive,
            targets: raidTargets,
            worldLimit: world.limit,
            heightAt: world.heightAt,
            isSpotOpen: world.isSpotOpenForBomb,
            config: raidCfg,
          });

          if (raidEv.raidJustStarted) {
            audio.play('bomberFlyover', null, 0.65, true);
            if (netActive) netHooks.onNetRaidEvent?.({ kind: 'start' });
          }

          for (let i = 0; i < raidEv.shotDownAircraft.length; i++) {
            const downed = raidEv.shotDownAircraft[i];
            const leftInSky = airRaidState.aircraft.filter(
              (a) => a.state === 'approaching' || a.state === 'egress',
            ).length;
            audio.play('airBomb', new THREE.Vector3(downed.x, downed.y, downed.z), 0.55);
            showMsg(
              downed.role === 'area'
                ? t('msgAaShotDownArea', { left: leftInSky })
                : t('msgAaShotDownPrimary', { left: leftInSky }),
              '#ffd27a',
            );
            if (netActive) {
              netHooks.onNetRaidEvent?.({
                kind: 'aa-down',
                role: downed.role,
                left: leftInSky,
                x: downed.x,
                y: downed.y,
                z: downed.z,
              });
            }
          }

          const applyAirExplosionHits = (
            ex: number,
            egy: number,
            ez: number,
            rad: number,
            dmg: number,
            isCrash: boolean,
          ) => {
            const hitUids: string[] = [];
            const killedUids: string[] = [];
            const killedTanks: Tank[] = [];
            for (let ti = 0; ti < orderedTanks.length; ti++) {
              const tk = orderedTanks[ti];
              if (!tk.alive) continue;
              if (!isTankCaughtInBomb(tk.root.position.x, tk.root.position.z, ex, ez, rad, raidCfg.tankHitMarginM)) {
                continue;
              }
              tk.hp = Math.max(0, tk.hp - dmg);
              const uid = netUidOfTank(tk);
              if (uid) hitUids.push(uid);
              const died = tk.hp <= 0;
              if (died) {
                tk.destroy(tk === tank);
                if (uid) killedUids.push(uid);
                killedTanks.push(tk);
              }
              if (tk === tank) {
                if (died) {
                  shake = Math.max(shake, isCrash ? 1.5 : 1.35);
                  showMsg(t(isCrash ? 'msgBomberCrashHit' : 'msgBombardmentHit'), '#ff4c2a');
                } else {
                  shake = Math.max(shake, isCrash ? 1.05 : 0.85);
                  showMsg(t(isCrash ? 'msgBomberCrashHit' : 'msgBombardmentHit'), '#ff6a4a');
                  audio.playVoice('weWereHit');
                }
              }
            }
            if (netActive) {
              netHooks.onNetRaidEvent?.({
                kind: 'explode',
                x: ex,
                groundY: egy,
                z: ez,
                radius: rad,
                crash: isCrash,
                hitUids,
                killedUids,
              });
            }
            const suffix = t(isCrash ? 'suffixPlaneCrash' : 'suffixAirBomb');
            for (let ki = 0; ki < killedTanks.length; ki++) {
              handleTankDestroyed(killedTanks[ki], null, suffix);
            }
          };

          for (let i = 0; i < raidEv.crashExplosions.length; i++) {
            const cr = raidEv.crashExplosions[i];
            emitAirBombExplosion(cr.x, cr.groundY, cr.z, cr.radius);
            audio.play('airBomb', new THREE.Vector3(cr.x, cr.groundY + 1, cr.z), 1.0);
            const distToPlayer = Math.hypot(cr.x - tank.root.position.x, cr.z - tank.root.position.z);
            if (distToPlayer < 130) {
              shake = Math.max(shake, clamp(1 - distToPlayer / 130, 0.25, 1.15));
            }
            applyAirExplosionHits(cr.x, cr.groundY, cr.z, cr.radius, cr.damage, true);
          }

          for (let i = 0; i < bombStrikes.length; i++) {
            const s = bombStrikes[i];
            if (!s.whistlePlayed && s.fuseRemaining <= 1.25) {
              s.whistlePlayed = true;
              audio.play('bombWhistle', new THREE.Vector3(s.x, s.groundY + 12, s.z), 0.72);
            }
          }

          const detonations = stepBombStrikes(bombStrikes, dt, tank.root.position.x, tank.root.position.z, tank.alive);
          for (let i = 0; i < detonations.length; i++) {
            const ev = detonations[i];
            const s = ev.strike;
            emitAirBombExplosion(s.x, s.groundY, s.z, s.radius);
            audio.play('airBomb', new THREE.Vector3(s.x, s.groundY + 1, s.z), 0.95);
            const distToPlayer = Math.hypot(s.x - tank.root.position.x, s.z - tank.root.position.z);
            if (distToPlayer < 90) {
              shake = Math.max(shake, clamp(1 - distToPlayer / 90, 0.15, 0.85));
            }
            applyAirExplosionHits(s.x, s.groundY, s.z, s.radius, ev.damage, false);
          }

          if (matchEnded) {
            world.syncRaidAircraft(airRaidState.aircraft, simTime, dt, true, bombersRetreating);
            world.syncBombVisuals(bombStrikes, simTime, airRaidState.aircraft);
            render();
            scheduleNext();
            return;
          }
        }
      } else {
        for (let i = 0; i < airRaidState.aircraft.length; i++) {
          const p = airRaidState.aircraft[i];
          if (p.state === 'approaching' || p.state === 'egress') {
            p.x += Math.sin(p.heading) * p.speed * dt;
            p.z += Math.cos(p.heading) * p.speed * dt;
          } else if (p.state === 'crashing') {
            p.x += p.crashVx * dt;
            p.z += p.crashVz * dt;
            p.y = Math.max(p.crashTargetGroundY, p.y + p.crashVy * dt);
            p.crashVy -= AIR_RAID_CONFIG.crashGravityMps2 * dt;
            p.pitch = Math.min(0.65, p.pitch + dt * 0.45);
            p.roll += p.crashRollRate * dt;
          }
        }
        for (let i = 0; i < bombStrikes.length; i++) {
          const s = bombStrikes[i];
          s.fuseRemaining = Math.max(0, s.fuseRemaining - dt);
          if (!s.whistlePlayed && s.fuseRemaining <= 1.25) {
            s.whistlePlayed = true;
            audio.play('bombWhistle', new THREE.Vector3(s.x, s.groundY + 12, s.z), 0.72);
          }
        }
      }
      world.syncRaidAircraft(
        airRaidState.aircraft,
        simTime,
        dt,
        airRaidState.started && (!matchEnded || bombersRetreating),
        bombersRetreating,
      );
      world.syncBombVisuals(bombStrikes, simTime, airRaidState.aircraft);
    }

    if (isSurvivalModeActive(activeMode) && !matchEnded) {
      survivalRemaining = Math.max(0, survivalRemaining - dt);
      survivalElapsed += dt;
      const timerTxt = formatCountdown(survivalRemaining);
      const urgent = survivalRemaining <= 30;
      if (timerTxt !== hudCache.survivalTimer) {
        hudCache.survivalTimer = timerTxt;
        $('survivalTimerHud').textContent = timerTxt;
        if (scoreboardOpen) renderScoreboard();
      }
      if (urgent !== hudCache.survivalUrgent) {
        hudCache.survivalUrgent = urgent;
        $('survivalTimerHud').classList.toggle('urgent', urgent);
      }
      if (!netActive) {
        const survEval = evaluateSurvivalState(activeMode, survivalRemaining, tank.alive);
        if (survEval.finished && survEval.winner) {
          if (isBombardmentMode(activeMode.id) && survEval.winner === 'A') {
            bombersRetreating = true;
            bombStrikes.length = 0;
            if (isLondonWorld(world)) {
              world.syncBombVisuals([], simTime);
              world.syncRaidAircraft(airRaidState.aircraft, simTime, dt, true, true);
            }
            showMsg(t('msgBombardmentSurvived'), '#8fe36a');
          }
          finishMatch(survEval.winner, survEval.victorySilver);
          render();
          scheduleNext();
          return;
        }
      } else if (netIsHost) {
        const anyAllyAlive = countAlive(teamATanks) > 0;
        if (!anyAllyAlive) {
          finishMatch('B', 0);
          render();
          scheduleNext();
          return;
        }
        if (survivalRemaining <= 0) {
          bombersRetreating = true;
          bombStrikes.length = 0;
          if (isLondonWorld(world)) {
            world.syncBombVisuals([], simTime);
            world.syncRaidAircraft(airRaidState.aircraft, simTime, dt, true, true);
          }
          showMsg(t('msgBombardmentSurvived'), '#8fe36a');
          finishMatch('A', 0);
          render();
          scheduleNext();
          return;
        }
      }
    }

    if (jugVictoryT > 0) {
      jugVictoryT -= Math.min(rawDt, 0.5);
      if (jugVictoryT <= 0) {
        jugVictoryT = 0;
        toMenu();
        render();
        scheduleNext();
        return;
      }
    }

    if (activeMode.roundsToWin > 0 && roundPhase === 'intermission') {
      roundEndT -= Math.min(rawDt, 0.5);
      if (roundEndT <= 0) {
        if (pendingRoundMatchWinner) {
          finishMatch(pendingRoundMatchWinner.winner, pendingRoundMatchWinner.victorySilver);
          render();
          scheduleNext();
          return;
        }
        roundNum++;
        startRound(false);
      }
    }

    if (!tank.alive) {
      mouseDown = false;
      fireQueued = false;
      if (canRespawnInMode(activeMode)) {
        const respawnDelay = currentModeId === 'tutorial_range' ? 2 : 6;
        playerDeadT += dt;
        if (isPausedOnline) {
          deadEl.style.display = 'none';
        } else {
          deadEl.style.display = 'flex';
          if (netActive) {
            deadEl.textContent = netRespawnRequested
              ? t('hudNetWaitRespawn')
              : t('hudDeadRespawn', { t: Math.max(0, Math.ceil(respawnDelay - playerDeadT)) });
          } else {
            deadEl.textContent = t('hudDeadRespawn', { t: Math.max(0, Math.ceil(respawnDelay - playerDeadT)) });
          }
        }
        if (!isPausedOnline && playerDeadT > respawnDelay) {
          if (netActive && !netIsHost) {
            // Host is authoritative over health: ask it to revive us and wait.
            if (!netRespawnRequested) {
              netRespawnRequested = true;
              netHooks.onLocalRespawn?.(readTankNetState(tank, netLocalUid));
            }
          } else {
            const rSlot = ((netActive ? netLocalSlot : 0) + tank.matchDeaths) % 6;
            const respawnAt =
              currentModeId === 'tutorial_range'
                ? FIRING_RANGE_SPAWN
                : tank.team === 'A'
                  ? world.spawnA(rSlot)
                  : world.spawnB(rSlot);
            const rh = respawnAt.heading || 0;
            const curStep = getCurrentTutorialStep(tutorialSession);
            const spawnTankId =
              currentModeId === 'tutorial_range' && tutorialSession && curStep
                ? resolveStepVehicle(curStep, tutorialSession.originTankId, tutorialSession.flags)
                : netTankIdOverride || getSelectedTankId();
            tank.reset(respawnAt.x, respawnAt.z, rh, spawnTankId);
            aim.yaw = rh;
            aim.elev = 0;
            mgAim.yaw = rh;
            mgAim.elev = 0;
            cam.yaw = rh;
            playerDeadT = 0;
            deadEl.style.display = 'none';
          }
        }
      } else if (!isPausedOnline && canSpectateInMode(activeMode) && roundPhase === 'active') {
        deadEl.style.display = 'none';
        const allies = getAliveAllies();
        if (allies.length > 0) {
          spectating = true;
          mode = 'third';
          if (!spectateTarget || !spectateTarget.alive || spectateTarget.team !== tank.team) {
            spectateIdx = spectateIdx % allies.length;
            spectateTarget = allies[spectateIdx];
          }
          if (!hudCache.specVisible) {
            hudCache.specVisible = true;
            el.specBar.classList.remove('hidden');
          }
          if (spectateTarget.name !== hudCache.specName) {
            hudCache.specName = spectateTarget.name;
            el.specName.textContent = spectateTarget.name;
          }
          const specHpTxt = `(${Math.max(0, Math.round(spectateTarget.hp))}/${spectateTarget.maxHp} ${t('hudHpUnit')})`;
          if (specHpTxt !== hudCache.specHp) {
            hudCache.specHp = specHpTxt;
            el.specHp.textContent = specHpTxt;
          }
        } else {
          spectating = false;
          if (hudCache.specVisible) {
            hudCache.specVisible = false;
            el.specBar.classList.add('hidden');
          }
        }
      } else {
        spectating = false;
        deadEl.style.display = 'none';
        if (hudCache.specVisible) {
          hudCache.specVisible = false;
          el.specBar.classList.add('hidden');
        }
      }
    } else {
      if (playerDeadT !== 0) playerDeadT = 0;
      if (deadEl.style.display !== 'none') deadEl.style.display = 'none';
      spectating = false;
      if (hudCache.specVisible) {
        hudCache.specVisible = false;
        el.specBar.classList.add('hidden');
      }
    }

    if (msgT > 0) {
      msgT -= dt;
      if (msgT < 0.4) msgEl.style.opacity = String(Math.max(0, msgT / 0.4));
    }

    const firingPrimary = !isPausedOnline && (mouseDown || fireQueued || (touchActive && touchCtl!.state.fireHeld));
    fireQueued = false;
    if (!isPausedOnline && !spectating && firingPrimary && (locked || touchActive) && mode !== 'binoc' && !consoleOpen && !scoreboardOpen) {
      if (tank.spec.id === 'katyusha') {
        if (!pendingKatyushaSalvo && tank.alive && tank.gunDownT <= 0 && tank.ready) {
          const lockedTarget = findKatyushaReconTarget();
          const targetPt = lockedTarget
            ? new THREE.Vector3(
                lockedTarget.root.position.x,
                lockedTarget.root.position.y + 1.15,
                lockedTarget.root.position.z,
              )
            : (isArtilleryMode() ? artyTarget : aim.point).clone();
          const targetDist = targetPt.distanceTo(tank.root.position);
          if (isKatyushaTargetInDeadZone(targetDist, tank.spec.minFireRange ?? 60)) {
            if (simTime - lastKatyushaWarnAt >= 0.7) {
              lastKatyushaWarnAt = simTime;
              showMsg(t('msgKatyushaTooClose'), '#ff3b30');
              audio.play('nopen', tank.root.position, 0.75, true);
            }
          } else {
            const kShot = tank.fire();
            if (kShot) {
              tank.reloadTimer = 0; // 25s reload starts after the 10th rocket launches
              if (currentModeId !== 'tutorial_range') recordPlayerShot();
              matchShots++;
              emitTutorialEvent({ type: 'shot_fired', tankId: tank.spec.id, isSalvo: true });
              const salvoCount = tank.spec.salvoCount ?? 10;
              const salvoInterval = tank.spec.salvoInterval ?? 0.11;
              const homing = Boolean(lockedTarget);
              const flightT = homing
                ? computeKatyushaHomingFlightTime(targetDist)
                : (tank.spec.salvoFlightTime ?? 2.5);
              const spreadRad = homing ? 0 : 12;
              const salvoId = ballistics.nextKatyushaSalvoId();
              launchSingleKatyushaRocket(
                tank,
                targetPt,
                lockedTarget,
                flightT,
                spreadRad,
                salvoId,
                homing,
                0,
                salvoCount - 1,
              );
              pendingKatyushaSalvo = {
                owner: tank,
                targetPos: targetPt,
                targetTank: lockedTarget,
                remaining: salvoCount - 1,
                nextFireAt: simTime + salvoInterval,
                interval: salvoInterval,
                flightTime: flightT,
                spreadRad,
                salvoId,
                homing,
              };
              kick += mode === 'third' ? 0.014 : 0.004;
              shake = mode === 'third' ? 0.14 : 0.06;
            }
          }
        }
      } else {
        const shot = tank.fire();
        if (shot) {
          if (currentModeId !== 'tutorial_range') recordPlayerShot();
          matchShots++;
          emitTutorialEvent({ type: 'shot_fired', tankId: tank.spec.id, isSalvo: false });
          const isArtyBurst = shot.type === 'COALITION_BARRAGE' || shot.type === 'ARCHER_MRSI';
          const useSolvedArc = isArtilleryMode() || isArtyBurst || shot.type === 'PALADIN_EXCALIBUR';
          if (useSolvedArc) {
            const targetPt = (isArtilleryMode() ? artyTarget : aim.point).clone();
            if (isArtilleryMode() && tank.spec.turretless && Math.abs(wrapPi(aim.yaw - tank.turretWorldYaw)) > 0.28) {
              const dHoriz = Math.hypot(targetPt.x - shot.pos.x, targetPt.z - shot.pos.z);
              targetPt.x = shot.pos.x + Math.sin(tank.turretWorldYaw) * dHoriz;
              targetPt.z = shot.pos.z + Math.cos(tank.turretWorldYaw) * dHoriz;
              targetPt.y = sampleGroundSurfaceY(targetPt.x, targetPt.z);
            }
            const dist = Math.hypot(targetPt.x - shot.pos.x, targetPt.z - shot.pos.z);
            const baseFlight = clamp(dist / 72 + 2.4, 2.5, 9.2);
            const spreadRad = shot.pinpoint
              ? 0
              : (tank.spec.artillerySpread ?? 12) * clamp(dist / 500, 0.35, 1.45);
            if (shot.type === 'ARCHER_MRSI') {
              const count = shot.burstCount ?? 4;
              const interval = shot.burstInterval ?? 0.5;
              const totalOffset = (count - 1) * interval;
              fireSolvedArtilleryRound(tank, targetPt, baseFlight + totalOffset, spreadRad, shot, true);
              for (let k = 1; k < count; k++) {
                pendingArtilleryBursts.push({
                  fireAt: simTime + k * interval,
                  owner: tank,
                  targetPos: targetPt.clone(),
                  flightTime: baseFlight + (count - 1 - k) * interval,
                  spreadRad,
                  shot,
                });
              }
              showMsg(t('msgArcherMrsiFired'), '#78f0ff');
            } else if (shot.type === 'COALITION_BARRAGE') {
              const count = shot.burstCount ?? 3;
              const interval = shot.burstInterval ?? 0.8;
              fireSolvedArtilleryRound(tank, targetPt, baseFlight, spreadRad * 1.15, shot, true);
              for (let k = 1; k < count; k++) {
                pendingArtilleryBursts.push({
                  fireAt: simTime + k * interval,
                  owner: tank,
                  targetPos: targetPt.clone(),
                  flightTime: baseFlight,
                  spreadRad: spreadRad * 1.15,
                  shot,
                });
              }
              showMsg(t('msgCoalitionBarrageFired'), '#ffd27a');
            } else {
              fireSolvedArtilleryRound(tank, targetPt, baseFlight, spreadRad, shot, true);
              if (shot.type === 'PALADIN_EXCALIBUR') {
                showMsg(t('msgPaladinExcaliburFired'), '#66f4d4');
              }
            }
            kick += mode === 'third' ? 0.018 : 0.004;
            shake = mode === 'third' ? 0.18 : 0.08;
          } else {
            const isSkyShot = shot.dir.y > 0.08 && isShotIntoSky(shot.dir.y, aim.range, !!world.raycast(shot.pos, shot.dir, 650));
            ballistics.fire({ ...shot, owner: tank, suppressMissVoice: isSkyShot, visualOnly: netActive && !netIsHost });
            if (netActive) netHooks.onLocalShot?.(readShotNetData(shot), false);
            if (shot.type === 'DM63') {
              showMsg(t('msgDm63Fired'), '#78f0ff');
            } else if (shot.type === 'AMBUSH_AP') {
              showMsg(t('msgAmbushApFired'), '#ffd27a');
            } else if (shot.type === 'PALADIN_EXCALIBUR') {
              showMsg(t('msgPaladinExcaliburFired'), '#66f4d4');
            }
            kick += mode === 'third' ? 0.018 : 0.0035;
            shake = mode === 'third' ? 0.18 : 0;
            if (isSkyShot) {
              showMsg(t('skyEaster'), '#ffd27a');
              lastSkyMsgTime = simTime;
              audio.playVoice('skyEaster');
            }
          }
        }
      }
    }
    const firingMg = !isPausedOnline && (!!keys[K.mg] || (touchActive && touchCtl!.state.mgHeld));
    if (!isPausedOnline && !spectating && !matchEnded && firingMg && mode !== 'binoc' && !consoleOpen && !scoreboardOpen) {
      const mgShot = tank.fireMg();
      if (mgShot) {
        emitTutorialEvent({ type: 'mg_fire', count: 1 });
        ballistics.fire({ ...mgShot, owner: tank, visualOnly: netActive && !netIsHost });
        if (netActive) netHooks.onLocalShot?.(readShotNetData(mgShot), true);
        if (
          mgShot.dir.y > 0.08 &&
          simTime - lastSkyMsgTime >= 2.5 &&
          isShotIntoSky(mgShot.dir.y, aim.range, !!world.raycast(mgShot.pos, mgShot.dir, 650))
        ) {
          showMsg(t('skyEaster'), '#ffd27a');
          lastSkyMsgTime = simTime;
          audio.playVoice('skyEaster');
        }
      }
    }

    ballistics.update(dt);
    updateCamera(dt);

    // Thermal Sight Gen-2 + Weakspot Scanner HUD
    const thermalOn =
      state === 'play' &&
      tank.alive &&
      !spectating &&
      !matchEnded &&
      !hangarOpen &&
      isThermalActive(tank.abilityState, tank.spec.ability);
    if (thermalOn !== lastThermalOn) {
      lastThermalOn = thermalOn;
      document.body.classList.toggle('thermal-active', thermalOn);
    }
    if (thermalOn) {
      for (let i = 0; i < allTanksList.length; i++) {
        allTanksList[i].setThermalHighlight(true, allTanksList[i].team !== tank.team);
      }
      const wsMatch = findSightEnemy(1600, 0.72);
      const wsVis = !!wsMatch;
      if (wsVis !== hudCache.weakspotVisible) {
        hudCache.weakspotVisible = wsVis;
        el.weakspotHud.classList.toggle('hidden', !wsVis);
        if (wsVis) {
          el.weakspotRows.innerHTML =
            `<div>${t('hudWeakspotFuel')}</div>` +
            `<div>${t('hudWeakspotRear')}</div>` +
            `<div>${t('hudWeakspotRoof')}</div>`;
        }
      }
      if (wsVis && wsMatch) {
        const wsTgtTxt = `${wsMatch.target.spec.name} · ${Math.round(wsMatch.dist)}${t('hudMetersUnit')}`;
        if (wsTgtTxt !== hudCache.weakspotTarget) {
          hudCache.weakspotTarget = wsTgtTxt;
          el.weakspotTarget.textContent = wsTgtTxt;
        }
      }
    } else {
      const cheatHighlightOn = flags.enemyHighlight && state === 'play' && !matchEnded;
      for (let i = 0; i < allTanksList.length; i++) {
        allTanksList[i].setThermalHighlight(cheatHighlightOn, allTanksList[i].team !== tank.team);
      }
      if (hudCache.weakspotVisible) {
        hudCache.weakspotVisible = false;
        el.weakspotHud.classList.add('hidden');
      }
    }

    const reconOn =
      state === 'play' &&
      tank.alive &&
      !spectating &&
      !matchEnded &&
      !hangarOpen &&
      isKatyushaReconActive(tank.secondaryAbilityState, tank.spec.secondaryAbility);
    for (let i = 0; i < allTanksList.length; i++) {
      const tk = allTanksList[i];
      if (!reconOn || tk === tank || tk.team === tank.team) {
        tk.setReconHighlight(false, false);
      } else {
        const d = tk.root.position.distanceTo(tank.root.position);
        tk.setReconHighlight(isKatyushaReconEnemyInRange(d, 60, 10000), true);
      }
    }

    // KSTAM Top-Attack hold-to-lock loop
    const kstamCanHold =
      state === 'play' &&
      tank.alive &&
      !spectating &&
      !matchEnded &&
      mode !== 'binoc' &&
      !scoreboardOpen &&
      tank.spec.ability?.type === 'kstam_missile' &&
      Boolean(tank.abilityState?.primed) &&
      kstamHolding;
    if (kstamCanHold) {
      const kHit = findSightEnemy(1200, 0.84);
      kstamLockTarget = kHit ? kHit.target : null;
      const lockDur = tank.spec.ability?.lockDuration ?? 1.5;
      const stepRes = stepKstamLock(kstamLockProg, !!kstamLockTarget, true, dt, lockDur);
      kstamLockProg = stepRes.progress;

      if (stepRes.locked) {
        if (!kstamLockedAnnounced) {
          kstamLockedAnnounced = true;
          audio.play('kstamLocked', tank.root.position, 0.85, true);
          showMsg(t('msgKstamLocked'), '#45ff7a');
        }
      } else {
        kstamLockedAnnounced = false;
        if (kstamLockTarget) {
          kstamTickAcc += dt;
          if (kstamTickAcc >= 0.34) {
            kstamTickAcc = 0;
            audio.play('kstamLockTick', tank.root.position, 0.6, true);
          }
        }
      }

      if (!hudCache.kstamVisible) {
        hudCache.kstamVisible = true;
        el.kstamReticle.classList.remove('hidden');
      }
      if (stepRes.locked !== hudCache.kstamLocked) {
        hudCache.kstamLocked = stepRes.locked;
        el.kstamReticle.classList.toggle('locked', stepRes.locked);
      }
      const kTxt = !kstamLockTarget
        ? t('hudKstamNoTarget')
        : stepRes.locked
          ? t('hudKstamLocked')
          : t('hudKstamLocking', { pct: Math.round((stepRes.progress / lockDur) * 100) });
      if (kTxt !== hudCache.kstamTxt) {
        hudCache.kstamTxt = kTxt;
        el.kstamTxt.textContent = kTxt;
      }
    } else {
      if (kstamHolding) {
        kstamHolding = false;
        kstamLockProg = 0;
        kstamLockTarget = null;
        kstamLockedAnnounced = false;
        kstamTickAcc = 0;
      }
      if (hudCache.kstamVisible) {
        hudCache.kstamVisible = false;
        hudCache.kstamLocked = false;
        el.kstamReticle.classList.add('hidden');
        el.kstamReticle.classList.remove('locked');
      }
    }

    const focusPos = spectating && spectateTarget ? spectateTarget.root.position : tank.root.position;
    updateTankVisibilityAndLod();
    world.update(camera.position, focusPos, dt, vis);
    ballistics.fx.setViewScale(renderer.domElement.height / (2 * Math.tan((camera.fov * Math.PI) / 360)));
    audio.engineUpdate(
      Math.abs(tank.speed) / tank.stats.maxSpeed,
      input.throttle,
      !isPausedOnline && tank.alive && !spectating,
      tank.spec.engineAudio ?? 'diesel',
    );
    stepTutorialLogic(dt, isPausedOnline);
    updateHud(dt);
    minimap.update(allTanksList, tank, cam.yaw, spectateTarget, dt);
    hitcam.draw(dt);
    render();
    scheduleNext();
  }

  /* ---------------------------------------------------------------- */
  /* Online match bridge (used by the Firestore + WebRTC controller)   */
  /* ---------------------------------------------------------------- */

  function netStartMatch(cfg: NetStartConfig) {
    tutorialSession = null;
    tutCardCacheKey = '';
    tutTypeSourceKey = '';
    tutTypeFullText = '';
    tutTypeShown = 0;
    clearTutorialSpotlight();
    $('tutorialCard')?.classList.add('hidden');
    $('tutCommanderBox')?.classList.add('hidden');
    $('tutCommanderBox')?.classList.remove('typing');
    document.body.classList.remove('tutorial-active', 'tut-collapsed');
    const me = cfg.players.find((p) => p.uid === cfg.localUid);
    if (!netActive) netPrevOfflineMode = currentModeId === 'tutorial_range' ? tutPrevModeId : currentModeId;
    netActive = true;
    netIsHost = cfg.isHost;
    netLocalUid = cfg.localUid;
    netLocalNickname = me?.nickname || '';
    netMode = cfg.mode;
    netTankIdOverride = me?.tankId || null;
    netLocalSlot = me?.slot ?? 0;
    netPlayerOrder = cfg.players.map((p) => p.uid);
    netRespawnRequested = false;
    document.body.dataset.net = '1';
    tank.team = me?.team || 'A';
    currentModeId = cfg.mode === 'coop' ? 'netcoop' : 'netpvp';

    for (const rig of remoteRigs.values()) {
      ballistics.targets = ballistics.targets.filter((t) => t !== rig.tank);
      rig.dispose(scene);
    }
    remoteRigs.clear();

    if (cfg.mapId) loadMap(cfg.mapId);

    for (const p of cfg.players) {
      if (p.uid === cfg.localUid) continue;
      const sp = p.team === 'A' ? world.spawnA(p.slot % 6) : world.spawnB(p.slot % 6);
      const rig = new RemoteTankRig(
        scene,
        world,
        {
          uid: p.uid,
          nickname: p.nickname,
          team: p.team,
          tankId: p.tankId,
          x: sp.x,
          z: sp.z,
          heading: sp.heading,
        },
        (t) => {
          ballistics.addTarget(t);
        },
        netIsHost,
        tank.team,
      );
      remoteRigs.set(p.uid, rig);
    }
    rebuildTankLists();
    syncMarkers();
    // Close game windows and forget an earlier fallback so the cursor can lock.
    if (gcon.open) gcon.close();
    setScoreboardOpen(false);
    hangarOpen = false;
    fallback = false;
    locked = document.pointerLockElement === renderer.domElement;
    lockTries = 0;
    startPlay(true);
  }

  function netStopMatch() {
    document.body.dataset.net = '0';
    const prevMode = netPrevOfflineMode || DEFAULT_MODE_ID;
    for (const rig of remoteRigs.values()) {
      ballistics.targets = ballistics.targets.filter((t) => t !== rig.tank);
      rig.dispose(scene);
    }
    remoteRigs.clear();
    netActive = false;
    netIsHost = false;
    netLocalUid = '';
    netLocalNickname = '';
    netTankIdOverride = null;
    netLocalSlot = 0;
    netPlayerOrder = [];
    netRespawnRequested = false;
    tank.team = 'A';
    if (state !== 'menu') toMenu();
    const resolved = resolveMapAndModeOnMapChange(currentMap, prevMode, DEFAULT_MODE_ID);
    applyModeSelection(resolved.modeId);
    tank.reset(world.spawnPlayer.x, world.spawnPlayer.z, world.spawnPlayer.heading || 0, getSelectedTankId());
    tank.name = getPlayerTankDisplayName();
    rebuildTankLists();
    ui.show(ui.currentScreen);
  }

  function netApplyRemoteState(s: TankNetState) {
    const rig = remoteRigs.get(s.uid);
    if (!rig) return;
    rig.lastPacketAt = performance.now();
    if (netIsHost) {
      // The client owns its pose only. HP, death and score stay with the host.
      if (s.respawn && !rig.tank.alive && canRespawnInMode(getModeDef(currentModeId))) {
        const slot = rig.tank.matchDeaths % 6;
        const sp = rig.tank.team === 'A' ? world.spawnA(slot) : world.spawnB(slot);
        const h = sp.heading || 0;
        rig.tank.reset(sp.x, sp.z, h, rig.tank.spec.id);
        rig.markRespawned(sp.x, sp.z, h);
        return;
      }
      if (rig.respawnOrigin && performance.now() < rig.pendingRespawnUntil) {
        if (Math.hypot(s.x - rig.respawnOrigin.x, s.z - rig.respawnOrigin.z) > 8) {
          rig.target = {
            ...s,
            x: rig.respawnOrigin.x,
            z: rig.respawnOrigin.z,
            heading: rig.tank.heading,
          };
          return;
        }
        rig.respawnOrigin = null;
        rig.pendingRespawnUntil = 0;
      }
      rig.target = s;
      return;
    }
    rig.target = s;
    if (!s.alive) {
      if (rig.tank.alive) {
        rig.tank.hp = 0;
        rig.tank.destroy(false);
      }
    } else {
      if (!rig.tank.alive) rig.tank.reset(s.x, s.z, s.heading, rig.tank.spec.id);
      rig.tank.hp = s.hp;
      if (typeof s.immobT === 'number') {
        rig.tank.immobT = s.immobT > 0 ? Math.max(rig.tank.immobT, s.immobT) : rig.tank.immobT <= 0.45 ? 0 : rig.tank.immobT;
      }
      if (typeof s.gunDownT === 'number') {
        rig.tank.gunDownT = s.gunDownT > 0 ? Math.max(rig.tank.gunDownT, s.gunDownT) : rig.tank.gunDownT <= 0.45 ? 0 : rig.tank.gunDownT;
      }
    }
    rig.tank.matchKills = s.kills;
    rig.tank.matchDeaths = s.deaths;
    rig.tank.matchAssists = s.assists;
  }

  function netApplyLocalState(s: TankNetState) {
    if (!netActive) return;
    if (s.alive && !tank.alive) {
      const sh = s.heading || 0;
      tank.reset(s.x, s.z, sh, netTankIdOverride || getSelectedTankId());
      playerDeadT = 0;
      netRespawnRequested = false;
      deadEl.style.display = 'none';
      aim.yaw = sh;
      aim.elev = 0;
      mgAim.yaw = sh;
      mgAim.elev = 0;
      cam.yaw = sh;
      hudCache.kills = String(s.kills);
    }
    if (!s.alive && tank.alive) {
      tank.hp = 0;
      tank.destroy(true);
    } else if (s.alive) {
      tank.hp = Math.max(1, s.hp);
      if (typeof s.immobT === 'number') {
        if (s.immobT > 0) {
          if (Math.abs(tank.immobT - s.immobT) > 0.45) tank.immobT = Math.max(tank.immobT, s.immobT);
        } else if (tank.immobT <= 0.45) {
          tank.immobT = 0;
        }
      }
      if (typeof s.gunDownT === 'number') {
        if (s.gunDownT > 0) {
          if (Math.abs(tank.gunDownT - s.gunDownT) > 0.45) tank.gunDownT = Math.max(tank.gunDownT, s.gunDownT);
        } else if (tank.gunDownT <= 0.45) {
          tank.gunDownT = 0;
        }
      }
    }
    kills = s.kills;
    tank.matchKills = s.kills;
    tank.matchDeaths = s.deaths;
    tank.matchAssists = s.assists;
    if (el.kills.textContent !== String(kills)) el.kills.textContent = String(kills);
    hudCache.kills = String(kills);
  }

  function netApplyBotState(
    index: number,
    s: { x: number; y: number; z: number; heading: number; turretYaw: number; gunElev: number; hp: number; alive: boolean },
  ) {
    const b = bots.find((x) => x.team === 'B' && x.index === index);
    if (!b) return;
    const t = b.tank;
    if (s.alive && !t.alive) t.reset(s.x, s.z, s.heading, t.spec.id);
    else if (!s.alive && t.alive) {
      t.hp = 0;
      t.destroy(false);
    }
    b.syncMarker(tank.team, flags.enemyHighlight);
    t.root.position.set(s.x, s.y, s.z);
    t.heading = s.heading;
    t.turretYaw = s.turretYaw;
    t.gunElev = s.gunElev;
    t.speed = 0;
    t.update(0, { throttle: 0, steer: 0, brake: true }, null);
    t.alignToGround();
    t.updateTurret(0, s.turretYaw, s.gunElev);
    if (s.alive) t.hp = s.hp;
    t.root.updateMatrixWorld(true);
  }

  function netSetScores(a: number, b: number) {
    teamAKills = a;
    teamBKills = b;
    updateModeScoreHud();
    if (scoreboardOpen) renderScoreboard();
  }

  function netEndMatch(winner: NetTeam) {
    if (!matchEnded) finishMatch(winner, 0);
  }

  function netTargetIds(targetTank: Tank | null): { targetUid: string | null; targetBotIndex: number | null } {
    if (!targetTank) return { targetUid: null, targetBotIndex: null };
    const uid = netUidOfTank(targetTank);
    if (uid) return { targetUid: uid, targetBotIndex: null };
    for (let i = 0; i < bots.length; i++) {
      if (bots[i].team === 'B' && bots[i].tank === targetTank) {
        return { targetUid: null, targetBotIndex: bots[i].index };
      }
    }
    return { targetUid: null, targetBotIndex: null };
  }

  function netTankByUidOrBot(targetUid?: string | null, targetBotIndex?: number | null): Tank | null {
    if (targetUid) {
      if (targetUid === netLocalUid) return tank;
      return remoteRigs.get(targetUid)?.tank ?? null;
    }
    if (typeof targetBotIndex === 'number') {
      return bots.find((b) => b.team === 'B' && b.index === targetBotIndex)?.tank ?? null;
    }
    return null;
  }

  function netFireRemoteShot(uid: string, shot: ShotNetData, isMg: boolean) {
    const rig = remoteRigs.get(uid);
    if (!rig || !rig.tank.alive) return;
    if (!isMg && rig.tank.gunDownT > 0.25) return;
    if (shot.kind === 'amp') {
      const ab2 = rig.tank.spec.secondaryAbility;
      if (!ab2 || ab2.type !== 'amp_homing' || !rig.tank.secondaryAbilityState) return;
      if (rig.tank.secondaryAbilityState.cooldownRemaining > NET_ABILITY_COOLDOWN_TOLERANCE_SEC) return;
      rig.tank.secondaryAbilityState.cooldownRemaining = ab2.cooldown ?? 15;
      rig.tank.recoil = 1;
      const target = netTankByUidOrBot(shot.targetUid, shot.targetBotIndex);
      ballistics.fireAmp({
        pos: new THREE.Vector3(shot.x, shot.y, shot.z),
        dir: new THREE.Vector3(shot.dx, shot.dy, shot.dz).normalize(),
        target,
        damage: ab2.damage ?? shot.gunDamage ?? 150,
        splashDamage: ab2.splashDamage ?? shot.splashDamage ?? 40,
        splashRadius: ab2.splashRadius ?? shot.splashRadius ?? 5,
        owner: rig.tank,
      });
      return;
    }
    if (shot.kind === 'kstam') {
      const ab = rig.tank.spec.ability;
      if (!ab || ab.type !== 'kstam_missile' || !rig.tank.abilityState) return;
      if (rig.tank.abilityState.cooldownRemaining > NET_ABILITY_COOLDOWN_TOLERANCE_SEC) return;
      rig.tank.abilityState.primed = false;
      rig.tank.abilityState.cooldownRemaining = ab.cooldown ?? 18;
      rig.tank.recoil = 1;
      const target = netTankByUidOrBot(shot.targetUid, shot.targetBotIndex);
      const targetPoint = target
        ? target.root.position
        : new THREE.Vector3(shot.targetX ?? shot.x, shot.targetY ?? shot.y, shot.targetZ ?? shot.z);
      ballistics.fireKstam({
        pos: new THREE.Vector3(shot.x, shot.y, shot.z),
        dir: new THREE.Vector3(shot.dx, shot.dy, shot.dz).normalize(),
        target,
        targetPoint,
        splashRadius: ab.splashRadius ?? shot.splashRadius ?? 10,
        damage: ab.damage ?? shot.gunDamage ?? 500,
        owner: rig.tank,
      });
      return;
    }
    if (shot.kind === 'katyusha') {
      const target = netTankByUidOrBot(shot.targetUid, shot.targetBotIndex);
      const targetPoint = target
        ? new THREE.Vector3(target.root.position.x, target.root.position.y + 1.15, target.root.position.z)
        : new THREE.Vector3(shot.targetX ?? shot.x, shot.targetY ?? shot.y, shot.targetZ ?? shot.z);
      rig.tank.recoil = 0.55;
      ballistics.fireKatyushaRocket({
        pos: new THREE.Vector3(shot.x, shot.y, shot.z),
        target,
        targetPoint,
        duration: shot.flightTime ?? 2.5,
        salvoId: shot.salvoId ?? 1,
        homing: Boolean(target && (shot.flightTime ?? 2.5) <= 2.05),
        owner: rig.tank,
      });
      return;
    }
    rig.tank.recoil = 1;
    ballistics.fire({ ...shotFromNetData(shot, isMg), owner: rig.tank });
  }

  function netShowShot(uid: string | null, shot: ShotNetData, isMg: boolean) {
    const owner = uid ? remoteRigs.get(uid)?.tank ?? null : null;
    if (shot.kind === 'amp') {
      const target = netTankByUidOrBot(shot.targetUid, shot.targetBotIndex);
      ballistics.fireAmp({
        pos: new THREE.Vector3(shot.x, shot.y, shot.z),
        dir: new THREE.Vector3(shot.dx, shot.dy, shot.dz).normalize(),
        target,
        damage: shot.gunDamage ?? 150,
        splashDamage: shot.splashDamage ?? 40,
        splashRadius: shot.splashRadius ?? 5,
        visualOnly: true,
        owner,
      });
      return;
    }
    if (shot.kind === 'kstam') {
      const target = netTankByUidOrBot(shot.targetUid, shot.targetBotIndex);
      const targetPoint = target
        ? target.root.position
        : new THREE.Vector3(shot.targetX ?? shot.x, shot.targetY ?? shot.y, shot.targetZ ?? shot.z);
      ballistics.fireKstam({
        pos: new THREE.Vector3(shot.x, shot.y, shot.z),
        dir: new THREE.Vector3(shot.dx, shot.dy, shot.dz).normalize(),
        target,
        targetPoint,
        splashRadius: shot.splashRadius ?? 10,
        damage: shot.gunDamage ?? 500,
        visualOnly: true,
        owner,
      });
      return;
    }
    if (shot.kind === 'katyusha') {
      const target = netTankByUidOrBot(shot.targetUid, shot.targetBotIndex);
      const targetPoint = target
        ? new THREE.Vector3(target.root.position.x, target.root.position.y + 1.15, target.root.position.z)
        : new THREE.Vector3(shot.targetX ?? shot.x, shot.targetY ?? shot.y, shot.targetZ ?? shot.z);
      ballistics.fireKatyushaRocket({
        pos: new THREE.Vector3(shot.x, shot.y, shot.z),
        target,
        targetPoint,
        duration: shot.flightTime ?? 2.5,
        salvoId: shot.salvoId ?? 1,
        homing: Boolean(target && (shot.flightTime ?? 2.5) <= 2.05),
        visualOnly: true,
        owner,
      });
      return;
    }
    ballistics.fire({ ...shotFromNetData(shot, isMg), owner, visualOnly: true });
  }

  function netShowAbility(uid: string, ability: NetAbilityType) {
    const rig = remoteRigs.get(uid);
    if (!rig || !rig.tank.alive) return;
    const res = applyRemoteAbilityActivation(rig.tank.abilityState, rig.tank.spec.ability, ability, netIsHost);
    if (!res.activated) return;
    if (res.spawnSmoke) {
      rig.tank.triggerGalixPodAnim();
      spawnGalixSmokeEffect(rig.tank);
      audio.play('galix', rig.tank.root.position, 0.9, false);
    } else if (res.type === 'katyusha_overdrive') {
      audio.play('katyushaBoost', rig.tank.root.position, 0.9, false);
    } else if (res.type === 'afghanit_shield') {
      audio.play('afghanit', rig.tank.root.position, 0.85, false);
    } else if (res.type === 'trophy_reflect') {
      audio.play('trophyReflect', rig.tank.root.position, 0.85, false);
    }
  }

  function netShowImpact(x: number, y: number, z: number) {
    ballistics.fx.emit({
      additive: true,
      x,
      y: y + 0.6,
      z,
      life: 0.5,
      s0: 3.2,
      s1: 12,
      r: 1,
      g: 0.7,
      b: 0.3,
      a: 0.9,
    });
    for (let i = 0; i < 7; i++) {
      const ang = Math.random() * Math.PI * 2;
      ballistics.fx.emit({
        x,
        y: y + 0.4,
        z,
        vx: Math.cos(ang) * (2 + Math.random() * 5),
        vy: 2 + Math.random() * 5,
        vz: Math.sin(ang) * (2 + Math.random() * 5),
        life: 0.7 + Math.random() * 0.5,
        s0: 1.6,
        s1: 0.3,
        r: 0.9,
        g: 0.55,
        b: 0.25,
        a: 0.85,
        grav: -12,
      });
    }
  }

  function netRemovePlayer(uid: string) {
    const rig = remoteRigs.get(uid);
    if (!rig) return;
    ballistics.targets = ballistics.targets.filter((t) => t !== rig.tank);
    rig.dispose(scene);
    remoteRigs.delete(uid);
    rebuildTankLists();
  }

  function netSetConnectionLabel(text: string) {
    const node = document.getElementById('netStatusLabel');
    if (node) node.textContent = text;
  }

  function netGetLocalState(): TankNetState {
    return readTankNetState(tank, netLocalUid);
  }

  /** Host only: a remote player's pose merged with host-owned HP and score. */
  function netGetPlayerState(uid: string): TankNetState | null {
    const rig = remoteRigs.get(uid);
    if (!rig) return null;
    const useAuthoritativePose = !rig.target || (rig.respawnOrigin !== null && performance.now() < rig.pendingRespawnUntil);
    const base = useAuthoritativePose ? readTankNetState(rig.tank, uid) : rig.target!;
    return {
      ...base,
      respawn: false,
      hp: Math.max(0, rig.tank.hp),
      maxHp: rig.tank.maxHp,
      alive: rig.tank.alive,
      kills: rig.tank.matchKills,
      deaths: rig.tank.matchDeaths,
      assists: rig.tank.matchAssists,
      immobT: rig.tank.alive && rig.tank.immobT > 0 ? Number(rig.tank.immobT.toFixed(2)) : 0,
      gunDownT: rig.tank.alive && rig.tank.gunDownT > 0 ? Number(rig.tank.gunDownT.toFixed(2)) : 0,
    };
  }

  function netUidOfTank(t: Tank | null): string | null {
    if (!t) return null;
    if (t === tank) return netLocalUid;
    for (const [uid, rig] of remoteRigs) {
      if (rig.tank === t) return uid;
    }
    return null;
  }

  function netGetBotStates() {
    const out: Array<{
      index: number;
      x: number;
      y: number;
      z: number;
      heading: number;
      turretYaw: number;
      gunElev: number;
      hp: number;
      alive: boolean;
    }> = [];
    for (const b of bots) {
      if (b.team !== 'B') continue;
      out.push({
        index: b.index,
        x: b.tank.root.position.x,
        y: b.tank.root.position.y,
        z: b.tank.root.position.z,
        heading: b.tank.heading,
        turretYaw: b.tank.turretYaw,
        gunElev: b.tank.gunElev,
        hp: Math.max(0, b.tank.hp),
        alive: b.tank.alive,
      });
    }
    return out;
  }

  function netGetScores(): [number, number] {
    return [teamAKills, teamBKills];
  }

  function netShowHit(asVictim: boolean, result: string, damage: number, destroyed = false) {
    if (result === 'aps') {
      if (asVictim) {
        showMsg(t('msgTrophyIntercept'), '#78f0ff');
        shake = Math.max(shake, 0.14);
      } else {
        showMsg(t('msgTrophyEnemyBlocked'), '#ffd27a');
      }
      return;
    }
    if (result === 'afghanit') {
      if (asVictim) {
        showMsg(t('msgAfghanitIntercept'), '#42f0ff');
        shake = Math.max(shake, 0.14);
      } else {
        showMsg(t('msgAfghanitEnemyBlocked'), '#ffd27a');
      }
      return;
    }
    if (result === 'trophy_reflect') {
      if (asVictim) {
        showMsg(t('msgTrophyReflectBlocked'), '#ffcb45');
        shake = Math.max(shake, 0.14);
      } else {
        showMsg(t('msgTrophyReflectedBack'), '#ff6a4a');
      }
      return;
    }
    if (asVictim) {
      shake = Math.max(shake, result === 'fuel' ? 1.1 : 0.5);
      if (!destroyed) {
        if (result === 'track') {
          tank.immobilize(10);
          audio.play('track', tank.root.position);
        } else if (result === 'barrel') {
          tank.disableGun(10);
          audio.play('barrel', tank.root.position);
        }
        const victimCue = resolveVoiceCueForHit({
          isPlayerOwner: false,
          isPlayerTarget: true,
          isMg: false,
          result,
          destroyed: false,
          isBenchmark: false,
        });
        if (victimCue) audio.playVoice(victimCue);
      }
      showMsg(t('msgYouWereHit', { res: getCombatResultText(result) }), '#ff9a7a');
      return;
    }
    const cue = resolveVoiceCueForHit({
      isPlayerOwner: true,
      isPlayerTarget: false,
      isMg: false,
      result: destroyed && result !== 'fuel' ? 'pen' : result,
      destroyed,
      isBenchmark: false,
    });
    if (cue) audio.playVoice(cue);
    if (destroyed) {
      // Same message and voice line the killer gets offline.
      showMsg(t(result === 'fuel' ? 'msgFuelDestroyed' : 'msgTargetDestroyed'), '#ff6a4a');
    } else if (result === 'fuel') {
      showMsg(t('msgFuelDestroyed'), '#ff4c2a');
    } else if (damage >= 450) {
      showMsg(t('msgDm63Hit', { dmg: Math.round(damage) }), '#78f0ff');
    } else {
      showMsg(getCombatResultText(result), RESULT_COL[result] || '#ffd27a');
    }
  }

  function netGetAirRaidSnapshot(): AirRaidNetSnapshot | null {
    if (!netActive || !isLondonWorld(world)) return null;
    return {
      started: airRaidState.started,
      retreating: bombersRetreating,
      survivalRemainingSec: isLondonCoopOnline() ? survivalRemaining : undefined,
      planes: airRaidState.aircraft.map((p) => ({
        id: p.id,
        role: p.role,
        variant: p.variant,
        state: p.state,
        x: p.x,
        y: p.y,
        z: p.z,
        heading: p.heading,
        pitch: p.pitch,
        roll: p.roll,
        altitude: p.altitude,
        crashVx: p.crashVx,
        crashVy: p.crashVy,
        crashVz: p.crashVz,
        crashTargetX: p.crashTargetX,
        crashTargetGroundY: p.crashTargetGroundY,
        crashTargetZ: p.crashTargetZ,
        aaUnderFire: p.aaUnderFire,
      })),
      bombs: bombStrikes.map((b) => ({
        id: b.id,
        kind: b.kind,
        x: b.x,
        groundY: b.groundY,
        z: b.z,
        radius: b.radius,
        fuseTotal: b.fuseTotal,
        fuseRemaining: b.fuseRemaining,
        startHeight: b.startHeight,
      })),
    };
  }

  function netApplyAirRaidSnapshot(snap: AirRaidNetSnapshot) {
    if (!netActive || netIsHost || !isLondonWorld(world)) return;
    airRaidState.started = snap.started;
    bombersRetreating = snap.retreating;
    if (typeof snap.survivalRemainingSec === 'number') {
      survivalRemaining = Math.max(0, snap.survivalRemainingSec);
      survivalElapsed = Math.max(0, AIR_RAID_CONFIG.phaseDurationSec - survivalRemaining);
    }
    airRaidState.aircraft = snap.planes.map((p): RaidAircraft => ({
      id: p.id,
      role: p.role,
      variant: p.variant,
      state: p.state,
      x: p.x,
      y: p.y,
      z: p.z,
      heading: p.heading,
      pitch: p.pitch,
      roll: p.roll,
      speed:
        p.role === 'exact'
          ? AIR_RAID_CONFIG.exactAircraftSpeedMps
          : p.role === 'predictive'
            ? AIR_RAID_CONFIG.predictiveAircraftSpeedMps
            : AIR_RAID_CONFIG.areaAircraftSpeedMps,
      altitude: p.altitude,
      targetX: p.x,
      targetZ: p.z,
      targetLocked: false,
      predictiveJitterX: 0,
      predictiveJitterZ: 0,
      bombReleasedOnPass: false,
      egressRemainM: 0,
      rearmTimerSec: 0,
      aaUnderFire: p.aaUnderFire,
      crashVx: p.crashVx,
      crashVy: p.crashVy,
      crashVz: p.crashVz,
      crashTargetX: p.crashTargetX,
      crashTargetGroundY: p.crashTargetGroundY,
      crashTargetZ: p.crashTargetZ,
      crashRollRate: (p.id % 2 === 0 ? 1 : -1) * 1.25,
    }));

    const prevWhistles = new Set<number>();
    for (let i = 0; i < bombStrikes.length; i++) {
      if (bombStrikes[i].whistlePlayed) prevWhistles.add(bombStrikes[i].id);
    }
    bombStrikes.length = 0;
    for (let i = 0; i < snap.bombs.length; i++) {
      const b = snap.bombs[i];
      bombStrikes.push({
        id: b.id,
        kind: b.kind,
        x: b.x,
        groundY: b.groundY,
        z: b.z,
        radius: b.radius,
        damage: AIR_RAID_CONFIG.normalBombDamage,
        fuseTotal: b.fuseTotal,
        fuseRemaining: b.fuseRemaining,
        startHeight: b.startHeight,
        whistlePlayed: prevWhistles.has(b.id),
      });
    }
  }

  function netShowRaidEvent(ev: RaidNetEvent) {
    if (!netActive || netIsHost) return;
    if (ev.kind === 'start') {
      audio.play('bomberFlyover', null, 0.65, true);
      return;
    }
    if (ev.kind === 'aa-down') {
      audio.play('airBomb', new THREE.Vector3(ev.x, ev.y, ev.z), 0.55);
      showMsg(
        ev.role === 'area'
          ? t('msgAaShotDownArea', { left: ev.left })
          : t('msgAaShotDownPrimary', { left: ev.left }),
        '#ffd27a',
      );
      return;
    }
    if (ev.kind === 'explode') {
      emitAirBombExplosion(ev.x, ev.groundY, ev.z, ev.radius);
      audio.play('airBomb', new THREE.Vector3(ev.x, ev.groundY + 1, ev.z), ev.crash ? 1.0 : 0.95);
      const maxRange = ev.crash ? 130 : 90;
      const distToPlayer = Math.hypot(ev.x - tank.root.position.x, ev.z - tank.root.position.z);
      if (distToPlayer < maxRange) {
        shake = Math.max(shake, clamp(1 - distToPlayer / maxRange, ev.crash ? 0.25 : 0.15, ev.crash ? 1.15 : 0.85));
      }
      if (ev.killedUids.includes(netLocalUid)) {
        shake = Math.max(shake, ev.crash ? 1.5 : 1.35);
        showMsg(t(ev.crash ? 'msgBomberCrashHit' : 'msgBombardmentHit'), '#ff4c2a');
      } else if (ev.hitUids.includes(netLocalUid)) {
        shake = Math.max(shake, ev.crash ? 1.05 : 0.85);
        showMsg(t(ev.crash ? 'msgBomberCrashHit' : 'msgBombardmentHit'), '#ff6a4a');
        audio.playVoice('weWereHit');
      }
    }
  }

  function scheduleNext() {
    if (disposed) return;
    if (isSoftwareGl) afterDraw(stepFrame);
    else frameId = requestAnimationFrame(stepFrame);
  }

  scheduleNext();

  (window as unknown as Record<string, unknown>).IRONSKY = {
    bots,
    THREE,
    scene,
    menuScene: menuShowcase.scene,
    menuTank,
    menuOrbit,
    menuShowcase,
    camera,
    renderer,
    get world() {
      return world;
    },
    get boss() {
      return boss;
    },
    tank,
    ballistics,
    aim,
    game,
    settings,
    visibility: vis,
    get mapId() {
      return currentMap;
    },
    get modeId() {
      return currentModeId;
    },
    get state() {
      return state;
    },
    get cutscenePhase() {
      return cutsceneActive ? stepCutscene(cutsceneElapsed).phase : 'combat';
    },
    get cutsceneElapsed() {
      return cutsceneElapsed;
    },
    get activeBombs() {
      return bombStrikes;
    },
    get airRaid() {
      return airRaidState;
    },
    get survivalRemaining() {
      return survivalRemaining;
    },
    net: {
      startMatch: netStartMatch,
      stopMatch: netStopMatch,
      applyRemoteState: netApplyRemoteState,
      applyLocalState: netApplyLocalState,
      applyBotState: netApplyBotState,
      setTeamScores: netSetScores,
      endMatch: netEndMatch,
      fireRemoteShot: netFireRemoteShot,
      showShot: netShowShot,
      showAbility: netShowAbility,
      showImpact: netShowImpact,
      removePlayer: netRemovePlayer,
      setConnectionLabel: netSetConnectionLabel,
      getLocalState: netGetLocalState,
      getPlayerState: netGetPlayerState,
      getBotStates: netGetBotStates,
      getScores: netGetScores,
      getAirRaidSnapshot: netGetAirRaidSnapshot,
      applyAirRaidSnapshot: netApplyAirRaidSnapshot,
      showRaidEvent: netShowRaidEvent,
      showHit: netShowHit,
      showAssist: announceAssist,
      // Typing in chat behaves like the console: free the cursor without pausing.
      setChatOpen: (open: boolean) => game.onConsole(open),
      isActive: () => netActive,
      isHost: () => netIsHost,
    },
  };

  return () => {
    disposed = true;
    clock.dispose();
    cancelAnimationFrame(frameId);
    clearTimeout(frameId);
    clearTimeout(lockTimer);
    unsubSettings();
    unsubAccount();
    removeEventListener('pointerdown', unlockMenuMusic);
    removeEventListener('pointerdown', unlockAudioCapture, { capture: true });
    removeEventListener('keydown', unlockAudioCapture, { capture: true });
    document.removeEventListener('pointerlockchange', onPointerLockChange);
    document.removeEventListener('pointerlockerror', onPointerLockError);
    removeEventListener('keydown', onKeyDown);
    removeEventListener('keyup', onKeyUp);
    removeEventListener('blur', onBlur);
    removeEventListener('mousemove', onMouseMove);
    removeEventListener('mousedown', onMouseDown);
    removeEventListener('mouseup', onMouseUp);
    removeEventListener('pointerdown', onMenuPointerDown);
    removeEventListener('pointermove', onMenuPointerMove);
    removeEventListener('pointerup', onMenuPointerUp);
    removeEventListener('pointercancel', onMenuPointerUp);
    removeEventListener('contextmenu', onContextMenu);
    removeEventListener('wheel', onWheel);
    removeEventListener('resize', onResize);
    $('bSbClose').removeEventListener('click', onSbClose);
    $('bSpecPrev').removeEventListener('click', onSpecPrev);
    $('bSpecNext').removeEventListener('click', onSpecNext);
    $('bBenchStop').removeEventListener('click', onBenchStopClick);
    $('bTutCollapse')?.removeEventListener('click', onTutCollapse);
    $('bTutExit')?.removeEventListener('click', onTutExit);
    $('bTutHint')?.removeEventListener('click', onTutHint);
    $('bTutSkipStep')?.removeEventListener('click', onTutSkipStep);
    $('tutDesc')?.removeEventListener('click', onTutDescClick);
    clearTutorialSpotlight();
    renderer.domElement.removeEventListener('webglcontextlost', onWebglContextLost);
    renderer.domElement.removeEventListener('webglcontextrestored', onWebglContextRestored);
    document.body.classList.remove('benchmark-active', 'tutorial-active', 'tut-collapsed');
    touchCtl?.dispose();
    clearThermalVisuals();
    audio.engineSilence();
    audio.music('off');
    clearGalixGrenades();
    pendingArtilleryBursts.length = 0;
    pendingKatyushaSalvo = null;
    scene.remove(artyAimGroup);
    artySpreadGeo.dispose();
    artySpreadMat.dispose();
    artySplashGeo.dispose();
    artySplashMat.dispose();
    artyCenterGeo.dispose();
    galixCanisterGeo.dispose();
    galixCanisterMat.dispose();
    if (boss) boss.dispose();
    hangarShowcase.dispose();
    menuShowcase.dispose();
    world.dispose();
    composer?.dispose();
    renderer.dispose();
  };
}
