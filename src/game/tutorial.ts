import type { RangeTargetSpot } from './firingRange';
import { getTankSpec, DEFAULT_TANK_ID } from './tanks';
import type { ControlMode, GameSettings, KeyAction, SupportedLanguage, TutorialDepth } from './settings';
import { keyName } from './settings';
import { t } from './i18n';

export type TutorialHudTarget =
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

export const BRIEF_STEPS: readonly TutorialStepDef[] = [
  {
    id: 'brief_move_aim',
    titleKey: 'tutStepBriefMoveTitle',
    descPcKey: 'tutStepBriefMoveDescPc',
    descTouchKey: 'tutStepBriefMoveDescTouch',
    hintPcKey: 'tutStepBriefMoveHintPc',
    hintTouchKey: 'tutStepBriefMoveHintTouch',
    hudTargetPc: null,
    hudTargetTouch: 'joy',
    goalTarget: 2,
    requiresStandardTank: true,
  },
  {
    id: 'brief_sniper_shoot',
    titleKey: 'tutStepBriefSniperTitle',
    descPcKey: 'tutStepBriefSniperDescPc',
    descTouchKey: 'tutStepBriefSniperDescTouch',
    hintPcKey: 'tutStepBriefSniperHintPc',
    hintTouchKey: 'tutStepBriefSniperHintTouch',
    hudTargetPc: 'reloadRing',
    hudTargetTouch: 'sniper',
    goalTarget: 2,
    requiresStandardTank: true,
    recommendedTargetId: 'close_light',
  },
  {
    id: 'brief_ballistic_comp',
    titleKey: 'tutStepBriefCompTitle',
    descPcKey: 'tutStepBriefCompDescPc',
    descTouchKey: 'tutStepBriefCompDescTouch',
    hintPcKey: 'tutStepBriefCompHintPc',
    hintTouchKey: 'tutStepBriefCompHintTouch',
    hudTargetPc: 'rangeBox',
    hudTargetTouch: 'rangeBox',
    goalTarget: 2,
    requiresStandardTank: true,
    recommendedTargetId: 'medium_static',
  },
  {
    id: 'brief_mg',
    titleKey: 'tutStepBriefMgTitle',
    descPcKey: 'tutStepBriefMgDescPc',
    descTouchKey: 'tutStepBriefMgDescTouch',
    hintPcKey: 'tutStepBriefMgHintPc',
    hintTouchKey: 'tutStepBriefMgHintTouch',
    hudTargetPc: 'mgHud',
    hudTargetTouch: 'mg',
    goalTarget: 8,
    requiresMg: true,
    recommendedTargetId: 'close_light',
  },
  {
    id: 'brief_ability',
    titleKey: 'tutStepBriefAbilityTitle',
    descPcKey: 'tutStepBriefAbilityDescPc',
    descTouchKey: 'tutStepBriefAbilityDescTouch',
    hintPcKey: 'tutStepBriefAbilityHintPc',
    hintTouchKey: 'tutStepBriefAbilityHintTouch',
    hudTargetPc: 'abilityBadge',
    hudTargetTouch: 'ability',
    goalTarget: 1,
    requiresAbility: true,
  },
];

