import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createAbilityState,
  resetAbilityState,
  stepAbilityState,
  canActivateAbility,
  activateAbility,
  consumePrimedShot,
  consumeKstamLaunch,
  getOverdriveMultipliers,
  getBarrageMultipliers,
  isThermalActive,
  isAfghanitActive,
  isTrophyReflectActive,
  stepKstamLock,
  computeKstamSplashDamage,
  computeAmpSplashDamage,
  computeAmpLaunchDirection,
  computeAmpGuidance,
  findNearestEnemyIndex,
  computeGalixArcPosition,
  createSmokeRing,
  pruneSmokeClouds,
  isTankConcealedBySmoke,
  isLineBlockedBySmoke,
  computeHeSplashDamage,
  computeKatyushaHomingFlightTime,
  computeKatyushaZoneDamage,
  isKatyushaReconActive,
  isKatyushaReconEnemyInRange,
  isKatyushaTargetInDeadZone,
  isVehicleVisibleToObserver,
  solveArtilleryVelocity,
  type TankAbilitySpec,
} from './abilities.ts';
import { getTankSpec, getVehiclesByCategory } from './tanks.ts';
import { pickRandomBotTankId } from './bots.ts';
import { heightAt } from './world.ts';

const GALIX_SPEC: TankAbilitySpec = {
  type: 'galix_overdrive',
  cooldown: 15,
  duration: 3.5,
  speedMult: 1.28,
  accelMult: 1.45,
  smokeDuration: 4.5,
  smokeRadius: 6.2,
};

const DM63_SPEC: TankAbilitySpec = {
  type: 'dm63_apfsds',
  cooldown: 15,
  damageMin: 500,
  damageMax: 550,
  velocityBoost: 1160,
};

describe('GALIX Overdrive + Smoke ability', () => {
  it('activates overdrive + smoke and enforces 15s cooldown', () => {
    const s = createAbilityState();
    assert.equal(canActivateAbility(s, GALIX_SPEC), true);

    const res = activateAbility(s, GALIX_SPEC);
    assert.equal(res.activated, true);
    assert.equal(res.spawnSmoke, true);
    assert.equal(s.activeRemaining, 3.5);
    assert.equal(s.cooldownRemaining, 15);
    assert.equal(canActivateAbility(s, GALIX_SPEC), false);

    const multDuring = getOverdriveMultipliers(s, GALIX_SPEC);
    assert.equal(multDuring.active, true);
    assert.ok(multDuring.speedMult > 1.2);
    assert.ok(multDuring.accelMult > 1.3);

    stepAbilityState(s, 3.6);
    assert.equal(s.activeRemaining, 0);
    assert.equal(getOverdriveMultipliers(s, GALIX_SPEC).active, false);
    assert.ok(s.cooldownRemaining > 11);
    assert.equal(canActivateAbility(s, GALIX_SPEC), false);

    stepAbilityState(s, 12);
    assert.equal(s.cooldownRemaining, 0);
    assert.equal(canActivateAbility(s, GALIX_SPEC), true);
  });

  it('conceals tanks and blocks LOS inside active smoke clouds', () => {
    const clouds = createSmokeRing(100, 0, 200, 0, 10, 4.5, 6);
    assert.equal(clouds.length, 7);
    assert.equal(isTankConcealedBySmoke(clouds, 100, 200, 11), true);
    assert.equal(isTankConcealedBySmoke(clouds, 130, 200, 11), false);
    assert.equal(isLineBlockedBySmoke(clouds, 70, 200, 130, 200, 11), true);
    assert.equal(isLineBlockedBySmoke(clouds, 70, 240, 130, 240, 11), false);

    // Expired smoke no longer blocks
    assert.equal(isLineBlockedBySmoke(clouds, 70, 200, 130, 200, 15), false);
    pruneSmokeClouds(clouds, 15);
    assert.equal(clouds.length, 0);
  });

  it('computes parabolic GALIX grenade trajectories and uses expanded 8.5s / 9.5m Leclerc smoke', () => {
    const start = computeGalixArcPosition(0, 2, 0, 6, 0.5, 8, 0, 3.6);
    assert.deepEqual(start, { x: 0, y: 2, z: 0 });
    const mid = computeGalixArcPosition(0, 2, 0, 6, 0.5, 8, 0.5, 3.6);
    assert.equal(mid.x, 3);
    assert.ok(Math.abs(mid.y - (1.25 + 3.6)) < 1e-6);
    assert.equal(mid.z, 4);
    const end = computeGalixArcPosition(0, 2, 0, 6, 0.5, 8, 1, 3.6);
    assert.deepEqual(end, { x: 6, y: 0.5, z: 8 });

    const leclerc = getTankSpec('leclerc');
    assert.equal(leclerc.ability?.smokeDuration, 8.5);
    assert.equal(leclerc.ability?.smokeRadius, 9.5);
  });
});

