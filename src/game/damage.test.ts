import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getTankSpec,
  getSelectedTankId,
  setSelectedTankId,
  DEFAULT_TANK_ID,
  getAllTanks,
  getVehiclesByCategory,
  getTankPowerRating,
  computeBalancedPrice,
  MIN_PAID_TANK_PRICE,
  MAX_TANK_PRICE,
} from './tanks';
import { BARREL_HITBOX_BOUNDS, SKY_EASTER_MSG, isPointInBarrelZone, isShotIntoSky, resolveHit } from './damage';
import { computeHullGroundPose, stepTurretAngles } from './tank';

test('All 24 catalog vehicles are sorted by Hangar price and balanced tanks match combat power curve', () => {
  const tanks = getAllTanks();
  assert.equal(tanks.length, 24);
  assert.deepEqual(
    tanks.map((t) => [t.id, t.name]),
    [
      ['t55', 'Т-55'],
      ['m60a3', 'M60A3 Patton'],
      ['t62m', 'Т-62М'],
      ['t72b3', 'Т-72Б3'],
      ['pt_sau', 'Противотанковая САУ'],
      ['leopard2a4', 'Leopard 2A4'],
      ['ztz96a', 'ZTZ-96A'],
      ['m1a1', 'M1A1 Abrams'],
      ['t90m', 'Т-90М'],
      ['challenger2', 'Challenger 2'],
      ['t14armata', 'Т-14 «Армата»'],
      ['marder_ii', 'САУ «Мардер» II'],
      ['merkava4', 'Merkava Mk.4'],
      ['leclerc', 'AMX-56 Leclerc'],
      ['leopard2a7v', 'Leopard 2A7V'],
      ['su14_2', 'СУ-14-2'],
      ['k2', 'K2 Black Panther'],
      ['m1a2sep', 'M1A2 SEP (Abrams)'],
      ['m109a6_paladin', 'M109A6 «Paladin»'],
      ['gct_auf1', 'GCT AUF1 (AMX-30 AuF1)'],
      ['katyusha', 'БМ-13 «Катюша»'],
      ['koalitsiya_sv', '2С35 «Коалиция-СВ»'],
      ['archer', 'САУ «Archer» FH77BW L52'],
      ['m1a2sepv3', 'M1A2 SEPv3 Abrams'],
    ],
  );

  assert.equal(tanks[0].priceSilver, 0);
  const balancedPaid = tanks.filter((t) => t.id !== 't55' && !t.fixedPrice);
  assert.equal(balancedPaid[0].priceSilver, MIN_PAID_TANK_PRICE);
  assert.equal(balancedPaid[balancedPaid.length - 1].priceSilver, MAX_TANK_PRICE);

  for (let i = 1; i < tanks.length; i++) {
    assert.ok(
      tanks[i - 1].priceSilver < tanks[i].priceSilver,
      `expected ${tanks[i - 1].id} (${tanks[i - 1].priceSilver}) < ${tanks[i].id} (${tanks[i].priceSilver}) in Hangar price order`,
    );
  }

  const minPaidPower = getTankPowerRating(balancedPaid[0]);
  const maxPaidPower = getTankPowerRating(balancedPaid[balancedPaid.length - 1]);
  for (let i = 0; i < balancedPaid.length; i++) {
    if (i > 0) {
      assert.ok(
        getTankPowerRating(balancedPaid[i - 1]) < getTankPowerRating(balancedPaid[i]),
        `expected ${balancedPaid[i - 1].id} < ${balancedPaid[i].id} in balanced power order`,
      );
    }
    assert.equal(
      balancedPaid[i].priceSilver,
      computeBalancedPrice(getTankPowerRating(balancedPaid[i]), minPaidPower, maxPaidPower),
      `${balancedPaid[i].id} price must strictly match balanced combat power formula`,
    );
  }

  const t55 = getTankSpec(DEFAULT_TANK_ID);
  assert.equal(t55.maxSpeedKmh, 50);
  assert.ok(Math.abs(t55.maxSpeed * 3.6 - 50) < 0.01);
  assert.equal(t55.reload, 4.0);
  assert.equal(t55.maxRange, 400);
  assert.equal(t55.gunDamage, 60);
  assert.equal(t55.armor.hullFront, 200);
  assert.equal(getSelectedTankId(), 't55');
  assert.equal(setSelectedTankId('t55'), 't55');

  const m60 = getTankSpec('m60a3');
  assert.equal(m60.priceSilver, 1500);
  assert.equal(m60.maxSpeedKmh, 48);
  assert.ok(Math.abs(m60.maxSpeed * 3.6 - 48) < 0.01);
  assert.equal(m60.reload, 3.5);
  assert.equal(m60.maxRange, 500);
  assert.equal(m60.gunDamage, 55);
  assert.ok(m60.damage.fuel >= m60.maxHp);

  const t62m = getTankSpec('t62m');
  assert.equal(t62m.priceSilver, 2300);
  assert.equal(t62m.maxSpeedKmh, 50);
  assert.ok(Math.abs(t62m.maxSpeed * 3.6 - 50) < 0.01);
  assert.equal(t62m.reload, 3.5);
  assert.equal(t62m.maxRange, 550);
  assert.equal(t62m.gunDamage, 60);
  assert.ok(t62m.gunDamage >= t55.gunDamage && t62m.gunDamage >= m60.gunDamage);
  assert.ok(t62m.damage.fuel >= t62m.maxHp);

  const t72b3 = getTankSpec('t72b3');
  assert.equal(t72b3.priceSilver, 4500);
  assert.equal(t72b3.maxSpeedKmh, 60);
  assert.ok(Math.abs(t72b3.maxSpeed * 3.6 - 60) < 0.01);
  assert.equal(t72b3.reload, 3.6);
  assert.equal(t72b3.maxRange, 600);
  assert.equal(t72b3.gunDamage, 65);
  assert.ok(t72b3.damage.fuel >= t72b3.maxHp);

  const leo = getTankSpec('leopard2a4');
  assert.equal(leo.priceSilver, 11500);
  assert.equal(leo.maxSpeedKmh, 65);
  assert.ok(Math.abs(leo.maxSpeed * 3.6 - 65) < 0.01);
  assert.equal(leo.reload, 3.0);
  assert.equal(leo.maxRange, 650);
  assert.equal(leo.gunDamage, 70);
  assert.ok(leo.damage.fuel >= leo.maxHp);

  const ztz96a = getTankSpec('ztz96a');
  assert.equal(ztz96a.priceSilver, 12300);
  assert.equal(ztz96a.maxSpeedKmh, 65);
  assert.ok(Math.abs(ztz96a.maxSpeed * 3.6 - 65) < 0.01);
  assert.equal(ztz96a.reload, 3.5);
  assert.equal(ztz96a.maxRange, 700);
  assert.equal(ztz96a.gunDamage, 80);
  assert.deepEqual(ztz96a.frontDamageRange, [25, 30]);
  assert.ok(ztz96a.damage.fuel >= ztz96a.maxHp);

  const m1a1 = getTankSpec('m1a1');
  assert.equal(m1a1.priceSilver, 12500);
  assert.equal(m1a1.maxSpeedKmh, 70);
  assert.ok(Math.abs(m1a1.maxSpeed * 3.6 - 70) < 0.01);
  assert.equal(m1a1.reload, 2.9);
  assert.equal(m1a1.maxRange, 680);
  assert.equal(m1a1.gunDamage, 70);
  assert.deepEqual(m1a1.frontDamageRange, [25, 35]);
  assert.ok(m1a1.damage.fuel >= m1a1.maxHp);

  const t90m = getTankSpec('t90m');
  assert.equal(t90m.priceSilver, 16800);
  assert.equal(t90m.maxSpeedKmh, 70);
  assert.ok(Math.abs(t90m.maxSpeed * 3.6 - 70) < 0.01);
  assert.equal(t90m.reload, 3.0);
  assert.equal(t90m.maxRange, 730);
  assert.equal(t90m.gunDamage, 75);
  assert.deepEqual(t90m.frontDamageRange, [20, 28]);
  assert.ok(t90m.damage.fuel >= t90m.maxHp);

  const challenger2 = getTankSpec('challenger2');
  assert.equal(challenger2.priceSilver, 19000);
  assert.equal(challenger2.maxSpeedKmh, 55);
  assert.ok(Math.abs(challenger2.maxSpeed * 3.6 - 55) < 0.01);
  assert.equal(challenger2.reload, 4.0);
  assert.equal(challenger2.maxRange, 750);
  assert.equal(challenger2.gunDamage, 90);
  assert.equal(challenger2.maxHp, 135);
  assert.deepEqual(challenger2.frontDamageRange, [18, 25]);
  assert.ok(challenger2.damage.fuel >= challenger2.maxHp);

  const merkava4 = getTankSpec('merkava4');
  assert.equal(merkava4.priceSilver, 65600);
  assert.equal(merkava4.maxSpeedKmh, 85);
  assert.ok(Math.abs(merkava4.maxSpeed * 3.6 - 85) < 0.01);
  assert.equal(merkava4.reload, 2.5);
  assert.equal(merkava4.maxRange, 750);
  assert.equal(merkava4.gunDamage, 82);
  assert.equal(merkava4.maxHp, 155);
  assert.deepEqual(merkava4.frontDamageRange, [16, 24]);
  assert.equal(merkava4.stabilized, true);
  assert.ok((merkava4.accelBoost ?? 1) > 1);
  assert.ok((merkava4.pivotBoost ?? 1) > 1);
  assert.deepEqual(merkava4.aps, { cooldownMin: 15, cooldownMax: 20, interceptRadius: 6.5 });
  assert.ok(merkava4.damage.fuel >= merkava4.maxHp);

  const leclerc = getTankSpec('leclerc');
  assert.equal(leclerc.priceSilver, 69300);
  assert.equal(leclerc.maxSpeedKmh, 100);
  assert.ok(Math.abs(leclerc.maxSpeed * 3.6 - 100) < 0.01);
  assert.equal(leclerc.reload, 2.5);
  assert.equal(leclerc.maxRange, 780);
  assert.equal(leclerc.gunDamage, 85);
  assert.equal(leclerc.maxHp, 140);
  assert.deepEqual(leclerc.frontDamageRange, [26, 36]);
  assert.equal(leclerc.stabilized, true);
  assert.equal(leclerc.ability?.type, 'galix_overdrive');
  assert.equal(leclerc.ability?.cooldown, 15);
  assert.ok(leclerc.damage.fuel >= leclerc.maxHp);

  const leo7 = getTankSpec('leopard2a7v');
  assert.equal(leo7.priceSilver, 76200);
  assert.equal(leo7.maxSpeedKmh, 85);
  assert.ok(Math.abs(leo7.maxSpeed * 3.6 - 85) < 0.01);
  assert.equal(leo7.reload, 3.2);
  assert.equal(leo7.maxRange, 820);
  assert.equal(leo7.gunDamage, 95);
  assert.equal(leo7.maxHp, 150);
  assert.deepEqual(leo7.frontDamageRange, [18, 25]);
  assert.equal(leo7.stabilized, true);
  assert.equal(leo7.ability?.type, 'dm63_apfsds');
  assert.equal(leo7.ability?.cooldown, 15);
  assert.equal(leo7.ability?.damageMin, 500);
  assert.equal(leo7.ability?.damageMax, 550);
  assert.ok(leo7.damage.fuel >= leo7.maxHp);

  const k2 = getTankSpec('k2');
  assert.equal(k2.priceSilver, 105900);
  assert.equal(k2.maxSpeedKmh, 85);
  assert.equal(k2.reload, 2.5);
  assert.equal(k2.gunDamage, 110);
  assert.equal(k2.maxHp, 140);
  assert.equal(k2.stabilized, true);
  assert.equal(k2.adaptiveSuspension, true);
  assert.equal(k2.ability?.type, 'kstam_missile');
  assert.equal(k2.ability?.damage, 500);
  assert.equal(k2.ability?.splashRadius, 10);
  assert.ok(k2.damage.fuel >= k2.maxHp);

  const m1a2sep = getTankSpec('m1a2sep');
  assert.equal(m1a2sep.priceSilver, 120000);
  assert.equal(m1a2sep.gunDamage, 100);
  assert.equal(m1a2sep.maxRange, 1500);
  assert.equal(m1a2sep.reload, 2.7);
  assert.equal(m1a2sep.maxHp, 180);
  assert.equal(m1a2sep.engineAudio, 'turbine');
  assert.equal(m1a2sep.ability?.type, 'thermal_sight');
  assert.equal(m1a2sep.secondaryAbility?.type, 'ap_barrage');
  assert.ok(m1a2sep.damage.fuel >= m1a2sep.maxHp);

  const t14 = getTankSpec('t14armata');
  assert.equal(t14.priceSilver, 27000);
  assert.equal(t14.fixedPrice, true);
  assert.equal(t14.gunDamage, 125);
  assert.equal(t14.reload, 1.9);
  assert.equal(t14.maxHp, 170);
  assert.equal(t14.maxSpeedKmh, 110);
  assert.equal(t14.turretDamageMult, 0.65);
  assert.equal(t14.ability?.type, 'afghanit_shield');
  assert.equal(t14.ability?.cooldown, 16);
  assert.equal(t14.ability?.duration, 3);

  const sepv3 = getTankSpec('m1a2sepv3');
  assert.equal(sepv3.priceSilver, 390000);
  assert.equal(sepv3.fixedPrice, true);
  assert.equal(sepv3.gunDamage, 150);
  assert.equal(sepv3.reload, 2.5);
  assert.equal(sepv3.maxHp, 200);
  assert.equal(sepv3.maxSpeedKmh, 91);
  assert.ok(sepv3.maxSpeedKmh < m1a2sep.maxSpeedKmh);
  assert.equal(sepv3.engineAudio, 'turbine');
  assert.equal(sepv3.ability?.type, 'trophy_reflect');
  assert.equal(sepv3.secondaryAbility?.type, 'amp_homing');
});

