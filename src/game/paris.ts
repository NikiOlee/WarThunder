import * as THREE from 'three';
import { makeCanvas, smooth, type GameWorld } from './world';
import {
  createUrbanWorld,
  fbm,
  shadedBox,
  type UrbanCtx,
  type UrbanMapConfig,
  type BlockExtra,
} from './urbanMap';

/**
 * "Париж" — sunny afternoon over a compact Paris: Haussmann perimeter blocks, the Seine with stone bridges,
 * the Eiffel Tower over the Champ de Mars, the Arc de Triomphe in the middle of Place de l'Étoile and the
 * Louvre with its glass pyramid. Team spawns are on the south / north edges (same convention as other maps).
 */

const AX = [-280, -140, 0, 140, 280]; // north-south avenues (constant x)
const AZ = [-330, -190, 120, 340]; // east-west streets (constant z)
const ETOILE = { x: 0, z: 250 };
const EIFFEL = { x: -210, z: 45 };
const LOUVRE = { x: 0, z: -138 };

const halfX = (ax: number) => (ax === 0 ? 15 : 9);
const HALF_Z = 9;

function riverCenter(x: number): number {
  return -50 + 28 * Math.sin(x / 170);
}

function riverDist(x: number, z: number): number {
  return Math.abs(z - riverCenter(x));
}

function bridgeDist(x: number): number {
  let d = Infinity;
  for (const ax of AX) d = Math.min(d, Math.abs(x - ax) - halfX(ax));
  return d;
}

/** Signed distance to the nearest road edge (negative = on asphalt). */
function streetDist(x: number, z: number): number {
  let d = Infinity;
  for (const ax of AX) d = Math.min(d, Math.abs(x - ax) - halfX(ax));
  for (const az of AZ) d = Math.min(d, Math.abs(z - az) - HALF_Z);
  const dx = x - ETOILE.x;
  const dz = z - ETOILE.z;
  const r = Math.hypot(dx, dz);
  if (r < 150) {
    d = Math.min(d, Math.abs(r - 34) - 8);
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      const along = dx * Math.cos(a) + dz * Math.sin(a);
      const perp = Math.abs(-dx * Math.sin(a) + dz * Math.cos(a));
      if (along > 26 && along < 150) d = Math.min(d, perp - 8);
    }
  }
  return d;
}

function inRect(x: number, z: number, x0: number, z0: number, x1: number, z1: number): boolean {
  return x >= x0 && x <= x1 && z >= z0 && z <= z1;
}

function inLawn(x: number, z: number): boolean {
  if (Math.hypot(x - ETOILE.x, z - ETOILE.z) < 26) return true;
  if (inRect(x, z, LOUVRE.x - 118, LOUVRE.z - 48, LOUVRE.x + 118, LOUVRE.z + 48)) return true; // Tuileries
  if (inRect(x, z, EIFFEL.x - 56, EIFFEL.z - 56, EIFFEL.x + 56, EIFFEL.z + 56)) return true; // Champ de Mars
  return false;
}

function heightAt(x: number, z: number): number {
  let h = (fbm(x * 0.008 + 3, z * 0.008 + 9, 2) - 0.5) * 0.5;
  h += smooth(468, 545, Math.max(Math.abs(x), Math.abs(z))) * (14 + fbm(x * 0.03, z * 0.03, 2) * 9);
  const river = 1 - smooth(14, 32, riverDist(x, z));
  const bridge = 1 - smooth(1, 6, bridgeDist(x));
  h -= 1.6 * river * (1 - bridge);
  return h;
}

function colorAt(x: number, z: number, _h: number, c: THREE.Color): void {
  const rd = riverDist(x, z);
  const river = 1 - smooth(14, 32, rd);
  const bridge = 1 - smooth(1, 6, bridgeDist(x));
  const sd = streetDist(x, z);
  const n = fbm(x * 0.05, z * 0.05, 3);
  if (river > 0.55 && bridge < 0.5) {
    c.set(0x30505d);
  } else if (sd < 0) {
    c.set(0x3a3d45);
  } else if (sd < 3.8) {
    c.set(0xc4bfb2);
  } else if (inLawn(x, z)) {
    const path = Math.abs(x - ETOILE.x) < 3 || Math.abs(z - ETOILE.z) < 3 || Math.abs(x - LOUVRE.x) < 4 || Math.abs(x - EIFFEL.x) < 3;
    if (path) c.set(0xcdc3ae);
    else {
      c.set(0x5c9645);
      c.offsetHSL((n - 0.5) * 0.03, 0, (n - 0.5) * 0.08);
    }
  } else if (river > 0.05) {
    c.set(0xb7aa8a); // quay
  } else {
    c.set(0xb9af9a).lerp(new THREE.Color(0x8aa06a), smooth(0.55, 0.78, n) * 0.5);
  }
}

