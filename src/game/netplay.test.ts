import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ampShotToNetData,
  applyRemoteAbilityActivation,
  kstamShotToNetData,
  NET_ABILITY_COOLDOWN_TOLERANCE_SEC,
  shouldFreezeSimulationOnPause,
  syncVisualShieldAndOverdriveFromNetState,
} from './netplay.ts';
import { createAbilityState, stepAbilityState } from './abilities.ts';
import { createApsState, stepApsState, triggerApsIntercept } from './aps.ts';
import { getTankSpec } from './tanks.ts';

test('shouldFreezeSimulationOnPause keeps online matches running when paused', () => {
  assert.equal(shouldFreezeSimulationOnPause('pause', false), true);
  assert.equal(shouldFreezeSimulationOnPause('pause', true), false);
  assert.equal(shouldFreezeSimulationOnPause('play', false), false);
  assert.equal(shouldFreezeSimulationOnPause('play', true), false);
  assert.equal(shouldFreezeSimulationOnPause('matchEnd', false), true);
  assert.equal(shouldFreezeSimulationOnPause('matchEnd', true), true);
});

test('applyRemoteAbilityActivation validates cooldown and spec on host while allowing jitter', () => {
  const armata = getTankSpec('t14armata');
  const abramV3 = getTankSpec('m1a2sepv3');
  const state = createAbilityState();

  // Matching spec activates Afghanit on host
  const first = applyRemoteAbilityActivation(state, armata.ability, 'afghanit_shield', true);
  assert.equal(first.activated, true);
  assert.equal(first.type, 'afghanit_shield');
  assert.ok(state.activeRemaining > 0);
  assert.ok(state.cooldownRemaining > 5);

  // Premature spam while on cooldown is rejected on host
  state.activeRemaining = 0;
  state.cooldownRemaining = 4.0;
  const rejected = applyRemoteAbilityActivation(state, armata.ability, 'afghanit_shield', true);
  assert.equal(rejected.activated, false);

  // Small network clock jitter within tolerance still succeeds on host
  state.cooldownRemaining = NET_ABILITY_COOLDOWN_TOLERANCE_SEC * 0.5;
  const jitterOk = applyRemoteAbilityActivation(state, armata.ability, 'afghanit_shield', true);
  assert.equal(jitterOk.activated, true);

  // Mismatched ability type never activates
  const mismatch = applyRemoteAbilityActivation(createAbilityState(), abramV3.ability, 'afghanit_shield', true);
  assert.equal(mismatch.activated, false);

  // Non-authoritative visual client always mirrors activation
  const clientState = createAbilityState();
  clientState.cooldownRemaining = 10;
  const visual = applyRemoteAbilityActivation(clientState, abramV3.ability, 'trophy_reflect', false);
  assert.equal(visual.activated, true);
  assert.equal(visual.type, 'trophy_reflect');
});

test('syncVisualShieldAndOverdriveFromNetState tracks host shield and clears on death/expiry', () => {
  const armata = getTankSpec('t14armata');
  const leclerc = getTankSpec('leclerc');
  const armataState = createAbilityState();

  syncVisualShieldAndOverdriveFromNetState(armataState, armata.ability, {
    alive: true,
    shield: 'afghanit',
    overdrive: false,
  });
  assert.ok(armataState.activeRemaining > 0);

  syncVisualShieldAndOverdriveFromNetState(armataState, armata.ability, {
    alive: true,
    shield: null,
    overdrive: false,
  });
  assert.equal(armataState.activeRemaining, 0);

  const leclercState = createAbilityState();
  syncVisualShieldAndOverdriveFromNetState(leclercState, leclerc.ability, {
    alive: true,
    shield: null,
    overdrive: true,
  });
  assert.ok(leclercState.activeRemaining > 0);

  syncVisualShieldAndOverdriveFromNetState(leclercState, leclerc.ability, {
    alive: false,
    shield: null,
    overdrive: true,
  });
  assert.equal(leclercState.activeRemaining, 0);
});

test('ampShotToNetData and kstamShotToNetData serialize homing target & splash metadata', () => {
  const amp = ampShotToNetData({
    pos: { x: 1, y: 2, z: 3 },
    dir: { x: 0, y: 0, z: 1 },
    damage: 150,
    splashDamage: 40,
    splashRadius: 5,
    targetUid: 'player-2',
    targetBotIndex: null,
    targetPos: { x: 100, y: 0, z: 200 },
  });
  assert.equal(amp.kind, 'amp');
  assert.equal(amp.type, 'AMP');
  assert.equal(amp.targetUid, 'player-2');
  assert.equal(amp.splashDamage, 40);
  assert.equal(amp.splashRadius, 5);
  assert.equal(amp.ignoreArmor, true);

  const kstam = kstamShotToNetData({
    pos: { x: 4, y: 5, z: 6 },
    dir: { x: 0, y: 1, z: 0 },
    damage: 500,
    splashRadius: 10,
    targetUid: null,
    targetBotIndex: 2,
    targetPos: { x: -50, y: 1, z: 80 },
  });
  assert.equal(kstam.kind, 'kstam');
  assert.equal(kstam.type, 'KSTAM');
  assert.equal(kstam.targetBotIndex, 2);
  assert.equal(kstam.targetX, -50);
  assert.equal(kstam.targetZ, 80);
  assert.equal(kstam.splashRadius, 10);
});

test('remote APS cooldown and ability timers recharge symmetrically when stepped with real dt', () => {
  const merkava = getTankSpec('merkava4');
  assert.ok(merkava.aps);
  const aps = createApsState();
  const cd = triggerApsIntercept(aps, merkava.aps);
  assert.ok(cd > 0);
  assert.ok(aps.cooldown > 0);

  // Simulate remote stepping over cooldown + 0.5s
  for (let i = 0; i < Math.ceil((cd + 0.5) / 0.1); i++) {
    stepApsState(aps, 0.1);
  }
  assert.equal(aps.cooldown, 0);

  const abState = createAbilityState();
  abState.activeRemaining = 3.0;
  abState.cooldownRemaining = 16.0;
  for (let i = 0; i < 40; i++) stepAbilityState(abState, 0.1);
  assert.equal(abState.activeRemaining, 0);
  assert.ok(abState.cooldownRemaining > 11.9 && abState.cooldownRemaining < 12.1);
});
