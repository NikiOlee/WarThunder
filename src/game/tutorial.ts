import type { RangeTargetSpot } from './firingRange';
import { getTankSpec, DEFAULT_TANK_ID } from './tanks';
import type { ControlMode, GameSettings, KeyAction, SupportedLanguage, TutorialDepth } from './settings';
import { keyName } from './settings';
import { t } from './i18n';

export type TutorialHudTarget =
  | 'crosshair'
  | 'gunMark'
  | 'mgMark'
  | 'hp'
  | 'status'
  | 'hitcam'
  | 'weakspotHud'
  | 'minimap'
  | 'rangeBox'
  | 'mgHud'
  | 'abilityBadge'
  | 'ability2Badge'
  | 'apsBadge'
  | 'reloadRing'
  | 'joy'
  | 'fire'
  | 'sniper'
  | 'binoc'
  | 'zoom'
  | 'mg'
  | 'mgReload'
  | 'ability'
  | 'kstam'
  | null;

export interface TutorialStepDef {
  id: string;
  titleKey: string;
  descPcKey: string;
  descTouchKey: string;
  hintPcKey: string;
  hintTouchKey: string;
  hudTargetPc: TutorialHudTarget;
  hudTargetTouch: TutorialHudTarget;
  extraTargetsPc?: readonly TutorialHudTarget[];
  extraTargetsTouch?: readonly TutorialHudTarget[];
  goalTarget: number;
  vehicleId?: string;
  subStageVehicleId?: string;
  requiresStandardTank?: boolean;
  requiresMg?: boolean;
  requiresAbility?: boolean;
  recommendedTargetId?: RangeTargetSpot['id'];
  duelMode?: 'none' | 'passive' | 'active';
  apsDemoShooter?: boolean;
  smokeScreenTarget?: boolean;
}

export type TutorialEvent =
  | {
      type: 'move';
      distance: number;
      hullTurnRad: number;
      turretTurnRad: number;
      pitchRad?: number;
      altitudeDelta?: number;
      bearingDiffDeg?: number;
    }
  | { type: 'mode'; mode: 'third' | 'sniper' | 'binoc' }
  | { type: 'zoom'; zoomIdx: number }
  | { type: 'comp_toggle'; enabled: boolean }
  | { type: 'mg_fire'; count?: number }
  | { type: 'mg_reload' }
  | { type: 'ability_use'; abilityType: string }
  | { type: 'shot_fired'; tankId: string; isSalvo?: boolean }
  | {
      type: 'hit';
      targetId?: string;
      result: string;
      isMg: boolean;
      distance?: number;
      hpDamage?: number;
    }
  | { type: 'aps_intercept' }
  | { type: 'bot_killed'; targetId?: string };

export interface TutorialStepFlags {
  movedDist: number;
  hullTurnedRad: number;
  turretTurnedRad: number;
  didDrive: boolean;
  didHullTurn: boolean;
  didTurretAim: boolean;
  enteredSniper: boolean;
  enteredBinoc: boolean;
  didZoom: boolean;
  enabledComp: boolean;
  didSlopeClimb: boolean;
  didHullAngle: boolean;
  didAngledShot: boolean;
  mgShots: number;
  didMgReload: boolean;
  usedAbility: boolean;
  usedGalix: boolean;
  usedThermal: boolean;
  launchedSalvo: boolean;
  usedKstam: boolean;
  gotRicochet: boolean;
  gotPen: boolean;
  moduleHits: number;
  hitMain: boolean;
  apsIntercepted: boolean;
  botKilled: boolean;
}

export interface TutorialSession {
  depth: TutorialDepth;
  originTankId: string;
  steps: TutorialStepDef[];
  stepIndex: number;
  progress: number;
  goalTarget: number;
  stepCompletedHold: number;
  finished: boolean;
  flags: TutorialStepFlags;
}

function emptyFlags(): TutorialStepFlags {
  return {
    movedDist: 0,
    hullTurnedRad: 0,
    turretTurnedRad: 0,
    didDrive: false,
    didHullTurn: false,
    didTurretAim: false,
    enteredSniper: false,
    enteredBinoc: false,
    didZoom: false,
    enabledComp: false,
    didSlopeClimb: false,
    didHullAngle: false,
    didAngledShot: false,
    mgShots: 0,
    didMgReload: false,
    usedAbility: false,
    usedGalix: false,
    usedThermal: false,
    launchedSalvo: false,
    usedKstam: false,
    gotRicochet: false,
    gotPen: false,
    moduleHits: 0,
    hitMain: false,
    apsIntercepted: false,
    botKilled: false,
  };
}

