import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { AsmonTdMetadata } from '../../shared/types.ts';
import { createManagedEngine, type ManagedEngine } from '../engine/Engine3D.ts';
import { createSandstoneTexture } from '../engine/textures.ts';
import { playSfx } from '../engine/sfx.ts';
import type { GameComponentProps } from './registry.ts';

type GamePhase = 'idle' | 'playing' | 'lost' | 'cashed';
type TowerKind = 'sentry' | 'mortar' | 'frost' | 'rail';
type EnemyKind = 'scout' | 'runner' | 'brute' | 'boss';

interface TowerSpec {
  kind: TowerKind;
  label: string;
  keyLabel: string;
  cost: number;
  range: number;
  fireRate: number; // shots/sec
  damage: number;
  splashRadius: number;
  slowFactor: number;
  accentColor: number;
}

const TOWER_SPECS: Record<TowerKind, TowerSpec> = {
  sentry: {
    kind: 'sentry',
    label: 'Sentry',
    keyLabel: '1',
    cost: 50,
    range: 4.8,
    fireRate: 2.35,
    damage: 18,
    splashRadius: 0,
    slowFactor: 1,
    accentColor: 0x5c7c8c,
  },
  mortar: {
    kind: 'mortar',
    label: 'Mortar',
    keyLabel: '2',
    cost: 90,
    range: 6.2,
    fireRate: 0.72,
    damage: 54,
    splashRadius: 2.35,
    slowFactor: 1,
    accentColor: 0xb66e38,
  },
  frost: {
    kind: 'frost',
    label: 'Frost',
    keyLabel: '3',
    cost: 75,
    range: 4.4,
    fireRate: 1.0,
    damage: 11,
    splashRadius: 2.5,
    slowFactor: 0.46,
    accentColor: 0x5c96a8,
  },
  rail: {
    kind: 'rail',
    label: 'Rail',
    keyLabel: '4',
    cost: 130,
    range: 8.6,
    fireRate: 0.56,
    damage: 115,
    splashRadius: 0,
    slowFactor: 1,
    accentColor: 0x9b864a,
  },
};

const TOWER_ORDER: readonly TowerKind[] = ['sentry', 'mortar', 'frost', 'rail'];

const GRID_COLS = 12;
const GRID_ROWS = 8;
const TILE = 2.0;

function cellKey(col: number, row: number): string {
  return `${col},${row}`;
}

function cellToWorld(col: number, row: number): THREE.Vector3 {
  const x = (col - (GRID_COLS - 1) / 2) * TILE;
  const z = (row - (GRID_ROWS - 1) / 2) * TILE;
  return new THREE.Vector3(x, 0, z);
}

function worldToCell(x: number, z: number): { col: number; row: number } | null {
  const col = Math.round(x / TILE + (GRID_COLS - 1) / 2);
  const row = Math.round(z / TILE + (GRID_ROWS - 1) / 2);
  if (col < 0 || col >= GRID_COLS || row < 0 || row >= GRID_ROWS) return null;
  return { col, row };
}

// Contiguous winding S-curve canyon carved through the 12x8 plateau
const PATH_CELLS: ReadonlyArray<[number, number]> = [
  [0, 1],
  [1, 1],
  [2, 1],
  [2, 2],
  [2, 3],
  [2, 4],
  [2, 5],
  [3, 5],
  [4, 5],
  [5, 5],
  [5, 4],
  [5, 3],
  [5, 2],
  [6, 2],
  [7, 2],
  [8, 2],
  [8, 3],
  [8, 4],
  [8, 5],
  [8, 6],
  [9, 6],
  [10, 6],
  [11, 6],
];

const PATH_SET = new Set<string>(PATH_CELLS.map(([c, r]) => cellKey(c, r)));

interface TowerInstance {
  id: number;
  col: number;
  row: number;
  kind: TowerKind;
  level: 1 | 2 | 3;
  investedGold: number;
  cooldown: number;
  recoil: number;
  root: THREE.Group;
  head: THREE.Group;
  barrel: THREE.Object3D;
  tierRings: THREE.Object3D[];
}

interface EnemyInstance {
  id: number;
  kind: EnemyKind;
  t: number; // 0..1 spline progress
  speed: number;
  hp: number;
  maxHp: number;
  reward: number;
  slowTimer: number;
  slowFactor: number;
  bobOffset: number;
  root: THREE.Group;
  hpFill: THREE.Mesh;
}

interface Projectile {
  kind: 'mortar';
  from: THREE.Vector3;
  to: THREE.Vector3;
  progress: number;
  duration: number;
  damage: number;
  splashRadius: number;
  mesh: THREE.Mesh;
}

interface BeamEffect {
  line: THREE.Line;
  life: number;
  maxLife: number;
}

interface RingEffect {
  mesh: THREE.Mesh;
  life: number;
  maxLife: number;
  maxScale: number;
}

interface Particle {
  active: boolean;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
  color: THREE.Color;
  size: number;
}

interface SimState {
  phase: GamePhase;
  gold: number;
  lives: number;
  wave: number;
  score: number;
  towersBuilt: number;
  bossesDefeated: number;
  speedMult: 1 | 2;
  selectedBuildKind: TowerKind;
  selectedTowerId: number | null;
  hoveredCell: { col: number; row: number } | null;
  waveActive: boolean;
  spawnQueue: EnemyKind[];
  spawnTimer: number;
  autoWaveTimer: number;
  nextEntityId: number;
  completedEmitted: boolean;
  lastHudSync: number;
  lastScoreEmitted: number;
  lastFpsEmitted: number;
}

interface HudSnapshot {
  phase: GamePhase;
  gold: number;
  lives: number;
  wave: number;
  score: number;
  towersBuilt: number;
  bossesDefeated: number;
  speedMult: 1 | 2;
  selectedBuildKind: TowerKind;
  selectedTower: {
    id: number;
    kind: TowerKind;
    level: 1 | 2 | 3;
    upgradeCost: number | null;
    sellValue: number;
    damage: number;
    range: number;
  } | null;
  enemiesRemaining: number;
  statusNote: string;
}

function getUpgradeCost(kind: TowerKind, level: 1 | 2 | 3): number | null {
  const base = TOWER_SPECS[kind].cost;
  if (level === 1) return Math.round(base * 0.75);
  if (level === 2) return Math.round(base * 1.15);
  return null;
}

function getTowerStats(kind: TowerKind, level: 1 | 2 | 3) {
  const spec = TOWER_SPECS[kind];
  const dmgMult = level === 1 ? 1 : level === 2 ? 1.55 : 2.25;
  const rangeBonus = level === 1 ? 0 : level === 2 ? 0.65 : 1.35;
  const rateMult = level === 1 ? 1 : level === 2 ? 1.14 : 1.28;
  return {
    damage: Math.round(spec.damage * dmgMult),
    range: spec.range + rangeBonus,
    fireRate: spec.fireRate * rateMult,
    splashRadius: spec.splashRadius + (level === 3 ? 0.45 : 0),
    slowFactor: spec.slowFactor,
  };
}