function haussmannTexture(): THREE.CanvasTexture {
  const S = 512;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d')!;
  g.fillStyle = '#dcd2ba';
  g.fillRect(0, 0, S, S);
  const floor = S / 4;
  const bay = S / 4;
  for (let f = 0; f < 4; f++) {
    const y0 = f * floor;
    g.fillStyle = 'rgba(120,108,86,0.35)';
    g.fillRect(0, y0, S, 5); // floor line
    for (let b = 0; b < 4; b++) {
      const x0 = b * bay + 22;
      g.fillStyle = '#efe8d6';
      g.fillRect(x0 - 5, y0 + 14, 70, 96);
      g.fillStyle = '#2d3a4b';
      g.fillRect(x0, y0 + 20, 60, 86);
      g.fillStyle = 'rgba(150,190,220,0.3)';
      g.fillRect(x0 + 4, y0 + 24, 24, 78);
      g.fillStyle = '#b8b09c';
      g.fillRect(x0 + 29, y0 + 20, 3, 86);
      if (f === 1 || f === 3) {
        g.fillStyle = '#1f2326';
        g.fillRect(x0 - 8, y0 + 96, 76, 5);
        for (let r = 0; r < 76; r += 8) g.fillRect(x0 - 8 + r, y0 + 82, 2, 16);
      }
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function latticeTexture(): THREE.CanvasTexture {
  const S = 128;
  const c = makeCanvas(S, S);
  const g = c.getContext('2d')!;
  g.clearRect(0, 0, S, S);
  g.strokeStyle = '#ffffff';
  g.lineWidth = 7;
  g.strokeRect(4, 4, S - 8, S - 8);
  g.lineWidth = 6;
  g.beginPath();
  g.moveTo(4, 4);
  g.lineTo(S - 4, S - 4);
  g.moveTo(S - 4, 4);
  g.lineTo(4, S - 4);
  g.stroke();
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function materials(): Record<string, THREE.Material> {
  return {
    haussmann: new THREE.MeshStandardMaterial({ map: haussmannTexture(), vertexColors: true, roughness: 0.9, flatShading: true }),
    slate: new THREE.MeshStandardMaterial({ color: 0x59616c, vertexColors: true, roughness: 0.75, flatShading: true }),
    brick: new THREE.MeshStandardMaterial({ color: 0x9c5b45, vertexColors: true, roughness: 0.95, flatShading: true }),
    stone: new THREE.MeshStandardMaterial({ color: 0xcbc2ad, vertexColors: true, roughness: 0.9, flatShading: true }),
  };
}

function propBox(group: THREE.Group, mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number, tile = 10): void {
  group.add(new THREE.Mesh(shadedBox(w, h, d, x, y + h / 2, z, 1, tile), mat));
}

function buildEiffel(ctx: UrbanCtx): void {
  const gy = ctx.heightAt(EIFFEL.x, EIFFEL.z);
  const iron = new THREE.MeshStandardMaterial({
    color: 0x6e5a47,
    map: latticeTexture(),
    alphaTest: 0.45,
    side: THREE.DoubleSide,
    roughness: 0.7,
    metalness: 0.35,
  });
  const solidIron = new THREE.MeshStandardMaterial({ color: 0x5d4b3b, roughness: 0.75, metalness: 0.3 });
  const grp = new THREE.Group();
  const legs: Array<{ y: number; h: number; c: number; s: number }> = [
    { y: 0, h: 22, c: 15, s: 7 },
    { y: 22, h: 22, c: 11, s: 5.6 },
    { y: 47.5, h: 28, c: 6, s: 4 },
  ];
  for (const leg of legs) {
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        propBox(grp, iron, leg.s, leg.h, leg.s, sx * leg.c, leg.y, sz * leg.c, 6);
      }
    }
  }
  // arch beams between the legs
  for (const s of [-1, 1]) {
    propBox(grp, iron, 30, 3, 2.4, 0, 15, s * 14, 8);
    propBox(grp, iron, 2.4, 3, 30, s * 14, 15, 0, 8);
  }
  propBox(grp, solidIron, 34, 3.5, 34, 0, 44, 0, 8); // first platform
  propBox(grp, solidIron, 15, 3, 15, 0, 75.5, 0, 8); // second platform
  propBox(grp, iron, 5, 20, 5, 0, 78.5, 0, 6);
  propBox(grp, solidIron, 8, 2, 8, 0, 98.5, 0, 6);
  const spire = new THREE.Mesh(new THREE.ConeGeometry(1.3, 22, 6).translate(0, 111.5, 0), solidIron);
  grp.add(spire);
  grp.position.set(EIFFEL.x, gy, EIFFEL.z);
  ctx.prop(grp, EIFFEL.x, EIFFEL.z, 40, 1100);

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      ctx.solid(EIFFEL.x + sx * 15 - 3.8, gy - 1, EIFFEL.z + sz * 15 - 3.8, EIFFEL.x + sx * 15 + 3.8, gy + 44, EIFFEL.z + sz * 15 + 3.8);
    }
  }
  ctx.solid(EIFFEL.x - 17, gy + 43.5, EIFFEL.z - 17, EIFFEL.x + 17, gy + 47.5, EIFFEL.z + 17);
  ctx.solid(EIFFEL.x - 6, gy + 47.5, EIFFEL.z - 6, EIFFEL.x + 6, gy + 112, EIFFEL.z + 6);
  ctx.reserve(EIFFEL.x, EIFFEL.z, 70, 70, 2);
}

