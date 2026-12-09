import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { BallisticsSystem, DRAG_K } from './ballistics';

test('DRAG_K is zero and standard shells maintain constant flight speed across variable frame steps', () => {
  assert.equal(DRAG_K, 0);

  const scene = new THREE.Scene();
  const mockWorld = {
    limit: 500,
    segmentHit: () => null,
    heightAt: () => -50,
    nearby: () => [],
  } as unknown as import('./world').GameWorld;

  const ballistics = new BallisticsSystem(scene, mockWorld);
  const targetSpeed = 620;

  ballistics.fire({
    pos: new THREE.Vector3(0, 4, 0),
    dir: new THREE.Vector3(0, 0.12, 1).normalize(),
    speed: targetSpeed,
    maxRange: 2000,
  });

  assert.equal(ballistics.projectiles.length, 1);

  const frameDts = [0.016, 0.017, 0.033, 0.008, 0.025, 0.016, 0.021, 0.019];
  for (let i = 0; i < 40; i++) {
    const dt = frameDts[i % frameDts.length];
    ballistics.update(dt);
    const p = ballistics.projectiles[0];
    assert.ok(p, 'projectile should still be in flight');
    const actualSpeed = p.vel.length();
    assert.ok(
      Math.abs(actualSpeed - targetSpeed) < 1e-4,
      `expected constant speed ${targetSpeed}, got ${actualSpeed} at step ${i}`,
    );
  }
});