test('Damage depends on attacker gunDamage and target armor zone (Patton and T-62M)', () => {
  const t55 = getTankSpec('t55');
  const m60 = getTankSpec('m60a3');
  const t62m = getTankSpec('t62m');

  const t55Shell = { muzzleVelocity: t55.muzzleVelocity, penetrationMm: t55.penetrationMm, gunDamage: t55.gunDamage };
  const m60Shell = { muzzleVelocity: m60.muzzleVelocity, penetrationMm: m60.penetrationMm, gunDamage: m60.gunDamage };
  const t62Shell = { muzzleVelocity: t62m.muzzleVelocity, penetrationMm: t62m.penetrationMm, gunDamage: t62m.gunDamage };

  // M60A3 Patton hit by T-55 (60 dmg) -> 40 front, 60 side/rear; hit by Patton (55 dmg) -> 35 front, 55 side/rear
  const m60FrontFromT55 = resolveHit('hull', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, t55Shell, 495, 'hull', m60);
  assert.equal(m60FrontFromT55.result, 'pen');
  assert.equal(m60FrontFromT55.damage, 40);

  const m60SideFromPatton = resolveHit('hull', { x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, m60Shell, 480, 'hull', m60);
  assert.equal(m60SideFromPatton.result, 'pen');
  assert.equal(m60SideFromPatton.damage, 55);

  const m60Fuel = resolveHit('fuel', { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 1 }, m60Shell, 460, 'fuel', m60);
  assert.equal(m60Fuel.result, 'fuel');
  assert.ok(m60Fuel.damage >= m60.maxHp);

  // T-62M reinforced front takes 35-45 damage depending on enemy gun; side/rear takes full attacker base damage; fuel is oneshot
  const t62FrontFromPatton = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, m60Shell, 535, 'turret', t62m);
  assert.equal(t62FrontFromPatton.result, 'pen');
  assert.equal(t62FrontFromPatton.damage, 35);
  assert.ok(t62FrontFromPatton.damage >= 35 && t62FrontFromPatton.damage <= 45);

  const t62FrontFromT55 = resolveHit('hull', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, t55Shell, 498, 'hull', t62m);
  assert.equal(t62FrontFromT55.result, 'pen');
  assert.equal(t62FrontFromT55.damage, 40);
  assert.ok(t62FrontFromT55.damage >= 35 && t62FrontFromT55.damage <= 45);

  const t62FrontFromT62 = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, t62Shell, 575, 'turret', t62m);
  assert.equal(t62FrontFromT62.result, 'pen');
  assert.equal(t62FrontFromT62.damage, 44);
  assert.ok(t62FrontFromT62.damage >= 35 && t62FrontFromT62.damage <= 45);

  const t62SideFromT55 = resolveHit('hull', { x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, t55Shell, 460, 'hull', t62m);
  assert.equal(t62SideFromT55.result, 'pen');
  assert.equal(t62SideFromT55.damage, 60);

  const t62RearFromPatton = resolveHit('hull', { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 1 }, m60Shell, 480, 'hull', t62m);
  assert.equal(t62RearFromPatton.result, 'pen');
  assert.equal(t62RearFromPatton.damage, 55);

  const t62Fuel = resolveHit('fuel', { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 1 }, m60Shell, 450, 'fuel', t62m);
  assert.equal(t62Fuel.result, 'fuel');
  assert.ok(t62Fuel.damage >= t62m.maxHp);

  // T-72B3 Relikt front takes 30-40 damage depending on enemy gun; side/rear takes full attacker base damage; fuel is oneshot
  const t72b3 = getTankSpec('t72b3');
  const t72Shell = { muzzleVelocity: t72b3.muzzleVelocity, penetrationMm: t72b3.penetrationMm, gunDamage: t72b3.gunDamage };

  const t72FrontFromPatton = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, m60Shell, 535, 'turret', t72b3);
  assert.equal(t72FrontFromPatton.result, 'pen');
  assert.equal(t72FrontFromPatton.damage, 30);

  const t72FrontFromT55 = resolveHit('hull', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, t55Shell, 498, 'hull', t72b3);
  assert.equal(t72FrontFromT55.result, 'pen');
  assert.equal(t72FrontFromT55.damage, 35);

  const t72FrontFromT62 = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, t62Shell, 575, 'turret', t72b3);
  assert.equal(t72FrontFromT62.result, 'pen');
  assert.equal(t72FrontFromT62.damage, 35);

  const t72FrontFromT72 = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, t72Shell, 615, 'turret', t72b3);
  assert.equal(t72FrontFromT72.result, 'pen');
  assert.equal(t72FrontFromT72.damage, 40);

  const t72SideFromT55 = resolveHit('hull', { x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, t55Shell, 460, 'hull', t72b3);
  assert.equal(t72SideFromT55.result, 'pen');
  assert.equal(t72SideFromT55.damage, 60);

  const t72RearFromT72 = resolveHit('hull', { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 1 }, t72Shell, 580, 'hull', t72b3);
  assert.equal(t72RearFromT72.result, 'pen');
  assert.equal(t72RearFromT72.damage, 65);

  const t72Fuel = resolveHit('fuel', { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 1 }, m60Shell, 450, 'fuel', t72b3);
  assert.equal(t72Fuel.result, 'fuel');
  assert.ok(t72Fuel.damage >= t72b3.maxHp);

  // Leopard 2A4 composite front takes 30-35 damage depending on enemy gun; side/rear takes full attacker base damage; fuel is oneshot
  const leo = getTankSpec('leopard2a4');
  const leoShell = { muzzleVelocity: leo.muzzleVelocity, penetrationMm: leo.penetrationMm, gunDamage: leo.gunDamage };

  const leoFrontFromPatton = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, m60Shell, 535, 'turret', leo);
  assert.equal(leoFrontFromPatton.result, 'pen');
  assert.equal(leoFrontFromPatton.damage, 30);

  const leoFrontFromT55 = resolveHit('hull', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, t55Shell, 498, 'hull', leo);
  assert.equal(leoFrontFromT55.result, 'pen');
  assert.ok(leoFrontFromT55.damage >= 30 && leoFrontFromT55.damage <= 35);

  const leoFrontTurretFromT55 = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, t55Shell, 498, 'turret', leo);
  assert.equal(leoFrontTurretFromT55.result, 'pen');
  assert.ok(leoFrontTurretFromT55.damage >= 30 && leoFrontTurretFromT55.damage <= 35);

  const leoFrontFromT72 = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, t72Shell, 615, 'turret', leo);
  assert.equal(leoFrontFromT72.result, 'pen');
  assert.ok(leoFrontFromT72.damage >= 30 && leoFrontFromT72.damage <= 35);

  const leoFrontFromLeo = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, leoShell, 645, 'turret', leo);
  assert.equal(leoFrontFromLeo.result, 'pen');
  assert.equal(leoFrontFromLeo.damage, 35);

  const leoSideFromT55 = resolveHit('hull', { x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, t55Shell, 460, 'hull', leo);
  assert.equal(leoSideFromT55.result, 'pen');
  assert.equal(leoSideFromT55.damage, 60);

  const leoRearFromLeo = resolveHit('hull', { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 1 }, leoShell, 610, 'hull', leo);
  assert.equal(leoRearFromLeo.result, 'pen');
  assert.equal(leoRearFromLeo.damage, 70);

  const leoFuel = resolveHit('fuel', { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 1 }, m60Shell, 450, 'fuel', leo);
  assert.equal(leoFuel.result, 'fuel');
  assert.ok(leoFuel.damage >= leo.maxHp);
});