function buildArc(ctx: UrbanCtx): void {
  const gy = ctx.heightAt(ETOILE.x, ETOILE.z);
  const stone = new THREE.MeshStandardMaterial({ color: 0xd2c8b0, roughness: 0.9, flatShading: true });
  const grp = new THREE.Group();
  propBox(grp, stone, 11.5, 18, 20, -11.25, 0, 0, 9); // left pillar
  propBox(grp, stone, 11.5, 18, 20, 11.25, 0, 0, 9); // right pillar
  propBox(grp, stone, 34, 12, 20, 0, 18, 0, 9); // lintel + attic
  propBox(grp, stone, 36, 2.2, 22, 0, 30, 0, 9); // cornice
  propBox(grp, stone, 30, 1.6, 17, 0, 32.2, 0, 9);
  grp.position.set(ETOILE.x, gy, ETOILE.z);
  ctx.prop(grp, ETOILE.x, ETOILE.z, 30, 1000);
  ctx.solid(ETOILE.x - 17, gy - 1, ETOILE.z - 10, ETOILE.x - 5.5, gy + 18, ETOILE.z + 10);
  ctx.solid(ETOILE.x + 5.5, gy - 1, ETOILE.z - 10, ETOILE.x + 17, gy + 18, ETOILE.z + 10);
  ctx.solid(ETOILE.x - 17, gy + 18, ETOILE.z - 10, ETOILE.x + 17, gy + 34, ETOILE.z + 10);
  ctx.reserve(ETOILE.x, ETOILE.z, 60, 60, 2);
}

function buildLouvre(ctx: UrbanCtx): void {
  const extras: BlockExtra[] = [{ mat: 'slate', w: 11, h: 3.4, d: 76, ox: 0, oy: 20, oz: 0, shade: 0.9, tile: 8 }];
  for (const sx of [-1, 1]) {
    ctx.block('stone', LOUVRE.x + sx * 74, LOUVRE.z, 15, 82, 20, { tile: 10, extras, lowColor: [0.8, 0.77, 0.68], pad: 2 });
  }
  ctx.block('stone', LOUVRE.x, LOUVRE.z + 44, 150, 11, 18, { tile: 10, lowColor: [0.8, 0.77, 0.68], pad: 2 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x7fb4c8, roughness: 0.15, metalness: 0.4, flatShading: true });
  const gy = ctx.heightAt(LOUVRE.x, LOUVRE.z);
  const pyr = new THREE.Mesh(new THREE.ConeGeometry(15, 13, 4).rotateY(Math.PI / 4).translate(0, 6.5, 0), glass);
  pyr.position.set(LOUVRE.x, gy, LOUVRE.z);
  ctx.prop(pyr, LOUVRE.x, LOUVRE.z, 16, 800);
  ctx.solid(LOUVRE.x - 9, gy - 1, LOUVRE.z - 9, LOUVRE.x + 9, gy + 9, LOUVRE.z + 9);
  ctx.reserve(LOUVRE.x, LOUVRE.z, 40, 40, 2);
}