export const TUTORIAL_STEPS: readonly TutorialStepDef[] = [
  {
    id: 'cmd_circles_aim',
    titleKey: 'tutStepCmdCirclesTitle',
    descPcKey: 'tutStepCmdCirclesDescPc',
    descTouchKey: 'tutStepCmdCirclesDescTouch',
    hintPcKey: 'tutStepCmdCirclesHintPc',
    hintTouchKey: 'tutStepCmdCirclesHintTouch',
    hudTargetPc: 'gunMark',
    extraTargetsPc: ['crosshair', 'mgMark'],
    hudTargetTouch: 'joy',
    extraTargetsTouch: ['gunMark', 'crosshair'],
    goalTarget: 2,
    requiresStandardTank: true,
    recommendedTargetId: 'close_light',
  },
  {
    id: 'cmd_hud_maneuver',
    titleKey: 'tutStepCmdHudTitle',
    descPcKey: 'tutStepCmdHudDescPc',
    descTouchKey: 'tutStepCmdHudDescTouch',
    hintPcKey: 'tutStepCmdHudHintPc',
    hintTouchKey: 'tutStepCmdHudHintTouch',
    hudTargetPc: 'reloadRing',
    extraTargetsPc: ['minimap', 'hp', 'status'],
    hudTargetTouch: 'minimap',
    extraTargetsTouch: ['reloadRing', 'hp', 'joy'],
    goalTarget: 2,
    requiresStandardTank: true,
  },
  {
    id: 'cmd_sniper_zoom',
    titleKey: 'tutStepCmdSniperTitle',
    descPcKey: 'tutStepCmdSniperDescPc',
    descTouchKey: 'tutStepCmdSniperDescTouch',
    hintPcKey: 'tutStepCmdSniperHintPc',
    hintTouchKey: 'tutStepCmdSniperHintTouch',
    hudTargetPc: 'reloadRing',
    extraTargetsPc: ['crosshair'],
    hudTargetTouch: 'sniper',
    extraTargetsTouch: ['zoom', 'fire'],
    goalTarget: 3,
    requiresStandardTank: true,
    recommendedTargetId: 'close_light',
  },
  {
    id: 'cmd_recon_comp',
    titleKey: 'tutStepCmdCompTitle',
    descPcKey: 'tutStepCmdCompDescPc',
    descTouchKey: 'tutStepCmdCompDescTouch',
    hintPcKey: 'tutStepCmdCompHintPc',
    hintTouchKey: 'tutStepCmdCompHintTouch',
    hudTargetPc: 'rangeBox',
    extraTargetsPc: ['crosshair'],
    hudTargetTouch: 'binoc',
    extraTargetsTouch: ['rangeBox', 'fire'],
    goalTarget: 3,
    requiresStandardTank: true,
    recommendedTargetId: 'medium_static',
  },
  {
    id: 'cmd_armor_ricochet',
    titleKey: 'tutStepCmdArmorTitle',
    descPcKey: 'tutStepCmdArmorDescPc',
    descTouchKey: 'tutStepCmdArmorDescTouch',
    hintPcKey: 'tutStepCmdArmorHintPc',
    hintTouchKey: 'tutStepCmdArmorHintTouch',
    hudTargetPc: 'weakspotHud',
    extraTargetsPc: ['hitcam', 'reloadRing'],
    hudTargetTouch: 'fire',
    extraTargetsTouch: ['weakspotHud', 'hitcam'],
    goalTarget: 2,
    requiresStandardTank: true,
    recommendedTargetId: 'angled_armor',
  },
  {
    id: 'cmd_modules',
    titleKey: 'tutStepCmdModulesTitle',
    descPcKey: 'tutStepCmdModulesDescPc',
    descTouchKey: 'tutStepCmdModulesDescTouch',
    hintPcKey: 'tutStepCmdModulesHintPc',
    hintTouchKey: 'tutStepCmdModulesHintTouch',
    hudTargetPc: 'hitcam',
    extraTargetsPc: ['minimap'],
    hudTargetTouch: 'fire',
    extraTargetsTouch: ['hitcam'],
    goalTarget: 2,
    requiresStandardTank: true,
    recommendedTargetId: 'module_tank',
  },
  {
    id: 'cmd_mg_reload',
    titleKey: 'tutStepCmdMgTitle',
    descPcKey: 'tutStepCmdMgDescPc',
    descTouchKey: 'tutStepCmdMgDescTouch',
    hintPcKey: 'tutStepCmdMgHintPc',
    hintTouchKey: 'tutStepCmdMgHintTouch',
    hudTargetPc: 'mgHud',
    extraTargetsPc: ['mgMark'],
    hudTargetTouch: 'mg',
    extraTargetsTouch: ['mgReload'],
    goalTarget: 2,
    requiresMg: true,
    recommendedTargetId: 'close_light',
  },
  {
    id: 'cmd_moving_lead',
    titleKey: 'tutStepCmdMovingTitle',
    descPcKey: 'tutStepCmdMovingDescPc',
    descTouchKey: 'tutStepCmdMovingDescTouch',
    hintPcKey: 'tutStepCmdMovingHintPc',
    hintTouchKey: 'tutStepCmdMovingHintTouch',
    hudTargetPc: 'rangeBox',
    extraTargetsPc: ['gunMark'],
    hudTargetTouch: 'zoom',
    extraTargetsTouch: ['rangeBox', 'fire'],
    goalTarget: 1,
    requiresStandardTank: true,
    recommendedTargetId: 'moving_far',
  },
  {
    id: 'det_artillery_sight',
    titleKey: 'tutStepDetArtyTitle',
    descPcKey: 'tutStepDetArtyDescPc',
    descTouchKey: 'tutStepDetArtyDescTouch',
    hintPcKey: 'tutStepDetArtyHintPc',
    hintTouchKey: 'tutStepDetArtyHintTouch',
    hudTargetPc: 'reloadRing',
    hudTargetTouch: 'sniper',
    extraTargetsTouch: ['fire'],
    goalTarget: 2,
    vehicleId: 'koalitsiya_sv',
    recommendedTargetId: 'artillery_covered',
  },
  {
    id: 'det_katyusha_salvo',
    titleKey: 'tutStepDetKatyushaTitle',
    descPcKey: 'tutStepDetKatyushaDescPc',
    descTouchKey: 'tutStepDetKatyushaDescTouch',
    hintPcKey: 'tutStepDetKatyushaHintPc',
    hintTouchKey: 'tutStepDetKatyushaHintTouch',
    hudTargetPc: 'ability2Badge',
    extraTargetsPc: ['reloadRing'],
    hudTargetTouch: 'sniper',
    extraTargetsTouch: ['fire'],
    goalTarget: 2,
    vehicleId: 'katyusha',
    recommendedTargetId: 'salvo_left',
  },
  {
    id: 'det_homing_kstam',
    titleKey: 'tutStepDetKstamTitle',
    descPcKey: 'tutStepDetKstamDescPc',
    descTouchKey: 'tutStepDetKstamDescTouch',
    hintPcKey: 'tutStepDetKstamHintPc',
    hintTouchKey: 'tutStepDetKstamHintTouch',
    hudTargetPc: 'abilityBadge',
    hudTargetTouch: 'kstam',
    extraTargetsTouch: ['ability'],
    goalTarget: 2,
    vehicleId: 'k2',
    recommendedTargetId: 'heavy_mbt',
  },
  {
    id: 'det_aps_trophy',
    titleKey: 'tutStepDetApsTitle',
    descPcKey: 'tutStepDetApsDescPc',
    descTouchKey: 'tutStepDetApsDescTouch',
    hintPcKey: 'tutStepDetApsHintPc',
    hintTouchKey: 'tutStepDetApsHintTouch',
    hudTargetPc: 'apsBadge',
    hudTargetTouch: 'ability',
    goalTarget: 2,
    vehicleId: 'm1a2sepv3',
    apsDemoShooter: true,
    recommendedTargetId: 'aps_shooter',
  },
  {
    id: 'det_smoke_flir',
    titleKey: 'tutStepDetSmokeTitle',
    descPcKey: 'tutStepDetSmokeDescPc',
    descTouchKey: 'tutStepDetSmokeDescTouch',
    hintPcKey: 'tutStepDetSmokeHintPc',
    hintTouchKey: 'tutStepDetSmokeHintTouch',
    hudTargetPc: 'abilityBadge',
    hudTargetTouch: 'ability',
    extraTargetsTouch: ['fire'],
    goalTarget: 3,
    vehicleId: 'leclerc',
    subStageVehicleId: 'm1a2sep',
    smokeScreenTarget: true,
    recommendedTargetId: 'medium_static',
  },
  {
    id: 'det_final_exam',
    titleKey: 'tutStepDetExamTitle',
    descPcKey: 'tutStepDetExamDescPc',
    descTouchKey: 'tutStepDetExamDescTouch',
    hintPcKey: 'tutStepDetExamHintPc',
    hintTouchKey: 'tutStepDetExamHintTouch',
    hudTargetPc: 'minimap',
    extraTargetsPc: ['hp'],
    hudTargetTouch: 'fire',
    extraTargetsTouch: ['minimap'],
    goalTarget: 1,
    duelMode: 'active',
    recommendedTargetId: 'duel_bot',
  },
];