test('M1A1 Abrams, ZTZ-96A and T-90M reduce frontal damage, take full side/rear damage and die to a fuel hit', () => {
  const m1a1 = getTankSpec('m1a1');
  const ztz96a = getTankSpec('ztz96a');
  const t90m = getTankSpec('t90m');
  const strongShell = { muzzleVelocity: 750, penetrationMm: 420, gunDamage: 80 };
  const t55Shell = { muzzleVelocity: 500, penetrationMm: 240, gunDamage: 60 };

  const m1Front = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, strongShell, 745, 'turret', m1a1);
  assert.equal(m1Front.result, 'pen');
  assert.equal(m1Front.damage, 35);
  const m1HullFront = resolveHit('hull', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, strongShell, 745, 'hull', m1a1);
  assert.equal(m1HullFront.result, 'pen');
  assert.equal(m1HullFront.damage, 35);

  const ztzFront = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, strongShell, 745, 'turret', ztz96a);
  assert.equal(ztzFront.result, 'pen');
  assert.equal(ztzFront.damage, 30);

  const t90Front = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, strongShell, 745, 'turret', t90m);
  assert.equal(t90Front.result, 'pen');
  assert.equal(t90Front.damage, 28);

  // Old 100mm AP cannot punch the modern composite front
  const oldVsAbrams = resolveHit('hull', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, t55Shell, 498, 'hull', m1a1);
  assert.notEqual(oldVsAbrams.result, 'pen');

  for (const target of [m1a1, ztz96a, t90m]) {
    const side = resolveHit('hull', { x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, t55Shell, 460, 'hull', target);
    assert.equal(side.result, 'pen');
    assert.equal(side.damage, 60);

    const rear = resolveHit('hull', { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 1 }, t55Shell, 460, 'hull', target);
    assert.equal(rear.result, 'pen');
    assert.equal(rear.damage, 60);

    const fuel = resolveHit('fuel', { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 1 }, t55Shell, 440, 'fuel', target);
    assert.equal(fuel.result, 'fuel');
    assert.ok(fuel.damage >= target.maxHp);
  }
});

