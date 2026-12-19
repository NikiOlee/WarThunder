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
 * "Москва" — a snowy overcast winter day: Red Square with the Kremlin wall, a Spasskaya-style tower,
 * a St. Basil's-style cathedral with coloured domes, GUM and the Historical Museum, a Stalinist
 * skyscraper, Soviet panel blocks and a frozen river on the east edge that tanks can cross.
 */

const AX = [-300, -170, 170, 260]; // north-south avenues
const AZ = [-300, -170, 170, 300]; // east-west streets (z=-300 and 300 cross the river by bridges)
const HALF = 9;
const SQUARE = { x0: -62, x1: 112, z0: -112, z1: 112 };
const BASIL = { x: 45, z: 92 };
const SKY = { x: -240, z: 100 };

function riverCenter(z: number): number {
  return 365 + 16 * Math.sin(z / 140);
}
const riverDist = (x: number, z: number) => Math.abs(x - riverCenter(z));
const bridgeDist = (z: number) => Math.min(...AZ.map((az) => Math.abs(z - az) - HALF));

function streetDist(x: number, z: number): number {
  let d = Infinity;
  for (const ax of AX) d = Math.min(d, Math.abs(x - ax) - HALF);
  for (const az of AZ) d = Math.min(d, Math.abs(z - az) - HALF);
  return d;
}

const inSquare = (x: number, z: number) => x >= SQUARE.x0 && x <= SQUARE.x1 && z >= SQUARE.z0 && z <= SQUARE.z1;

function heightAt(x: number, z: number): number {
  let h = (fbm(x * 0.007 + 5, z * 0.007 + 1, 2) - 0.5) * 0.9;
  h += smooth(468, 545, Math.max(Math.abs(x), Math.abs(z))) * (16 + fbm(x * 0.03, z * 0.03, 2) * 8);
  const river = 1 - smooth(18, 36, riverDist(x, z));
  const bridge = 1 - smooth(1, 6, bridgeDist(z));
  h -= 1.3 * river * (1 - bridge);
  return h;
}

function colorAt(x: number, z: number, _h: number, c: THREE.Color): void {
  const n = fbm(x * 0.06, z * 0.06, 3);
  const river = 1 - smooth(18, 36, riverDist(x, z));
  const bridge = 1 - smooth(1, 6, bridgeDist(z));
  const sd = streetDist(x, z);
  if (river > 0.55 && bridge < 0.5) {
    c.set(0xa9c7d8).offsetHSL(0, 0, (n - 0.5) * 0.06);
  } else if (inSquare(x, z)) {
    c.set(0x716a64);
    const cobble = ((Math.floor(x / 2.2) + Math.floor(z / 2.2)) & 1) * 0.02;
    c.offsetHSL(0, 0, cobble + (n - 0.5) * 0.05);
  } else if (sd < 0) {
    c.set(0x8b8d92).lerp(new THREE.Color(0xdfe5ea), smooth(0.45, 0.7, n) * 0.5);
  } else if (sd < 3.5) {
    c.set(0xcfd5da);
  } else {
    c.set(0xeef2f5).lerp(new THREE.Color(0xc4ccd3), smooth(0.5, 0.8, n) * 0.55);
  }
}