function createTowerMesh(kind: TowerKind): {
  root: THREE.Group;
  head: THREE.Group;
  barrel: THREE.Object3D;
  tierRings: THREE.Object3D[];
} {
  const spec = TOWER_SPECS[kind];
  const root = new THREE.Group();
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0x555b5f, roughness: 0.75, metalness: 0.25 });
  const accentMat = new THREE.MeshStandardMaterial({ color: spec.accentColor, roughness: 0.42, metalness: 0.55 });
  const darkMetalMat = new THREE.MeshStandardMaterial({ color: 0x2a3036, roughness: 0.38, metalness: 0.72 });
  const brassMat = new THREE.MeshStandardMaterial({ color: 0xc29e4c, roughness: 0.35, metalness: 0.75 });

  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.68, 0.82, 0.48, 8), stoneMat);
  base.position.y = 0.24;
  base.castShadow = true;
  base.receiveShadow = true;
  root.add(base);

  const head = new THREE.Group();
  head.position.y = 0.58;
  root.add(head);

  let barrel: THREE.Object3D;

  if (kind === 'sentry') {
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.76, 0.48, 0.82), accentMat);
    body.position.y = 0.22;
    body.castShadow = true;
    head.add(body);
    barrel = new THREE.Group();
    const bL = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.95, 8), darkMetalMat);
    bL.rotation.x = Math.PI / 2;
    bL.position.set(-0.18, 0.24, 0.62);
    const bR = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.95, 8), darkMetalMat);
    bR.rotation.x = Math.PI / 2;
    bR.position.set(0.18, 0.24, 0.62);
    barrel.add(bL, bR);
    head.add(barrel);
  } else if (kind === 'mortar') {
    const cradle = new THREE.Mesh(new THREE.BoxGeometry(0.92, 0.42, 0.86), darkMetalMat);
    cradle.position.y = 0.2;
    cradle.castShadow = true;
    head.add(cradle);
    const tubePivot = new THREE.Group();
    const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.34, 0.98, 10), accentMat);
    tube.rotation.x = Math.PI * 0.28;
    tube.position.set(0, 0.56, 0.26);
    tube.castShadow = true;
    tubePivot.add(tube);
    barrel = tubePivot;
    head.add(tubePivot);
  } else if (kind === 'frost') {
    const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.58, 0.36, 6), darkMetalMat);
    ring.position.y = 0.16;
    head.add(ring);
    const crystal = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.44, 0),
      new THREE.MeshStandardMaterial({
        color: 0x7cb8cc,
        emissive: 0x1d4d5c,
        emissiveIntensity: 0.7,
        roughness: 0.2,
        metalness: 0.35,
      }),
    );
    crystal.scale.set(0.85, 1.45, 0.85);
    crystal.position.y = 0.82;
    crystal.castShadow = true;
    barrel = crystal;
    head.add(crystal);
  } else {
    // rail
    const core = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.56, 1.05), darkMetalMat);
    core.position.y = 0.28;
    core.castShadow = true;
    head.add(core);
    barrel = new THREE.Group();
    const rL = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.16, 1.68), accentMat);
    rL.position.set(-0.16, 0.32, 0.98);
    const rR = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.16, 1.68), accentMat);
    rR.position.set(0.16, 0.32, 0.98);
    const coil = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.22, 0.28), brassMat);
    coil.position.set(0, 0.32, 0.65);
    barrel.add(rL, rR, coil);
    head.add(barrel);
  }

  // Upgrade accent rings (hidden until Lv2 / Lv3)
  const lv2Ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.065, 6, 16), brassMat);
  lv2Ring.rotation.x = Math.PI / 2;
  lv2Ring.position.y = 0.5;
  lv2Ring.visible = false;
  root.add(lv2Ring);

  const lv3Ring = new THREE.Mesh(new THREE.TorusGeometry(0.46, 0.075, 6, 12), brassMat);
  lv3Ring.rotation.x = Math.PI / 2;
  lv3Ring.position.y = 1.24;
  lv3Ring.visible = false;
  head.add(lv3Ring);

  return { root, head, barrel, tierRings: [lv2Ring, lv3Ring] };
}

function createEnemyMesh(
  kind: EnemyKind,
  sharedHpBgGeo: THREE.BufferGeometry,
  sharedHpFillGeo: THREE.BufferGeometry,
  sharedHpBgMat: THREE.Material,
): { root: THREE.Group; hpFill: THREE.Mesh } {
  const root = new THREE.Group();

  if (kind === 'scout') {
    const m = new THREE.Mesh(
      new THREE.BoxGeometry(0.56, 0.56, 0.56),
      new THREE.MeshStandardMaterial({ color: 0x67757d, roughness: 0.52, metalness: 0.35 }),
    );
    m.position.y = 0.34;
    m.castShadow = true;
    root.add(m);
  } else if (kind === 'runner') {
    const m = new THREE.Mesh(
      new THREE.ConeGeometry(0.38, 0.92, 4),
      new THREE.MeshStandardMaterial({ color: 0x9c4237, roughness: 0.45, metalness: 0.3 }),
    );
    m.rotation.x = Math.PI / 2;
    m.rotation.z = Math.PI / 4;
    m.position.y = 0.42;
    m.castShadow = true;
    root.add(m);
  } else if (kind === 'brute') {
    const mat = new THREE.MeshStandardMaterial({ color: 0x4f4742, roughness: 0.72, metalness: 0.45 });
    const body = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.98, 0.76), mat);
    body.position.y = 0.54;
    body.castShadow = true;
    root.add(body);
    const shL = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 0.52), mat);
    shL.position.set(-0.52, 0.84, 0);
    const shR = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.42, 0.52), mat);
    shR.position.set(0.52, 0.84, 0);
    root.add(shL, shR);
  } else {
    // Boss dreadnought (multi-part armored titan every 5th wave)
    const armorMat = new THREE.MeshStandardMaterial({ color: 0x2a2626, roughness: 0.4, metalness: 0.68 });
    const trimMat = new THREE.MeshStandardMaterial({ color: 0xb87635, roughness: 0.38, metalness: 0.62 });
    const coreMat = new THREE.MeshBasicMaterial({ color: 0xd9843b });

    const torso = new THREE.Mesh(new THREE.BoxGeometry(1.32, 1.48, 1.1), armorMat);
    torso.position.y = 0.96;
    torso.castShadow = true;
    root.add(torso);

    const helm = new THREE.Mesh(new THREE.BoxGeometry(0.66, 0.56, 0.62), trimMat);
    helm.position.y = 1.92;
    root.add(helm);

    const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.3, 0), coreMat);
    core.position.set(0, 1.12, 0.56);
    root.add(core);

    const pL = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.74, 0.84), trimMat);
    pL.position.set(-0.88, 1.46, 0);
    const pR = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.74, 0.84), trimMat);
    pR.position.set(0.88, 1.46, 0);
    root.add(pL, pR);

    const hornL = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.52, 5), armorMat);
    hornL.position.set(-0.34, 2.34, 0);
    hornL.rotation.z = 0.25;
    const hornR = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.52, 5), armorMat);
    hornR.position.set(0.34, 2.34, 0);
    hornR.rotation.z = -0.25;
    root.add(hornL, hornR);
  }

  const hpY = kind === 'boss' ? 2.85 : kind === 'brute' ? 1.45 : 1.05;
  const hpBg = new THREE.Mesh(sharedHpBgGeo, sharedHpBgMat);
  hpBg.position.y = hpY;
  root.add(hpBg);

  const hpFillMat = new THREE.MeshBasicMaterial({
    color: kind === 'boss' ? 0xd9843b : 0x5ea36d,
  });
  const hpFill = new THREE.Mesh(sharedHpFillGeo, hpFillMat);
  hpFill.position.set(0, hpY, 0.01);
  root.add(hpFill);

  return { root, hpFill };
}

function buildWaveQueue(wave: number): EnemyKind[] {
  const queue: EnemyKind[] = [];
  const baseCount = 6 + Math.min(20, Math.floor(wave * 1.8));
  for (let i = 0; i < baseCount; i++) {
    if (wave >= 3 && i % 4 === 3) queue.push('brute');
    else if (wave >= 2 && i % 2 === 1) queue.push('runner');
    else queue.push('scout');
  }
  if (wave % 5 === 0) {
    queue.push('boss');
  }
  return queue;
}