describe('DM63/DM73 APFSDS ability', () => {
  it('primes next cannon shot, ignores armor & APS, and starts 15s cooldown on fire', () => {
    const s = createAbilityState();
    const act = activateAbility(s, DM63_SPEC);
    assert.equal(act.activated, true);
    assert.equal(act.primed, true);
    assert.equal(s.cooldownRemaining, 0);
    assert.equal(canActivateAbility(s, DM63_SPEC), false);

    const shotLow = consumePrimedShot(s, DM63_SPEC, 930, () => 0);
    assert.equal(shotLow.active, true);
    assert.equal(shotLow.damage, 500);
    assert.equal(shotLow.ignoreArmor, true);
    assert.equal(shotLow.ignoreAps, true);
    assert.equal(shotLow.muzzleVelocity, 1160);
    assert.equal(s.primed, false);
    assert.equal(s.cooldownRemaining, 15);

    // Second shot without priming does not trigger DM63
    const normalShot = consumePrimedShot(s, DM63_SPEC, 930);
    assert.equal(normalShot.active, false);

    // Reset restores ready state
    resetAbilityState(s);
    assert.equal(canActivateAbility(s, DM63_SPEC), true);
    activateAbility(s, DM63_SPEC);
    const shotHigh = consumePrimedShot(s, DM63_SPEC, 930, () => 1);
    assert.equal(shotHigh.damage, 550);
  });
});

describe('M1A2 SEP Thermal Sight & AP Barrage abilities', () => {
  it('activates Thermal Sight Gen-2 for 15s with 30s cooldown', () => {
    const abrams = getTankSpec('m1a2sep');
    assert.equal(abrams.ability?.type, 'thermal_sight');
    const s = createAbilityState();
    assert.equal(isThermalActive(s, abrams.ability), false);

    const res = activateAbility(s, abrams.ability);
    assert.equal(res.activated, true);
    assert.equal(res.type, 'thermal_sight');
    assert.equal(isThermalActive(s, abrams.ability), true);
    assert.equal(s.activeRemaining, 15);
    assert.equal(s.cooldownRemaining, 30);

    stepAbilityState(s, 15.1);
    assert.equal(isThermalActive(s, abrams.ability), false);
    assert.equal(canActivateAbility(s, abrams.ability), false);
    stepAbilityState(s, 15);
    assert.equal(canActivateAbility(s, abrams.ability), true);
  });

  it('activates AP Barrage [G] boosting reload speed +35% and penetration +50% for 6s', () => {
    const abrams = getTankSpec('m1a2sep');
    assert.equal(abrams.secondaryAbility?.type, 'ap_barrage');
    const s = createAbilityState();
    assert.deepEqual(getBarrageMultipliers(s, abrams.secondaryAbility), {
      active: false,
      reloadMult: 1,
      penMult: 1,
    });

    const res = activateAbility(s, abrams.secondaryAbility);
    assert.equal(res.activated, true);
    assert.equal(res.type, 'ap_barrage');
    assert.deepEqual(getBarrageMultipliers(s, abrams.secondaryAbility), {
      active: true,
      reloadMult: 0.65,
      penMult: 1.5,
    });

    stepAbilityState(s, 6.1);
    assert.equal(getBarrageMultipliers(s, abrams.secondaryAbility).active, false);
    assert.equal(canActivateAbility(s, abrams.secondaryAbility), false);
    stepAbilityState(s, 12);
    assert.equal(canActivateAbility(s, abrams.secondaryAbility), true);
  });
});