function tex(draw: (g: CanvasRenderingContext2D, S: number) => void, S = 512): THREE.CanvasTexture {
  const c = makeCanvas(S, S);
  draw(c.getContext('2d')!, S);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function panelTexture(): THREE.CanvasTexture {
  return tex((g, S) => {
    g.fillStyle = '#c3c0b6';
    g.fillRect(0, 0, S, S);
    for (let y = 0; y < S; y += 64) {
      g.fillStyle = 'rgba(80,80,76,0.3)';
      g.fillRect(0, y, S, 3);
    }
    for (let x = 0; x < S; x += 128) {
      g.fillStyle = 'rgba(80,80,76,0.25)';
      g.fillRect(x, 0, 3, S);
    }
    for (let f = 0; f < 8; f++) {
      for (let b = 0; b < 4; b++) {
        const x0 = b * 128 + 34;
        const y0 = f * 64 + 14;
        g.fillStyle = (f * 7 + b * 3) % 5 === 0 ? '#e8c880' : '#33414f';
        g.fillRect(x0, y0, 60, 38);
        g.fillStyle = 'rgba(255,255,255,0.18)';
        g.fillRect(x0 + 2, y0 + 2, 26, 34);
        g.fillStyle = '#ddd7c8';
        g.fillRect(x0 - 3, y0 + 38, 66, 4);
      }
    }
  });
}

function brickTexture(base: string, mortar: string): THREE.CanvasTexture {
  return tex((g, S) => {
    g.fillStyle = mortar;
    g.fillRect(0, 0, S, S);
    const bh = 16;
    const bw = 40;
    for (let r = 0; r * bh < S; r++) {
      for (let x = -(r % 2) * (bw / 2); x < S; x += bw) {
        const v = 0.82 + ((x * 7 + r * 13) % 17) / 90;
        g.fillStyle = base;
        g.globalAlpha = v;
        g.fillRect(x + 1, r * bh + 1, bw - 2, bh - 2);
      }
    }
    g.globalAlpha = 1;
  });
}

function stalinTexture(): THREE.CanvasTexture {
  return tex((g, S) => {
    g.fillStyle = '#d9cfb4';
    g.fillRect(0, 0, S, S);
    for (let f = 0; f < 6; f++) {
      for (let b = 0; b < 4; b++) {
        const x0 = b * 128 + 36;
        const y0 = f * 85 + 14;
        g.fillStyle = '#efe7d0';
        g.fillRect(x0 - 6, y0 - 4, 70, 66);
        g.fillStyle = '#2c3a48';
        g.fillRect(x0, y0, 58, 54);
        g.fillStyle = '#b9b09a';
        g.fillRect(x0 + 27, y0, 4, 54);
      }
      g.fillStyle = 'rgba(120,110,90,0.35)';
      g.fillRect(0, f * 85, S, 4);
    }
  });
}

function materials(): Record<string, THREE.Material> {
  return {
    panel: new THREE.MeshStandardMaterial({ map: panelTexture(), vertexColors: true, roughness: 0.95, flatShading: true }),
    brick: new THREE.MeshStandardMaterial({ map: brickTexture('#9e3b2c', '#6e625a'), vertexColors: true, roughness: 0.95, flatShading: true }),
    wall: new THREE.MeshStandardMaterial({ map: brickTexture('#8a2f24', '#5d524b'), vertexColors: true, roughness: 0.95, flatShading: true }),
    stalin: new THREE.MeshStandardMaterial({ map: stalinTexture(), vertexColors: true, roughness: 0.9, flatShading: true }),
    snow: new THREE.MeshStandardMaterial({ color: 0xf2f6f9, vertexColors: true, roughness: 1, flatShading: true }),
    stone: new THREE.MeshStandardMaterial({ color: 0xb9b3a8, vertexColors: true, roughness: 0.9, flatShading: true }),
    dark: new THREE.MeshStandardMaterial({ color: 0x3a3a3f, vertexColors: true, roughness: 0.9, flatShading: true }),
  };
}

function box(grp: THREE.Group, mat: THREE.Material, w: number, h: number, d: number, x: number, y: number, z: number): void {
  grp.add(new THREE.Mesh(shadedBox(w, h, d, x, y + h / 2, z, 1, 8), mat));
}

function onion(grp: THREE.Group, color: number, x: number, y: number, z: number, r: number, h: number, stripes = false): void {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.2, flatShading: !stripes });
  const dome = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8).scale(1, h / (r * 2), 1).translate(x, y + h * 0.35, z), m);
  const tip = new THREE.Mesh(new THREE.ConeGeometry(r * 0.55, h * 0.55, 10).translate(x, y + h * 0.35 + h * 0.65, z), m);
  const base = new THREE.Mesh(new THREE.CylinderGeometry(r * 0.55, r * 0.7, h * 0.35, 10).translate(x, y + h * 0.175, z), new THREE.MeshStandardMaterial({ color: 0xe9e2d0, roughness: 0.9 }));
  grp.add(dome, tip, base);
}

