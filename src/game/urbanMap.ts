import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import {
  createTreeAnimator,
  fbm,
  hash2,
  makeCanvas,
  makeQueries,
  mulberry32,
  type GameWorld,
  type ObstacleBox,
} from './world';
import type { TreeInstanceState } from './envCollision';
import { resolveBuildingLod, resolveTreeLod, sectorIndexFor, type VisibilityController } from './visibility';

/**
 * Shared builder for compact "urban" maps (Paris, Moscow, ...).
 * A map is described by a config: sky / fog, terrain height + colouring, materials and a `populate`
 * callback that places buildings, landmarks, trees, road marks and lamps through the UrbanCtx helpers.
 * The builder takes care of sector-merged geometry, LOD, culling, collision queries and disposal.
 */

export type RGB = [number, number, number];

export const URBAN_SIZE = 1000;
export const URBAN_LIMIT = 480;
const SECTOR_GRID = 4;
const SECTOR_COUNT = SECTOR_GRID * SECTOR_GRID;
const SECTOR_SPAN = URBAN_SIZE / SECTOR_GRID;

export interface UrbanSky {
  horizon: RGB;
  mid: RGB;
  top: RGB;
  sunGlow: RGB;
  sunDir: [number, number, number];
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  fogColor: number;
  fogNear: number;
  fogFar: number;
  exposure: number;
  grade: { sat: number; tint: [number, number, number] };
  cloudColor: RGB;
  cloudOpacity: number;
  cloudHeight: number;
  envIntensity: number;
}

export interface UrbanWater {
  y: number;
  color: number;
  opacity: number;
  /** [minX, minZ, maxX, maxZ] rectangles */
  rects: Array<[number, number, number, number]>;
}

export interface BlockExtra {
  mat: string;
  w: number;
  h: number;
  d: number;
  ox: number;
  oy: number;
  oz: number;
  shade?: number;
  tile?: number;
}

export interface BlockOpts {
  shade?: number;
  tile?: number;
  collide?: boolean;
  lowColor?: RGB;
  extras?: BlockExtra[];
  pad?: number;
}

export interface UrbanTreeStyle {
  trunk: number;
  crown: number;
  conifer?: boolean;
}

export interface UrbanSpawn {
  x: number;
  z: number;
  heading: number;
}

export interface UrbanCtx {
  readonly rand: () => number;
  readonly limit: number;
  heightAt(x: number, z: number): number;
  /** Axis-aligned building. Returns roof height. Registers collision + footprint. */
  block(mat: string, cx: number, cz: number, w: number, d: number, h: number, opts?: BlockOpts): number;
  /** Adds already-positioned geometry (needs position/normal/uv/color) to the sector-merged mesh of `mat`. */
  geo(mat: string, g: THREE.BufferGeometry, x: number, z: number): void;
  /** Invisible collision / shell-blocking box. */
  solid(minX: number, minY: number, minZ: number, maxX: number, maxY: number, maxZ: number): void;
  /** Individually culled object (landmarks, domes, towers). */
  prop(obj: THREE.Object3D, x: number, z: number, radius: number, maxDist?: number): void;
  free(cx: number, cz: number, w: number, d: number, pad?: number): boolean;
  reserve(cx: number, cz: number, w: number, d: number, pad?: number): void;
  tree(x: number, z: number, scale?: number): void;
  mark(kind: 'white' | 'yellow', x: number, z: number, yaw: number, sx: number, sz: number): void;
  lamp(x: number, z: number, yaw: number): void;
}

export interface UrbanMapConfig {
  id: string;
  name: string;
  seed: number;
  sky: UrbanSky;
  heightAt(x: number, z: number): number;
  colorAt(x: number, z: number, h: number, out: THREE.Color): void;
  /** Materials must use vertexColors: true. */
  materials(): Record<string, THREE.Material>;
  water?: UrbanWater;
  treeStyle: UrbanTreeStyle;
  spawnPlayer: UrbanSpawn;
  spawnA(i: number): UrbanSpawn;
  spawnB(i: number): UrbanSpawn;
  objectives: Array<{ x: number; z: number }>;
  objJitter: number;
  populate(ctx: UrbanCtx): void;
}