export function getTutorialSteps(_depth?: TutorialDepth): readonly TutorialStepDef[] {
  return TUTORIAL_STEPS;
}

export function resolveStepVehicle(
  step: TutorialStepDef,
  originTankId: string,
  flags?: TutorialStepFlags,
): string {
  if (step.subStageVehicleId && flags?.usedGalix) {
    return step.subStageVehicleId;
  }
  if (step.vehicleId) return step.vehicleId;

  const originSpec = getTankSpec(originTankId || DEFAULT_TANK_ID);
  if (step.requiresAbility && !originSpec.ability) {
    return 'leclerc';
  }
  if (step.requiresMg && originSpec.noMg) {
    return DEFAULT_TANK_ID;
  }
  if (step.requiresStandardTank && (originSpec.artillerySight || originSpec.noMg)) {
    return DEFAULT_TANK_ID;
  }
  return originSpec.id;
}

export function createTutorialSession(originTankId: string): TutorialSession;
export function createTutorialSession(depth: TutorialDepth, originTankId: string): TutorialSession;
export function createTutorialSession(depthOrOrigin: TutorialDepth | string, maybeOriginTankId?: string): TutorialSession {
  const originTankId = maybeOriginTankId ?? depthOrOrigin ?? DEFAULT_TANK_ID;
  const steps = [...TUTORIAL_STEPS];
  const first = steps[0];
  return {
    depth: 'standard',
    originTankId: getTankSpec(originTankId || DEFAULT_TANK_ID).id,
    steps,
    stepIndex: 0,
    progress: 0,
    goalTarget: first ? first.goalTarget : 1,
    stepCompletedHold: 0,
    finished: false,
    flags: emptyFlags(),
  };
}