export const STANDARD_STEPS: readonly TutorialStepDef[] = [
  {
    id: 'std_maneuver',
    titleKey: 'tutStepStdDriveTitle',
    descPcKey: 'tutStepStdDriveDescPc',
    descTouchKey: 'tutStepStdDriveDescTouch',
    hintPcKey: 'tutStepStdDriveHintPc',
    hintTouchKey: 'tutStepStdDriveHintTouch',
    hudTargetPc: null,
    hudTargetTouch: 'joy',
    goalTarget: 2,
    requiresStandardTank: true,
  },
  {
    id: 'std_recon_binoc',
    titleKey: 'tutStepStdBinocTitle',
    descPcKey: 'tutStepStdBinocDescPc',
    descTouchKey: 'tutStepStdBinocDescTouch',
    hintPcKey: 'tutStepStdBinocHintPc',
    hintTouchKey: 'tutStepStdBinocHintTouch',
    hudTargetPc: 'minimap',
    hudTargetTouch: 'binoc',
    goalTarget: 2,
    recommendedTargetId: 'medium_static',
  },
  {
    id: 'std_sniper_zoom',
    titleKey: 'tutStepStdZoomTitle',
    descPcKey: 'tutStepStdZoomDescPc',
    descTouchKey: 'tutStepStdZoomDescTouch',
    hintPcKey: 'tutStepStdZoomHintPc',
    hintTouchKey: 'tutStepStdZoomHintTouch',
    hudTargetPc: 'reloadRing',
    hudTargetTouch: 'zoom',
    goalTarget: 2,
    requiresStandardTank: true,
    recommendedTargetId: 'medium_static',
  },
  {
    id: 'std_ballistic_range',
    titleKey: 'tutStepStdCompTitle',
    descPcKey: 'tutStepStdCompDescPc',
    descTouchKey: 'tutStepStdCompDescTouch',
    hintPcKey: 'tutStepStdCompHintPc',
    hintTouchKey: 'tutStepStdCompHintTouch',
    hudTargetPc: 'rangeBox',
    hudTargetTouch: 'rangeBox',
    goalTarget: 2,
    requiresStandardTank: true,
    recommendedTargetId: 'medium_static',
  },
  {
    id: 'std_armor_hitcam',
    titleKey: 'tutStepStdArmorTitle',
    descPcKey: 'tutStepStdArmorDescPc',
    descTouchKey: 'tutStepStdArmorDescTouch',
    hintPcKey: 'tutStepStdArmorHintPc',
    hintTouchKey: 'tutStepStdArmorHintTouch',
    hudTargetPc: 'reloadRing',
    hudTargetTouch: 'fire',
    goalTarget: 1,
    requiresStandardTank: true,
    recommendedTargetId: 'close_light',
  },
  {
    id: 'std_module_damage',
    titleKey: 'tutStepStdModuleTitle',
    descPcKey: 'tutStepStdModuleDescPc',
    descTouchKey: 'tutStepStdModuleDescTouch',
    hintPcKey: 'tutStepStdModuleHintPc',
    hintTouchKey: 'tutStepStdModuleHintTouch',
    hudTargetPc: 'minimap',
    hudTargetTouch: 'fire',
    goalTarget: 1,
    requiresStandardTank: true,
    recommendedTargetId: 'module_tank',
  },
  {
    id: 'std_ricochet_armor',
    titleKey: 'tutStepStdRicochetTitle',
    descPcKey: 'tutStepStdRicochetDescPc',
    descTouchKey: 'tutStepStdRicochetDescTouch',
    hintPcKey: 'tutStepStdRicochetHintPc',
    hintTouchKey: 'tutStepStdRicochetHintTouch',
    hudTargetPc: 'reloadRing',
    hudTargetTouch: 'fire',
    goalTarget: 2,
    requiresStandardTank: true,
    recommendedTargetId: 'angled_armor',
  },
  {
    id: 'std_mg_reload',
    titleKey: 'tutStepStdMgTitle',
    descPcKey: 'tutStepStdMgDescPc',
    descTouchKey: 'tutStepStdMgDescTouch',
    hintPcKey: 'tutStepStdMgHintPc',
    hintTouchKey: 'tutStepStdMgHintTouch',
    hudTargetPc: 'mgHud',
    hudTargetTouch: 'mgReload',
    goalTarget: 2,
    requiresMg: true,
    recommendedTargetId: 'close_light',
  },
  {
    id: 'std_ability_duel',
    titleKey: 'tutStepStdDuelTitle',
    descPcKey: 'tutStepStdDuelDescPc',
    descTouchKey: 'tutStepStdDuelDescTouch',
    hintPcKey: 'tutStepStdDuelHintPc',
    hintTouchKey: 'tutStepStdDuelHintTouch',
    hudTargetPc: 'abilityBadge',
    hudTargetTouch: 'ability',
    goalTarget: 2,
    requiresAbility: true,
    duelMode: 'passive',
    recommendedTargetId: 'duel_bot',
  },
];