describe('K2 Black Panther KSTAM Top-Attack & Splash ability', () => {
  it('locks red -> green over 1.5s, cancels cleanly on early release, and launches for 500 dmg + enemy-only 10m splash', () => {
    const k2 = getTankSpec('k2');
    assert.equal(k2.ability?.type, 'kstam_missile');
    const s = createAbilityState();

    const act = activateAbility(s, k2.ability);
    assert.equal(act.activated, true);
    assert.equal(act.primed, true);
    assert.equal(s.cooldownRemaining, 0);

    // Partial lock remains red and resets to 0 on early release without consuming cooldown
    const stepMid = stepKstamLock(0, true, true, 0.9, 1.5);
    assert.equal(stepMid.color, 'red');
    assert.equal(stepMid.locked, false);
    const cancelled = stepKstamLock(stepMid.progress, true, false, 0.016, 1.5);
    assert.equal(cancelled.progress, 0);
    assert.equal(s.primed, true);
    assert.equal(s.cooldownRemaining, 0);

    // Full 1.5s lock turns green
    const stepDone = stepKstamLock(stepMid.progress, true, true, 0.7, 1.5);
    assert.equal(stepDone.color, 'green');
    assert.equal(stepDone.locked, true);

    const launch = consumeKstamLaunch(s, k2.ability);
    assert.equal(launch.launched, true);
    assert.equal(launch.damage, 500);
    assert.equal(launch.splashRadius, 10);
    assert.equal(s.primed, false);
    assert.equal(s.cooldownRemaining, 18);

    // Splash damages enemies within 10m and deals strictly 0 damage to allies/self
    assert.ok(computeKstamSplashDamage(0, 10, 280, false) === 280);
    assert.ok(computeKstamSplashDamage(5, 10, 280, false) > 0);
    assert.equal(computeKstamSplashDamage(10.5, 10, 280, false), 0);
    assert.equal(computeKstamSplashDamage(2, 10, 280, true), 0);
    assert.equal(computeKstamSplashDamage(0, 10, 280, true), 0);
  });
});

describe('T-14 Armata Afghanit 360° APS ability', () => {
  it('activates for 3s on a 16s cooldown and reports active state cleanly', () => {
    const t14 = getTankSpec('t14armata');
    assert.equal(t14.ability?.type, 'afghanit_shield');
    const s = createAbilityState();
    assert.equal(isAfghanitActive(s, t14.ability), false);

    const res = activateAbility(s, t14.ability);
    assert.equal(res.activated, true);
    assert.equal(res.type, 'afghanit_shield');
    assert.equal(s.activeRemaining, 3);
    assert.equal(s.cooldownRemaining, 16);
    assert.equal(isAfghanitActive(s, t14.ability), true);
    assert.equal(canActivateAbility(s, t14.ability), false);

    stepAbilityState(s, 3.1);
    assert.equal(isAfghanitActive(s, t14.ability), false);
    assert.equal(canActivateAbility(s, t14.ability), false);

    stepAbilityState(s, 13);
    assert.equal(canActivateAbility(s, t14.ability), true);
  });
});