function buildKremlin(ctx: UrbanCtx): void {
  const x = SQUARE.x0 - 2;
  // wall along the west side of the square with a gap-free crenellated top
  ctx.block('wall', x, 0, 5, 224, 9, { tile: 8, lowColor: [0.6, 0.25, 0.2], pad: 0.5 });
  for (let z = -108; z <= 108; z += 6) {
    ctx.block('wall', x, z, 5, 3, 1.6, { tile: 4, collide: false, pad: 0, extras: undefined, lowColor: [0.6, 0.25, 0.2] });
  }
  // corner towers
  for (const z of [-112, 112]) {
    ctx.block('wall', x, z, 9, 9, 15, { tile: 8, lowColor: [0.6, 0.25, 0.2], extras: [{ mat: 'dark', w: 11, h: 1.2, d: 11, ox: 0, oy: 15, oz: 0 }] });
  }
  // Spasskaya-style clock tower
  const sz = -34;
  ctx.block('wall', x, sz, 11, 11, 28, { tile: 8, lowColor: [0.6, 0.25, 0.2], extras: [{ mat: 'stone', w: 13, h: 2, d: 13, ox: 0, oy: 28, oz: 0 }] });
  const gy = ctx.heightAt(x, sz);
  const grp = new THREE.Group();
  box(grp, new THREE.MeshStandardMaterial({ color: 0xcfc6b0, roughness: 0.85 }), 8, 7, 8, 0, 30, 0);
  const spire = new THREE.Mesh(new THREE.ConeGeometry(5.4, 17, 4).rotateY(Math.PI / 4).translate(0, 41.5, 0), new THREE.MeshStandardMaterial({ color: 0x2f6a4c, roughness: 0.6 }));
  const star = new THREE.Mesh(new THREE.OctahedronGeometry(1.6).translate(0, 52.5, 0), new THREE.MeshStandardMaterial({ color: 0xd8262b, emissive: 0x5a0000, roughness: 0.4 }));
  grp.add(spire, star);
  grp.position.set(x, gy, sz);
  ctx.prop(grp, x, sz, 14, 1100);
  // Lenin mausoleum
  ctx.block('stone', x + 11, 0, 7, 17, 5, {
    tile: 6,
    lowColor: [0.5, 0.2, 0.2],
    extras: [
      { mat: 'dark', w: 5.4, h: 2, d: 14, ox: 0, oy: 5, oz: 0 },
      { mat: 'stone', w: 3.6, h: 1.6, d: 10, ox: 0, oy: 7, oz: 0 },
    ],
  });
}

function buildBasil(ctx: UrbanCtx): void {
  const { x, z } = BASIL;
  const gy = ctx.heightAt(x, z);
  const grp = new THREE.Group();
  const wallMat = new THREE.MeshStandardMaterial({ map: brickTexture('#b0432f', '#d6cdb8'), roughness: 0.9, flatShading: true });
  const white = new THREE.MeshStandardMaterial({ color: 0xe8e0cc, roughness: 0.9, flatShading: true });
  box(grp, wallMat, 30, 9, 30, 0, 0, 0);
  box(grp, white, 24, 5, 24, 0, 9, 0);
  // central tent tower
  box(grp, wallMat, 10, 18, 10, 0, 14, 0);
  grp.add(new THREE.Mesh(new THREE.ConeGeometry(7.5, 20, 8).translate(0, 42, 0), new THREE.MeshStandardMaterial({ color: 0x3f8a5a, roughness: 0.6 })));
  onion(grp, 0xe0b53a, 0, 52, 0, 2.4, 6);
  const colours = [0xd94a38, 0x3f8f5a, 0xe3b33c, 0x3d6fb5, 0xd94a38, 0x3f8f5a, 0xe3b33c, 0x3d6fb5];
  colours.forEach((col, i) => {
    const a = (i / colours.length) * Math.PI * 2;
    const rx = Math.cos(a) * 16;
    const rz = Math.sin(a) * 16;
    box(grp, wallMat, 6, 12, 6, rx, 5, rz);
    onion(grp, col, rx, 17, rz, 3.4, 9);
  });
  grp.position.set(x, gy, z);
  ctx.prop(grp, x, z, 30, 1100);
  ctx.solid(x - 17, gy - 1, z - 17, x + 17, gy + 14, z + 17);
  ctx.solid(x - 6, gy + 14, z - 6, x + 6, gy + 55, z + 6);
  ctx.reserve(x, z, 44, 44, 2);
}