export function AsmonTd3D({
  quality,
  muted,
  onRunComplete,
  onScoreChange,
  onFpsChange,
}: GameComponentProps<AsmonTdMetadata>) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const mutedRef = useRef(muted);
  const qualityRef = useRef(quality);
  const onRunCompleteRef = useRef(onRunComplete);
  const onScoreChangeRef = useRef(onScoreChange);
  const onFpsChangeRef = useRef(onFpsChange);

  mutedRef.current = muted;
  qualityRef.current = quality;
  onRunCompleteRef.current = onRunComplete;
  onScoreChangeRef.current = onScoreChange;
  onFpsChangeRef.current = onFpsChange;

  const engineRef = useRef<ManagedEngine | null>(null);
  const simRef = useRef<SimState>({
    phase: 'idle',
    gold: 220,
    lives: 20,
    wave: 0,
    score: 0,
    towersBuilt: 0,
    bossesDefeated: 0,
    speedMult: 1,
    selectedBuildKind: 'sentry',
    selectedTowerId: null,
    hoveredCell: null,
    waveActive: false,
    spawnQueue: [],
    spawnTimer: 0,
    autoWaveTimer: 0,
    nextEntityId: 1,
    completedEmitted: false,
    lastHudSync: 0,
    lastScoreEmitted: -1,
    lastFpsEmitted: -1,
  });

  // External imperative hooks into Three.js scene
  const actionsRef = useRef<{
    resetWorld: () => void;
    sendNextWave: () => void;
    upgradeSelected: () => void;
    sellSelected: () => void;
    orbitBy: (dyaw: number, dpitch: number) => void;
    zoomBy: (delta: number) => void;
    cashOut: () => void;
  } | null>(null);

  const [hud, setHud] = useState<HudSnapshot>({
    phase: 'idle',
    gold: 220,
    lives: 20,
    wave: 0,
    score: 0,
    towersBuilt: 0,
    bossesDefeated: 0,
    speedMult: 1,
    selectedBuildKind: 'sentry',
    selectedTower: null,
    enemiesRemaining: 0,
    statusNote: 'Pick a tower (1–4) and click any sage plateau tile',
  });

  const syncHudRef = useRef<(note?: string) => void>(() => {});

  useEffect(() => {
    engineRef.current?.setQuality(quality);
  }, [quality]);

  const startGame = useCallback(() => {
    actionsRef.current?.resetWorld();
  }, []);

  const sendNextWave = useCallback(() => {
    actionsRef.current?.sendNextWave();
  }, []);

  const selectBuildKind = useCallback((kind: TowerKind) => {
    simRef.current.selectedBuildKind = kind;
    simRef.current.selectedTowerId = null;
    playSfx('click', mutedRef.current);
    syncHudRef.current(`Build mode: ${TOWER_SPECS[kind].label} (${TOWER_SPECS[kind].cost}g)`);
  }, []);

  const toggleSpeed = useCallback(() => {
    const s = simRef.current;
    s.speedMult = s.speedMult === 1 ? 2 : 1;
    playSfx('click', mutedRef.current);
    syncHudRef.current(`Simulation speed: ${s.speedMult}x`);
  }, []);

  const upgradeSelected = useCallback(() => {
    actionsRef.current?.upgradeSelected();
  }, []);

  const sellSelected = useCallback(() => {
    actionsRef.current?.sellSelected();
  }, []);

  const cashOutRun = useCallback(() => {
    actionsRef.current?.cashOut();
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code === 'Digit1') selectBuildKind('sentry');
      else if (e.code === 'Digit2') selectBuildKind('mortar');
      else if (e.code === 'Digit3') selectBuildKind('frost');
      else if (e.code === 'Digit4') selectBuildKind('rail');
      else if (e.code === 'Space') {
        e.preventDefault();
        if (simRef.current.phase === 'idle') startGame();
        else sendNextWave();
      } else if (e.code === 'KeyF') toggleSpeed();
      else if (e.code === 'KeyU') upgradeSelected();
      else if (e.code === 'KeyX') sellSelected();
      else if (e.code === 'KeyR') startGame();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [selectBuildKind, sellSelected, sendNextWave, startGame, toggleSpeed, upgradeSelected]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const engine = createManagedEngine(host, qualityRef.current);
    engineRef.current = engine;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1f2528);
    scene.fog = new THREE.FogExp2(0x283034, 0.014);

    const camera = new THREE.PerspectiveCamera(46, engine.width / engine.height, 0.2, 120);
    engine.onResize((w, h) => {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });

    // Atmospheric canyon daylight lighting
    const hemi = new THREE.HemisphereLight(0xe6dfd1, 0x5c4936, 1.08);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff1d9, 1.65);
    sun.position.set(16, 26, 14);
    sun.castShadow = true;
    sun.shadow.mapSize.set(qualityRef.current === 'high' ? 1024 : 512, qualityRef.current === 'high' ? 1024 : 512);
    const sd = 18;
    sun.shadow.camera.left = -sd;
    sun.shadow.camera.right = sd;
    sun.shadow.camera.top = sd;
    sun.shadow.camera.bottom = -sd;
    sun.shadow.camera.near = 4;
    sun.shadow.camera.far = 64;
    scene.add(sun);

    const sandstonePbr = createSandstoneTexture(3, 3);

    // ─── Batched 3D Canyon Terrain via THREE.InstancedMesh ───
    const tileGeo = new THREE.BoxGeometry(TILE * 0.985, 0.9, TILE * 0.985);
    const plateauMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness: 0.86,
      metalness: 0.04,
    });
    const pathTileCount = PATH_CELLS.length;
    const plateauCount = GRID_COLS * GRID_ROWS - pathTileCount;
    const plateauInst = new THREE.InstancedMesh(tileGeo, plateauMat, plateauCount);
    plateauInst.castShadow = false;
    plateauInst.receiveShadow = true;

    const canyonGeo = new THREE.BoxGeometry(TILE, 0.55, TILE);
    const canyonMat = new THREE.MeshStandardMaterial({
      map: sandstonePbr.map,
      roughnessMap: sandstonePbr.roughnessMap,
      bumpMap: sandstonePbr.bumpMap,
      bumpScale: 0.04,
      color: 0xc29362,
      roughness: 0.92,
    });
    const canyonInst = new THREE.InstancedMesh(canyonGeo, canyonMat, pathTileCount);
    canyonInst.receiveShadow = true;

    const dummy = new THREE.Object3D();
    const colorTmp = new THREE.Color();
    let pi = 0;
    let ci = 0;

    for (let r = 0; r < GRID_ROWS; r++) {
      for (let c = 0; c < GRID_COLS; c++) {
        const wpos = cellToWorld(c, r);
        if (PATH_SET.has(cellKey(c, r))) {
          dummy.position.set(wpos.x, -0.66, wpos.z);
          dummy.scale.set(1, 1, 1);
          dummy.rotation.set(0, 0, 0);
          dummy.updateMatrix();
          canyonInst.setMatrixAt(ci, dummy.matrix);
          ci += 1;
        } else {
          const checker = (c + r) % 2 === 0;
          dummy.position.set(wpos.x, -0.45 + (checker ? 0.025 : 0), wpos.z);
          dummy.scale.set(1, 1, 1);
          dummy.rotation.set(0, 0, 0);
          dummy.updateMatrix();
          plateauInst.setMatrixAt(pi, dummy.matrix);
          colorTmp.setHex(checker ? 0x677965 : 0x5d6e5b);
          plateauInst.setColorAt(pi, colorTmp);
          pi += 1;
        }
      }
    }
    plateauInst.instanceMatrix.needsUpdate = true;
    if (plateauInst.instanceColor) plateauInst.instanceColor.needsUpdate = true;
    canyonInst.instanceMatrix.needsUpdate = true;
    scene.add(plateauInst, canyonInst);

    // Outer stratified canyon rim blocks & cliffs
    const cliffTransforms: Array<{ x: number; y: number; z: number; sx: number; sy: number; sz: number; hex: number }> = [];
    const strataColors = [0x6e4f36, 0x8a6242, 0x533e2e, 0x4b5349];
    for (let r = -1; r <= GRID_ROWS; r++) {
      for (let c = -1; c <= GRID_COLS; c++) {
        if (r >= 0 && r < GRID_ROWS && c >= 0 && c < GRID_COLS) continue;
        const wpos = cellToWorld(c, r);
        const hSeed = Math.abs(Math.sin(c * 12.9 + r * 78.2));
        const tall = (c === -1 || c === GRID_COLS || r === -1 || r === GRID_ROWS) && hSeed > 0.35;
        const sy = tall ? 1.4 + hSeed * 2.2 : 0.75 + hSeed * 0.65;
        cliffTransforms.push({
          x: wpos.x,
          y: -0.9 + sy * 0.5,
          z: wpos.z,
          sx: 1.0,
          sy,
          sz: 1.0,
          hex: strataColors[Math.floor(hSeed * strataColors.length) % strataColors.length]!,
        });
      }
    }
    const cliffGeo = new THREE.BoxGeometry(TILE * 1.02, 1, TILE * 1.02);
    const cliffMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.94, metalness: 0.04 });
    const cliffInst = new THREE.InstancedMesh(cliffGeo, cliffMat, cliffTransforms.length);
    cliffInst.receiveShadow = true;
    cliffInst.castShadow = true;
    for (let i = 0; i < cliffTransforms.length; i++) {
      const t = cliffTransforms[i]!;
      dummy.position.set(t.x, t.y, t.z);
      dummy.scale.set(t.sx, t.sy, t.sz);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      cliffInst.setMatrixAt(i, dummy.matrix);
      colorTmp.setHex(t.hex);
      cliffInst.setColorAt(i, colorTmp);
    }
    cliffInst.instanceMatrix.needsUpdate = true;
    if (cliffInst.instanceColor) cliffInst.instanceColor.needsUpdate = true;
    scene.add(cliffInst);

    // Canyon bedrock slab underneath everything
    const bedrock = new THREE.Mesh(
      new THREE.BoxGeometry((GRID_COLS + 6) * TILE, 1.4, (GRID_ROWS + 6) * TILE),
      new THREE.MeshStandardMaterial({ color: 0x3b2f24, roughness: 0.98 }),
    );
    bedrock.position.set(0, -1.65, 0);
    scene.add(bedrock);

    // Spawn Gate at PATH_CELLS[0]
    const spawnPos = cellToWorld(PATH_CELLS[0]![0], PATH_CELLS[0]![1]);
    const gateGroup = new THREE.Group();
    gateGroup.position.set(spawnPos.x - 0.55, -0.38, spawnPos.z);
    const gateStoneMat = new THREE.MeshStandardMaterial({ color: 0x35373a, roughness: 0.72, metalness: 0.3 });
    const gL = new THREE.Mesh(new THREE.BoxGeometry(0.65, 2.3, 0.42), gateStoneMat);
    gL.position.set(0, 1.15, -0.82);
    const gR = new THREE.Mesh(new THREE.BoxGeometry(0.65, 2.3, 0.42), gateStoneMat);
    gR.position.set(0, 1.15, 0.82);
    const gTop = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.52, 2.2), gateStoneMat);
    gTop.position.set(0, 2.35, 0);
    const gBeacon = new THREE.Mesh(
      new THREE.BoxGeometry(0.24, 0.24, 1.4),
      new THREE.MeshBasicMaterial({ color: 0xc97434 }),
    );
    gBeacon.position.set(0.32, 2.32, 0);
    gateGroup.add(gL, gR, gTop, gBeacon);
    scene.add(gateGroup);

    // Fortified Keep Citadel at PATH_CELLS[last]
    const keepPos = cellToWorld(PATH_CELLS[PATH_CELLS.length - 1]![0], PATH_CELLS[PATH_CELLS.length - 1]![1]);
    const keepGroup = new THREE.Group();
    keepGroup.position.set(keepPos.x + 0.35, -0.38, keepPos.z);
    const keepMat = new THREE.MeshStandardMaterial({ color: 0x4d545a, roughness: 0.62, metalness: 0.28 });
    const keepBase = new THREE.Mesh(new THREE.BoxGeometry(2.1, 2.0, 2.2), keepMat);
    keepBase.position.y = 1.0;
    keepBase.castShadow = true;
    keepGroup.add(keepBase);
    const keepTop = new THREE.Mesh(new THREE.BoxGeometry(1.45, 1.35, 1.45), keepMat);
    keepTop.position.y = 2.65;
    keepTop.castShadow = true;
    keepGroup.add(keepTop);
    const flagPole = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.6, 6), gateStoneMat);
    flagPole.position.y = 4.05;
    keepGroup.add(flagPole);
    const keepBanner = new THREE.Mesh(
      new THREE.BoxGeometry(0.95, 0.52, 0.06),
      new THREE.MeshStandardMaterial({ color: 0x9b5a34, roughness: 0.8 }),
    );
    keepBanner.position.set(0.48, 4.5, 0);
    keepGroup.add(keepBanner);
    scene.add(keepGroup);

    // Invisible picking plane at y=0 for raycasting tile clicks
    const pickPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(GRID_COLS * TILE, GRID_ROWS * TILE),
      new THREE.MeshBasicMaterial({ visible: false }),
    );
    pickPlane.rotation.x = -Math.PI / 2;
    scene.add(pickPlane);

    // Hover & selection cursor + flat 3D range ring
    const hoverMat = new THREE.MeshBasicMaterial({
      color: 0x86c48c,
      transparent: true,
      opacity: 0.34,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const hoverMesh = new THREE.Mesh(new THREE.PlaneGeometry(TILE * 0.94, TILE * 0.94), hoverMat);
    hoverMesh.rotation.x = -Math.PI / 2;
    hoverMesh.position.y = 0.04;
    hoverMesh.visible = false;
    scene.add(hoverMesh);

    const rangeMat = new THREE.MeshBasicMaterial({
      color: 0x9ec6a8,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const rangeMesh = new THREE.Mesh(new THREE.RingGeometry(0.93, 1.0, 44), rangeMat);
    rangeMesh.rotation.x = -Math.PI / 2;
    rangeMesh.position.y = 0.06;
    rangeMesh.visible = false;
    scene.add(rangeMesh);

    // Canyon spline for smooth enemy movement
    const splinePoints = PATH_CELLS.map(([c, r]) => {
      const p = cellToWorld(c, r);
      return new THREE.Vector3(p.x, -0.36, p.z);
    });
    const pathCurve = new THREE.CatmullRomCurve3(splinePoints, false, 'centripetal', 0.28);
    const pathLength = pathCurve.getLength();

    // Shared geometries/materials for enemies & effects
    const sharedHpBgGeo = new THREE.PlaneGeometry(0.86, 0.11);
    const sharedHpFillGeo = new THREE.PlaneGeometry(0.8, 0.07);
    const sharedHpBgMat = new THREE.MeshBasicMaterial({ color: 0x16191b });
    const shellGeo = new THREE.SphereGeometry(0.22, 8, 6);
    const shellMat = new THREE.MeshStandardMaterial({ color: 0xd98a3b, roughness: 0.4, metalness: 0.55 });
    const ringGeo = new THREE.RingGeometry(0.82, 1.0, 28);

    const sharedGeoSet = new Set<THREE.BufferGeometry>([
      sharedHpBgGeo,
      sharedHpFillGeo,
      shellGeo,
      ringGeo,
    ]);
    const sharedMatSet = new Set<THREE.Material>([sharedHpBgMat, shellMat]);

    const disposeEntityTree = (obj: THREE.Object3D) => {
      const seenG = new Set<THREE.BufferGeometry>();
      const seenM = new Set<THREE.Material>();
      obj.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (
          mesh.geometry instanceof THREE.BufferGeometry &&
          !sharedGeoSet.has(mesh.geometry) &&
          !seenG.has(mesh.geometry)
        ) {
          seenG.add(mesh.geometry);
          mesh.geometry.dispose();
        }
        if (mesh.material instanceof THREE.Material && !sharedMatSet.has(mesh.material) && !seenM.has(mesh.material)) {
          seenM.add(mesh.material);
          mesh.material.dispose();
        }
      });
    };

    // Pooled 3D impact burst particles (InstancedMesh)
    const MAX_PARTICLES = 160;
    const partGeo = new THREE.OctahedronGeometry(0.14, 0);
    const partMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const partInst = new THREE.InstancedMesh(partGeo, partMat, MAX_PARTICLES);
    partInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    scene.add(partInst);

    const particles: Particle[] = [];
    for (let i = 0; i < MAX_PARTICLES; i++) {
      particles.push({
        active: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 0,
        maxLife: 0.4,
        color: new THREE.Color(0xffffff),
        size: 1,
      });
      dummy.position.set(0, -100, 0);
      dummy.scale.set(0, 0, 0);
      dummy.updateMatrix();
      partInst.setMatrixAt(i, dummy.matrix);
      partInst.setColorAt(i, colorTmp.setHex(0xffffff));
    }
    partInst.instanceMatrix.needsUpdate = true;
    if (partInst.instanceColor) partInst.instanceColor.needsUpdate = true;

    const spawnBurst = (origin: THREE.Vector3, hex: number, count: number, power = 4.2) => {
      let spawned = 0;
      for (const p of particles) {
        if (p.active) continue;
        p.active = true;
        p.pos.copy(origin);
        const angle = Math.random() * Math.PI * 2;
        const speed = (0.4 + Math.random() * 0.8) * power;
        p.vel.set(Math.cos(angle) * speed, 1.8 + Math.random() * 3.4, Math.sin(angle) * speed);
        p.life = 0;
        p.maxLife = 0.28 + Math.random() * 0.34;
        p.color.setHex(hex);
        p.size = 0.7 + Math.random() * 0.9;
        spawned += 1;
        if (spawned >= count) break;
      }
    };

    const towers = new Map<number, TowerInstance>();
    const towersByCell = new Map<string, TowerInstance>();
    const enemies: EnemyInstance[] = [];
    const projectiles: Projectile[] = [];
    const beams: BeamEffect[] = [];
    const rings: RingEffect[] = [];

    const spawnBeam = (from: THREE.Vector3, to: THREE.Vector3, hex: number, duration = 0.14) => {
      const geo = new THREE.BufferGeometry().setFromPoints([from, to]);
      const mat = new THREE.LineBasicMaterial({ color: hex, transparent: true, opacity: 0.9 });
      const line = new THREE.Line(geo, mat);
      scene.add(line);
      beams.push({ line, life: 0, maxLife: duration });
    };

    const spawnRing = (pos: THREE.Vector3, hex: number, maxScale: number, duration = 0.36) => {
      const mat = new THREE.MeshBasicMaterial({
        color: hex,
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(ringGeo, mat);
      mesh.rotation.x = -Math.PI / 2;
      mesh.position.set(pos.x, 0.08, pos.z);
      scene.add(mesh);
      rings.push({ mesh, life: 0, maxLife: duration, maxScale });
    };

    const clearDynamicEntities = () => {
      for (const t of towers.values()) {
        scene.remove(t.root);
        disposeEntityTree(t.root);
      }
      towers.clear();
      towersByCell.clear();

      for (const e of enemies) {
        scene.remove(e.root);
        disposeEntityTree(e.root);
      }
      enemies.length = 0;

      for (const p of projectiles) {
        scene.remove(p.mesh);
      }
      projectiles.length = 0;

      for (const b of beams) {
        scene.remove(b.line);
        b.line.geometry.dispose();
        (b.line.material as THREE.Material).dispose();
      }
      beams.length = 0;

      for (const r of rings) {
        scene.remove(r.mesh);
        (r.mesh.material as THREE.Material).dispose();
      }
      rings.length = 0;

      for (const part of particles) {
        part.active = false;
      }
    };

    const syncHud = (noteOverride?: string) => {
      const s = simRef.current;
      const sel = s.selectedTowerId !== null ? towers.get(s.selectedTowerId) ?? null : null;
      let selectedTower: HudSnapshot['selectedTower'] = null;
      if (sel) {
        const stats = getTowerStats(sel.kind, sel.level);
        selectedTower = {
          id: sel.id,
          kind: sel.kind,
          level: sel.level,
          upgradeCost: getUpgradeCost(sel.kind, sel.level),
          sellValue: Math.round(sel.investedGold * 0.7),
          damage: stats.damage,
          range: Number(stats.range.toFixed(1)),
        };
      }
      let statusNote = noteOverride ?? '';
      if (!statusNote) {
        if (s.phase === 'idle') statusNote = 'Press Start Run or click plateau to deploy turrets';
        else if (s.phase === 'lost') statusNote = 'Keep breached — press R to restart';
        else if (s.phase === 'cashed') statusNote = 'Run cashed out — score recorded';
        else if (s.waveActive) statusNote = `Wave ${s.wave} active (${enemies.length + s.spawnQueue.length} remaining)`;
        else statusNote = `Wave ${s.wave} cleared — press Space to send Wave ${s.wave + 1} early (+gold)`;
      }
      setHud({
        phase: s.phase,
        gold: Math.round(s.gold),
        lives: s.lives,
        wave: s.wave,
        score: Math.min(100000, Math.round(s.score)),
        towersBuilt: Math.min(100, s.towersBuilt),
        bossesDefeated: Math.min(25, s.bossesDefeated),
        speedMult: s.speedMult,
        selectedBuildKind: s.selectedBuildKind,
        selectedTower,
        enemiesRemaining: enemies.length + s.spawnQueue.length,
        statusNote,
      });
    };
    syncHudRef.current = syncHud;

    const finishRun = (phase: 'lost' | 'cashed') => {
      const s = simRef.current;
      if (s.completedEmitted) return;
      s.completedEmitted = true;
      s.phase = phase;
      const clampedScore = Math.min(100000, Math.max(0, Math.round(s.score)));
      onScoreChangeRef.current?.(clampedScore);
      onRunCompleteRef.current(clampedScore, {
        waveReached: Math.max(1, Math.min(100, s.wave || 1)),
        towersBuilt: Math.max(0, Math.min(100, s.towersBuilt)),
        bossesDefeated: Math.max(0, Math.min(25, s.bossesDefeated)),
        livesLeft: Math.max(0, Math.min(20, s.lives)),
      });
      syncHud();
    };

    const spawnEnemy = (kind: EnemyKind, wave: number) => {
      const hpScale = 1 + (wave - 1) * 0.28;
      const baseHp = kind === 'boss' ? 420 : kind === 'brute' ? 115 : kind === 'runner' ? 38 : 54;
      const speedUnits = kind === 'boss' ? 1.55 : kind === 'brute' ? 1.95 : kind === 'runner' ? 3.55 : 2.55;
      const reward = kind === 'boss' ? 110 : kind === 'brute' ? 22 : kind === 'runner' ? 12 : 14;

      const { root, hpFill } = createEnemyMesh(kind, sharedHpBgGeo, sharedHpFillGeo, sharedHpBgMat);
      const startPt = pathCurve.getPointAt(0);
      root.position.copy(startPt);
      scene.add(root);

      const s = simRef.current;
      enemies.push({
        id: s.nextEntityId++,
        kind,
        t: 0,
        speed: speedUnits / pathLength,
        hp: Math.round(baseHp * hpScale),
        maxHp: Math.round(baseHp * hpScale),
        reward,
        slowTimer: 0,
        slowFactor: 1,
        bobOffset: Math.random() * Math.PI * 2,
        root,
        hpFill,
      });
    };

    const sendNextWave = () => {
      const s = simRef.current;
      if (s.phase !== 'playing') return;
      if (s.waveActive) {
        syncHud('Wave already in progress');
        return;
      }
      if (s.wave >= 1) {
        const earlyBonus = Math.min(40, Math.round(s.autoWaveTimer * 4));
        if (earlyBonus > 0) s.gold += earlyBonus;
      }
      s.wave = Math.min(100, s.wave + 1);
      s.waveActive = true;
      s.spawnQueue = buildWaveQueue(s.wave);
      s.spawnTimer = 0.2;
      playSfx('boost', mutedRef.current);
      syncHud(`Wave ${s.wave} incoming${s.wave % 5 === 0 ? ' — BOSS ALERT' : ''}`);
    };

    const damageEnemy = (enemy: EnemyInstance, amount: number, burstHex = 0xd9a05b) => {
      enemy.hp -= amount;
      if (enemy.hp <= 0) {
        const s = simRef.current;
        s.gold += enemy.reward;
        s.score = Math.min(100000, s.score + (enemy.kind === 'boss' ? 450 : enemy.reward * 4));
        if (enemy.kind === 'boss') {
          s.bossesDefeated = Math.min(25, s.bossesDefeated + 1);
          playSfx('score', mutedRef.current);
          spawnBurst(enemy.root.position.clone().add(new THREE.Vector3(0, 1.0, 0)), 0xd9843b, 24, 6.2);
        } else {
          spawnBurst(enemy.root.position.clone().add(new THREE.Vector3(0, 0.5, 0)), burstHex, 8, 3.8);
        }
        scene.remove(enemy.root);
        disposeEntityTree(enemy.root);
      }
    };

    const resetWorld = () => {
      clearDynamicEntities();
      const s = simRef.current;
      s.phase = 'playing';
      s.gold = 220;
      s.lives = 20;
      s.wave = 0;
      s.score = 0;
      s.towersBuilt = 0;
      s.bossesDefeated = 0;
      s.speedMult = 1;
      s.selectedBuildKind = 'sentry';
      s.selectedTowerId = null;
      s.waveActive = false;
      s.spawnQueue = [];
      s.spawnTimer = 0;
      s.autoWaveTimer = 0;
      s.completedEmitted = false;
      s.lastScoreEmitted = -1;
      onScoreChangeRef.current?.(0);
      playSfx('click', mutedRef.current);
      // Kick off Wave 1 with short build grace
      s.autoWaveTimer = 2.0;
      syncHud('Deploy turrets on the sage plateau — Wave 1 in 2s or press Space');
    };

    const upgradeSelected = () => {
      const s = simRef.current;
      if (s.phase !== 'playing' || s.selectedTowerId === null) return;
      const t = towers.get(s.selectedTowerId);
      if (!t || t.level >= 3) return;
      const cost = getUpgradeCost(t.kind, t.level);
      if (cost === null || s.gold < cost) {
        playSfx('alarm', mutedRef.current);
        syncHud(`Need ${cost ?? 0}g to upgrade ${TOWER_SPECS[t.kind].label}`);
        return;
      }
      s.gold -= cost;
      t.investedGold += cost;
      t.level = (t.level + 1) as 2 | 3;
      // Visually upgrade turret scale & golden tier accents
      t.head.scale.setScalar(t.level === 2 ? 1.1 : 1.2);
      if (t.tierRings[0]) t.tierRings[0].visible = t.level >= 2;
      if (t.tierRings[1]) t.tierRings[1].visible = t.level >= 3;
      spawnBurst(t.root.position.clone().add(new THREE.Vector3(0, 0.9, 0)), 0xc29e4c, 10, 3.2);
      playSfx('pickup', mutedRef.current);
      syncHud(`Upgraded ${TOWER_SPECS[t.kind].label} to Lv${t.level}`);
    };

    const sellSelected = () => {
      const s = simRef.current;
      if (s.phase !== 'playing' || s.selectedTowerId === null) return;
      const t = towers.get(s.selectedTowerId);
      if (!t) return;
      const refund = Math.round(t.investedGold * 0.7);
      s.gold += refund;
      scene.remove(t.root);
      disposeEntityTree(t.root);
      towers.delete(t.id);
      towersByCell.delete(cellKey(t.col, t.row));
      s.selectedTowerId = null;
      playSfx('click', mutedRef.current);
      syncHud(`Sold ${TOWER_SPECS[t.kind].label} for +${refund}g`);
    };

    // Free-orbit camera state
    const orbit = {
      targetX: 0,
      targetZ: 0.4,
      yaw: 0.36,
      pitch: 0.78,
      distance: 23.5,
    };

    actionsRef.current = {
      resetWorld,
      sendNextWave,
      upgradeSelected,
      sellSelected,
      orbitBy: (dyaw, dpitch) => {
        orbit.yaw += dyaw;
        orbit.pitch = Math.max(0.45, Math.min(1.32, orbit.pitch + dpitch));
      },
      zoomBy: (delta) => {
        orbit.distance = Math.max(11, Math.min(34, orbit.distance + delta));
      },
      cashOut: () => {
        if (simRef.current.phase === 'playing' && simRef.current.wave >= 1) {
          finishRun('cashed');
        }
      },
    };

    // Raycaster & pointer interaction
    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2();
    const keysDown = new Set<string>();
    let draggingOrbit = false;
    let pointerDownPos = { x: 0, y: 0 };

    const pickCell = (clientX: number, clientY: number) => {
      const rect = host.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointerNdc, camera);
      const hit = raycaster.intersectObject(pickPlane, false)[0];
      if (!hit) return null;
      return worldToCell(hit.point.x, hit.point.z);
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownPos = { x: e.clientX, y: e.clientY };
      if (e.button === 2 || e.button === 1) {
        draggingOrbit = true;
      }
    };
    const onPointerMove = (e: PointerEvent) => {
      if (draggingOrbit) {
        orbit.yaw -= e.movementX * 0.007;
        orbit.pitch = Math.max(0.45, Math.min(1.32, orbit.pitch + e.movementY * 0.006));
        return;
      }
      simRef.current.hoveredCell = pickCell(e.clientX, e.clientY);
    };
    const onPointerUp = (e: PointerEvent) => {
      if (e.button === 2 || e.button === 1) {
        draggingOrbit = false;
        return;
      }
      if (Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y) > 8) return;

      const s = simRef.current;
      if (s.phase !== 'playing') return;
      const cell = pickCell(e.clientX, e.clientY);
      if (!cell) {
        s.selectedTowerId = null;
        syncHud();
        return;
      }
      const key = cellKey(cell.col, cell.row);
      const existing = towersByCell.get(key);
      if (existing) {
        s.selectedTowerId = existing.id;
        playSfx('click', mutedRef.current);
        syncHud(`Selected ${TOWER_SPECS[existing.kind].label} Lv${existing.level}`);
        return;
      }
      if (PATH_SET.has(key)) {
        s.selectedTowerId = null;
        syncHud('Cannot build inside the canyon path');
        return;
      }
      const spec = TOWER_SPECS[s.selectedBuildKind];
      if (s.gold < spec.cost) {
        playSfx('alarm', mutedRef.current);
        syncHud(`Need ${spec.cost}g for ${spec.label}`);
        return;
      }
      s.gold -= spec.cost;
      s.towersBuilt = Math.min(100, s.towersBuilt + 1);
      const meshParts = createTowerMesh(spec.kind);
      const wp = cellToWorld(cell.col, cell.row);
      meshParts.root.position.set(wp.x, 0, wp.z);
      scene.add(meshParts.root);
      const instance: TowerInstance = {
        id: s.nextEntityId++,
        col: cell.col,
        row: cell.row,
        kind: spec.kind,
        level: 1,
        investedGold: spec.cost,
        cooldown: 0.1,
        recoil: 0,
        ...meshParts,
      };
      towers.set(instance.id, instance);
      towersByCell.set(key, instance);
      s.selectedTowerId = instance.id;
      spawnBurst(wp.clone().add(new THREE.Vector3(0, 0.3, 0)), spec.accentColor, 8, 2.8);
      playSfx('turret', mutedRef.current);
      syncHud(`Built ${spec.label} (${s.gold}g left)`);
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      orbit.distance = Math.max(11, Math.min(34, orbit.distance + e.deltaY * 0.015));
    };
    const onContextMenu = (e: MouseEvent) => e.preventDefault();
    const onKeyTrackDown = (e: KeyboardEvent) => keysDown.add(e.code);
    const onKeyTrackUp = (e: KeyboardEvent) => keysDown.delete(e.code);

    host.addEventListener('pointerdown', onPointerDown);
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    host.addEventListener('wheel', onWheel, { passive: false });
    host.addEventListener('contextmenu', onContextMenu);
    window.addEventListener('keydown', onKeyTrackDown);
    window.addEventListener('keyup', onKeyTrackUp);

    let rafId = 0;
    let lastMs = performance.now();
    let totalTime = 0;

    const tick = (nowMs: number) => {
      rafId = requestAnimationFrame(tick);
      const rawDt = Math.min((nowMs - lastMs) / 1000, 0.05);
      lastMs = nowMs;
      totalTime += rawDt;

      // WASD / Arrow camera panning (always responsive)
      const panSpeed = 12 * rawDt;
      const forwardX = -Math.sin(orbit.yaw);
      const forwardZ = -Math.cos(orbit.yaw);
      const rightX = Math.cos(orbit.yaw);
      const rightZ = -Math.sin(orbit.yaw);
      if (keysDown.has('KeyW') || keysDown.has('ArrowUp')) {
        orbit.targetX += forwardX * panSpeed;
        orbit.targetZ += forwardZ * panSpeed;
      }
      if (keysDown.has('KeyS') || keysDown.has('ArrowDown')) {
        orbit.targetX -= forwardX * panSpeed;
        orbit.targetZ -= forwardZ * panSpeed;
      }
      if (keysDown.has('KeyA') || keysDown.has('ArrowLeft')) {
        orbit.targetX -= rightX * panSpeed;
        orbit.targetZ -= rightZ * panSpeed;
      }
      if (keysDown.has('KeyD') || keysDown.has('ArrowRight')) {
        orbit.targetX += rightX * panSpeed;
        orbit.targetZ += rightZ * panSpeed;
      }
      orbit.targetX = Math.max(-11, Math.min(11, orbit.targetX));
      orbit.targetZ = Math.max(-8, Math.min(8, orbit.targetZ));

      const s = simRef.current;
      if (s.phase === 'idle') {
        orbit.yaw = 0.35 + Math.sin(totalTime * 0.14) * 0.25;
      }

      const cosPitch = Math.cos(orbit.pitch);
      camera.position.set(
        orbit.targetX + Math.sin(orbit.yaw) * cosPitch * orbit.distance,
        Math.sin(orbit.pitch) * orbit.distance,
        orbit.targetZ + Math.cos(orbit.yaw) * cosPitch * orbit.distance,
      );
      camera.lookAt(orbit.targetX, 0, orbit.targetZ);

      keepBanner.rotation.y = Math.sin(totalTime * 2.8) * 0.16;

      const simDt = s.phase === 'playing' ? rawDt * s.speedMult : 0;

      if (simDt > 0) {
        // Wave spawning
        if (s.waveActive) {
          if (s.spawnQueue.length > 0) {
            s.spawnTimer -= simDt;
            if (s.spawnTimer <= 0) {
              const nextKind = s.spawnQueue.shift()!;
              spawnEnemy(nextKind, s.wave);
              s.spawnTimer = nextKind === 'boss' ? 1.5 : 0.72;
            }
          } else if (enemies.length === 0) {
            s.waveActive = false;
            const bonus = 40 + s.wave * 10;
            s.gold += bonus;
            s.score = Math.min(100000, s.score + s.wave * 80);
            s.autoWaveTimer = 8.0;
            playSfx('score', mutedRef.current);
            syncHud(`Wave ${s.wave} cleared! +${bonus}g bonus`);
          }
        } else {
          s.autoWaveTimer -= rawDt;
          if (s.autoWaveTimer <= 0) {
            sendNextWave();
          }
        }

        // Move enemies along 3D canyon spline
        for (let i = enemies.length - 1; i >= 0; i--) {
          const e = enemies[i]!;
          if (e.hp <= 0) {
            enemies.splice(i, 1);
            continue;
          }
          if (e.slowTimer > 0) {
            e.slowTimer -= simDt;
            if (e.slowTimer <= 0) e.slowFactor = 1;
          }
          e.t += e.speed * e.slowFactor * simDt;
          if (e.t >= 1) {
            const dmg = e.kind === 'boss' ? 5 : e.kind === 'brute' ? 2 : 1;
            s.lives = Math.max(0, s.lives - dmg);
            scene.remove(e.root);
            disposeEntityTree(e.root);
            enemies.splice(i, 1);
            playSfx('alarm', mutedRef.current);
            spawnBurst(keepGroup.position.clone().add(new THREE.Vector3(0, 1.4, 0)), 0xbd3a2e, 14, 4.4);
            if (s.lives <= 0) {
              finishRun('lost');
              break;
            }
            continue;
          }
          const pt = pathCurve.getPointAt(e.t);
          const tan = pathCurve.getTangentAt(e.t);
          const bob = Math.abs(Math.sin(totalTime * (e.kind === 'runner' ? 11 : 6) + e.bobOffset)) * 0.14;
          e.root.position.set(pt.x, pt.y + bob, pt.z);
          e.root.rotation.y = Math.atan2(tan.x, tan.z);

          const ratio = Math.max(0.01, e.hp / e.maxHp);
          e.hpFill.scale.x = ratio;
          const children = e.root.children;
          for (let c = 0; c < children.length; c++) {
            const child = children[c] as THREE.Mesh;
            if (child === e.hpFill || child.geometry === sharedHpBgGeo) {
              child.lookAt(camera.position);
            }
          }
        }

        // Turret targeting & firing
        for (const t of towers.values()) {
          const stats = getTowerStats(t.kind, t.level);
          t.cooldown = Math.max(0, t.cooldown - simDt);
          t.recoil = Math.max(0, t.recoil - simDt * 5);

          let best: EnemyInstance | null = null;
          let bestProgress = -1;
          for (const e of enemies) {
            if (e.hp <= 0) continue;
            const d = Math.hypot(e.root.position.x - t.root.position.x, e.root.position.z - t.root.position.z);
            if (d <= stats.range && e.t > bestProgress) {
              best = e;
              bestProgress = e.t;
            }
          }

          if (t.kind === 'frost') {
            t.barrel.rotation.y += simDt * (best ? 3.2 : 1.0);
          } else if (best) {
            const desired = Math.atan2(best.root.position.x - t.root.position.x, best.root.position.z - t.root.position.z);
            t.head.rotation.y = desired;
            t.barrel.position.z = -t.recoil * 0.22;
          }

          if (best && t.cooldown <= 0) {
            t.cooldown = 1 / stats.fireRate;
            t.recoil = 1;
            const muzzle = t.root.position.clone().add(new THREE.Vector3(0, 1.0, 0));
            const targetPos = best.root.position.clone().add(new THREE.Vector3(0, 0.5, 0));

            if (t.kind === 'sentry') {
              damageEnemy(best, stats.damage, 0xd4b474);
              spawnBeam(muzzle, targetPos, 0xe8c474, 0.08);
              playSfx('turret', mutedRef.current);
            } else if (t.kind === 'rail') {
              damageEnemy(best, stats.damage, 0xe8d089);
              spawnBeam(muzzle, targetPos, 0xf2df9e, 0.2);
              spawnBurst(targetPos, 0xf2df9e, 7, 4.6);
              playSfx('shot', mutedRef.current);
            } else if (t.kind === 'frost') {
              spawnRing(t.root.position, 0x74b8ce, stats.range, 0.34);
              for (const e of enemies) {
                if (e.hp <= 0) continue;
                const d = Math.hypot(e.root.position.x - t.root.position.x, e.root.position.z - t.root.position.z);
                if (d <= stats.range) {
                  e.slowFactor = stats.slowFactor;
                  e.slowTimer = 2.0;
                  damageEnemy(e, stats.damage, 0x7cc4da);
                }
              }
              playSfx('bounce', mutedRef.current);
            } else if (t.kind === 'mortar') {
              const shell = new THREE.Mesh(shellGeo, shellMat);
              shell.position.copy(muzzle);
              scene.add(shell);
              projectiles.push({
                kind: 'mortar',
                from: muzzle,
                to: best.root.position.clone(),
                progress: 0,
                duration: 0.55,
                damage: stats.damage,
                splashRadius: stats.splashRadius,
                mesh: shell,
              });
              playSfx('shot', mutedRef.current);
            }
          }
        }

        // Update arcing mortar shells
        for (let i = projectiles.length - 1; i >= 0; i--) {
          const p = projectiles[i]!;
          p.progress += simDt / p.duration;
          if (p.progress >= 1) {
            spawnBurst(p.to.clone().add(new THREE.Vector3(0, 0.2, 0)), 0xd9843b, 16, 5.2);
            spawnRing(p.to, 0xc97b38, p.splashRadius, 0.28);
            for (const e of enemies) {
              if (e.hp <= 0) continue;
              const d = Math.hypot(e.root.position.x - p.to.x, e.root.position.z - p.to.z);
              if (d <= p.splashRadius) {
                damageEnemy(e, p.damage, 0xd9843b);
              }
            }
            scene.remove(p.mesh);
            projectiles.splice(i, 1);
            continue;
          }
          p.mesh.position.lerpVectors(p.from, p.to, p.progress);
          p.mesh.position.y += Math.sin(p.progress * Math.PI) * 3.8;
        }

        const roundedScore = Math.min(100000, Math.round(s.score));
        if (roundedScore !== s.lastScoreEmitted && nowMs - s.lastHudSync >= 140) {
          s.lastScoreEmitted = roundedScore;
          onScoreChangeRef.current?.(roundedScore);
        }
      }

      // Update beams & expanding frost/mortar rings
      for (let i = beams.length - 1; i >= 0; i--) {
        const b = beams[i]!;
        b.life += rawDt;
        if (b.life >= b.maxLife) {
          scene.remove(b.line);
          b.line.geometry.dispose();
          (b.line.material as THREE.Material).dispose();
          beams.splice(i, 1);
        } else {
          (b.line.material as THREE.LineBasicMaterial).opacity = 1 - b.life / b.maxLife;
        }
      }
      for (let i = rings.length - 1; i >= 0; i--) {
        const r = rings[i]!;
        r.life += rawDt;
        if (r.life >= r.maxLife) {
          scene.remove(r.mesh);
          (r.mesh.material as THREE.Material).dispose();
          rings.splice(i, 1);
        } else {
          const p = r.life / r.maxLife;
          const sc = 0.4 + p * r.maxScale;
          r.mesh.scale.set(sc, sc, 1);
          (r.mesh.material as THREE.MeshBasicMaterial).opacity = 0.65 * (1 - p);
        }
      }

      // Update pooled particles
      let dirtyParticles = false;
      for (let i = 0; i < MAX_PARTICLES; i++) {
        const p = particles[i]!;
        if (!p.active) continue;
        dirtyParticles = true;
        p.life += rawDt;
        if (p.life >= p.maxLife) {
          p.active = false;
          dummy.position.set(0, -100, 0);
          dummy.scale.set(0, 0, 0);
          dummy.updateMatrix();
          partInst.setMatrixAt(i, dummy.matrix);
          continue;
        }
        p.vel.y -= 10.5 * rawDt;
        p.pos.addScaledVector(p.vel, rawDt);
        const sFactor = p.size * (1 - p.life / p.maxLife);
        dummy.position.copy(p.pos);
        dummy.rotation.set(p.life * 6, p.life * 4, 0);
        dummy.scale.setScalar(sFactor);
        dummy.updateMatrix();
        partInst.setMatrixAt(i, dummy.matrix);
        partInst.setColorAt(i, p.color);
      }
      if (dirtyParticles) {
        partInst.instanceMatrix.needsUpdate = true;
        if (partInst.instanceColor) partInst.instanceColor.needsUpdate = true;
      }

      // Update hover cursor & 3D range ring
      const selTower = s.selectedTowerId !== null ? towers.get(s.selectedTowerId) ?? null : null;
      if (s.phase === 'playing' && selTower) {
        const wp = cellToWorld(selTower.col, selTower.row);
        hoverMesh.visible = true;
        hoverMesh.position.set(wp.x, 0.05, wp.z);
        hoverMat.color.setHex(0xd4b262);
        const stats = getTowerStats(selTower.kind, selTower.level);
        rangeMesh.visible = true;
        rangeMesh.position.set(wp.x, 0.06, wp.z);
        rangeMesh.scale.set(stats.range, stats.range, 1);
      } else if (s.phase === 'playing' && s.hoveredCell) {
        const wp = cellToWorld(s.hoveredCell.col, s.hoveredCell.row);
        const key = cellKey(s.hoveredCell.col, s.hoveredCell.row);
        const isPath = PATH_SET.has(key);
        const hasTower = towersByCell.has(key);
        const affordable = s.gold >= TOWER_SPECS[s.selectedBuildKind].cost;
        hoverMesh.visible = true;
        hoverMesh.position.set(wp.x, 0.05, wp.z);
        hoverMat.color.setHex(hasTower ? 0xd4b262 : isPath || !affordable ? 0xc25448 : 0x82c48c);
        if (!isPath && !hasTower) {
          const r = TOWER_SPECS[s.selectedBuildKind].range;
          rangeMesh.visible = true;
          rangeMesh.position.set(wp.x, 0.06, wp.z);
          rangeMesh.scale.set(r, r, 1);
        } else {
          rangeMesh.visible = false;
        }
      } else {
        hoverMesh.visible = false;
        rangeMesh.visible = false;
      }

      engine.renderer.render(scene, camera);

      const fps = engine.recordFrame(nowMs);
      if (fps !== s.lastFpsEmitted) {
        s.lastFpsEmitted = fps;
        onFpsChangeRef.current?.(fps);
      }
      if (nowMs - s.lastHudSync >= 180) {
        s.lastHudSync = nowMs;
        syncHud();
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      actionsRef.current = null;
      host.removeEventListener('pointerdown', onPointerDown);
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      host.removeEventListener('wheel', onWheel);
      host.removeEventListener('contextmenu', onContextMenu);
      window.removeEventListener('keydown', onKeyTrackDown);
      window.removeEventListener('keyup', onKeyTrackUp);
      clearDynamicEntities();
      engineRef.current = null;
      engine.dispose(
        scene,
        [],
        [sandstonePbr.map, sandstonePbr.roughnessMap, sandstonePbr.bumpMap],
      );
      sharedHpBgGeo.dispose();
      sharedHpFillGeo.dispose();
      sharedHpBgMat.dispose();
      shellGeo.dispose();
      shellMat.dispose();
      ringGeo.dispose();
    };
  }, []);

  return (
    <div className="game-root">
      <div className="game-toolbar">
        <div className="game-hud-row">
          <span className="game-badge">Wave {hud.wave}</span>
          <span className="game-chip">Gold {hud.gold}g</span>
          <span className={hud.lives <= 6 ? 'game-chip game-chip-active' : 'game-chip'}>Lives {hud.lives}</span>
          <span className="game-chip">Score {hud.score}</span>
          <span className="game-chip">Bosses {hud.bossesDefeated}</span>
        </div>
        <div className="game-hud-row">
          {TOWER_ORDER.map((kind) => {
            const spec = TOWER_SPECS[kind];
            const active = hud.selectedBuildKind === kind && !hud.selectedTower;
            return (
              <button
                key={kind}
                type="button"
                className={active ? 'game-chip game-chip-active' : 'game-chip'}
                onClick={() => selectBuildKind(kind)}
              >
                [{spec.keyLabel}] {spec.label} {spec.cost}g
              </button>
            );
          })}
          <button type="button" className="arcade-btn arcade-btn-primary" onClick={sendNextWave} disabled={hud.phase !== 'playing'}>
            Send Wave [Space]
          </button>
          <button type="button" className="arcade-btn" onClick={toggleSpeed}>
            {hud.speedMult}x [F]
          </button>
          {hud.phase === 'playing' && hud.wave >= 1 && (
            <button type="button" className="arcade-btn arcade-btn-danger" onClick={cashOutRun}>
              Cash Out Run
            </button>
          )}
          <button type="button" className="arcade-btn" onClick={startGame}>
            Restart [R]
          </button>
        </div>
      </div>

      <div className="game-canvas-wrap">
        <div className="webgl-host" ref={hostRef} />

        {hud.phase === 'idle' && (
          <div className="game-overlay">
            <h2>Asmon TD — Canyon Bastion 3D</h2>
            <p>
              Defend the Keep along a carved voxel sandstone canyon. Right-drag or use orbit buttons to rotate,
              scroll to zoom, WASD to pan. Build Sentry (1), Mortar (2), Frost (3), and Rail (4) turrets; bosses
              march every 5th wave.
            </p>
            <button type="button" className="arcade-btn arcade-btn-primary" onClick={startGame}>
              Start Canyon Defense
            </button>
          </div>
        )}

        {(hud.phase === 'lost' || hud.phase === 'cashed') && (
          <div className="game-overlay">
            <h2>{hud.phase === 'cashed' ? 'Run Cashed Out' : 'Keep Breached'}</h2>
            <p>
              Wave reached: {Math.max(1, hud.wave)} · Towers built: {hud.towersBuilt} · Bosses defeated:{' '}
              {hud.bossesDefeated} · Lives left: {hud.lives} · Score: {hud.score}
            </p>
            <button type="button" className="arcade-btn arcade-btn-primary" onClick={startGame}>
              Play Again [R]
            </button>
          </div>
        )}
      </div>

      <div className="game-toolbar">
        <div className="game-hud-row">
          {hud.selectedTower ? (
            <>
              <span className="game-chip game-chip-active">
                {TOWER_SPECS[hud.selectedTower.kind].label} Lv{hud.selectedTower.level} · DMG {hud.selectedTower.damage}{' '}
                · RNG {hud.selectedTower.range}
              </span>
              <button
                type="button"
                className="arcade-btn arcade-btn-primary"
                onClick={upgradeSelected}
                disabled={hud.selectedTower.upgradeCost === null || hud.gold < (hud.selectedTower.upgradeCost ?? 0)}
              >
                {hud.selectedTower.upgradeCost !== null ? `Upgrade ${hud.selectedTower.upgradeCost}g [U]` : 'Max Level'}
              </button>
              <button type="button" className="arcade-btn arcade-btn-danger" onClick={sellSelected}>
                Sell +{hud.selectedTower.sellValue}g [X]
              </button>
            </>
          ) : (
            <span className="game-chip">{hud.statusNote}</span>
          )}
        </div>

        <div className="touch-controls">
          <div className="touch-dpad">
            <button type="button" className="touch-btn" onClick={() => actionsRef.current?.orbitBy(-0.28, 0)}>
              Orbit L
            </button>
            <button type="button" className="touch-btn" onClick={() => actionsRef.current?.orbitBy(0.28, 0)}>
              Orbit R
            </button>
            <button type="button" className="touch-btn" onClick={() => actionsRef.current?.zoomBy(-3)}>
              Zoom +
            </button>
            <button type="button" className="touch-btn" onClick={() => actionsRef.current?.zoomBy(3)}>
              Zoom -
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