export function colorize(g: THREE.BufferGeometry, r: number, gr: number, b: number): THREE.BufferGeometry {
  const n = g.attributes.position.count;
  const col = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    col[i * 3] = r;
    col[i * 3 + 1] = gr;
    col[i * 3 + 2] = b;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** Box with metre-based UV tiling, positioned at (cx, cy, cz) and vertex-coloured. */
export function shadedBox(
  w: number,
  h: number,
  d: number,
  cx: number,
  cy: number,
  cz: number,
  shade: number | RGB,
  tile = 11,
): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  const uv = g.attributes.uv;
  for (let f = 0; f < 6; f++) {
    const fw = f < 2 ? d : w;
    const fh = f < 2 ? h : f < 4 ? d : h;
    for (let i = 0; i < 4; i++) {
      const k = f * 4 + i;
      uv.setXY(k, (uv.getX(k) * fw) / tile, (uv.getY(k) * fh) / tile);
    }
  }
  g.translate(cx, cy, cz);
  const c: RGB = typeof shade === 'number' ? [shade, shade, shade] : shade;
  return colorize(g, c[0], c[1], c[2]);
}

function mergeSafe(list: THREE.BufferGeometry[]): THREE.BufferGeometry | null {
  if (list.length === 0) return null;
  const indexed = list.filter((g) => g.index !== null).length;
  const prepared = indexed === 0 || indexed === list.length ? list : list.map((g) => (g.index ? g.toNonIndexed() : g));
  return mergeGeometries(prepared, false);
}

function speckleTexture(): THREE.CanvasTexture {
  const c = makeCanvas(256, 256);
  const g = c.getContext('2d')!;
  g.fillStyle = '#e9e8e4';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 3800; i++) {
    const v = 196 + Math.floor(Math.random() * 56);
    g.fillStyle = `rgba(${v},${v},${v},0.45)`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 2.4, 1 + Math.random() * 2.4);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