function buildSquareBuildings(ctx: UrbanCtx): void {
  // GUM along the east side
  ctx.block('stone', 98, -5, 24, 190, 17, {
    tile: 10,
    lowColor: [0.7, 0.66, 0.58],
    extras: [
      { mat: 'snow', w: 22, h: 0.6, d: 188, ox: 0, oy: 17, oz: 0 },
      { mat: 'brick', w: 5, h: 5, d: 5, ox: 0, oy: 17.6, oz: -60 },
      { mat: 'brick', w: 5, h: 5, d: 5, ox: 0, oy: 17.6, oz: 60 },
    ],
  });
  // Historical museum at the north end
  ctx.block('brick', 5, -127, 90, 24, 24, {
    tile: 11,
    lowColor: [0.6, 0.28, 0.22],
    extras: [
      { mat: 'snow', w: 88, h: 0.6, d: 22, ox: 0, oy: 24, oz: 0 },
      { mat: 'stone', w: 6, h: 14, d: 6, ox: -28, oy: 24, oz: 0 },
      { mat: 'stone', w: 6, h: 14, d: 6, ox: 28, oy: 24, oz: 0 },
    ],
  });
  ctx.reserve(25, 0, 190, 236, 0);
}

function buildSkyscraper(ctx: UrbanCtx): void {
  const { x, z } = SKY;
  const roof = ctx.block('stalin', x, z, 54, 54, 46, {
    tile: 12,
    lowColor: [0.82, 0.76, 0.62],
    extras: [
      { mat: 'stalin', w: 34, h: 24, d: 34, ox: 0, oy: 46, oz: 0 },
      { mat: 'stalin', w: 20, h: 18, d: 20, ox: 0, oy: 70, oz: 0 },
      { mat: 'stone', w: 30, h: 10, d: 30, ox: 0, oy: 88, oz: 0 },
      { mat: 'stalin', w: 46, h: 30, d: 14, ox: 0, oy: 0, oz: 34 },
      { mat: 'stalin', w: 46, h: 30, d: 14, ox: 0, oy: 0, oz: -34 },
    ],
  });
  void roof;
  const gy = ctx.heightAt(x, z);
  const grp = new THREE.Group();
  const spire = new THREE.Mesh(new THREE.ConeGeometry(3.2, 34, 6).translate(0, 115, 0), new THREE.MeshStandardMaterial({ color: 0x8a7f5c, roughness: 0.5, metalness: 0.4 }));
  const star = new THREE.Mesh(new THREE.OctahedronGeometry(1.8).translate(0, 134, 0), new THREE.MeshStandardMaterial({ color: 0xd8262b, emissive: 0x5a0000 }));
  grp.add(spire, star);
  grp.position.set(x, gy, z);
  ctx.prop(grp, x, z, 12, 1200);
  ctx.solid(x - 10, gy + 98, z - 10, x + 10, gy + 130, z + 10);
  ctx.reserve(x, z, 80, 120, 2);
}

function buildBridges(ctx: UrbanCtx): void {
  for (const az of [-300, 300]) {
    const xc = riverCenter(az);
    for (const s of [-1, 1]) {
      ctx.block('stone', xc, az + s * (HALF + 0.6), 70, 1.3, 1.6, { tile: 6, pad: 0.5, lowColor: [0.6, 0.58, 0.54] });
    }
  }
}

function buildPanels(ctx: UrbanCtx): void {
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
      if (streetDist(px, pz) < 3 || nearRiver(px, pz) || inSquare(px, pz)) return false;
    }
    return ctx.free(cx, cz, w, d, 1);
  };
  const names: Array<'panel' | 'brick'> = ['panel', 'panel', 'brick'];
  for (let i = 0; i < xs.length - 1; i++) {
    for (let j = 0; j < zs.length - 1; j++) {
      const x0 = xs[i] + (i === 0 ? 12 : HALF + 6);
      const x1 = xs[i + 1] - (i === xs.length - 2 ? 12 : HALF + 6);
      const z0 = zs[j] + (j === 0 ? 12 : HALF + 6);
      const z1 = zs[j + 1] - (j === zs.length - 2 ? 12 : HALF + 6);
      if (x1 - x0 < 40 || z1 - z0 < 40) continue;
      // long slab blocks arranged in rows with courtyards between
      const alongX = (x1 - x0) >= (z1 - z0);
      const rows = Math.max(1, Math.floor((alongX ? z1 - z0 : x1 - x0) / 46));
      for (let r = 0; r < rows; r++) {
        const t = (r + 0.5) / rows;
        let cur = alongX ? x0 : z0;
        const end = alongX ? x1 : z1;
        while (cur + 26 <= end) {
          const len = Math.min(34 + ctx.rand() * 30, end - cur);
          if (len < 26) break;
          const thick = 13 + ctx.rand() * 3;
          const cx = alongX ? cur + len / 2 : x0 + (x1 - x0) * t;
          const cz = alongX ? z0 + (z1 - z0) * t : cur + len / 2;
          const w = alongX ? len : thick;
          const d = alongX ? thick : len;
          if (okAt(cx, cz, w, d) && ctx.rand() > 0.12) {
            const floors = 5 + Math.floor(ctx.rand() * 5);
            const h = floors * 3.1;
            const mat = names[Math.floor(ctx.rand() * names.length)];
            const extras: BlockExtra[] = [{ mat: 'snow', w: w - 0.8, h: 0.7, d: d - 0.8, ox: 0, oy: h, oz: 0 }];
            ctx.block(mat, cx, cz, w, d, h, { tile: 12, shade: 0.88 + ctx.rand() * 0.12, extras, lowColor: [0.75, 0.73, 0.68], pad: 0.5 });
          }
          cur += len + 12 + ctx.rand() * 10;
        }
      }
      for (let k = 0; k < 7; k++) {
        ctx.tree(x0 + 12 + ctx.rand() * Math.max(1, x1 - x0 - 24), z0 + 12 + ctx.rand() * Math.max(1, z1 - z0 - 24));
      }
    }
  }
}

