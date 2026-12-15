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
} from './tutorial';

describe('tutorial curriculum & progression', () => {
  it('provides a single unified 14-step commander course without difficulty splits', () => {
    assert.equal(getTutorialSteps().length, 14);
    assert.equal(getTutorialSteps('brief').length, 14);
    assert.equal(getTutorialSteps('detailed').length, 14);
  });

  it('tracks circle-orientation step completion and auto-advances after confirmation hold', () => {
    const session = createTutorialSession('t55');
    assert.equal(getCurrentTutorialStep(session)?.id, 'cmd_circles_aim');
    assert.equal(session.progress, 0);

    applyTutorialEvent(session, { type: 'move', distance: 11, hullTurnRad: 0.2, turretTurnRad: 0.5 });
    assert.equal(session.progress, 2);

    const early = advanceTutorialTick(session, 0.3);
    assert.equal(early.advanced, false);
    assert.equal(getCurrentTutorialStep(session)?.id, 'cmd_circles_aim');

    const next = advanceTutorialTick(session, 0.6);
    assert.equal(next.advanced, true);
    assert.equal(next.completedCourse, false);
    assert.equal(getCurrentTutorialStep(session)?.id, 'cmd_hud_maneuver');
  });

  it('resolves appropriate temporary tanks for specialized steps without losing originTankId', () => {
    const katSession = createTutorialSession('katyusha');
    assert.equal(resolveStepVehicle(katSession.steps[0], katSession.originTankId), 't55');
    assert.equal(resolveStepVehicle(katSession.steps[6], katSession.originTankId), 't55');

    const m1Session = createTutorialSession('m1a1');
    const smokeStep = m1Session.steps.find((s) => s.id === 'det_smoke_flir')!;
    assert.equal(resolveStepVehicle(smokeStep, m1Session.originTankId, m1Session.flags), 'leclerc');
    m1Session.stepIndex = m1Session.steps.indexOf(smokeStep);
    m1Session.goalTarget = smokeStep.goalTarget;
    applyTutorialEvent(m1Session, { type: 'ability_use', abilityType: 'galix_overdrive' });
    assert.equal(resolveStepVehicle(smokeStep, m1Session.originTankId, m1Session.flags), 'm1a2sep');

    const examStep = m1Session.steps[m1Session.steps.length - 1];
    assert.equal(resolveStepVehicle(examStep, m1Session.originTankId), 'm1a1');
  });

  it('requires ricochet before weakspot penetration on armor/hitcam step', () => {
    const session = createTutorialSession('t55');
    const ricoStep = session.steps.find((s) => s.id === 'cmd_armor_ricochet')!;
    session.stepIndex = session.steps.indexOf(ricoStep);
    session.goalTarget = ricoStep.goalTarget;

    applyTutorialEvent(session, { type: 'hit', result: 'pen', isMg: false, targetId: 'angled_armor' });
    assert.equal(session.progress, 0);

    applyTutorialEvent(session, { type: 'hit', result: 'ricochet', isMg: false, targetId: 'angled_armor' });
    assert.equal(session.progress, 1);
    applyTutorialEvent(session, { type: 'hit', result: 'pen', isMg: false, targetId: 'angled_armor' });
    assert.equal(session.progress, 2);
  });

  it('finishes cleanly when skipping the last step', () => {
    const s = createTutorialSession('t55');
    for (let i = 0; i < 13; i++) {
      assert.equal(skipTutorialStep(s), false);
    }
    assert.equal(skipTutorialStep(s), true);
    assert.equal(s.finished, true);
    assert.equal(getCurrentTutorialStep(s), null);
  });
});