test('Merkava Mk.4 and Challenger 2 reduce frontal damage, take full side/rear damage, and die to a fuel hit', () => {
  const merkava4 = getTankSpec('merkava4');
  const challenger2 = getTankSpec('challenger2');
  const heavyShell = { muzzleVelocity: 780, penetrationMm: 420, gunDamage: 90 };
  const midShell = { muzzleVelocity: 500, penetrationMm: 240, gunDamage: 60 };

  const merkFrontHull = resolveHit('hull', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, heavyShell, 775, 'hull', merkava4);
  assert.equal(merkFrontHull.result, 'pen');
  assert.ok(merkFrontHull.damage >= 16 && merkFrontHull.damage <= 24);

  const challyFrontTurret = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, heavyShell, 775, 'turret', challenger2);
  assert.equal(challyFrontTurret.result, 'pen');
  assert.ok(challyFrontTurret.damage >= 18 && challyFrontTurret.damage <= 25);

  for (const target of [merkava4, challenger2]) {
    const side = resolveHit('hull', { x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, midShell, 460, 'hull', target);
    assert.equal(side.result, 'pen');
    assert.equal(side.damage, 60);

    const rear = resolveHit('hull', { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 1 }, heavyShell, 740, 'hull', target);
    assert.equal(rear.result, 'pen');
    assert.equal(rear.damage, 90);

    const fuel = resolveHit('fuel', { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 1 }, midShell, 440, 'fuel', target);
    assert.equal(fuel.result, 'fuel');
    assert.ok(fuel.damage >= target.maxHp);
  }
});