function populate(ctx: UrbanCtx): void {
  ctx.reserve(45, -435, 320, 60, 0);
  ctx.reserve(-65, 445, 280, 50, 0);

  buildKremlin(ctx);
  buildBasil(ctx);
  buildSquareBuildings(ctx);
  buildSkyscraper(ctx);
  buildBridges(ctx);
  buildPanels(ctx);

  for (const ax of AX) {
    for (let z = -455; z <= 455; z += 14) {
      if (riverDist(ax, z) < 5) continue;
      ctx.mark('white', ax, z, 0, 0.25, 6);
    }
    for (let z = -440; z <= 440; z += 56) {
      ctx.lamp(ax - HALF - 1.4, z, 0);
      ctx.lamp(ax + HALF + 1.4, z + 28, Math.PI);
    }
  }
  for (const az of AZ) {
    for (let x = -455; x <= 455; x += 14) {
      if (AX.some((ax) => Math.abs(x - ax) < HALF + 6) || inSquare(x, az)) continue;
      ctx.mark('white', x, az, Math.PI / 2, 0.25, 6);
    }
  }
  // evergreens along the Alexander-garden strip, east edge of the Kremlin wall
  for (let z = -100; z <= 100; z += 14) ctx.tree(SQUARE.x0 - 14, z);
}

const config: UrbanMapConfig = {
  id: 'moscow',
  name: 'Москва',
  seed: 9170,
  sky: {
    horizon: [0.8, 0.83, 0.87],
    mid: [0.64, 0.69, 0.76],
    top: [0.5, 0.57, 0.67],
    sunGlow: [0.95, 0.93, 0.9],
    sunDir: [0.35, 0.45, 0.5],
    sunColor: 0xe8eaf0,
    sunIntensity: 1.25,
    hemiSky: 0xbac6d6,
    hemiGround: 0x8a929c,
    hemiIntensity: 1.1,
    fogColor: 0xb8c0c9,
    fogNear: 120,
    fogFar: 720,
    exposure: 1.02,
    grade: { sat: 0.82, tint: [0.97, 1.0, 1.05] },
    cloudColor: [214, 220, 228],
    cloudOpacity: 0.9,
    cloudHeight: 300,
    envIntensity: 0.55,
  },
  heightAt,
  colorAt,
  materials,
  treeStyle: { trunk: 0x4a3a2c, crown: 0x2e5a3c, conifer: true },
  spawnPlayer: { x: 0, z: -425, heading: 0 },
  spawnA: (i: number) => ({ x: -72 + i * 48, z: -435, heading: 0 }),
  spawnB: (i: number) => ({ x: -165 + i * 40, z: 445, heading: Math.PI }),
  objectives: [
    { x: 20, z: -60 },
    { x: -235, z: -30 },
    { x: 215, z: 40 },
    { x: 20, z: 230 },
  ],
  objJitter: 10,
  populate,
};

export function createMoscowWorld(scene: THREE.Scene): GameWorld {
  return createUrbanWorld(scene, config);
}