export const DETAILED_STEPS: readonly TutorialStepDef[] = [
  {
    id: 'det_slope_depression',
    titleKey: 'tutStepDetSlopeTitle',
    descPcKey: 'tutStepDetSlopeDescPc',
    descTouchKey: 'tutStepDetSlopeDescTouch',
    hintPcKey: 'tutStepDetSlopeHintPc',
    hintTouchKey: 'tutStepDetSlopeHintTouch',
    hudTargetPc: 'minimap',
    hudTargetTouch: 'joy',
    goalTarget: 2,
    requiresStandardTank: true,
    recommendedTargetId: 'close_light',
  },
  {
    id: 'det_hull_angling',
    titleKey: 'tutStepDetAngleTitle',
    descPcKey: 'tutStepDetAngleDescPc',
    descTouchKey: 'tutStepDetAngleDescTouch',
    hintPcKey: 'tutStepDetAngleHintPc',
    hintTouchKey: 'tutStepDetAngleHintTouch',
    hudTargetPc: 'minimap',
    hudTargetTouch: 'joy',
    goalTarget: 2,
    requiresStandardTank: true,
    recommendedTargetId: 'medium_static',
  },
  {
    id: 'det_recon_zoom',
    titleKey: 'tutStepDetReconTitle',
    descPcKey: 'tutStepDetReconDescPc',
    descTouchKey: 'tutStepDetReconDescTouch',
    hintPcKey: 'tutStepDetReconHintPc',
    hintTouchKey: 'tutStepDetReconHintTouch',
    hudTargetPc: 'rangeBox',
    hudTargetTouch: 'binoc',
    goalTarget: 3,
    requiresStandardTank: true,
    recommendedTargetId: 'moving_far',
  },
  {
    id: 'det_moving_lead',
    titleKey: 'tutStepDetMovingTitle',
    descPcKey: 'tutStepDetMovingDescPc',
    descTouchKey: 'tutStepDetMovingDescTouch',
    hintPcKey: 'tutStepDetMovingHintPc',
    hintTouchKey: 'tutStepDetMovingHintTouch',
    hudTargetPc: 'rangeBox',
    hudTargetTouch: 'rangeBox',
    goalTarget: 1,
    requiresStandardTank: true,
    recommendedTargetId: 'moving_far',
  },
  {
    id: 'det_angle_ricochet',
    titleKey: 'tutStepDetRicochetTitle',
    descPcKey: 'tutStepDetRicochetDescPc',
    descTouchKey: 'tutStepDetRicochetDescTouch',
    hintPcKey: 'tutStepDetRicochetHintPc',
    hintTouchKey: 'tutStepDetRicochetHintTouch',
    hudTargetPc: 'reloadRing',
    hudTargetTouch: 'fire',
    goalTarget: 2,
    requiresStandardTank: true,
    recommendedTargetId: 'angled_armor',
  },
  {
    id: 'det_critical_modules',
    titleKey: 'tutStepDetModulesTitle',
    descPcKey: 'tutStepDetModulesDescPc',
    descTouchKey: 'tutStepDetModulesDescTouch',
    hintPcKey: 'tutStepDetModulesHintPc',
    hintTouchKey: 'tutStepDetModulesHintTouch',
    hudTargetPc: 'reloadRing',
    hudTargetTouch: 'fire',
    goalTarget: 2,
    requiresStandardTank: true,
    recommendedTargetId: 'module_tank',
  },
  {
    id: 'det_mg_suppression',
    titleKey: 'tutStepDetMgTitle',
    descPcKey: 'tutStepDetMgDescPc',
    descTouchKey: 'tutStepDetMgDescTouch',
    hintPcKey: 'tutStepDetMgHintPc',
    hintTouchKey: 'tutStepDetMgHintTouch',
    hudTargetPc: 'mgHud',
    hudTargetTouch: 'mgReload',
    goalTarget: 2,
    requiresMg: true,
    recommendedTargetId: 'close_light',
  },
  {
    id: 'det_heavy_mbt',
    titleKey: 'tutStepDetMbtTitle',
    descPcKey: 'tutStepDetMbtDescPc',
    descTouchKey: 'tutStepDetMbtDescTouch',
    hintPcKey: 'tutStepDetMbtHintPc',
    hintTouchKey: 'tutStepDetMbtHintTouch',
    hudTargetPc: 'abilityBadge',
    hudTargetTouch: 'ability',
    goalTarget: 2,
    vehicleId: 'leopard2a7v',
    recommendedTargetId: 'heavy_mbt',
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
    hudTargetTouch: 'ability',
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
    hudTargetTouch: 'fire',
    goalTarget: 1,
    duelMode: 'active',
    recommendedTargetId: 'duel_bot',
  },
];