test('Leopard 2A7V and AMX-56 Leclerc armor resolution & DM63 APFSDS ignoreArmor bypass', () => {
  const leclerc = getTankSpec('leclerc');
  const leo7 = getTankSpec('leopard2a7v');
  const heavyShell = { muzzleVelocity: leo7.muzzleVelocity, penetrationMm: leo7.penetrationMm, gunDamage: leo7.gunDamage };

  const leclercFront = resolveHit('hull', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, heavyShell, 900, 'hull', leclerc);
  assert.equal(leclercFront.result, 'pen');
  assert.ok(leclercFront.damage >= 26 && leclercFront.damage <= 36);

  const leo7Front = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, heavyShell, 900, 'turret', leo7);
  assert.equal(leo7Front.result, 'pen');
  assert.ok(leo7Front.damage >= 18 && leo7Front.damage <= 25);

  const dm63Shell = {
    muzzleVelocity: 1180,
    penetrationMm: 9999,
    gunDamage: 528,
    fixedDamage: 528,
    ignoreArmor: true,
    ignoreAps: true,
  };
  // Even at an extreme grazing angle that would otherwise ricochet, DM63 ignores armor and deals full fixedDamage
  const grazeDir = { x: Math.sin(1.25), y: 0, z: -Math.cos(1.25) };
  const dm63Hit = resolveHit('turret', { x: 0, y: 0, z: 1 }, grazeDir, dm63Shell, 1100, 'turret', leo7);
  assert.equal(dm63Hit.result, 'crit');
  assert.equal(dm63Hit.damage, 528);
});

