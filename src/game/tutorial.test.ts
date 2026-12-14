import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceTutorialTick,
  applyTutorialEvent,
  createTutorialSession,
  getCurrentTutorialStep,
  getTutorialSteps,
  resolveStepVehicle,
  skipTutorialStep,
  switchTutorialDepth,
} from './tutorial';

describe('tutorial curriculum & progression', () => {
  it('provides expected step counts for brief, standard, and detailed courses', () => {
    assert.equal(getTutorialSteps('brief').length, 5);
    assert.equal(getTutorialSteps('standard').length, 9);
    assert.equal(getTutorialSteps('detailed').length, 14);
  });

  it('tracks brief step completion and auto-advances after confirmation hold', () => {
    const session = createTutorialSession('brief', 't55');
    assert.equal(getCurrentTutorialStep(session)?.id, 'brief_move_aim');
    assert.equal(session.progress, 0);

    applyTutorialEvent(session, { type: 'move', distance: 11, hullTurnRad: 0.2, turretTurnRad: 0.5 });
    assert.equal(session.progress, 2);

    // Before hold threshold (~0.78s), does not advance yet
    const early = advanceTutorialTick(session, 0.3);
    assert.equal(early.advanced, false);
    assert.equal(getCurrentTutorialStep(session)?.id, 'brief_move_aim');

    // Past threshold, advances to step 2
    const next = advanceTutorialTick(session, 0.6);
    assert.equal(next.advanced, true);
    assert.equal(next.completedCourse, false);
    assert.equal(getCurrentTutorialStep(session)?.id, 'brief_sniper_shoot');
  });

  it('preserves originTankId when switching depth live or completing specialized steps', () => {
    const s1 = createTutorialSession('standard', 't90m');
    skipTutorialStep(s1);
    const s2 = switchTutorialDepth(s1, 'detailed');
    assert.equal(s2.depth, 'detailed');
    assert.equal(s2.originTankId, 't90m');
    assert.equal(s2.stepIndex, 0);
  });

  it('resolves appropriate temporary tanks for ability/mg/specialized steps without losing originTankId', () => {
    // Player with T-55 (no active ability) gets Leclerc on ability step
    const brief = createTutorialSession('brief', 't55');
    const abilityStep = brief.steps[4];
    assert.equal(resolveStepVehicle(abilityStep, brief.originTankId), 'leclerc');

    // Player with Katyusha (no MG, artillery sight) gets T-55 on MG step
    const katSession = createTutorialSession('brief', 'katyusha');
    assert.equal(resolveStepVehicle(katSession.steps[3], katSession.originTankId), 't55');

    // Player with Leopard 2A7V keeps own tank on ability step
    const leoSession = createTutorialSession('brief', 'leopard2a7v');
    assert.equal(resolveStepVehicle(leoSession.steps[4], leoSession.originTankId), 'leopard2a7v');

    // Smoke & FLIR step transitions cleanly from leclerc to m1a2sep after GALIX activation
    const det = createTutorialSession('detailed', 'm1a1');
    const smokeStep = det.steps.find((s) => s.id === 'det_smoke_flir')!;
    assert.equal(resolveStepVehicle(smokeStep, det.originTankId, det.flags), 'leclerc');
    det.stepIndex = det.steps.indexOf(smokeStep);
    det.goalTarget = smokeStep.goalTarget;
    applyTutorialEvent(det, { type: 'ability_use', abilityType: 'galix_overdrive' });
    assert.equal(resolveStepVehicle(smokeStep, det.originTankId, det.flags), 'm1a2sep');

    // Final exam returns to player's origin tank
    const examStep = det.steps[det.steps.length - 1];
    assert.equal(resolveStepVehicle(examStep, det.originTankId), 'm1a1');
  });

  it('requires ricochet before weakspot penetration on ricochet steps', () => {
    const std = createTutorialSession('standard', 't55');
    const ricoStep = std.steps.find((s) => s.id === 'std_ricochet_armor')!;
    std.stepIndex = std.steps.indexOf(ricoStep);
    std.goalTarget = ricoStep.goalTarget;

    // Penetration alone before ricochet does not finish step
    applyTutorialEvent(std, { type: 'hit', result: 'pen', isMg: false, targetId: 'angled_armor' });
    assert.equal(std.progress, 0);

    // Ricochet advances progress to 1/2, then penetration completes 2/2
    applyTutorialEvent(std, { type: 'hit', result: 'ricochet', isMg: false, targetId: 'angled_armor' });
    assert.equal(std.progress, 1);
    applyTutorialEvent(std, { type: 'hit', result: 'pen', isMg: false, targetId: 'angled_armor' });
    assert.equal(std.progress, 2);
  });

  it('finishes cleanly when skipping the last step', () => {
    const s = createTutorialSession('brief', 't55');
    for (let i = 0; i < 4; i++) {
      assert.equal(skipTutorialStep(s), false);
    }
    assert.equal(skipTutorialStep(s), true);
    assert.equal(s.finished, true);
    assert.equal(getCurrentTutorialStep(s), null);
  });
});