function buildBridges(ctx: UrbanCtx): void {
  for (const ax of AX) {
    const zc = riverCenter(ax);
    const half = halfX(ax);
    for (const s of [-1, 1]) {
      ctx.block('stone', ax + s * (half + 0.6), zc, 1.3, 66, 1.6, { tile: 6, pad: 0.5, lowColor: [0.7, 0.67, 0.6] });
    }
  }
}

function buildHaussmann(ctx: UrbanCtx): void {
  const xs = [-480, ...AX, 480];
  const zs = [-480, ...AZ, 480];
  const nearRiver = (x: number, z: number) => riverDist(x, z) < 40;
  const okAt = (cx: number, cz: number, w: number, d: number): boolean => {
    for (const [sx, sz] of [
      [-1, -1],
      [1, -1],
      [-1, 1],
      [1, 1],
      [0, 0],
    ] as const) {
      const px = cx + (sx * w) / 2;
      const pz = cz + (sz * d) / 2;
      if (streetDist(px, pz) < 2.5 || nearRiver(px, pz) || inLawn(px, pz)) return false;
    }
    return ctx.free(cx, cz, w, d, 0.3);
  };
  const place = (cx: number, cz: number, w: number, d: number): void => {
    if (!okAt(cx, cz, w, d)) return;
    const floors = 5 + Math.floor(ctx.rand() * 3);
    const h = floors * 3.4;
    const extras: BlockExtra[] = [
      { mat: 'slate', w: w - 2.4, h: 3.2, d: d - 2.4, ox: 0, oy: h, oz: 0, shade: 0.92, tile: 8 },
      { mat: 'brick', w: 1.5, h: 3, d: 1.5, ox: -w * 0.3, oy: h + 2.4, oz: 0, tile: 4 },
      { mat: 'brick', w: 1.5, h: 3, d: 1.5, ox: w * 0.28, oy: h + 2.4, oz: d * 0.15, tile: 4 },
    ];
    ctx.block('haussmann', cx, cz, w, d, h, { tile: 14, shade: 0.9 + ctx.rand() * 0.1, extras, lowColor: [0.84, 0.79, 0.68], pad: 0.3 });
  };

  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < zs.length - 1; j++) {
      const hl = i === 0 ? 0 : halfX(xs[i]);
      const hr = i === xs.length - 2 ? 0 : halfX(xs[i + 1]);
      const x0 = xs[i] + (i === 0 ? 12 : hl + 5);
      const x1 = xs[i + 1] - (i === xs.length - 2 ? 12 : hr + 5);
      const hb = j === 0 ? 0 : HALF_Z;
      const ht = j === zs.length - 2 ? 0 : HALF_Z;
      const z0 = zs[j] + (j === 0 ? 12 : hb + 5);
      const z1 = zs[j + 1] - (j === zs.length - 2 ? 12 : ht + 5);
      if (x1 - x0 < 44 || z1 - z0 < 44) continue;
      const depth = 14;
      for (const zRow of [z0 + depth / 2, z1 - depth / 2]) {
        let cur = x0;
        while (cur + 14 <= x1) {
          const w = Math.min(18 + ctx.rand() * 10, x1 - cur);
          if (w < 14) break;
          place(cur + w / 2, zRow, w, depth);
          cur += w + 0.6;
        }
      }
      for (const xCol of [x0 + depth / 2, x1 - depth / 2]) {
        let cur = z0 + depth + 1;
        while (cur + 14 <= z1 - depth - 1) {
          const d = Math.min(18 + ctx.rand() * 10, z1 - depth - 1 - cur);
          if (d < 14) break;
          place(xCol, cur + d / 2, depth, d);
          cur += d + 0.6;
        }
      }
      for (let k = 0; k < 5; k++) {
        ctx.tree(x0 + 22 + ctx.rand() * Math.max(1, x1 - x0 - 44), z0 + 22 + ctx.rand() * Math.max(1, z1 - z0 - 44));
      }
    }
  }
}