describe('M1A2 SEPv3 Trophy Reflect [E] & AMP Homing [G] abilities', () => {
  it('activates Trophy Reflect for 10s with 25s cooldown', () => {
    const sepv3 = getTankSpec('m1a2sepv3');
    assert.equal(sepv3.ability?.type, 'trophy_reflect');
    const s = createAbilityState();
    assert.equal(isTrophyReflectActive(s, sepv3.ability), false);

    const res = activateAbility(s, sepv3.ability);
    assert.equal(res.activated, true);
    assert.equal(res.type, 'trophy_reflect');
    assert.equal(s.activeRemaining, 10);
    assert.equal(s.cooldownRemaining, 25);
    assert.equal(isTrophyReflectActive(s, sepv3.ability), true);

    stepAbilityState(s, 10.1);
    assert.equal(isTrophyReflectActive(s, sepv3.ability), false);
    assert.equal(canActivateAbility(s, sepv3.ability), false);

    stepAbilityState(s, 15);
    assert.equal(canActivateAbility(s, sepv3.ability), true);
  });

  it('launches AMP homing on 15s cooldown, locks nearest alive enemy, and deals 40 AoE splash to enemies only', () => {
    const sepv3 = getTankSpec('m1a2sepv3');
    assert.equal(sepv3.secondaryAbility?.type, 'amp_homing');
    const s = createAbilityState();

    const res = activateAbility(s, sepv3.secondaryAbility);
    assert.equal(res.activated, true);
    assert.equal(res.type, 'amp_homing');
    assert.equal(s.cooldownRemaining, 15);

    const idx = findNearestEnemyIndex(0, 0, 'A', [
      { alive: true, team: 'A', x: 5, z: 5 },     // ally closer -> ignore
      { alive: false, team: 'B', x: 8, z: 0 },    // dead enemy -> ignore
      { alive: true, team: 'B', x: 40, z: 30 },   // enemy dist 50
      { alive: true, team: 'B', x: 18, z: 0 },    // nearest alive enemy
    ]);
    assert.equal(idx, 3);

    assert.equal(computeAmpSplashDamage(0, 5, 40, false), 40);
    assert.equal(computeAmpSplashDamage(4.9, 5, 40, false), 40);
    assert.equal(computeAmpSplashDamage(5.2, 5, 40, false), 0);
    assert.equal(computeAmpSplashDamage(2.0, 5, 40, true), 0);
  });

  it('steers AMP missile cleanly over tall hills and dives onto targets tucked behind crests', () => {
    const simulateAmpShot = (
      start: [number, number, number],
      target: [number, number, number],
      surfaceAt: (x: number, z: number) => number,
    ) => {
      const launch = computeAmpLaunchDirection(
        start[0],
        start[1],
        start[2],
        0,
        0,
        1,
        target[0],
        target[1],
        target[2],
        surfaceAt,
      );
      let px = start[0];
      let py = start[1];
      let pz = start[2];
      let vx = launch.x * 132;
      let vy = launch.y * 132;
      let vz = launch.z * 132;
      let elapsed = 0;
      const dt = 1 / 60;
      let hit = false;
      let groundCrash = false;
      let maxAltitude = py;

      for (let step = 0; step < 500; step++) {
        elapsed += dt;
        const g = computeAmpGuidance({
          posX: px,
          posY: py,
          posZ: pz,
          velX: vx,
          velY: vy,
          velZ: vz,
          targetX: target[0],
          targetY: target[1],
          targetZ: target[2],
          elapsed,
          dt,
          sampleSurfaceY: surfaceAt,
        });
        vx = g.velX;
        vy = g.velY;
        vz = g.velZ;
        px += vx * dt;
        py += vy * dt;
        pz += vz * dt;
        maxAltitude = Math.max(maxAltitude, py);

        const distToTarget = Math.hypot(target[0] - px, target[1] - py, target[2] - pz);
        if (distToTarget <= 2.6) {
          hit = true;
          break;
        }
        if (py <= surfaceAt(px, pz)) {
          groundCrash = true;
          break;
        }
      }
      return { hit, groundCrash, maxAltitude };
    };

    // Case 1: 32m hill directly between shooter and target
    const ridgeSurface = (_x: number, z: number) => 32 * Math.exp(-(z * z) / (38 * 38));
    const res1 = simulateAmpShot([0, 2.2, -130], [0, 1.25, 130], ridgeSurface);
    assert.equal(res1.groundCrash, false);
    assert.equal(res1.hit, true);
    assert.ok(res1.maxAltitude > 35);

    // Case 2: Steep close hill right in front of shooter & enemy tucked 24m behind crest
    const steepHill = (_x: number, z: number) => 28 * Math.exp(-(z * z) / (22 * 22));
    const res2 = simulateAmpShot([0, 2.2, -40], [0, ridgeOrHillY(steepHill, 0, 24) + 1.25, 24], steepHill);
    assert.equal(res2.groundCrash, false);
    assert.equal(res2.hit, true);

    // Case 3: Real Hills map terrain between south & north approaches
    const res3 = simulateAmpShot(
      [15, heightAt(15, -240) + 2.2, -240],
      [-20, heightAt(-20, 180) + 1.25, 180],
      heightAt,
    );
    assert.equal(res3.groundCrash, false);
    assert.equal(res3.hit, true);
  });
});