function softSprite(r: number, g: number, b: number): THREE.CanvasTexture {
  const c = makeCanvas(128, 128);
  const ctx = c.getContext('2d')!;
  const gr = ctx.createRadialGradient(64, 64, 4, 64, 64, 62);
  gr.addColorStop(0, `rgba(${r},${g},${b},0.88)`);
  gr.addColorStop(0.5, `rgba(${r},${g},${b},0.4)`);
  gr.addColorStop(1, `rgba(${r},${g},${b},0)`);
  ctx.fillStyle = gr;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

interface Footprint {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

interface BuildingSector {
  meshes: THREE.Mesh[];
  low: THREE.Mesh | null;
  box: THREE.Box3;
}

interface PropEntry {
  obj: THREE.Object3D;
  box: THREE.Box3;
  maxDist: number;
}

interface Placed {
  m: THREE.Matrix4;
  x: number;
  y: number;
  z: number;
}

export function createUrbanWorld(scene: THREE.Scene, cfg: UrbanMapConfig): GameWorld {
  const SIZE = URBAN_SIZE;
  const LIMIT = URBAN_LIMIT;
  const root = new THREE.Group();
  scene.add(root);
  const rand = mulberry32(cfg.seed);
  const obstacles: ObstacleBox[] = [];
  const heightAt = cfg.heightAt;
  const sky = cfg.sky;

  function normalAt(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
    const e = 1.5;
    out.set(heightAt(x - e, z) - heightAt(x + e, z), 2 * e, heightAt(x, z - e) - heightAt(x, z + e));
    return out.normalize();
  }

  // ---- lighting & sky ----
  const sunDir = new THREE.Vector3(...sky.sunDir).normalize();
  const sun = new THREE.DirectionalLight(sky.sunColor, sky.sunIntensity);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera;
  sc.left = -120;
  sc.right = 120;
  sc.top = 120;
  sc.bottom = -120;
  sc.near = 10;
  sc.far = 450;
  sun.shadow.bias = -0.0004;
  sun.shadow.normalBias = 0.6;
  root.add(sun, sun.target);
  root.add(new THREE.HemisphereLight(sky.hemiSky, sky.hemiGround, sky.hemiIntensity));

  const skyMat = new THREE.ShaderMaterial({
    uniforms: {
      sunDir: { value: sunDir },
      cHorizon: { value: new THREE.Vector3(...sky.horizon) },
      cMid: { value: new THREE.Vector3(...sky.mid) },
      cTop: { value: new THREE.Vector3(...sky.top) },
      cGlow: { value: new THREE.Vector3(...sky.sunGlow) },
    },
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader:
      'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 vP; uniform vec3 sunDir; uniform vec3 cHorizon; uniform vec3 cMid; uniform vec3 cTop; uniform vec3 cGlow;
      void main(){
        vec3 d = normalize(vP); float h = max(d.y, 0.0);
        vec3 col = mix(cHorizon, cMid, smoothstep(0.0, 0.30, h));
        col = mix(col, cTop, smoothstep(0.26, 0.92, h));
        float s = max(dot(d, normalize(sunDir)), 1e-4);
        col += cGlow * (pow(s, 8.0) * 0.22 + pow(s, 72.0) * 0.55);
        col = mix(col, cHorizon * 0.85, smoothstep(0.0, -0.12, d.y));
        col = clamp(col, vec3(0.0), vec3(6.0));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const skyGroup = new THREE.Group();
  skyGroup.add(new THREE.Mesh(new THREE.SphereGeometry(2600, 32, 16), skyMat));
  root.add(skyGroup);

  function createEnvironment(renderer: THREE.WebGLRenderer) {
    const es = new THREE.Scene();
    es.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), skyMat));
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(es, 0.02).texture;
    scene.environmentIntensity = sky.envIntensity;
    pm.dispose();
  }

  const clouds: THREE.Group[] = [];
  {
    const mat = new THREE.SpriteMaterial({
      map: softSprite(sky.cloudColor[0], sky.cloudColor[1], sky.cloudColor[2]),
      transparent: true,
      depthWrite: false,
      fog: false,
      opacity: sky.cloudOpacity,
    });
    for (let i = 0; i < 24; i++) {
      const grp = new THREE.Group();
      const n = 5 + Math.floor(rand() * 5);
      for (let k = 0; k < n; k++) {
        const sp = new THREE.Sprite(mat);
        const sz = 190 + rand() * 210;
        sp.scale.set(sz * 1.5, sz * 0.6, 1);
        sp.position.set((k - n / 2) * 100 + rand() * 45, rand() * 26, rand() * 90);
        grp.add(sp);
      }
      grp.position.set((rand() - 0.5) * 3200, sky.cloudHeight + rand() * 140, (rand() - 0.5) * 3200);
      root.add(grp);
      clouds.push(grp);
    }
  }

  // ---- terrain ----
  const SEG = 170;
  const tGeo = new THREE.PlaneGeometry(SIZE, SIZE, SEG, SEG);
  tGeo.rotateX(-Math.PI / 2);
  {
    const pos = tGeo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = heightAt(x, z);
      pos.setY(i, h);
      cfg.colorAt(x, z, h, c);
      const j = 0.92 + hash2(i, 73) * 0.16;
      col[i * 3] = c.r * j;
      col[i * 3 + 1] = c.g * j;
      col[i * 3 + 2] = c.b * j;
    }
    tGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const uv = tGeo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 26, uv.getY(i) * 26);
    tGeo.computeVertexNormals();
  }
  const groundTex = speckleTexture();
  const terrain = new THREE.Mesh(
    tGeo,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: groundTex,
      bumpMap: groundTex,
      bumpScale: 0.6,
      flatShading: true,
      roughness: 0.93,
      metalness: 0.02,
    }),
  );
  terrain.receiveShadow = true;
  root.add(terrain);

  if (cfg.water) {
    const wm = new THREE.MeshStandardMaterial({
      color: cfg.water.color,
      transparent: true,
      opacity: cfg.water.opacity,
      roughness: 0.14,
      metalness: 0.25,
    });
    for (const [x0, z0, x1, z1] of cfg.water.rects) {
      const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0);
      g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, wm);
      m.position.set((x0 + x1) / 2, cfg.water.y, (z0 + z1) / 2);
      m.receiveShadow = true;
      root.add(m);
    }
  }

  // ---- sector helpers ----
  const sectorBoxes: THREE.Box3[] = [];
  for (let gz = 0; gz < SECTOR_GRID; gz++) {
    for (let gx = 0; gx < SECTOR_GRID; gx++) {
      const x0 = -SIZE / 2 + gx * SECTOR_SPAN;
      const z0 = -SIZE / 2 + gz * SECTOR_SPAN;
      sectorBoxes.push(new THREE.Box3(new THREE.Vector3(x0, -15, z0), new THREE.Vector3(x0 + SECTOR_SPAN, 90, z0 + SECTOR_SPAN)));
    }
  }
  const sectorOf = (x: number, z: number) => sectorIndexFor(x, z, SIZE / 2, SECTOR_GRID);

  const mats = cfg.materials();
  const lowMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const matBuckets = new Map<string, THREE.BufferGeometry[][]>();
  const lowBuckets: THREE.BufferGeometry[][] = Array.from({ length: SECTOR_COUNT }, () => []);
  const bBoxes = Array.from({ length: SECTOR_COUNT }, () => new THREE.Box3());
  const footprints: Footprint[] = [];
  const props: PropEntry[] = [];
  const treeCands: Array<{ x: number; z: number; s: number }> = [];
  const whiteMarks: Array<Array<Placed>> = Array.from({ length: SECTOR_COUNT }, () => []);
  const yellowMarks: Array<Array<Placed>> = Array.from({ length: SECTOR_COUNT }, () => []);
  const lampPlaced: Array<Array<Placed>> = Array.from({ length: SECTOR_COUNT }, () => []);
  const tmpP = new THREE.Vector3();
  const tmpQ = new THREE.Quaternion();
  const tmpS = new THREE.Vector3();
  const tmpM = new THREE.Matrix4();
  const upAxis = new THREE.Vector3(0, 1, 0);

  function bucketGeo(mat: string, sec: number, g: THREE.BufferGeometry) {
    if (!mats[mat]) throw new Error(`urbanMap(${cfg.id}): unknown material "${mat}"`);
    let arr = matBuckets.get(mat);
    if (!arr) {
      arr = Array.from({ length: SECTOR_COUNT }, () => []);
      matBuckets.set(mat, arr);
    }
    arr[sec].push(g);
  }

  const ctx: UrbanCtx = {
    rand,
    limit: LIMIT,
    heightAt,
    block(mat, cx, cz, w, d, h, opts = {}) {
      let lo = Infinity;
      for (const [sx, sz] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
        [0, 0],
      ] as const) {
        lo = Math.min(lo, heightAt(cx + (sx * w) / 2, cz + (sz * d) / 2));
      }
      const base = lo - 0.5;
      const sec = sectorOf(cx, cz);
      const shade = opts.shade ?? 0.9 + rand() * 0.12;
      bucketGeo(mat, sec, shadedBox(w, h, d, cx, base + h / 2, cz, shade, opts.tile ?? 12));
      for (const ex of opts.extras ?? []) {
        bucketGeo(
          ex.mat,
          sec,
          shadedBox(ex.w, ex.h, ex.d, cx + ex.ox, base + ex.oy + ex.h / 2, cz + ex.oz, ex.shade ?? shade, ex.tile ?? 10),
        );
      }
      const lc = opts.lowColor ?? ([shade * 0.78, shade * 0.76, shade * 0.72] as RGB);
      lowBuckets[sec].push(shadedBox(w, h, d, cx, base + h / 2, cz, lc, 12));
      bBoxes[sec].expandByPoint(tmpP.set(cx - w / 2 - 1, base, cz - d / 2 - 1));
      bBoxes[sec].expandByPoint(tmpP.set(cx + w / 2 + 1, base + h + 8, cz + d / 2 + 1));
      if (opts.collide !== false) {
        obstacles.push({
          min: new THREE.Vector3(cx - w / 2 - 0.4, base, cz - d / 2 - 0.4),
          max: new THREE.Vector3(cx + w / 2 + 0.4, base + h, cz + d / 2 + 0.4),
          kind: 'structure',
        });
      }
      ctx.reserve(cx, cz, w, d, opts.pad ?? 4);
      return base + h;
    },
    geo(mat, g, x, z) {
      const sec = sectorOf(x, z);
      bucketGeo(mat, sec, g);
      g.computeBoundingBox();
      if (g.boundingBox) {
        bBoxes[sec].expandByPoint(g.boundingBox.min);
        bBoxes[sec].expandByPoint(g.boundingBox.max);
      }
    },
    solid(minX, minY, minZ, maxX, maxY, maxZ) {
      obstacles.push({
        min: new THREE.Vector3(minX, minY, minZ),
        max: new THREE.Vector3(maxX, maxY, maxZ),
        kind: 'structure',
      });
    },
    prop(obj, x, z, radius, maxDist = 760) {
      root.add(obj);
      obj.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(obj);
      if (box.isEmpty()) box.set(new THREE.Vector3(x - radius, -2, z - radius), new THREE.Vector3(x + radius, 20, z + radius));
      obj.traverse((o) => {
        if ((o as THREE.Mesh).isMesh) {
          o.castShadow = true;
          o.receiveShadow = true;
        }
      });
      props.push({ obj, box, maxDist });
    },
    free(cx, cz, w, d, pad = 4) {
      if (Math.abs(cx) + w / 2 > LIMIT - 8 || Math.abs(cz) + d / 2 > LIMIT - 8) return false;
      const x0 = cx - w / 2 - pad;
      const x1 = cx + w / 2 + pad;
      const z0 = cz - d / 2 - pad;
      const z1 = cz + d / 2 + pad;
      for (const f of footprints) {
        if (x0 < f.x1 && x1 > f.x0 && z0 < f.z1 && z1 > f.z0) return false;
      }
      return true;
    },
    reserve(cx, cz, w, d, pad = 4) {
      footprints.push({ x0: cx - w / 2 - pad, x1: cx + w / 2 + pad, z0: cz - d / 2 - pad, z1: cz + d / 2 + pad });
    },
    tree(x, z, scale) {
      if (Math.abs(x) > LIMIT - 12 || Math.abs(z) > LIMIT - 12) return;
      treeCands.push({ x, z, s: scale ?? 0.85 + rand() * 0.55 });
    },
    mark(kind, x, z, yaw, sx, sz) {
      if (Math.abs(x) >= SIZE / 2 - 4 || Math.abs(z) >= SIZE / 2 - 4) return;
      const y = heightAt(x, z) + 0.05;
      tmpQ.setFromAxisAngle(upAxis, yaw);
      tmpM.compose(tmpP.set(x, y, z), tmpQ, tmpS.set(sx, 0.05, sz));
      (kind === 'white' ? whiteMarks : yellowMarks)[sectorOf(x, z)].push({ m: tmpM.clone(), x, y, z });
    },
    lamp(x, z, yaw) {
      if (Math.abs(x) >= SIZE / 2 - 4 || Math.abs(z) >= SIZE / 2 - 4) return;
      const y = heightAt(x, z);
      tmpQ.setFromAxisAngle(upAxis, yaw);
      tmpM.compose(tmpP.set(x, y, z), tmpQ, tmpS.set(1, 1, 1));
      lampPlaced[sectorOf(x, z)].push({ m: tmpM.clone(), x, y, z });
    },
  };

  cfg.populate(ctx);

  // ---- finalize: merged buildings ----
  const buildingSectors: BuildingSector[] = [];
  for (let sec = 0; sec < SECTOR_COUNT; sec++) {
    const meshes: THREE.Mesh[] = [];
    for (const [key, buckets] of matBuckets) {
      const list = buckets[sec];
      if (list.length === 0) continue;
      const merged = mergeSafe(list);
      list.forEach((g) => g.dispose());
      if (!merged) continue;
      const m = new THREE.Mesh(merged, mats[key]);
      m.castShadow = true;
      m.receiveShadow = true;
      root.add(m);
      meshes.push(m);
    }
    let low: THREE.Mesh | null = null;
    if (lowBuckets[sec].length > 0) {
      const mergedLow = mergeSafe(lowBuckets[sec]);
      lowBuckets[sec].forEach((g) => g.dispose());
      if (mergedLow) {
        low = new THREE.Mesh(mergedLow, lowMat);
        low.visible = false;
        root.add(low);
      }
    }
    if (meshes.length > 0 || low) buildingSectors.push({ meshes, low, box: bBoxes[sec] });
  }

  // ---- finalize: road marks (instanced unit boxes) ----
  interface InstChunk {
    mesh: THREE.InstancedMesh;
    box: THREE.Box3;
  }
  const markChunks: InstChunk[] = [];
  {
    const unit = new THREE.BoxGeometry(1, 1, 1);
    const whiteM = new THREE.MeshStandardMaterial({ color: 0xf0eee6, roughness: 0.75 });
    const yellowM = new THREE.MeshStandardMaterial({ color: 0xeeb934, roughness: 0.75 });
    for (const [buckets, mat] of [
      [whiteMarks, whiteM],
      [yellowMarks, yellowM],
    ] as const) {
      for (let sec = 0; sec < SECTOR_COUNT; sec++) {
        const b = buckets[sec];
        if (b.length === 0) continue;
        const mesh = new THREE.InstancedMesh(unit, mat, b.length);
        mesh.receiveShadow = true;
        const box = new THREE.Box3();
        for (let i = 0; i < b.length; i++) {
          mesh.setMatrixAt(i, b[i].m);
          box.expandByPoint(tmpP.set(b[i].x - 6, b[i].y - 0.5, b[i].z - 6));
          box.expandByPoint(tmpP.set(b[i].x + 6, b[i].y + 1.5, b[i].z + 6));
        }
        mesh.count = b.length;
        mesh.computeBoundingSphere();
        root.add(mesh);
        markChunks.push({ mesh, box });
      }
    }
  }

  // ---- finalize: lamps ----
  const lampChunks: Array<{ pole: THREE.InstancedMesh; bulb: THREE.InstancedMesh; box: THREE.Box3 }> = [];
  {
    const shaft = new THREE.CylinderGeometry(0.11, 0.2, 8.6, 7).translate(0, 4.3, 0);
    const arm = new THREE.BoxGeometry(2.6, 0.14, 0.16).translate(1.2, 8.5, 0);
    const poleGeo = mergeGeometries([shaft, arm]);
    const bulbGeo = new THREE.BoxGeometry(0.95, 0.18, 0.42).translate(2.35, 8.38, 0);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x4f565e, roughness: 0.5, metalness: 0.7 });
    const bulbMat = new THREE.MeshBasicMaterial({ color: 0xfff3d4, toneMapped: false });
    if (poleGeo) {
      for (let sec = 0; sec < SECTOR_COUNT; sec++) {
        const b = lampPlaced[sec];
        if (b.length === 0) continue;
        const pole = new THREE.InstancedMesh(poleGeo, poleMat, b.length);
        const bulb = new THREE.InstancedMesh(bulbGeo, bulbMat, b.length);
        pole.castShadow = true;
        const box = new THREE.Box3();
        for (let i = 0; i < b.length; i++) {
          pole.setMatrixAt(i, b[i].m);
          bulb.setMatrixAt(i, b[i].m);
          box.expandByPoint(tmpP.set(b[i].x - 3, b[i].y, b[i].z - 3));
          box.expandByPoint(tmpP.set(b[i].x + 3, b[i].y + 9.2, b[i].z + 3));
        }
        pole.count = bulb.count = b.length;
        pole.computeBoundingSphere();
        bulb.computeBoundingSphere();
        root.add(pole, bulb);
        lampChunks.push({ pole, bulb, box });
      }
    }
  }

  // ---- finalize: trees ----
  const treeStates: TreeInstanceState[] = [];
  const treeChunks: Array<{ trunk: THREE.InstancedMesh; crown: THREE.InstancedMesh; box: THREE.Box3 }> = [];
  let treeAnimator: ReturnType<typeof createTreeAnimator> | null = null;
  {
    const style = cfg.treeStyle;
    const trunkGeo = new THREE.CylinderGeometry(0.18, 0.34, 3.2, 6).translate(0, 1.6, 0);
    const crownParts: THREE.BufferGeometry[] = style.conifer
      ? [
          new THREE.ConeGeometry(2.1, 3.6, 7).translate(0, 3.4, 0),
          new THREE.ConeGeometry(1.7, 3.2, 7).translate(0, 5.2, 0),
          new THREE.ConeGeometry(1.2, 2.8, 7).translate(0, 6.9, 0),
        ]
      : [
          new THREE.SphereGeometry(1.9, 7, 5).translate(0, 4.4, 0),
          new THREE.SphereGeometry(1.45, 7, 5).translate(1.05, 3.9, 0.5),
          new THREE.SphereGeometry(1.4, 7, 5).translate(-0.95, 4.0, -0.45),
        ];
    const crownGeo = mergeGeometries(crownParts);
    const trunkMat = new THREE.MeshStandardMaterial({ color: style.trunk, roughness: 0.95 });
    const crownMat = new THREE.MeshStandardMaterial({ color: style.crown, roughness: 0.85, flatShading: true });
    const treeData: Array<{ m: THREE.Matrix4; sec: number }> = [];
    let tn = 0;
    for (const cand of treeCands) {
      if (!ctxTreeSpotFree(cand.x, cand.z)) continue;
      const ty = heightAt(cand.x, cand.z) - 0.08;
      const yaw = rand() * 6.28;
      tmpQ.setFromAxisAngle(upAxis, yaw);
      tmpM.compose(tmpP.set(cand.x, ty, cand.z), tmpQ, tmpS.set(cand.s, cand.s, cand.s));
      treeData.push({ m: tmpM.clone(), sec: sectorOf(cand.x, cand.z) });
      treeStates.push({
        index: tn,
        x: cand.x,
        y: ty,
        z: cand.z,
        baseYaw: yaw,
        sx: cand.s,
        sy: cand.s,
        sz: cand.s,
        trunkRadius: 0.45,
        state: 'standing',
        fallProgress: 0,
        fallDirX: 0,
        fallDirZ: 1,
        tiltAngle: 0,
        targetTilt: 1.46,
      });
      tn++;
    }
    const tBuckets: number[][] = Array.from({ length: SECTOR_COUNT }, () => []);
    for (let i = 0; i < tn; i++) tBuckets[treeData[i].sec].push(i);
    const sectorOfTree = new Uint8Array(tn);
    const localIdxOfTree = new Uint16Array(tn);
    const sectorMeshes: THREE.InstancedMesh[][] = [];
    for (let sec = 0; sec < SECTOR_COUNT; sec++) {
      const b = tBuckets[sec];
      const trunk = new THREE.InstancedMesh(trunkGeo, trunkMat, Math.max(1, b.length));
      const crown = new THREE.InstancedMesh(crownGeo ?? trunkGeo, crownMat, Math.max(1, b.length));
      trunk.castShadow = crown.castShadow = true;
      trunk.count = crown.count = b.length;
      const box = new THREE.Box3();
      if (b.length > 0) {
        for (let li = 0; li < b.length; li++) {
          const gi = b[li];
          const tr = treeStates[gi];
          sectorOfTree[gi] = sec;
          localIdxOfTree[gi] = li;
          trunk.setMatrixAt(li, treeData[gi].m);
          crown.setMatrixAt(li, treeData[gi].m);
          box.expandByPoint(tmpP.set(tr.x - 4, tr.y - 1, tr.z - 4));
          box.expandByPoint(tmpP.set(tr.x + 4, tr.y + 8 * tr.sy, tr.z + 4));
        }
        trunk.computeBoundingSphere();
        crown.computeBoundingSphere();
        root.add(trunk, crown);
        treeChunks.push({ trunk, crown, box });
      } else {
        trunk.visible = crown.visible = false;
      }
      sectorMeshes.push([trunk, crown]);
    }
    treeAnimator = createTreeAnimator(treeStates, [], heightAt, { sectorOfTree, localIdxOfTree, sectorMeshes });
  }

  /** Trees must not grow through buildings. */
  function ctxTreeSpotFree(x: number, z: number): boolean {
    for (const o of obstacles) {
      if (x > o.min.x - 1 && x < o.max.x + 1 && z > o.min.z - 1 && z < o.max.z + 1 && o.max.y - o.min.y > 1.5) return false;
    }
    return true;
  }

  // ---- freeze static matrices ----
  const dynamic = new Set<THREE.Object3D>([skyGroup, sun, sun.target, ...clouds]);
  for (const child of root.children) {
    if (!dynamic.has(child)) {
      child.matrixAutoUpdate = false;
      child.updateMatrix();
    }
  }

  let time = 0;
  function update(camPos: THREE.Vector3, focus: THREE.Vector3, dt = 0.016, vis?: VisibilityController) {
    skyGroup.position.copy(camPos);
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(sunDir, 220);
    sun.target.updateMatrixWorld();
    time += dt;
    treeAnimator?.step(dt);

    for (const c of clouds) {
      c.position.x += 2.2 * dt;
      if (c.position.x > 1700) c.position.x = -1700;
      c.visible = vis ? vis.isSphereVisible(c.position.x, c.position.y, c.position.z, 320) : true;
    }
    if (!vis) return;

    for (let s = 0; s < SECTOR_COUNT; s++) {
      const sb = sectorBoxes[s];
      if (vis.isBoxVisible(sb) && vis.boxEffectiveDistance(sb) < 920) vis.stats.visibleSectors++;
      else vis.stats.culledSectors++;
    }
    for (const mc of markChunks) mc.mesh.visible = vis.isBoxVisible(mc.box) && vis.boxEffectiveDistance(mc.box) <= 220;
    for (const bs of buildingSectors) {
      const inFrustum = vis.isBoxVisible(bs.box);
      const effDist = vis.boxEffectiveDistance(bs.box);
      const tier = resolveBuildingLod(inFrustum, effDist);
      if (tier === 'high') {
        for (const m of bs.meshes) {
          m.visible = true;
          m.castShadow = effDist < 145;
        }
        if (bs.low) bs.low.visible = false;
      } else if (tier === 'low') {
        for (const m of bs.meshes) m.visible = false;
        if (bs.low) bs.low.visible = true;
      } else {
        for (const m of bs.meshes) m.visible = false;
        if (bs.low) bs.low.visible = false;
      }
    }
    for (const p of props) {
      p.obj.visible = vis.isBoxVisible(p.box) && vis.boxEffectiveDistance(p.box) <= p.maxDist;
    }
    for (const ls of lampChunks) {
      const show = vis.isBoxVisible(ls.box) && vis.boxEffectiveDistance(ls.box) <= 240;
      ls.pole.visible = show;
      ls.bulb.visible = show;
    }
    for (const ts of treeChunks) {
      const tier = resolveTreeLod(vis.isBoxVisible(ts.box), vis.boxEffectiveDistance(ts.box));
      const show = tier !== 'culled';
      ts.trunk.visible = show;
      ts.crown.visible = show;
      if (show) {
        const near = vis.boxEffectiveDistance(ts.box) < 130;
        ts.trunk.castShadow = near;
        ts.crown.castShadow = near;
      }
    }
  }

  function dispose() {
    scene.remove(root);
    root.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) mesh.geometry.dispose();
      if (mesh.material) {
        for (const m of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) {
          const sm = m as THREE.MeshStandardMaterial;
          if (sm.map) sm.map.dispose();
          m.dispose();
        }
      }
    });
    if (sun.shadow.map) sun.shadow.map.dispose();
  }

  const q = makeQueries(obstacles, heightAt, normalAt);
  return {
    id: cfg.id,
    name: cfg.name,
    size: SIZE,
    limit: LIMIT,
    heightAt,
    normalAt,
    obstacles,
    segmentHit: q.segmentHit,
    raycast: q.raycast,
    nearby: q.nearby,
    knockTreesAt: treeAnimator?.knockTreesAt,
    resetTrees: treeAnimator?.reset,
    getTreeStates: () => treeStates,
    update,
    sun,
    terrain,
    createEnvironment,
    dispose,
    setGrass() {},
    fogColor: sky.fogColor,
    fogNear: sky.fogNear,
    fogFar: sky.fogFar,
    background: sky.fogColor,
    exposure: sky.exposure,
    grade: sky.grade,
    spawnPlayer: cfg.spawnPlayer,
    spawnA: cfg.spawnA,
    spawnB: cfg.spawnB,
    objectives: cfg.objectives,
    objJitter: cfg.objJitter,
  };
}

/** Re-exported noise helper so map files don't need to reach into world.ts. */
export { fbm };