export function getCurrentTutorialStep(session: TutorialSession | null | undefined): TutorialStepDef | null {
  if (!session || session.finished || session.stepIndex < 0 || session.stepIndex >= session.steps.length) {
    return null;
  }
  return session.steps[session.stepIndex];
}

export function skipTutorialStep(session: TutorialSession): boolean {
  if (session.finished) return false;
  if (session.stepIndex + 1 >= session.steps.length) {
    session.progress = session.goalTarget;
    session.stepCompletedHold = 0;
    session.finished = true;
    return true;
  }
  session.stepIndex += 1;
  const next = session.steps[session.stepIndex];
  session.progress = 0;
  session.goalTarget = next.goalTarget;
  session.stepCompletedHold = 0;
  session.flags = emptyFlags();
  return false;
}

export function advanceTutorialTick(session: TutorialSession, dt: number): { advanced: boolean; completedCourse: boolean } {
  if (session.finished) return { advanced: false, completedCourse: false };
  const step = getCurrentTutorialStep(session);
  if (!step) return { advanced: false, completedCourse: false };
  if (session.progress < session.goalTarget) {
    return { advanced: false, completedCourse: false };
  }
  session.stepCompletedHold += dt;
  if (session.stepCompletedHold < 0.78) {
    return { advanced: false, completedCourse: false };
  }
  const finishedNow = skipTutorialStep(session);
  return { advanced: true, completedCourse: finishedNow };
}

function isArmorPenResult(res: string): boolean {
  return res === 'pen' || res === 'crit' || res === 'fuel';
}

function isModuleResult(res: string): boolean {
  return res === 'track' || res === 'barrel' || res === 'fuel' || res === 'crit';
}