function ridgeOrHillY(fn: (x: number, z: number) => number, x: number, z: number): number {
  return fn(x, z);
}

describe('PT-SAU Ambush AP ability', () => {
  it('primes next shot with 130 dmg, 1120 m/s, 1.55x pen multiplier, and 16s cooldown while respecting armor/APS', () => {
    const ptSau = getTankSpec('pt_sau');
    assert.equal(ptSau.ability?.type, 'ambush_ap');
    const s = createAbilityState();
    assert.equal(canActivateAbility(s, ptSau.ability), true);

    const act = activateAbility(s, ptSau.ability);
    assert.equal(act.activated, true);
    assert.equal(act.primed, true);
    assert.equal(s.cooldownRemaining, 0);
    assert.equal(canActivateAbility(s, ptSau.ability), false);

    const shot = consumePrimedShot(s, ptSau.ability, ptSau.muzzleVelocity);
    assert.equal(shot.active, true);
    assert.equal(shot.shellType, 'AMBUSH_AP');
    assert.equal(shot.damage, 130);
    assert.equal(shot.muzzleVelocity, 1120);
    assert.equal(shot.penMult, 1.55);
    assert.equal(shot.ignoreArmor, false);
    assert.equal(shot.ignoreAps, false);
    assert.equal(s.primed, false);
    assert.equal(s.cooldownRemaining, 16);

    const nextShot = consumePrimedShot(s, ptSau.ability, ptSau.muzzleVelocity);
    assert.equal(nextShot.active, false);
    assert.equal(nextShot.penMult, 1);
  });
});