export function getTutorialSteps(depth: TutorialDepth): readonly TutorialStepDef[] {
  if (depth === 'brief') return BRIEF_STEPS;
  if (depth === 'detailed') return DETAILED_STEPS;
  return STANDARD_STEPS;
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

export function createTutorialSession(depth: TutorialDepth, originTankId: string): TutorialSession {
  const steps = [...getTutorialSteps(depth)];
  const first = steps[0];
  return {
    depth,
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

export function switchTutorialDepth(session: TutorialSession, nextDepth: TutorialDepth): TutorialSession {
  return createTutorialSession(nextDepth, session.originTankId);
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
    case 'brief_move_aim': {
      if (ev.type === 'move') {
        f.movedDist += Math.max(0, ev.distance);
        f.turretTurnedRad += Math.abs(ev.turretTurnRad);
        if (f.movedDist >= 10) f.didDrive = true;
        if (f.turretTurnedRad >= 0.45) f.didTurretAim = true;
      }
      session.progress = (f.didDrive ? 1 : 0) + (f.didTurretAim ? 1 : 0);
      break;
    }

    case 'brief_sniper_shoot': {
      if (ev.type === 'mode' && ev.mode === 'sniper') f.enteredSniper = true;
      if (ev.type === 'hit' && !ev.isMg && isEffectiveHit(ev.result)) {
        f.hitMain = true;
      }
      session.progress = (f.enteredSniper ? 1 : 0) + (f.hitMain ? 1 : 0);
      break;
    }

    case 'brief_ballistic_comp':
    case 'std_ballistic_range': {
      if (ev.type === 'comp_toggle' && ev.enabled) f.enabledComp = true;
      if (
        ev.type === 'hit' &&
        !ev.isMg &&
        isEffectiveHit(ev.result) &&
        ((ev.distance ?? 0) >= 140 || ev.targetId === 'medium_static' || ev.targetId === 'heavy_mbt')
      ) {
        f.hitMain = true;
      }
      session.progress = (f.enabledComp ? 1 : 0) + (f.hitMain ? 1 : 0);
      break;
    }

    case 'brief_mg': {
      if (ev.type === 'mg_fire') f.mgShots += ev.count ?? 1;
      if (ev.type === 'hit' && ev.isMg) f.mgShots += 2;
      session.progress = Math.min(step.goalTarget, f.mgShots);
      break;
    }

    case 'brief_ability': {
      if (ev.type === 'ability_use') f.usedAbility = true;
      session.progress = f.usedAbility ? 1 : 0;
      break;
    }

    case 'std_maneuver': {
      if (ev.type === 'move') {
        f.movedDist += Math.max(0, ev.distance);
        f.hullTurnedRad += Math.abs(ev.hullTurnRad);
        if (f.movedDist >= 14) f.didDrive = true;
        if (f.hullTurnedRad >= 0.6) f.didHullTurn = true;
      }
      session.progress = (f.didDrive ? 1 : 0) + (f.didHullTurn ? 1 : 0);
      break;
    }

    case 'std_recon_binoc': {
      if (ev.type === 'mode' && ev.mode === 'binoc') f.enteredBinoc = true;
      if (ev.type === 'move') {
        f.turretTurnedRad += Math.abs(ev.turretTurnRad);
        if (f.turretTurnedRad >= 0.4) f.didTurretAim = true;
      }
      session.progress = (f.enteredBinoc ? 1 : 0) + (f.didTurretAim ? 1 : 0);
      break;
    }

    case 'std_sniper_zoom': {
      if (ev.type === 'mode' && ev.mode === 'sniper') f.enteredSniper = true;
      if (ev.type === 'zoom') f.didZoom = true;
      session.progress = (f.enteredSniper ? 1 : 0) + (f.didZoom ? 1 : 0);
      break;
    }

    case 'std_armor_hitcam': {
      if (ev.type === 'hit' && !ev.isMg && isArmorPenResult(ev.result)) {
        f.gotPen = true;
      }
      session.progress = f.gotPen ? 1 : 0;
      break;
    }

    case 'std_module_damage': {
      if (ev.type === 'hit' && !ev.isMg && (ev.result === 'track' || ev.result === 'barrel' || ev.result === 'crit')) {
        f.moduleHits = 1;
      }
      session.progress = f.moduleHits;
      break;
    }

    case 'std_ricochet_armor':
    case 'det_angle_ricochet': {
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

    case 'std_mg_reload':
    case 'det_mg_suppression': {
      const reqShots = step.id === 'det_mg_suppression' ? 16 : 10;
      if (ev.type === 'mg_fire') f.mgShots += ev.count ?? 1;
      if (ev.type === 'hit' && ev.isMg) f.mgShots += 2;
      if (ev.type === 'mg_reload') f.didMgReload = true;
      session.progress = (f.mgShots >= reqShots ? 1 : 0) + (f.didMgReload ? 1 : 0);
      break;
    }

    case 'std_ability_duel': {
      if (ev.type === 'ability_use') f.usedAbility = true;
      if (ev.type === 'bot_killed') f.botKilled = true;
      session.progress = (f.usedAbility ? 1 : 0) + (f.botKilled ? 1 : 0);
      break;
    }

    case 'det_slope_depression': {
      if (ev.type === 'move') {
        if (Math.abs(ev.pitchRad ?? 0) >= 0.06 || (ev.altitudeDelta ?? 0) >= 2.6) {
          f.didSlopeClimb = true;
        }
      }
      if (ev.type === 'hit' && !ev.isMg && isEffectiveHit(ev.result)) {
        f.hitMain = true;
      }
      session.progress = (f.didSlopeClimb ? 1 : 0) + (f.hitMain ? 1 : 0);
      break;
    }

    case 'det_hull_angling': {
      if (ev.type === 'move') {
        const diff = Math.abs(ev.bearingDiffDeg ?? 0);
        if (diff >= 22 && diff <= 65) {
          f.didHullAngle = true;
        }
      }
      if (ev.type === 'shot_fired' && f.didHullAngle) {
        f.didAngledShot = true;
      }
      session.progress = (f.didHullAngle ? 1 : 0) + (f.didAngledShot ? 1 : 0);
      break;
    }

    case 'det_recon_zoom': {
      if (ev.type === 'mode' && ev.mode === 'binoc') f.enteredBinoc = true;
      if (ev.type === 'zoom') f.didZoom = true;
      if (ev.type === 'comp_toggle' && ev.enabled) f.enabledComp = true;
      session.progress = (f.enteredBinoc ? 1 : 0) + (f.didZoom ? 1 : 0) + (f.enabledComp ? 1 : 0);
      break;
    }

    case 'det_moving_lead': {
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

    case 'det_critical_modules': {
      if (ev.type === 'hit' && !ev.isMg && isModuleResult(ev.result)) {
        f.moduleHits = Math.min(2, f.moduleHits + 1);
      }
      session.progress = f.moduleHits;
      break;
    }

    case 'det_heavy_mbt': {
      if (ev.type === 'ability_use' && ev.abilityType === 'dm63_apfsds') f.usedAbility = true;
      if (ev.type === 'hit' && !ev.isMg && isArmorPenResult(ev.result)) {
        f.gotPen = true;
      }
      session.progress = (f.usedAbility ? 1 : 0) + (f.gotPen ? 1 : 0);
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

  return {
    step,
    stepNumber: session.stepIndex + 1,
    totalSteps: session.steps.length,
    title,
    desc,
    hint,
    hudTarget,
    activeTankId,
    activeTankName: activeTankSpec.name,
    progress: session.progress,
    goalTarget: session.goalTarget,
    justCompleted: session.progress >= session.goalTarget,
  };
}