function isEffectiveHit(res: string): boolean {
  return res !== 'ricochet' && res !== 'nopen';
}

export function applyTutorialEvent(session: TutorialSession, ev: TutorialEvent): boolean {
  const step = getCurrentTutorialStep(session);
  if (!step || session.finished) return false;
  const f = session.flags;
  const prev = session.progress;

  switch (step.id) {
    case 'cmd_circles_aim': {
      if (ev.type === 'move') {
        f.movedDist += Math.max(0, ev.distance);
        f.turretTurnedRad += Math.abs(ev.turretTurnRad);
        if (f.movedDist >= 10) f.didDrive = true;
        if (f.turretTurnedRad >= 0.45) f.didTurretAim = true;
      }
      session.progress = (f.didDrive ? 1 : 0) + (f.didTurretAim ? 1 : 0);
      break;
    }

    case 'cmd_hud_maneuver': {
      if (ev.type === 'move') {
        f.movedDist += Math.max(0, ev.distance);
        f.hullTurnedRad += Math.abs(ev.hullTurnRad);
        if (f.movedDist >= 10) f.didDrive = true;
        if (f.hullTurnedRad >= 0.55) f.didHullTurn = true;
      }
      session.progress = (f.didDrive ? 1 : 0) + (f.didHullTurn ? 1 : 0);
      break;
    }

    case 'cmd_sniper_zoom': {
      if (ev.type === 'mode' && ev.mode === 'sniper') f.enteredSniper = true;
      if (ev.type === 'zoom') f.didZoom = true;
      if (ev.type === 'hit' && !ev.isMg && isEffectiveHit(ev.result)) {
        f.hitMain = true;
      }
      session.progress = (f.enteredSniper ? 1 : 0) + (f.didZoom ? 1 : 0) + (f.hitMain ? 1 : 0);
      break;
    }

    case 'cmd_recon_comp': {
      if (ev.type === 'mode' && ev.mode === 'binoc') f.enteredBinoc = true;
      if (ev.type === 'comp_toggle' && ev.enabled) f.enabledComp = true;
      if (
        ev.type === 'hit' &&
        !ev.isMg &&
        isEffectiveHit(ev.result) &&
        ((ev.distance ?? 0) >= 140 || ev.targetId === 'medium_static' || ev.targetId === 'heavy_mbt')
      ) {
        f.hitMain = true;
      }
      session.progress = (f.enteredBinoc ? 1 : 0) + (f.enabledComp ? 1 : 0) + (f.hitMain ? 1 : 0);
      break;
    }

    case 'cmd_armor_ricochet': {
      if (ev.type === 'hit' && !ev.isMg) {
        if (ev.result === 'ricochet' || ev.result === 'nopen') {
          f.gotRicochet = true;
        } else if (f.gotRicochet && isArmorPenResult(ev.result)) {
          f.gotPen = true;
        }
      }
      session.progress = (f.gotRicochet ? 1 : 0) + (f.gotPen ? 1 : 0);
      break;
    }

    case 'cmd_modules': {
      if (ev.type === 'hit' && !ev.isMg && isModuleResult(ev.result)) {
        f.moduleHits = Math.min(2, f.moduleHits + 1);
      }
      session.progress = f.moduleHits;
      break;
    }

    case 'cmd_mg_reload': {
      if (ev.type === 'mg_fire') f.mgShots += ev.count ?? 1;
      if (ev.type === 'hit' && ev.isMg) f.mgShots += 2;
      if (ev.type === 'mg_reload') f.didMgReload = true;
      session.progress = (f.mgShots >= 10 ? 1 : 0) + (f.didMgReload ? 1 : 0);
      break;
    }

    case 'cmd_moving_lead': {
      if (
        ev.type === 'hit' &&
        !ev.isMg &&
        isEffectiveHit(ev.result) &&
        (ev.targetId === 'moving_far' || (ev.distance ?? 0) >= 280)
      ) {
        f.hitMain = true;
      }
      session.progress = f.hitMain ? 1 : 0;
      break;
    }

    case 'det_artillery_sight': {
      if (ev.type === 'mode' && ev.mode === 'sniper') f.enteredSniper = true;
      if (ev.type === 'hit' && !ev.isMg && isEffectiveHit(ev.result)) {
        f.hitMain = true;
      }
      session.progress = (f.enteredSniper ? 1 : 0) + (f.hitMain ? 1 : 0);
      break;
    }

    case 'det_katyusha_salvo': {
      if (ev.type === 'shot_fired' && ev.tankId === 'katyusha') f.launchedSalvo = true;
      if (ev.type === 'hit' && !ev.isMg && isEffectiveHit(ev.result)) f.hitMain = true;
      session.progress = (f.launchedSalvo ? 1 : 0) + (f.hitMain ? 1 : 0);
      break;
    }

    case 'det_homing_kstam': {
      if (ev.type === 'ability_use' && ev.abilityType === 'kstam_missile') f.usedKstam = true;
      if (ev.type === 'hit' && !ev.isMg && isEffectiveHit(ev.result)) {
        f.hitMain = true;
      }
      session.progress = (f.usedKstam ? 1 : 0) + (f.hitMain ? 1 : 0);
      break;
    }

    case 'det_aps_trophy': {
      if (ev.type === 'ability_use' && (ev.abilityType === 'trophy_reflect' || ev.abilityType === 'afghanit_shield')) {
        f.usedAbility = true;
      }
      if (ev.type === 'aps_intercept') {
        f.apsIntercepted = true;
      }
      session.progress = (f.usedAbility ? 1 : 0) + (f.apsIntercepted ? 1 : 0);
      break;
    }

    case 'det_smoke_flir': {
      if (ev.type === 'ability_use' && ev.abilityType === 'galix_overdrive') {
        f.usedGalix = true;
      }
      if (ev.type === 'ability_use' && ev.abilityType === 'thermal_sight') {
        f.usedThermal = true;
      }
      if (ev.type === 'hit' && !ev.isMg && f.usedThermal && isEffectiveHit(ev.result)) {
        f.hitMain = true;
      }
      session.progress = (f.usedGalix ? 1 : 0) + (f.usedThermal ? 1 : 0) + (f.hitMain ? 1 : 0);
      break;
    }

    case 'det_final_exam': {
      if (ev.type === 'bot_killed') f.botKilled = true;
      session.progress = f.botKilled ? 1 : 0;
      break;
    }
  }

  return session.progress !== prev;
}