describe('SPG Artillery abilities, HE splash, ambush stealth, solver & bot pool', () => {
  it('primes and consumes coalition_barrage, archer_mrsi, and paladin_excalibur cleanly', () => {
    const koalitsiya = getTankSpec('koalitsiya_sv');
    const archer = getTankSpec('archer');
    const paladin = getTankSpec('m109a6_paladin');

    const s1 = createAbilityState();
    assert.equal(activateAbility(s1, koalitsiya.ability).primed, true);
    const shot1 = consumePrimedShot(s1, koalitsiya.ability, koalitsiya.muzzleVelocity);
    assert.equal(shot1.shellType, 'COALITION_BARRAGE');
    assert.equal(shot1.burstCount, 3);
    assert.equal(shot1.burstInterval, 0.8);
    assert.equal(shot1.damage, 50);
    assert.equal(shot1.splashDamage, 30);
    assert.equal(shot1.splashRadius, 5);
    assert.equal(s1.cooldownRemaining, 20);

    const s2 = createAbilityState();
    assert.equal(activateAbility(s2, archer.ability).primed, true);
    const shot2 = consumePrimedShot(s2, archer.ability, archer.muzzleVelocity);
    assert.equal(shot2.shellType, 'ARCHER_MRSI');
    assert.equal(shot2.burstCount, 4);
    assert.equal(shot2.burstInterval, 0.5);
    assert.equal(shot2.damage, 80);
    assert.equal(shot2.splashDamage, 40);
    assert.equal(shot2.splashRadius, 10);
    assert.equal(s2.cooldownRemaining, 22);

    const s3 = createAbilityState();
    assert.equal(activateAbility(s3, paladin.ability).primed, true);
    const shot3 = consumePrimedShot(s3, paladin.ability, paladin.muzzleVelocity);
    assert.equal(shot3.shellType, 'PALADIN_EXCALIBUR');
    assert.equal(shot3.damage, 135);
    assert.equal(shot3.pinpoint, true);
    assert.equal(shot3.penMult, 1.35);
    assert.equal(shot3.splashDamage, 50);
    assert.equal(shot3.splashRadius, 5);
    assert.equal(s3.cooldownRemaining, 20);
  });

  it('computes HE splash with smooth falloff, open-top bonus, and zero friendly fire', () => {
    assert.equal(computeHeSplashDamage(1.5, 8, 45, false, 1), 45);
    const edgeDmg = computeHeSplashDamage(8, 8, 45, false, 1);
    assert.ok(edgeDmg > 0 && edgeDmg < 45);
    assert.equal(computeHeSplashDamage(8.2, 8, 45, false, 1), 0);
    assert.equal(computeHeSplashDamage(1.0, 8, 45, true, 1), 0);
    assert.equal(computeHeSplashDamage(1.0, 8, 45, false, 1.45), Math.round(45 * 1.45));
  });

  it('enforces Marder II ambush stealth based on proximity, firing exposure, and observer vision', () => {
    assert.equal(
      isVehicleVisibleToObserver({
        observerX: 0,
        observerZ: 0,
        targetX: 0,
        targetZ: 220,
        targetAmbushStealth: true,
        targetRecentlyFired: false,
        hasDirectLos: true,
      }),
      false,
    );
    assert.equal(
      isVehicleVisibleToObserver({
        observerX: 0,
        observerZ: 0,
        targetX: 0,
        targetZ: 55,
        targetAmbushStealth: true,
        targetRecentlyFired: false,
        hasDirectLos: true,
      }),
      true,
    );
    assert.equal(
      isVehicleVisibleToObserver({
        observerX: 0,
        observerZ: 0,
        targetX: 0,
        targetZ: 110,
        targetAmbushStealth: true,
        targetRecentlyFired: true,
        hasDirectLos: true,
      }),
      true,
    );
  });

  it('solves drag-compensated high-arc trajectories hitting target accurately at requested flightTime', () => {
    const grav = 18;
    const dragK = 6e-5;
    const target = { x: 240, y: 12, z: -180 };
    const start = { x: 0, y: 3, z: 0 };
    const T = 3.2;
    const sol = solveArtilleryVelocity(start.x, start.y, start.z, target.x, target.y, target.z, T, grav, dragK);
    let px = start.x;
    let py = start.y;
    let pz = start.z;
    let vx = sol.vx;
    let vy = sol.vy;
    let vz = sol.vz;
    const steps = 128;
    const dt = T / steps;
    for (let i = 0; i < steps; i++) {
      const sp = Math.hypot(vx, vy, vz);
      const damp = Math.max(0, 1 - dragK * sp * dt);
      vx *= damp;
      vy = vy * damp - grav * dt;
      vz *= damp;
      px += vx * dt;
      py += vy * dt;
      pz += vz * dt;
    }
    const err = Math.hypot(px - target.x, py - target.y, pz - target.z);
    assert.ok(err < 1.2, `expected artillery trajectory error < 1.2m, got ${err}`);
  });

  it('restricts bot tank pool to standard tanks and PT-SAU (never spawning bots in new SPGs)', () => {
    const forbidden = new Set([
      'marder_ii',
      'su14_2',
      'm109a6_paladin',
      'gct_auf1',
      'koalitsiya_sv',
      'archer',
      'katyusha',
    ]);
    for (let i = 0; i < 400; i++) {
      const id = pickRandomBotTankId();
      assert.equal(forbidden.has(id), false, `bot pool must not pick ${id}`);
    }
  });

  it('configures BM-13 Katyusha stats, abilities, dead zone, recon range, homing flight, and 3 blast zones', () => {
    const kat = getTankSpec('katyusha');
    assert.equal(kat.category, 'artillery');
    assert.equal(kat.maxHp, 75);
    assert.equal(kat.maxSpeedKmh, 65);
    assert.equal(kat.reload, 25);
    assert.equal(kat.noMg, true);
    assert.equal(kat.salvoCount, 10);
    assert.equal(kat.salvoFlightTime, 2.5);
    assert.equal(kat.minFireRange, 60);
    assert.ok(getVehiclesByCategory('artillery').some((v) => v.id === 'katyusha'));

    // [E] Overdrive: +20% speed for 5s, 18s cooldown (~78 km/h)
    const ab1 = createAbilityState();
    const res1 = activateAbility(ab1, kat.ability);
    assert.equal(res1.activated, true);
    assert.equal(res1.type, 'katyusha_overdrive');
    assert.ok(Math.abs(getOverdriveMultipliers(ab1, kat.ability).speedMult - 1.2) < 1e-6);
    assert.equal(ab1.activeRemaining, 5);
    assert.equal(ab1.cooldownRemaining, 18);

    // [F] Recon: 8s duration, 25s cooldown, scans 60..10000m
    assert.equal(kat.secondaryAbility?.key, 'F');
    const ab2 = createAbilityState();
    const res2 = activateAbility(ab2, kat.secondaryAbility);
    assert.equal(res2.activated, true);
    assert.equal(res2.type, 'katyusha_recon');
    assert.equal(isKatyushaReconActive(ab2, kat.secondaryAbility), true);
    assert.equal(ab2.activeRemaining, 8);
    assert.equal(ab2.cooldownRemaining, 25);
    assert.equal(isKatyushaReconEnemyInRange(59.5, 60, 10000), false);
    assert.equal(isKatyushaReconEnemyInRange(60, 60, 10000), true);
    assert.equal(isKatyushaReconEnemyInRange(5000, 60, 10000), true);
    assert.equal(isKatyushaReconEnemyInRange(10001, 60, 10000), false);

    // Dead zone protection (< 60m)
    assert.equal(isKatyushaTargetInDeadZone(35, kat.minFireRange ?? 60), true);
    assert.equal(isKatyushaTargetInDeadZone(60, kat.minFireRange ?? 60), false);

    // Homing flight time stays between 1.0s and 2.0s
    const tNear = computeKatyushaHomingFlightTime(80);
    const tMid = computeKatyushaHomingFlightTime(800);
    const tFar = computeKatyushaHomingFlightTime(5000);
    assert.ok(tNear >= 1.0 && tNear <= 2.0);
    assert.ok(tMid >= 1.0 && tMid <= 2.0);
    assert.ok(tFar >= 1.0 && tFar <= 2.0);

    // 3 blast zones: <=30m lethal oneshot, 30..40m -50 HP, 40..50m -35 HP, >50m 0, friendly 0
    assert.ok(computeKatyushaZoneDamage(12, false, 320) >= 320);
    assert.ok(computeKatyushaZoneDamage(30, false, 200) >= 200);
    assert.equal(computeKatyushaZoneDamage(35, false, 200), 50);
    assert.equal(computeKatyushaZoneDamage(40, false, 200), 50);
    assert.equal(computeKatyushaZoneDamage(45, false, 200), 35);
    assert.equal(computeKatyushaZoneDamage(50, false, 200), 35);
    assert.equal(computeKatyushaZoneDamage(50.5, false, 200), 0);
    assert.equal(computeKatyushaZoneDamage(5, true, 200), 0);
  });
});