test('T-14 Armata unmanned turret reduces turret hit damage by 35% while hull takes full damage', () => {
  const t14 = getTankSpec('t14armata');
  const sepv3 = getTankSpec('m1a2sepv3');
  const heavyShell = { muzzleVelocity: sepv3.muzzleVelocity, penetrationMm: sepv3.penetrationMm, gunDamage: sepv3.gunDamage };

  // Side hull hit takes full 150 gun damage, whereas side turret hit is reduced by ~35% (98)
  const hullSide = resolveHit('hull', { x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, heavyShell, 920, 'hull', t14);
  const turretSide = resolveHit('turret', { x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, heavyShell, 920, 'turret', t14);
  assert.equal(hullSide.result, 'pen');
  assert.equal(hullSide.damage, 150);
  assert.equal(turretSide.result, 'pen');
  assert.equal(turretSide.damage, Math.round(150 * 0.65));

  // Frontal turret vs frontal hull
  const hullFront = resolveHit('hull', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, heavyShell, 930, 'hull', t14);
  const turretFront = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, heavyShell, 930, 'turret', t14);
  assert.equal(hullFront.result, 'pen');
  assert.equal(turretFront.result, 'pen');
  assert.ok(turretFront.damage < hullFront.damage);
});

test('Frontal 200mm sloped armor on T-55 deals 50 damage vs T-55 gun and resists angled/long-range shots', () => {
  const t55 = getTankSpec('t55');
  const shell = { muzzleVelocity: t55.muzzleVelocity, penetrationMm: t55.penetrationMm, gunDamage: t55.gunDamage };

  // Perpendicular close-range hit to frontal hull
  const closeFront = resolveHit('hull', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, shell, 495, 'hull', t55);
  assert.equal(closeFront.result, 'pen');
  assert.equal(closeFront.damage, 50);
  assert.equal(closeFront.base, 200);

  // Frontal turret hit
  const closeTurret = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, shell, 495, 'turret', t55);
  assert.equal(closeTurret.result, 'pen');
  assert.equal(closeTurret.damage, 50);

  // Angled frontal hull shot fails to penetrate due to 200mm + slope
  const angledDir = { x: Math.sin(0.55), y: 0, z: -Math.cos(0.55) };
  const angledFront = resolveHit('hull', { x: 0, y: 0, z: 1 }, angledDir, shell, 490, 'hull', t55);
  assert.ok(angledFront.result === 'nopen' || angledFront.result === 'ricochet');
  assert.equal(angledFront.damage, 0);

  // Steep grazing angle ricochets
  const grazeDir = { x: Math.sin(1.2), y: 0, z: -Math.cos(1.2) };
  const graze = resolveHit('hull', { x: 0, y: 0, z: 1 }, grazeDir, shell, 500, 'hull', t55);
  assert.equal(graze.result, 'ricochet');
  assert.equal(graze.damage, 0);

  // Long-range (low speed) frontal shot does not penetrate
  const longFront = resolveHit('hull', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, shell, 420, 'hull', t55);
  assert.equal(longFront.result, 'nopen');
  assert.equal(longFront.damage, 0);
});