export function buildKeyParams(
  s: Pick<GameSettings, 'keys'>,
  lang: SupportedLanguage,
): Record<string, string> {
  const k = s.keys;
  const fmt = (action: KeyAction) => keyName(k[action], lang);
  return {
    fwd: fmt('forward'),
    back: fmt('back'),
    left: fmt('left'),
    right: fmt('right'),
    brake: fmt('brake'),
    mg: fmt('mg'),
    ability: fmt('ability'),
    sniper: fmt('sniper'),
    binoc: fmt('binoc'),
    comp: fmt('comp'),
  };
}

export function formatTutorialStepView(
  session: TutorialSession,
  controlMode: ControlMode,
  lang: SupportedLanguage,
  s: Pick<GameSettings, 'keys'>,
) {
  const step = getCurrentTutorialStep(session);
  if (!step) {
    return null;
  }
  const params = buildKeyParams(s, lang);
  const title = t(step.titleKey, undefined, lang);
  const desc = t(controlMode === 'touch' ? step.descTouchKey : step.descPcKey, params, lang);
  const hint = t(controlMode === 'touch' ? step.hintTouchKey : step.hintPcKey, params, lang);
  const activeTankId = resolveStepVehicle(step, session.originTankId, session.flags);
  const activeTankSpec = getTankSpec(activeTankId);
  const hudTarget = controlMode === 'touch' ? step.hudTargetTouch : step.hudTargetPc;
  const extraTargets = controlMode === 'touch' ? step.extraTargetsTouch ?? [] : step.extraTargetsPc ?? [];
  const hudTargets: TutorialHudTarget[] = [];
  if (hudTarget) hudTargets.push(hudTarget);
  for (const extra of extraTargets) {
    if (extra && !hudTargets.includes(extra)) hudTargets.push(extra);
  }

  return {
    step,
    stepNumber: session.stepIndex + 1,
    totalSteps: session.steps.length,
    title,
    desc,
    hint,
    hudTarget,
    hudTargets,
    activeTankId,
    activeTankName: activeTankSpec.name,
    progress: session.progress,
    goalTarget: session.goalTarget,
    justCompleted: session.progress >= session.goalTarget,
  };
}
