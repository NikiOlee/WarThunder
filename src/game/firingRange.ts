import * as THREE from 'three';
import {
  WORLD_SIZE,
  createTreeAnimator,
  fbm,
  hash2,
  makeCanvas,
  makeQueries,
  mulberry32,
  smooth,
  type GameWorld,
  type ObstacleBox,
} from './world';
import type { TreeInstanceState } from './envCollision';

export const FIRING_RANGE_SPAWN = { x: 0, z: -400, heading: 0 } as const;

export interface RangeTargetSpot {
  id:
    | 'close_light'
    | 'module_tank'
    | 'angled_armor'
    | 'medium_static'
    | 'artillery_covered'
    | 'salvo_left'
    | 'salvo_right'
    | 'heavy_mbt'
    | 'moving_far'
    | 'aps_shooter'
    | 'duel_bot';
  x: number;
  z: number;
  heading: number;
  specId: string;
  turretYaw?: number;
}

export const FIRING_RANGE_TARGETS: Readonly<Record<RangeTargetSpot['id'], RangeTargetSpot>> = {
  close_light: {
    id: 'close_light',
    x: 0,
    z: -315,
    heading: Math.PI * 0.5,
    specId: 't55',
  },
  module_tank: {
    id: 'module_tank',
    x: 24,
    z: -298,
    heading: Math.PI * 0.42,
    specId: 'm60a3',
  },
  angled_armor: {
    id: 'angled_armor',
    x: -26,
    z: -275,
    heading: Math.PI + 1.05,
    specId: 'leopard2a7v',
  },
  medium_static: {
    id: 'medium_static',
    x: 0,
    z: -200,
    heading: Math.PI,
    specId: 't72b3',
  },
  artillery_covered: {
    id: 'artillery_covered',
    x: 64,
    z: -205,
    heading: Math.PI,
    specId: 'pt_sau',
  },
  salvo_left: {
    id: 'salvo_left',
    x: -74,
    z: -176,
    heading: Math.PI * 0.85,
    specId: 'marder_ii',
  },
  salvo_right: {
    id: 'salvo_right',
    x: -60,
    z: -170,
    heading: Math.PI * 1.12,
    specId: 't55',
  },
  heavy_mbt: {
    id: 'heavy_mbt',
    x: 26,
    z: -195,
    heading: Math.PI,
    specId: 'm1a2sepv3',
  },
  moving_far: {
    id: 'moving_far',
    x: -60,
    z: -40,
    heading: Math.PI * 0.5,
    specId: 't90m',
  },
  aps_shooter: {
    id: 'aps_shooter',
    x: 0,
    z: -288,
    heading: Math.PI,
    specId: 't62m',
  },
  duel_bot: {
    id: 'duel_bot',
    x: 0,
    z: -185,
    heading: Math.PI,
    specId: 't72b3',
  },
};

export const FIRING_RANGE_OBJECTIVES: Array<{ x: number; z: number }> = [
  { x: 0, z: -200 },
  { x: -30, z: -180 },
  { x: 30, z: -180 },
  { x: 0, z: -110 },
];

const RANGE_BASE_Y = 2.0;

export function rangeHeightAt(x: number, z: number): number {
  let h = RANGE_BASE_Y;

  // Practice slope / firing ridge on the left flank (x ~ -72, z ~ -332) for hull tilt & gun depression
  const slopeDx = (x - -72) / 36;
  const slopeDz = (z - -332) / 40;
  const slopeR = Math.hypot(slopeDx, slopeDz);
  h += (1 - smooth(0.18, 1.0, slopeR)) * 7.5;

  // Raised backstop safety berm behind the 360m far lane (z > 40)
  h += smooth(28, 82, z) * 26;

  // Rolling side berms framing the polygon (|x| > 240 or |z| > 435)
  const sideEdge = smooth(235, 360, Math.abs(x));
  const backEdge = smooth(432, 485, Math.abs(z));
  h += Math.max(sideEdge, backEdge) * 28;

  // Organic micro-relief outside main firing lanes
  const inLane = smooth(65, 110, Math.abs(x)) * smooth(-420, -370, z);
  h += (fbm(x * 0.015 + 3.7, z * 0.015 + 9.2, 3) - 0.5) * 1.4 * inLane;

  // Keep player spawn plateau crisp and level
  const dSpawn = Math.hypot(x - FIRING_RANGE_SPAWN.x, z - FIRING_RANGE_SPAWN.z);
  h = RANGE_BASE_Y + (h - RANGE_BASE_Y) * smooth(24, 52, dSpawn);

  return h;
}