function populate(ctx: UrbanCtx): void {
  // keep team spawn areas clear
  ctx.reserve(45, -435, 320, 60, 0);
  ctx.reserve(-65, 445, 280, 50, 0);

  buildEiffel(ctx);
  buildArc(ctx);
  buildLouvre(ctx);
  buildBridges(ctx);
  buildHaussmann(ctx);

  // road marks, lamps and avenue trees
  const nearEtoile = (x: number, z: number, r: number) => Math.hypot(x - ETOILE.x, z - ETOILE.z) < r;
  for (const ax of AX) {
    const half = halfX(ax);
    for (let z = -455; z <= 455; z += 14) {
      if (nearEtoile(ax, z, 44)) continue;
      ctx.mark(ax === 0 ? 'yellow' : 'white', ax, z, 0, 0.25, 6);
    }
    for (let z = -440; z <= 440; z += 52) {
      if (nearEtoile(ax, z, 44) || riverDist(ax, z) < 30) continue;
      ctx.lamp(ax - half - 1.4, z, 0);
      ctx.lamp(ax + half + 1.4, z + 26, Math.PI);
    }
    for (let z = -450; z <= 450; z += 18) {
      if (nearEtoile(ax, z, 50) || riverDist(ax, z) < 34) continue;
      ctx.tree(ax - half - 4.4, z);
      ctx.tree(ax + half + 4.4, z + 9);
    }
  }
  for (const az of AZ) {
    for (let x = -455; x <= 455; x += 14) {
      if (AX.some((ax) => Math.abs(x - ax) < halfX(ax) + 6) || nearEtoile(x, az, 44)) continue;
      ctx.mark('white', x, az, Math.PI / 2, 0.25, 6);
    }
  }
  // Tuileries & Champ de Mars tree rows
  for (let x = LOUVRE.x - 100; x <= LOUVRE.x + 100; x += 16) {
    if (Math.abs(x - LOUVRE.x) < 24) continue;
    ctx.tree(x, LOUVRE.z - 36);
    ctx.tree(x, LOUVRE.z + 26);
  }
  for (let i = -3; i <= 3; i++) {
    ctx.tree(EIFFEL.x + i * 15, EIFFEL.z - 48);
    ctx.tree(EIFFEL.x + i * 15, EIFFEL.z + 48);
  }
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2;
    ctx.tree(ETOILE.x + Math.cos(a) * 22, ETOILE.z + Math.sin(a) * 22 + (k % 2 ? 1 : -1));
  }
}

const config: UrbanMapConfig = {
  id: 'paris',
  name: 'Париж',
  seed: 7512,
  sky: {
    horizon: [0.86, 0.84, 0.8],
    mid: [0.55, 0.7, 0.9],
    top: [0.28, 0.5, 0.82],
    sunGlow: [1.0, 0.86, 0.62],
    sunDir: [0.5, 0.55, 0.45],
    sunColor: 0xffe3b8,
    sunIntensity: 2.1,
    hemiSky: 0xa8c6ec,
    hemiGround: 0x6c6458,
    hemiIntensity: 0.95,
    fogColor: 0xc3cbd4,
    fogNear: 190,
    fogFar: 960,
    exposure: 1.04,
    grade: { sat: 1.06, tint: [1.02, 1.0, 0.97] },
    cloudColor: [250, 248, 244],
    cloudOpacity: 0.7,
    cloudHeight: 340,
    envIntensity: 0.5,
  },
  heightAt,
  colorAt,
  materials,
  water: { y: -0.55, color: 0x3d7188, opacity: 0.88, rects: [[-500, -140, 500, 40]] },
  treeStyle: { trunk: 0x5c4430, crown: 0x4a7d36 },
  spawnPlayer: { x: 0, z: -425, heading: 0 },
  spawnA: (i: number) => ({ x: -72 + i * 48, z: -435, heading: 0 }),
  spawnB: (i: number) => ({ x: -165 + i * 40, z: 445, heading: Math.PI }),
  objectives: [
    { x: 0, z: -92 },
    { x: -140, z: 40 },
    { x: 140, z: 40 },
    { x: 0, z: 170 },
  ],
  objJitter: 10,
  populate,
};

export function createParisWorld(scene: THREE.Scene): GameWorld {
  return createUrbanWorld(scene, config);
}