test('Side and rear hull hits on T-55 from T-55 deal full 60 damage', () => {
  const t55 = getTankSpec('t55');
  const shell = { muzzleVelocity: t55.muzzleVelocity, penetrationMm: t55.penetrationMm, gunDamage: t55.gunDamage };

  const leftSide = resolveHit('hull', { x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, shell, 450, 'hull', t55);
  assert.equal(leftSide.result, 'pen');
  assert.equal(leftSide.damage, 60);

  const rightSide = resolveHit('hull', { x: -1, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, shell, 450, 'hull', t55);
  assert.equal(rightSide.result, 'pen');
  assert.equal(rightSide.damage, 60);

  const rear = resolveHit('hull', { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 1 }, shell, 450, 'hull', t55);
  assert.equal(rear.result, 'pen');
  assert.equal(rear.damage, 60);
});

test('Fuel tank weakspot hit causes instant lethal destruction (oneshot)', () => {
  const t55 = getTankSpec('t55');
  const shell = { muzzleVelocity: t55.muzzleVelocity, penetrationMm: t55.penetrationMm, gunDamage: t55.gunDamage };

  const fuelHit = resolveHit('fuel', { x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, shell, 440, 'fuel', t55);
  assert.equal(fuelHit.result, 'fuel');
  assert.ok(fuelHit.damage >= t55.maxHp);

  const fuelRearHit = resolveHit('hull', { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 1 }, shell, 440, 'fuel', t55);
  assert.equal(fuelRearHit.result, 'fuel');
  assert.ok(fuelRearHit.damage >= t55.maxHp);
});

test('Expanded zone around barrel and muzzle counts as barrel hit', () => {
  const t55 = getTankSpec('t55');
  const shell = { muzzleVelocity: t55.muzzleVelocity, penetrationMm: t55.penetrationMm, gunDamage: t55.gunDamage };

  // Zone around muzzle tip and barrel shaft (+/- 0.3m lateral, ahead of muzzle z=4.75..5.4, collar z=-0.2)
  assert.ok(BARREL_HITBOX_BOUNDS.max.x >= 0.35);
  assert.equal(isPointInBarrelZone(0.32, 0.25, 2.5), true);
  assert.equal(isPointInBarrelZone(0.0, 0.0, 5.5), true);
  assert.equal(isPointInBarrelZone(-0.2, 0.1, -0.2), true);

  // Grazing shot along the barrel zone still resolves as 'barrel' damage
  const barrelHit = resolveHit('barrel', { x: 1, y: 0, z: 0 }, { x: -0.25, y: 0, z: -0.96 }, shell, 480, 'barrel', t55);
  assert.equal(barrelHit.result, 'barrel');
  assert.ok(barrelHit.damage > 0);
});

test('Juggernaut Maus spec has 4000 HP (+3000), -5% speed/turret traverse, and 8.5s reload', () => {
  const maus = getTankSpec('maus');
  assert.equal(maus.id, 'maus');
  assert.equal(maus.maxHp, 4000);
  assert.ok(Math.abs(maus.maxSpeedKmh - 20.9) < 1e-6);
  assert.ok(Math.abs(maus.maxSpeed - (22 * 0.95) / 3.6) < 1e-6);
  assert.ok(Math.abs(maus.traverseRate - 16 * 0.95 * (Math.PI / 180)) < 1e-6);
  assert.equal(maus.reload, 8.5);
});

test('Turret and gun stay completely locked when tank is dead, and rotate when alive', () => {
  const baseParams = {
    turretYaw: 0.4,
    gunElev: 0.08,
    heading: 0,
    pitchUp: 0,
    rollLeftUp: 0,
    aimYaw: 1.8,
    aimElev: 0.25,
    traverseRate: 0.5,
    elevMin: -0.1,
    elevMax: 0.32,
    elevRate: 0.3,
    dt: 0.05,
  };

  const deadStep = stepTurretAngles({ ...baseParams, alive: false });
  assert.equal(deadStep.turretYaw, baseParams.turretYaw);
  assert.equal(deadStep.gunElev, baseParams.gunElev);

  const aliveStep = stepTurretAngles({ ...baseParams, alive: true });
  assert.ok(aliveStep.turretYaw > baseParams.turretYaw);
  assert.ok(aliveStep.gunElev > baseParams.gunElev);
});

test('computeHullGroundPose keeps hull and tracks above convex hill crests so tracks never sink into terrain', () => {
  // Sharp convex hill crest peaking at y=4.0m at z=0, dropping off to ~0.4m at z=+-3.2m
  const crestTerrain = (_x: number, z: number) => Math.max(0, 4.0 - z * z * 0.35);
  const pose = computeHullGroundPose(0, 0, 0, 3.2, 1.8, crestTerrain);
  assert.ok(pose.targetY >= crestTerrain(0, 0) + 0.06, `tank rootY (${pose.targetY}) must clear crest peak`);
  assert.ok(pose.crestFlex > 0.02, `expected positive crestFlex over ridge, got ${pose.crestFlex}`);
});

test('Sky-shot easter egg detects firing into open sky and ignores ground/obstacle shots', () => {
  assert.equal(SKY_EASTER_MSG, 'Ты что дуралей!? Богов не трогай!');
  assert.equal(isShotIntoSky(0.26, null, false), true);
  assert.equal(isShotIntoSky(0.26, 250, true), false);
  assert.equal(isShotIntoSky(0.02, 180, false), false);
});

test('PT-SAU & 6 new SPGs artillery category, sloped casemate armor, vulnerable sides/rear, and ±12° traverse clamp', () => {
  const tankCat = getVehiclesByCategory('tank');
  const artyCat = getVehiclesByCategory('artillery');
  assert.equal(tankCat.length, 16);
  assert.equal(tankCat.some((v) => v.category === 'artillery'), false);
  assert.deepEqual(
    artyCat.map((v) => v.id),
    ['pt_sau', 'marder_ii', 'su14_2', 'm109a6_paladin', 'gct_auf1', 'katyusha', 'koalitsiya_sv', 'archer'],
  );

  const ptSau = getTankSpec('pt_sau');
  assert.equal(ptSau.priceSilver, 6500);
  assert.equal(ptSau.fixedPrice, true);
  assert.equal(ptSau.turretless, true);
  assert.equal(ptSau.camoNetting, true);
  assert.equal(ptSau.gunDamage, 70);
  assert.equal(ptSau.reload, 7.0);
  assert.equal(ptSau.maxHp, 90);
  assert.equal(ptSau.maxSpeedKmh, 62);
  assert.equal(ptSau.sideRearDamageMult, 1.35);

  const leo = getTankSpec('leopard2a4');
  const leoShell = { muzzleVelocity: leo.muzzleVelocity, penetrationMm: leo.penetrationMm, gunDamage: leo.gunDamage };
  const t55 = getTankSpec('t55');
  const t55Shell = { muzzleVelocity: t55.muzzleVelocity, penetrationMm: t55.penetrationMm, gunDamage: t55.gunDamage };

  // Strong sloped casemate reduces frontal hit to 15..22 HP, while old 100mm bounces/fails
  const frontVsLeo = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, leoShell, 645, 'turret', ptSau);
  assert.equal(frontVsLeo.result, 'pen');
  assert.ok(frontVsLeo.damage >= 15 && frontVsLeo.damage <= 22);

  const frontVsT55 = resolveHit('hull', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, t55Shell, 495, 'hull', ptSau);
  assert.notEqual(frontVsT55.result, 'pen');

  // Fragile side and rear armor takes 1.35x multiplier damage (70 * 1.35 = 95, 60 * 1.35 = 81)
  const sideVsT55 = resolveHit('hull', { x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, t55Shell, 450, 'hull', ptSau);
  assert.equal(sideVsT55.result, 'pen');
  assert.equal(sideVsT55.damage, Math.round(t55.gunDamage * 1.35));

  const rearVsLeo = resolveHit('hull', { x: 0, y: 0, z: -1 }, { x: 0, y: 0, z: 1 }, leoShell, 600, 'hull', ptSau);
  assert.equal(rearVsLeo.result, 'pen');
  assert.equal(rearVsLeo.damage, Math.round(leo.gunDamage * 1.35));

  // Casemate traverse clamp stays strictly within +-12 deg without 180 deg wrap-around
  const limit = ptSau.casemateTraverseRad ?? 0.21;
  let yaw = 0;
  for (let i = 0; i < 60; i++) {
    const res = stepTurretAngles({
      turretYaw: yaw,
      gunElev: 0,
      heading: 0,
      pitchUp: 0,
      rollLeftUp: 0,
      aimYaw: Math.PI * 0.75,
      aimElev: 0,
      traverseRate: ptSau.traverseRate,
      elevMin: -0.09,
      elevMax: 0.28,
      elevRate: 0.4,
      dt: 0.05,
      alive: true,
      yawMin: -limit,
      yawMax: limit,
    });
    yaw = res.turretYaw;
  }
  assert.ok(yaw <= limit + 1e-6 && yaw >= limit - 0.01, `expected clamped positive yaw near ${limit}, got ${yaw}`);

  const behindStep = stepTurretAngles({
    turretYaw: 0,
    gunElev: 0,
    heading: 0,
    pitchUp: 0,
    rollLeftUp: 0,
    aimYaw: -Math.PI + 0.05,
    aimElev: 0,
    traverseRate: ptSau.traverseRate,
    elevMin: -0.09,
    elevMax: 0.28,
    elevRate: 0.4,
    dt: 0.5,
    alive: true,
    yawMin: -limit,
    yawMax: limit,
  });
  assert.ok(behindStep.turretYaw >= -limit - 1e-6 && behindStep.turretYaw <= limit + 1e-6);
});

test('All 6 new SPGs have expected fixed pricing, HE open-top vulnerability, and unmanned turret mitigation', () => {
  const expectedPrices: Record<string, number> = {
    marder_ii: 55000,
    su14_2: 95000,
    m109a6_paladin: 145000,
    gct_auf1: 195000,
    koalitsiya_sv: 265000,
    archer: 320000,
  };
  for (const [id, price] of Object.entries(expectedPrices)) {
    const spec = getTankSpec(id);
    assert.equal(spec.category, 'artillery');
    assert.equal(spec.fixedPrice, true);
    assert.equal(spec.priceSilver, price);
  }

  const marder = getTankSpec('marder_ii');
  assert.equal(marder.ambushStealth, true);
  assert.equal(marder.visionRangeMult, 1.25);
  assert.equal(marder.openTopHeMult, 1.45);
  const su14 = getTankSpec('su14_2');
  const suHeShell = {
    muzzleVelocity: su14.muzzleVelocity,
    penetrationMm: su14.penetrationMm,
    gunDamage: su14.gunDamage,
    isHe: true,
  };
  const apShell = {
    muzzleVelocity: su14.muzzleVelocity,
    penetrationMm: su14.penetrationMm,
    gunDamage: su14.gunDamage,
    isHe: false,
  };
  const marderHe = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, suHeShell, 340, 'turret', marder);
  const marderAp = resolveHit('turret', { x: 0, y: 0, z: 1 }, { x: 0, y: 0, z: -1 }, apShell, 340, 'turret', marder);
  assert.equal(marderHe.result, 'pen');
  assert.equal(marderAp.result, 'pen');
  assert.equal(marderHe.damage, Math.round(su14.gunDamage * 1.45));
  assert.equal(marderAp.damage, su14.gunDamage);

  const koalitsiya = getTankSpec('koalitsiya_sv');
  const archer = getTankSpec('archer');
  const t55 = getTankSpec('t55');
  const t55Shell = { muzzleVelocity: t55.muzzleVelocity, penetrationMm: t55.penetrationMm, gunDamage: t55.gunDamage };
  const koaTurret = resolveHit('turret', { x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, t55Shell, 450, 'turret', koalitsiya);
  const arcTurret = resolveHit('turret', { x: 1, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, t55Shell, 450, 'turret', archer);
  assert.equal(koaTurret.damage, Math.round(t55.gunDamage * 0.8));
  assert.equal(arcTurret.damage, Math.round(t55.gunDamage * 0.9));
});