export function rangeNormalAt(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
  const e = 1.4;
  out.set(
    rangeHeightAt(x - e, z) - rangeHeightAt(x + e, z),
    2 * e,
    rangeHeightAt(x, z - e) - rangeHeightAt(x, z + e),
  );
  return out.normalize();
}

function rangeBoardTexture(label: string, accent = '#e0a93a'): THREE.CanvasTexture {
  const c = makeCanvas(256, 128);
  const g = c.getContext('2d')!;
  g.fillStyle = '#23281d';
  g.fillRect(0, 0, 256, 128);
  g.strokeStyle = accent;
  g.lineWidth = 8;
  g.strokeRect(8, 8, 240, 112);
  g.fillStyle = '#f2e8c9';
  g.font = 'bold 54px Arial';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(label, 128, 66);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function rangeGrainTexture(): THREE.CanvasTexture {
  const c = makeCanvas(256, 256);
  const g = c.getContext('2d')!;
  g.fillStyle = '#d4d4cc';
  g.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4200; i++) {
    const v = 160 + Math.floor(Math.random() * 90);
    g.fillStyle = `rgba(${v},${v},${v},0.45)`;
    g.fillRect(Math.random() * 256, Math.random() * 256, 1 + Math.random() * 2.5, 1 + Math.random() * 2.5);
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export function createFiringRangeWorld(scene: THREE.Scene): GameWorld {
  const root = new THREE.Group();
  scene.add(root);
  const obstacles: ObstacleBox[] = [];
  const rand = mulberry32(4242);

  const sunDir = new THREE.Vector3(0.55, 0.72, -0.32).normalize();
  const sun = new THREE.DirectionalLight(0xfff0d4, 2.5);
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
  root.add(new THREE.HemisphereLight(0xc2dbf0, 0x4f5a38, 0.88));

  const skyUniforms = { sunDir: { value: sunDir } };
  const skyMat = new THREE.ShaderMaterial({
    uniforms: skyUniforms,
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    vertexShader:
      'varying vec3 vP; void main(){ vP = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `varying vec3 vP; uniform vec3 sunDir;
      void main(){
        vec3 d = normalize(vP); float h = max(d.y, 0.0);
        vec3 horizon = vec3(0.82, 0.87, 0.89), mid = vec3(0.45, 0.64, 0.84), top = vec3(0.18, 0.40, 0.72);
        vec3 col = mix(horizon, mid, smoothstep(0.0, 0.25, h));
        col = mix(col, top, smoothstep(0.2, 0.9, h));
        float s = max(dot(d, normalize(sunDir)), 1e-4);
        col += vec3(1.0, 0.84, 0.56) * (pow(s, 6.0) * 0.26 + pow(s, 64.0) * 0.45);
        col += vec3(1.0, 0.95, 0.82) * pow(s, 1800.0) * 12.0;
        col = mix(col, vec3(0.62, 0.66, 0.58), smoothstep(0.0, -0.15, d.y) * 0.9);
        col = clamp(col, vec3(0.0), vec3(6.0));
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  const sky = new THREE.Group();
  sky.add(new THREE.Mesh(new THREE.SphereGeometry(2600, 32, 16), skyMat));
  root.add(sky);

  function createEnvironment(renderer: THREE.WebGLRenderer) {
    const es = new THREE.Scene();
    es.add(new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), skyMat));
    const pm = new THREE.PMREMGenerator(renderer);
    scene.environment = pm.fromScene(es, 0.02).texture;
    scene.environmentIntensity = 0.52;
    pm.dispose();
  }

  const SEG = 180;
  const tGeo = new THREE.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, SEG, SEG);
  tGeo.rotateX(-Math.PI / 2);
  {
    const pos = tGeo.attributes.position;
    const col = new Float32Array(pos.count * 3);
    const turf = new THREE.Color(0x4b6332);
    const dirt = new THREE.Color(0x8a7959);
    const compacted = new THREE.Color(0x9a8f74);
    const stripe = new THREE.Color(0xd9ccb0);
    const rock = new THREE.Color(0x6c685e);
    const c = new THREE.Color();
    const n = new THREE.Vector3();

    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const z = pos.getZ(i);
      const h = rangeHeightAt(x, z);
      pos.setY(i, h);
      rangeNormalAt(x, z, n);
      const slope = 1 - n.y;

      c.copy(turf);
      const laneMask = (1 - smooth(52, 74, Math.abs(x))) * (1 - smooth(15, 45, z)) * smooth(-425, -408, z);
      c.lerp(dirt, laneMask * 0.72);
      c.lerp(compacted, (1 - smooth(14, 24, Math.hypot(x, z + 400))) * 0.65);

      const nearLine =
        Math.min(Math.abs(z + 320), Math.abs(z + 200), Math.abs(z + 40)) < 1.3 && Math.abs(x) < 48;
      if (nearLine) c.lerp(stripe, 0.62);

      if (Math.abs(z + 40) < 0.9 && Math.abs(x) < 118) {
        c.lerp(rock, 0.65);
      }

      c.lerp(rock, smooth(0.18, 0.4, slope) * 0.75);
      const j = 0.93 + hash2(i, 31) * 0.14;
      col[i * 3] = c.r * j;
      col[i * 3 + 1] = c.g * j;
      col[i * 3 + 2] = c.b * j;
    }
    tGeo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    const uv = tGeo.attributes.uv;
    for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 140, uv.getY(i) * 140);
    tGeo.computeVertexNormals();
  }
  const grain = rangeGrainTexture();
  const terrain = new THREE.Mesh(
    tGeo,
    new THREE.MeshStandardMaterial({
      vertexColors: true,
      map: grain,
      bumpMap: grain,
      bumpScale: 1.8,
      flatShading: true,
      roughness: 1,
      metalness: 0,
    }),
  );
  terrain.receiveShadow = true;
  root.add(terrain);

  function addBox(
    minX: number,
    minY: number,
    minZ: number,
    maxX: number,
    maxY: number,
    maxZ: number,
    material: THREE.Material | THREE.Material[],
    shadows = true,
  ): ObstacleBox {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(maxX - minX, maxY - minY, maxZ - minZ), material);
    mesh.position.set((minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2);
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    root.add(mesh);
    const o: ObstacleBox = {
      min: new THREE.Vector3(minX, minY, minZ),
      max: new THREE.Vector3(maxX, maxY, maxZ),
      mesh,
    };
    obstacles.push(o);
    return o;
  }

  const concreteMat = new THREE.MeshStandardMaterial({ color: 0x8b897e, roughness: 0.95, flatShading: true });
  const darkConcreteMat = new THREE.MeshStandardMaterial({ color: 0x5c5c55, roughness: 0.92, flatShading: true });
  const hazardMat = new THREE.MeshStandardMaterial({ color: 0xb98a2c, roughness: 0.85, flatShading: true });

  for (const sx of [-48, 48]) {
    addBox(sx - 2, 0, -424, sx + 2, 4.8, -372, concreteMat);
  }

  {
    const baseH = rangeHeightAt(64, -244);
    addBox(48, baseH - 1, -247, 80, baseH + 6.4, -241, darkConcreteMat);
    addBox(48, baseH + 6.4, -247.3, 80, baseH + 7.1, -240.7, hazardMat);
  }

  {
    const baseH = rangeHeightAt(-92, -175);
    addBox(-95, baseH - 1, -196, -91, baseH + 4.4, -154, concreteMat);
  }

  const postMat = new THREE.MeshStandardMaterial({ color: 0x45392c, roughness: 1 });
  const postGeo = new THREE.CylinderGeometry(0.16, 0.16, 5.2, 6);
  const markers = [
    { dist: 80, x: -46, z: -320 },
    { dist: 200, x: -50, z: -200 },
    { dist: 360, x: -58, z: -40 },
  ];
  for (const m of markers) {
    const faceMat = new THREE.MeshStandardMaterial({ map: rangeBoardTexture(`${m.dist} m`), roughness: 0.85 });
    const plain = new THREE.MeshStandardMaterial({ color: 0x2f3328, roughness: 0.9 });
    const mats = [plain, plain, plain, plain, faceMat, faceMat];
    const hh = rangeHeightAt(m.x, m.z);
    const board = addBox(m.x - 3.2, hh + 1.8, m.z - 0.25, m.x + 3.2, hh + 5.0, m.z + 0.25, mats);
    if (board.mesh) board.mesh.userData.range = m.dist;
    for (const px of [-2.4, 2.4]) {
      const post = new THREE.Mesh(postGeo, postMat);
      post.position.set(m.x + px, hh + 1.2, m.z);
      post.castShadow = true;
      root.add(post);
    }
  }

  const treeStates: TreeInstanceState[] = [];
  let treeAnimator: ReturnType<typeof createTreeAnimator> | null = null;
  {
    const crownGeo = new THREE.ConeGeometry(2.2, 7.6, 7);
    crownGeo.translate(0, 5.3, 0);
    const trunkGeo = new THREE.CylinderGeometry(0.3, 0.42, 2.3, 5);
    trunkGeo.translate(0, 1.15, 0);
    const crownMat = new THREE.MeshStandardMaterial({ roughness: 1, flatShading: true });
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4d3a26, roughness: 1 });

    const treePositions: Array<{ x: number; z: number; sc: number; sy: number; yaw: number; col: THREE.Color }> = [];
    const col = new THREE.Color();
    let att = 0;
    while (treePositions.length < 180 && att++ < 3500) {
      const x = (rand() - 0.5) * 860;
      const z = (rand() - 0.5) * 860;
      if (Math.abs(x) < 126 && z > -435 && z < 45) continue;
      const h = rangeHeightAt(x, z);
      if (h > 22) continue;
      const sc2 = 0.85 + rand() * 0.8;
      const sy = sc2 * (0.9 + rand() * 0.35);
      col.setHSL(0.27 + rand() * 0.05, 0.42, 0.2 + rand() * 0.08);
      treePositions.push({ x, z, sc: sc2, sy, yaw: rand() * Math.PI * 2, col: col.clone() });
    }

    const count = treePositions.length;
    if (count > 0) {
      const crowns = new THREE.InstancedMesh(crownGeo, crownMat, count);
      const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, count);
      crowns.castShadow = trunks.castShadow = true;
      const m = new THREE.Matrix4();
      const q = new THREE.Quaternion();
      const p = new THREE.Vector3();
      const s = new THREE.Vector3();
      const up = new THREE.Vector3(0, 1, 0);
      for (let i = 0; i < count; i++) {
        const tp = treePositions[i];
        const ty = rangeHeightAt(tp.x, tp.z) - 0.2;
        q.setFromAxisAngle(up, tp.yaw);
        m.compose(p.set(tp.x, ty, tp.z), q, s.set(tp.sc, tp.sy, tp.sc));
        crowns.setMatrixAt(i, m);
        trunks.setMatrixAt(i, m);
        crowns.setColorAt(i, tp.col);
        treeStates.push({
          index: i,
          x: tp.x,
          y: ty,
          z: tp.z,
          baseYaw: tp.yaw,
          sx: tp.sc,
          sy: tp.sy,
          sz: tp.sc,
          trunkRadius: 0.55 * tp.sc,
          state: 'standing',
          fallProgress: 0,
          fallDirX: 0,
          fallDirZ: 1,
          tiltAngle: 0,
          targetTilt: 1.46,
        });
      }
      crowns.computeBoundingSphere();
      trunks.computeBoundingSphere();
      root.add(crowns, trunks);
      treeAnimator = createTreeAnimator(treeStates, [crowns, trunks], rangeHeightAt);
    }
  }

  {
    const railMat = new THREE.MeshStandardMaterial({ color: 0x4b4e52, metalness: 0.65, roughness: 0.4 });
    for (const rz of [-42.2, -37.8]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(232, 0.22, 0.35), railMat);
      rail.position.set(0, rangeHeightAt(0, rz) + 0.1, rz);
      rail.receiveShadow = true;
      root.add(rail);
    }
  }

  const queries = makeQueries(obstacles, rangeHeightAt, rangeNormalAt);

  function update(camPos: THREE.Vector3, focus: THREE.Vector3, dt = 0.016) {
    sky.position.copy(camPos);
    treeAnimator?.step(dt);
    sun.target.position.copy(focus);
    sun.position.copy(focus).addScaledVector(sunDir, 220);
    sun.target.updateMatrixWorld();
  }

  function setGrass(_density: number) {
    // Clean grass-free sightlines on the range.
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

  return {
    id: 'firing_range',
    name: 'Учебный полигон',
    setGrass,
    size: WORLD_SIZE,
    limit: 455,
    heightAt: rangeHeightAt,
    normalAt: rangeNormalAt,
    obstacles,
    segmentHit: queries.segmentHit,
    raycast: queries.raycast,
    nearby: queries.nearby,
    knockTreesAt: treeAnimator?.knockTreesAt,
    resetTrees: treeAnimator?.reset,
    getTreeStates: () => treeStates,
    update,
    sun,
    terrain,
    createEnvironment,
    dispose,
    fogColor: 0xc8d6df,
    fogNear: 520,
    fogFar: 2600,
    background: 0xd0dde5,
    exposure: 1,
    grade: { sat: 1.06, tint: [1, 1, 1] },
    spawnPlayer: { ...FIRING_RANGE_SPAWN },
    spawnA: (i: number) => ({ x: (i - 2) * 18, z: -400, heading: 0 }),
    spawnB: (i: number) => ({ x: (i - 2) * 28, z: -185, heading: Math.PI }),
    objectives: FIRING_RANGE_OBJECTIVES,
    objJitter: 12,
  };
}
