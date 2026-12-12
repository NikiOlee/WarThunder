import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ampShotToNetData,
  applyRemoteAbilityActivation,
  katyushaShotToNetData,
  kstamShotToNetData,
  NET_ABILITY_COOLDOWN_TOLERANCE_SEC,
  readTankNetState,
  shouldFreezeSimulationOnPause,
  syncVisualShieldAndOverdriveFromNetState,
} from './netplay.ts';
import { createAbilityState, stepAbilityState } from './abilities.ts';
import { createApsState, stepApsState, triggerApsIntercept } from './aps.ts';
import { getTankSpec } from './tanks.ts';
import type { Tank } from './tank.ts';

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

  const kat = katyushaShotToNetData({
    pos: { x: 10, y: 3, z: 20 },
    dir: { x: 100, y: 40, z: 0 },
    targetUid: 'enemy-1',
    targetBotIndex: null,
    targetPos: { x: 310, y: 0, z: 20 },
    flightTime: 1.45,
    salvoId: 7,
  });
  assert.equal(kat.kind, 'katyusha');
  assert.equal(kat.type, 'KATYUSHA');
  assert.equal(kat.targetUid, 'enemy-1');
  assert.equal(kat.flightTime, 1.45);
  assert.equal(kat.salvoId, 7);
  assert.equal(kat.splashRadius, 50);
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

test('readTankNetState exports immobT and gunDownT when tank is alive and clears when dead', () => {
  const spec = getTankSpec('t72');
  const stub = {
    team: 'A',
    root: { position: { x: 10, y: 2, z: -5 } },
    heading: 0.4,
    turretYaw: 0.5,
    gunElev: 0.1,
    hp: 850,
    maxHp: 1100,
    alive: true,
    matchKills: 1,
    matchDeaths: 0,
    matchAssists: 2,
    immobT: 8.432,
    gunDownT: 6.128,
    abilityState: createAbilityState(),
    spec,
  } as unknown as Tank;

  const aliveSnap = readTankNetState(stub, 'u1');
  assert.equal(aliveSnap.immobT, 8.43);
  assert.equal(aliveSnap.gunDownT, 6.13);

  (stub as unknown as { alive: boolean }).alive = false;
  const deadSnap = readTankNetState(stub, 'u1');
  assert.equal(deadSnap.immobT, 0);
  assert.equal(deadSnap.gunDownT, 0);
});
