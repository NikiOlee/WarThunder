import test from 'node:test';
import assert from 'node:assert/strict';
import { computeJoystickOutput, createTouchLookTracker } from './touchControls';
import { DEFAULTS, resetSettings, setSetting, settings } from './settings';

test('computeJoystickOutput returns zero throttle/steer inside deadzone while moving visual knob', () => {
  const out = computeJoystickOutput(4, -3, 50, 0.14);
  assert.equal(out.throttle, 0);
  assert.equal(out.steer, 0);
  assert.equal(out.knobX, 4);
  assert.equal(out.knobY, -3);
});

test('computeJoystickOutput maps up/down/left/right axes to tank throttle and steer', () => {
  // Dragging UP (negative dy) produces forward throttle (+1)
  const up = computeJoystickOutput(0, -50, 50, 0.14);
  assert.equal(up.throttle, 1);
  assert.equal(up.steer, 0);
  assert.equal(up.knobX, 0);
  assert.equal(up.knobY, -50);

  // Dragging DOWN (positive dy) produces reverse throttle (-1)
  const down = computeJoystickOutput(0, 50, 50, 0.14);
  assert.equal(down.throttle, -1);
  assert.equal(down.steer, 0);

  // Dragging LEFT (negative dx) produces positive steer (+1, matching KeyA)
  const left = computeJoystickOutput(-50, 0, 50, 0.14);
  assert.equal(left.steer, 1);
  assert.equal(left.throttle, 0);

  // Dragging RIGHT (positive dx) produces negative steer (-1, matching KeyD)
  const right = computeJoystickOutput(50, 0, 50, 0.14);
  assert.equal(right.steer, -1);
  assert.equal(right.throttle, 0);
});

test('computeJoystickOutput clamps visual knob and axes beyond maxRadius', () => {
  const out = computeJoystickOutput(-120, -160, 50, 0.14);
  const knobDist = Math.hypot(out.knobX, out.knobY);
  assert.ok(Math.abs(knobDist - 50) < 1e-6);
  assert.ok(out.throttle > 0.7 && out.throttle <= 1);
  assert.ok(out.steer > 0.5 && out.steer <= 1);

  const mgKnob = computeJoystickOutput(80, 0, 26, 0.05);
  assert.equal(mgKnob.knobX, 26);
  assert.equal(mgKnob.knobY, 0);
  assert.equal(mgKnob.steer, -1);
});

test('createTouchLookTracker tracks continuous multi-step swipe deltas without stalling', () => {
  const tracker = createTouchLookTracker(9, 240);
  assert.equal(tracker.start(7, 100, 200, 1000), true);
  // Secondary non-forced pointer must not interrupt active swipe
  assert.equal(tracker.start(8, 250, 200, 1005), false);
  assert.equal(tracker.move(8, 280, 210, 1010), null);

  let totalDx = 0;
  let totalDy = 0;
  for (let i = 1; i <= 12; i++) {
    const d = tracker.move(7, 100 + i * 14, 200 - i * 4, 1000 + i * 16);
    assert.ok(d !== null);
    totalDx += d.dx;
    totalDy += d.dy;
  }
  assert.equal(totalDx, 168);
  assert.equal(totalDy, -48);

  const end = tracker.end(7, 268, 152, 1192);
  assert.deepEqual(end, { wasTap: false });
  assert.equal(tracker.activePointerId, null);
});

test('createTouchLookTracker distinguishes cancel from tap and supports quick tap & stale takeover', () => {
  const tracker = createTouchLookTracker(9, 240);

  // Quick tap triggers wasTap=true
  assert.equal(tracker.start(1, 50, 50, 100), true);
  assert.deepEqual(tracker.end(1, 52, 53, 180), { wasTap: true });

  // Cancel clears pointer cleanly without returning tap result
  assert.equal(tracker.start(2, 50, 50, 300), true);
  assert.equal(tracker.cancel(2), true);
  assert.equal(tracker.activePointerId, null);
  assert.equal(tracker.end(2, 50, 50, 310), null);

  // Stale takeover recovers when previous pointer stalled without up/cancel
  assert.equal(tracker.start(3, 80, 80, 500), true);
  assert.equal(tracker.start(4, 120, 90, 900, true), true);
  assert.equal(tracker.activePointerId, 4);
  assert.deepEqual(tracker.move(4, 145, 95, 916), { dx: 25, dy: 5 });
});

test('settings preserve controlMode and controlChosen on resetSettings while restoring defaults', () => {
  setSetting('controlMode', 'touch');
  setSetting('controlChosen', true);
  setSetting('touchSens', 1.65);
  setSetting('master', 0.25);

  resetSettings();

  assert.equal(settings.controlMode, 'touch');
  assert.equal(settings.controlChosen, true);
  assert.equal(settings.touchSens, DEFAULTS.touchSens);
  assert.equal(settings.master, DEFAULTS.master);

  // Restore initial clean default state
  setSetting('controlMode', DEFAULTS.controlMode);
  setSetting('controlChosen', DEFAULTS.controlChosen);
});
