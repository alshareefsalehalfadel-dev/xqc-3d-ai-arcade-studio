import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { createManagedEngine } from '../engine/Engine3D.ts';
import { createSandstoneTexture, createWoodPlankTexture } from '../engine/textures.ts';
import { playSfx } from '../engine/sfx.ts';
import type { GameComponentProps } from './registry.ts';
import type { WesternRobRunMetadata } from '../../shared/types.ts';

type LoadoutId = WesternRobRunMetadata['loadout'];

interface LoadoutSpec {
  id: LoadoutId;
  label: string;
  damage: number;
  pellets: number;
  spread: number;
  cooldown: number;
  range: number;
  kick: number;
}

const LOADOUTS: Record<LoadoutId, LoadoutSpec> = {
  revolver: {
    id: 'revolver',
    label: 'Revolver',
    damage: 68,
    pellets: 1,
    spread: 0.008,
    cooldown: 0.32,
    range: 48,
    kick: 0.14,
  },
  shotgun: {
    id: 'shotgun',
    label: 'Shotgun',
    damage: 28,
    pellets: 5,
    spread: 0.065,
    cooldown: 0.62,
    range: 22,
    kick: 0.24,
  },
  repeater: {
    id: 'repeater',
    label: 'Repeater',
    damage: 98,
    pellets: 1,
    spread: 0.002,
    cooldown: 0.48,
    range: 68,
    kick: 0.18,
  },
};

const ROUND_TIME_SEC = 90;
const TOTAL_BAGS = 6;
const PLAYER_RADIUS = 0.52;
const PLAYER_EYE_Y = 1.68;
const WORLD_LIMIT = 24.5;

interface BoxObstacle {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

interface LootBagEntity {
  mesh: THREE.Group;
  x: number;
  z: number;
  collected: boolean;
}

type DeputyState = 'patrol' | 'alert' | 'chase' | 'down';

interface DeputyEntity {
  root: THREE.Group;
  coneMat: THREE.MeshBasicMaterial;
  hp: number;
  maxHp: number;
  state: DeputyState;
  x: number;
  z: number;
  yaw: number;
  waypoints: Array<[number, number]>;
  wpIndex: number;
  fireCooldown: number;
  alertTimer: number;
  hitFlash: number;
  tipAngle: number;
}

function makeSignTexture(text: string, bg: string, fg: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 128;
  const ctx = c.getContext('2d');
  if (ctx) {
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 512, 128);
    ctx.strokeStyle = fg;
    ctx.lineWidth = 8;
    ctx.strokeRect(8, 8, 496, 112);
    ctx.fillStyle = fg;
    ctx.font = 'bold 54px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, 256, 66);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildWeaponModel(loadout: LoadoutId): THREE.Group {
  const g = new THREE.Group();
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x3b4048,
    metalness: 0.72,
    roughness: 0.32,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xc29843,
    metalness: 0.75,
    roughness: 0.28,
  });
  const woodMat = new THREE.MeshStandardMaterial({
    color: 0x5d3920,
    roughness: 0.68,
  });

  if (loadout === 'revolver') {
    const grip = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.14, 0.08), woodMat);
    grip.position.set(0, -0.07, 0.1);
    grip.rotation.x = 0.28;
    const frame = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.07, 0.18), steelMat);
    frame.position.set(0, 0.01, 0.02);
    const cylinder = new THREE.Mesh(new THREE.CylinderGeometry(0.036, 0.036, 0.08, 12), brassMat);
    cylinder.rotation.x = Math.PI / 2;
    cylinder.position.set(0, 0.012, 0.01);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.28, 10), steelMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.028, -0.18);
    const sight = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.024, 0.02), brassMat);
    sight.position.set(0, 0.05, -0.29);
    g.add(grip, frame, cylinder, barrel, sight);
  } else if (loadout === 'shotgun') {
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.1, 0.34), woodMat);
    stock.position.set(0, -0.05, 0.18);
    stock.rotation.x = 0.12;
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.09, 0.16), steelMat);
    receiver.position.set(0, 0, -0.02);
    const forend = new THREE.Mesh(new THREE.BoxGeometry(0.078, 0.068, 0.22), woodMat);
    forend.position.set(0, -0.02, -0.24);
    for (const bx of [-0.022, 0.022]) {
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.022, 0.56, 10), steelMat);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.set(bx, 0.025, -0.34);
      g.add(barrel);
    }
    g.add(stock, receiver, forend);
  } else {
    const stock = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.095, 0.32), woodMat);
    stock.position.set(0, -0.045, 0.18);
    stock.rotation.x = 0.1;
    const receiver = new THREE.Mesh(new THREE.BoxGeometry(0.062, 0.085, 0.18), brassMat);
    receiver.position.set(0, 0.005, -0.02);
    const lever = new THREE.Mesh(new THREE.TorusGeometry(0.036, 0.008, 8, 12), brassMat);
    lever.rotation.y = Math.PI / 2;
    lever.position.set(0, -0.055, 0.02);
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.017, 0.68, 8), steelMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(0, 0.026, -0.44);
    const forend = new THREE.Mesh(new THREE.BoxGeometry(0.048, 0.045, 0.26), woodMat);
    forend.position.set(0, -0.004, -0.22);
    g.add(stock, receiver, lever, barrel, forend);
  }

  return g;
}

function buildDeputyMesh(): { root: THREE.Group; coneMat: THREE.MeshBasicMaterial } {
  const root = new THREE.Group();

  const coatMat = new THREE.MeshStandardMaterial({ color: 0x3b4958, roughness: 0.78 });
  const vestMat = new THREE.MeshStandardMaterial({ color: 0x5c3c24, roughness: 0.7 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xcf9b74, roughness: 0.72 });
  const hatMat = new THREE.MeshStandardMaterial({ color: 0x38281c, roughness: 0.85 });
  const badgeMat = new THREE.MeshStandardMaterial({
    color: 0xe3b84b,
    metalness: 0.78,
    roughness: 0.25,
  });

  // Boots/Legs
  const legs = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.74, 0.3), hatMat);
  legs.position.y = 0.37;
  legs.castShadow = true;
  root.add(legs);

  // Coat torso
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.72, 0.36), coatMat);
  torso.position.y = 1.08;
  torso.castShadow = true;
  root.add(torso);

  const vest = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.56, 0.38), vestMat);
  vest.position.y = 1.08;
  root.add(vest);

  // Brass star badge on chest (+Z forward)
  const badge = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.025, 6), badgeMat);
  badge.rotation.x = Math.PI / 2;
  badge.position.set(0.11, 1.2, 0.2);
  root.add(badge);

  // Head
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.34, 0.32), skinMat);
  head.position.y = 1.62;
  head.castShadow = true;
  root.add(head);

  // Hat brim + crown
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.38, 0.04, 14), hatMat);
  brim.position.y = 1.81;
  brim.castShadow = true;
  root.add(brim);

  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.2, 0.22, 12), hatMat);
  crown.position.y = 1.92;
  crown.castShadow = true;
  root.add(crown);

  // Simple arm holding revolver forward
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.44), coatMat);
  arm.position.set(0.34, 1.16, 0.22);
  root.add(arm);

  // Visible translucent ground sight-cone wedge projecting forward (+Z)
  const coneLength = 10.5;
  const coneHalfAngle = 0.42;
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(Math.sin(-coneHalfAngle) * coneLength, Math.cos(-coneHalfAngle) * coneLength);
  shape.absarc(0, 0, coneLength, Math.PI / 2 + coneHalfAngle, Math.PI / 2 - coneHalfAngle, true);
  shape.closePath();

  const coneGeo = new THREE.ShapeGeometry(shape, 10);
  coneGeo.rotateX(Math.PI / 2);
  const coneMat = new THREE.MeshBasicMaterial({
    color: 0xc99c4a,
    transparent: true,
    opacity: 0.2,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const cone = new THREE.Mesh(coneGeo, coneMat);
  cone.position.y = 0.07;
  root.add(cone);

  return { root, coneMat };
}

function buildLootBagMesh(): THREE.Group {
  const g = new THREE.Group();
  const sackMat = new THREE.MeshStandardMaterial({
    color: 0xd4a438,
    metalness: 0.42,
    roughness: 0.36,
    emissive: 0x453108,
    emissiveIntensity: 0.28,
  });
  const tieMat = new THREE.MeshStandardMaterial({ color: 0x4b2e16, roughness: 0.85 });

  const body = new THREE.Mesh(new THREE.SphereGeometry(0.32, 14, 12), sackMat);
  body.scale.set(1, 1.12, 0.88);
  body.position.y = 0.34;
  body.castShadow = true;
  g.add(body);

  const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.16, 0.12, 10), tieMat);
  neck.position.y = 0.68;
  g.add(neck);

  const flare = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.18, 10), sackMat);
  flare.rotation.x = Math.PI;
  flare.position.y = 0.8;
  g.add(flare);

  return g;
}

function lineIntersectsBox2D(
  x1: number,
  z1: number,
  x2: number,
  z2: number,
  b: BoxObstacle,
): boolean {
  let t0 = 0;
  let t1 = 1;
  const dx = x2 - x1;
  const dz = z2 - z1;
  const checks: Array<[number, number]> = [
    [-dx, x1 - b.minX],
    [dx, b.maxX - x1],
    [-dz, z1 - b.minZ],
    [dz, b.maxZ - z1],
  ];
  for (const [p, q] of checks) {
    if (Math.abs(p) < 1e-6) {
      if (q < 0) return false;
    } else {
      const r = q / p;
      if (p < 0) {
        if (r > t1) return false;
        if (r > t0) t0 = r;
      } else {
        if (r < t0) return false;
        if (r < t1) t1 = r;
      }
    }
  }
  return t0 <= t1;
}

export function WesternRobRun3D({
  quality,
  muted,
  onRunComplete,
  onScoreChange,
  onFpsChange,
}: GameComponentProps<WesternRobRunMetadata>) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const qualityRef = useRef(quality);
  const mutedRef = useRef(muted);
  const onCompleteRef = useRef(onRunComplete);
  const onScoreRef = useRef(onScoreChange);
  const onFpsRef = useRef(onFpsChange);
  const engineQualityRef = useRef<((q: typeof quality) => void) | null>(null);

  const [loadout, setLoadout] = useState<LoadoutId>('revolver');
  const [hp, setHp] = useState(100);
  const [timeLeft, setTimeLeft] = useState(ROUND_TIME_SEC);
  const [carrying, setCarrying] = useState(0);
  const [extracted, setExtracted] = useState(0);
  const [deputiesDown, setDeputiesDown] = useState(0);
  const [score, setScore] = useState(0);
  const [hitFlash, setHitFlash] = useState(false);
  const [hitMarker, setHitMarker] = useState(false);
  const [statusBanner, setStatusBanner] = useState<string>('Grab the gold bags and extract at the green wagon');
  const [ended, setEnded] = useState<'none' | 'victory' | 'timeout' | 'ko'>('none');
  const [restartToken, setRestartToken] = useState(0);

  const loadoutRef = useRef<LoadoutId>('revolver');
  const swapWeaponFnRef = useRef<((id: LoadoutId) => void) | null>(null);
  const shootFnRef = useRef<(() => void) | null>(null);
  const touchMoveRef = useRef({ fwd: 0, strafe: 0, turn: 0 });

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);
  useEffect(() => {
    onCompleteRef.current = onRunComplete;
  }, [onRunComplete]);
  useEffect(() => {
    onScoreRef.current = onScoreChange;
  }, [onScoreChange]);
  useEffect(() => {
    onFpsRef.current = onFpsChange;
  }, [onFpsChange]);
  useEffect(() => {
    qualityRef.current = quality;
    engineQualityRef.current?.(quality);
  }, [quality]);

  const handleLoadoutSelect = useCallback((id: LoadoutId) => {
    setLoadout(id);
    loadoutRef.current = id;
    swapWeaponFnRef.current?.(id);
    playSfx('click', mutedRef.current);
  }, []);

  const handleRestart = useCallback(() => {
    setHp(100);
    setTimeLeft(ROUND_TIME_SEC);
    setCarrying(0);
    setExtracted(0);
    setDeputiesDown(0);
    setScore(0);
    setHitFlash(false);
    setHitMarker(false);
    setStatusBanner('Grab the gold bags and extract at the green wagon');
    setEnded('none');
    setRestartToken((n) => n + 1);
  }, []);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const engine = createManagedEngine(container, qualityRef.current);
    engineQualityRef.current = (tier) => engine.setQuality(tier);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xd8b282);
    scene.fog = new THREE.Fog(0xd8b282, 22, 82);

    const camera = new THREE.PerspectiveCamera(68, engine.width / engine.height, 0.1, 140);
    scene.add(camera);

    // Warm frontier sunlight + cool desert sky bounce
    const hemi = new THREE.HemisphereLight(0xffe7c2, 0x805a39, 0.92);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff0cc, 1.75);
    sun.position.set(22, 30, 14);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 4;
    sun.shadow.camera.far = 85;
    const sd = 28;
    sun.shadow.camera.left = -sd;
    sun.shadow.camera.right = sd;
    sun.shadow.camera.top = sd;
    sun.shadow.camera.bottom = -sd;
    sun.shadow.bias = -0.0005;
    scene.add(sun);

    // Distant desert sun disc
    const sunDisc = new THREE.Mesh(
      new THREE.SphereGeometry(3.2, 16, 16),
      new THREE.MeshBasicMaterial({ color: 0xfff4d6 }),
    );
    sunDisc.position.set(42, 36, -54);
    scene.add(sunDisc);

    // Procedural PBR textures
    const sandstone = createSandstoneTexture(16, 16);
    const wood = createWoodPlankTexture(3, 8);

    const ground = new THREE.Mesh(
      new THREE.PlaneGeometry(140, 140),
      new THREE.MeshStandardMaterial({
        map: sandstone.map,
        roughnessMap: sandstone.roughnessMap,
        bumpMap: sandstone.bumpMap,
        bumpScale: 0.08,
        color: 0xdab281,
        roughness: 0.94,
      }),
    );
    ground.rotation.x = -Math.PI / 2;
    ground.receiveShadow = true;
    scene.add(ground);

    // Distant mesa silhouettes around horizon
    const mesaMat = new THREE.MeshStandardMaterial({ color: 0xae784b, roughness: 0.98 });
    for (let i = 0; i < 12; i += 1) {
      const a = (i / 12) * Math.PI * 2;
      const dist = 48 + (i % 3) * 7;
      const mesa = new THREE.Mesh(
        new THREE.CylinderGeometry(5 + (i % 4), 11 + (i % 3) * 2, 12 + (i % 3) * 5, 7),
        mesaMat,
      );
      mesa.position.set(Math.cos(a) * dist, 5.5, Math.sin(a) * dist);
      scene.add(mesa);
    }

    const obstacles: BoxObstacle[] = [];
    const wallMeshes: THREE.Mesh[] = [];

    const addBuildingBox = (
      x: number,
      y: number,
      z: number,
      w: number,
      h: number,
      d: number,
      mat: THREE.Material,
      collides = true,
    ) => {
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      mesh.position.set(x, y, z);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      scene.add(mesh);
      if (collides) {
        wallMeshes.push(mesh);
        obstacles.push({
          minX: x - w / 2,
          maxX: x + w / 2,
          minZ: z - d / 2,
          maxZ: z + d / 2,
        });
      }
      return mesh;
    };

    const woodMat = new THREE.MeshStandardMaterial({
      map: wood.map,
      roughnessMap: wood.roughnessMap,
      bumpMap: wood.bumpMap,
      bumpScale: 0.05,
      roughness: 0.88,
    });
    const bankWallMat = new THREE.MeshStandardMaterial({
      map: sandstone.map,
      color: 0xc9a374,
      roughness: 0.85,
    });
    const darkTimberMat = new THREE.MeshStandardMaterial({ color: 0x4b311d, roughness: 0.9 });
    const saloonWallMat = new THREE.MeshStandardMaterial({ color: 0x8d5b36, roughness: 0.86 });
    const awningMat = new THREE.MeshStandardMaterial({ color: 0x714729, roughness: 0.9 });
    const crateMat = new THREE.MeshStandardMaterial({ color: 0x7d5432, roughness: 0.84 });

    // Wooden boardwalks flanking Main Street
    const boardL = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.16, 30), woodMat);
    boardL.position.set(-8.6, 0.08, -1);
    boardL.receiveShadow = true;
    scene.add(boardL);

    const boardR = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.16, 30), woodMat);
    boardR.position.set(8.6, 0.08, -1);
    boardR.receiveShadow = true;
    scene.add(boardR);

    // Bank Vault building at north end (z = -18), open center doorway for interior vault!
    addBuildingBox(-4.6, 3.4, -18, 6.2, 6.8, 7.6, bankWallMat); // West wing
    addBuildingBox(4.6, 3.4, -18, 6.2, 6.8, 7.6, bankWallMat); // East wing
    addBuildingBox(0, 3.4, -21.2, 3.4, 6.8, 1.4, bankWallMat); // Back wall
    addBuildingBox(0, 5.4, -17.6, 4.2, 2.8, 6.8, bankWallMat, false); // Roof lintel
    addBuildingBox(0, 7.1, -14.2, 16.2, 1.4, 0.8, darkTimberMat, false); // Facade parapet

    // Bank sign
    const bankSignTex = makeSignTexture('FIRST BANK', '#3d2817', '#e0b85a');
    const bankSign = new THREE.Mesh(
      new THREE.PlaneGeometry(7.2, 1.5),
      new THREE.MeshBasicMaterial({ map: bankSignTex }),
    );
    bankSign.position.set(0, 6.9, -13.76);
    scene.add(bankSign);

    // Vault pillars flanking open entry
    for (const px of [-1.7, 1.7]) {
      const col = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 4.2, 12), bankWallMat);
      col.position.set(px, 2.1, -14.4);
      col.castShadow = true;
      scene.add(col);
    }

    // West & East Saloon facades
    addBuildingBox(-14.2, 3.2, -3, 8, 6.4, 14, saloonWallMat);
    addBuildingBox(-14.2, 6.9, -3, 8.2, 1.5, 14.2, darkTimberMat, false);
    addBuildingBox(-8.9, 3.2, -3, 2.8, 0.28, 14, awningMat, false);

    const saloonSignTex = makeSignTexture('SALOON', '#3d2318', '#e8cda0');
    const saloonSign = new THREE.Mesh(
      new THREE.PlaneGeometry(5.8, 1.3),
      new THREE.MeshBasicMaterial({ map: saloonSignTex }),
    );
    saloonSign.rotation.y = Math.PI / 2;
    saloonSign.position.set(-10.15, 5.9, -3);
    scene.add(saloonSign);

    addBuildingBox(14.2, 3.2, -2, 8, 6.4, 16, saloonWallMat);
    addBuildingBox(14.2, 6.9, -2, 8.2, 1.5, 16.2, darkTimberMat, false);
    addBuildingBox(8.9, 3.2, -2, 2.8, 0.28, 16, awningMat, false);

    const officeSignTex = makeSignTexture('ASSAY OFFICE', '#2f2924', '#d8b97c');
    const officeSign = new THREE.Mesh(
      new THREE.PlaneGeometry(6.4, 1.3),
      new THREE.MeshBasicMaterial({ map: officeSignTex }),
    );
    officeSign.rotation.y = -Math.PI / 2;
    officeSign.position.set(10.15, 5.9, -2);
    scene.add(officeSign);

    // Porch posts
    for (const pz of [-9, -3, 3]) {
      const pL = new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.2, 0.22), darkTimberMat);
      pL.position.set(-7.6, 1.6, pz);
      pL.castShadow = true;
      const pR = new THREE.Mesh(new THREE.BoxGeometry(0.22, 3.2, 0.22), darkTimberMat);
      pR.position.set(7.6, 1.6, pz);
      pR.castShadow = true;
      scene.add(pL, pR);
    }

    // Street cover crates & barrels
    const crateCoords: Array<[number, number, number, number]> = [
      [-3.8, -6.5, 1.6, 1.6],
      [3.9, -4.2, 1.5, 1.5],
      [-4.2, 3.6, 1.7, 1.5],
      [4.2, 6.2, 1.6, 1.6],
      [0.2, -1.0, 1.4, 1.2],
      [-5.6, -12.0, 1.4, 1.4],
      [5.6, -12.0, 1.4, 1.4],
    ];
    for (const [cx, cz, cw, cd] of crateCoords) {
      addBuildingBox(cx, 0.72, cz, cw, 1.44, cd, crateMat);
    }

    // InstancedMesh desert cacti ringing the town
    const cactusCount = 26;
    const cactusGeo = new THREE.CylinderGeometry(0.26, 0.3, 3.1, 8);
    const cactusMat = new THREE.MeshStandardMaterial({ color: 0x4b6e42, roughness: 0.92 });
    const cactusInst = new THREE.InstancedMesh(cactusGeo, cactusMat, cactusCount);
    const cactusArmGeo = new THREE.CylinderGeometry(0.14, 0.16, 1.1, 6);
    const cactusArms = new THREE.InstancedMesh(cactusArmGeo, cactusMat, cactusCount);
    const dummy = new THREE.Object3D();

    for (let i = 0; i < cactusCount; i += 1) {
      const a = (i / cactusCount) * Math.PI * 2 + 0.12;
      const dist = 26 + (i % 4) * 3.8;
      const cx = Math.cos(a) * dist;
      const cz = Math.sin(a) * dist;
      const sc = 0.8 + (i % 3) * 0.25;
      dummy.position.set(cx, 1.55 * sc, cz);
      dummy.rotation.set(0, a, 0);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      cactusInst.setMatrixAt(i, dummy.matrix);

      dummy.position.set(cx + Math.cos(a) * 0.44 * sc, 1.9 * sc, cz + Math.sin(a) * 0.44 * sc);
      dummy.rotation.set(0, a, Math.PI / 3);
      dummy.scale.set(sc, sc, sc);
      dummy.updateMatrix();
      cactusArms.setMatrixAt(i, dummy.matrix);
    }
    cactusInst.castShadow = true;
    scene.add(cactusInst, cactusArms);

    // Drifting dust motes
    const dustCount = 160;
    const dustPos = new Float32Array(dustCount * 3);
    for (let i = 0; i < dustCount; i += 1) {
      dustPos[i * 3] = (Math.random() - 0.5) * 44;
      dustPos[i * 3 + 1] = 0.4 + Math.random() * 6.5;
      dustPos[i * 3 + 2] = (Math.random() - 0.5) * 44;
    }
    const dustGeo = new THREE.BufferGeometry();
    dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
    const dustPoints = new THREE.Points(
      dustGeo,
      new THREE.PointsMaterial({
        color: 0xf2d9b0,
        size: 0.14,
        transparent: true,
        opacity: 0.55,
        depthWrite: false,
      }),
    );
    scene.add(dustPoints);

    // Green Extraction Wagon bay at south edge (0, 17.5)
    const extractPos = new THREE.Vector2(0, 17.5);
    const extractRadius = 3.8;
    const wagon = new THREE.Group();
    wagon.position.set(0, 0, 19.6);
    const wagonBody = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.1, 4.1), woodMat);
    wagonBody.position.y = 1.05;
    wagonBody.castShadow = true;
    wagon.add(wagonBody);
    const canopy = new THREE.Mesh(
      new THREE.CylinderGeometry(1.36, 1.36, 4.0, 12, 1, false, 0, Math.PI),
      new THREE.MeshStandardMaterial({ color: 0xe6dec8, roughness: 0.9 }),
    );
    canopy.rotation.z = Math.PI / 2;
    canopy.rotation.y = Math.PI / 2;
    canopy.position.y = 1.55;
    canopy.castShadow = true;
    wagon.add(canopy);
    const wheelMat = new THREE.MeshStandardMaterial({ color: 0x3b2617, roughness: 0.9 });
    for (const wx of [-1.42, 1.42]) {
      for (const wz of [-1.3, 1.3]) {
        const w = new THREE.Mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.16, 14), wheelMat);
        w.rotation.z = Math.PI / 2;
        w.position.set(wx, 0.62, wz);
        w.castShadow = true;
        wagon.add(w);
      }
    }
    scene.add(wagon);

    const extractZoneMat = new THREE.MeshBasicMaterial({
      color: 0x3f9d58,
      transparent: true,
      opacity: 0.28,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const extractZone = new THREE.Mesh(new THREE.RingGeometry(2.8, extractRadius, 32), extractZoneMat);
    extractZone.rotation.x = -Math.PI / 2;
    extractZone.position.set(extractPos.x, 0.05, extractPos.y);
    scene.add(extractZone);

    // 6 Golden Loot Bags
    const bagCoords: Array<[number, number]> = [
      [0, -19.2],
      [-1.0, -16.8],
      [1.0, -16.8],
      [-8.5, -5.5],
      [8.5, -2.5],
      [-3.8, -4.4],
    ];
    const lootBags: LootBagEntity[] = bagCoords.map(([bx, bz]) => {
      const mesh = buildLootBagMesh();
      mesh.position.set(bx, 0, bz);
      scene.add(mesh);
      return { mesh, x: bx, z: bz, collected: false };
    });

    // 4 Patrolling Sheriff/Deputy Characters with translucent sight cones
    const deputyDefs: Array<{ waypoints: Array<[number, number]>; hp: number }> = [
      { waypoints: [[-2.4, -12.6], [2.4, -12.6]], hp: 100 },
      { waypoints: [[-6.0, -1.5], [-6.0, -10.5]], hp: 100 },
      { waypoints: [[6.2, -10.5], [6.2, 2.5]], hp: 100 },
      { waypoints: [[-3.5, 9.2], [3.5, 9.2]], hp: 120 },
    ];
    const deputies: DeputyEntity[] = deputyDefs.map((def) => {
      const built = buildDeputyMesh();
      const first = def.waypoints[0] ?? [0, -8];
      built.root.position.set(first[0], 0, first[1]);
      scene.add(built.root);
      return {
        root: built.root,
        coneMat: built.coneMat,
        hp: def.hp,
        maxHp: def.hp,
        state: 'patrol',
        x: first[0],
        z: first[1],
        yaw: 0,
        waypoints: def.waypoints,
        wpIndex: 1 % def.waypoints.length,
        fireCooldown: 0.9,
        alertTimer: 0,
        hitFlash: 0,
        tipAngle: 0,
      };
    });

    // First-person weapon rig mounted on camera
    const weaponPivot = new THREE.Group();
    weaponPivot.position.set(0.32, -0.26, -0.52);
    camera.add(weaponPivot);

    let weaponMesh = buildWeaponModel(loadoutRef.current);
    weaponPivot.add(weaponMesh);

    const flashLight = new THREE.PointLight(0xffcb66, 0, 7);
    flashLight.position.set(0.28, -0.18, -1.0);
    camera.add(flashLight);

    const flashMesh = new THREE.Mesh(
      new THREE.OctahedronGeometry(0.11, 0),
      new THREE.MeshBasicMaterial({ color: 0xffe28a, transparent: true, opacity: 0.92 }),
    );
    flashMesh.position.set(0, 0.03, -0.55);
    flashMesh.visible = false;
    weaponPivot.add(flashMesh);

    const disposeGroup = (grp: THREE.Object3D) => {
      grp.traverse((child) => {
        const m = child as THREE.Mesh;
        if (m.geometry) m.geometry.dispose();
        if (m.material) {
          if (Array.isArray(m.material)) m.material.forEach((mat) => mat.dispose());
          else m.material.dispose();
        }
      });
    };

    swapWeaponFnRef.current = (id: LoadoutId) => {
      weaponPivot.remove(weaponMesh);
      disposeGroup(weaponMesh);
      weaponMesh = buildWeaponModel(id);
      weaponPivot.add(weaponMesh);
    };

    // Player & simulation state
    let px = 0;
    let pz = 15.2;
    let pyaw = 0; // 0 looks toward -Z (Bank Vault!)
    let ppitch = 0;
    let playerHp = 100;
    let remaining = ROUND_TIME_SEC;
    let carryCount = 0;
    let bankExtracted = 0;
    let neutralizedCount = 0;
    let currentScore = 0;
    let runFinished = false;
    let recoilOffset = 0;
    let muzzleTimer = 0;
    let fireTimer = 0;
    let damageFlashTimer = 0;
    let hitMarkerTimer = 0;
    let walkPhase = 0;
    let hudTimer = 0;
    let lastReportedFps = 0;

    const finishRun = (reason: 'victory' | 'timeout' | 'ko') => {
      if (runFinished) return;
      runFinished = true;
      const bonus = reason === 'victory' ? 500 + Math.round(remaining) * 15 : 0;
      const finalScore = bankExtracted * 500 + neutralizedCount * 200 + bonus;
      currentScore = finalScore;
      setScore(finalScore);
      setTimeLeft(Math.max(0, Math.ceil(remaining)));
      setHp(Math.max(0, Math.round(playerHp)));
      setEnded(reason);
      if (reason === 'victory') {
        setStatusBanner('Heist complete — all gold extracted!');
        playSfx('score', mutedRef.current);
      } else if (reason === 'timeout') {
        setStatusBanner('Sunset hit before full extraction.');
        playSfx('alarm', mutedRef.current);
      } else {
        setStatusBanner('Taken down by frontier deputies.');
        playSfx('alarm', mutedRef.current);
      }
      onScoreRef.current?.(finalScore);
      onCompleteRef.current(finalScore, {
        loadout: loadoutRef.current,
        bagsExtracted: bankExtracted,
        deputiesNeutralized: neutralizedCount,
        timeLeftSec: Math.max(0, Math.round(remaining)),
      });
    };

    const raycaster = new THREE.Raycaster();
    const shoot = () => {
      if (runFinished || fireTimer > 0) return;
      const spec = LOADOUTS[loadoutRef.current];
      fireTimer = spec.cooldown;
      recoilOffset = spec.kick;
      muzzleTimer = 0.06;
      flashLight.intensity = 3.2;
      flashMesh.visible = true;
      flashMesh.rotation.z = Math.random() * Math.PI;
      playSfx('shot', mutedRef.current);

      // Gunfire alerts nearby deputies
      for (const dep of deputies) {
        if (dep.state === 'down') continue;
        if (Math.hypot(dep.x - px, dep.z - pz) < 16) {
          dep.state = 'chase';
          dep.alertTimer = 8;
        }
      }

      let landedAny = false;
      for (let p = 0; p < spec.pellets; p += 1) {
        const sx = (Math.random() - 0.5) * spec.spread * 2;
        const sy = (Math.random() - 0.5) * spec.spread * 2;
        raycaster.setFromCamera(new THREE.Vector2(sx, sy), camera);
        const dir = raycaster.ray.direction;
        const origin = raycaster.ray.origin;

        // Distance to nearest solid wall
        let maxDist = spec.range;
        const wallHits = raycaster.intersectObjects(wallMeshes, false);
        const firstWall = wallHits[0];
        if (firstWall && firstWall.distance < maxDist) {
          maxDist = firstWall.distance;
        }

        // Check deputy cylinder hitboxes manually for fast generous feel
        let bestDep: DeputyEntity | null = null;
        let bestT = maxDist;

        for (const dep of deputies) {
          if (dep.state === 'down') continue;
          const ox = dep.x - origin.x;
          const oz = dep.z - origin.z;
          const lenSq = dir.x * dir.x + dir.z * dir.z;
          if (lenSq < 1e-5) continue;
          const t = (ox * dir.x + oz * dir.z) / lenSq;
          if (t < 0 || t > bestT) continue;
          const hx = origin.x + dir.x * t;
          const hy = origin.y + dir.y * t;
          const hz = origin.z + dir.z * t;
          const radial = Math.hypot(hx - dep.x, hz - dep.z);
          if (radial <= 0.62 && hy >= 0.1 && hy <= 2.15) {
            bestT = t;
            bestDep = dep;
          }
        }

        if (bestDep) {
          landedAny = true;
          bestDep.hp -= spec.damage;
          bestDep.hitFlash = 0.14;
          bestDep.state = 'chase';
          bestDep.alertTimer = 10;
          if (bestDep.hp <= 0) {
            bestDep.state = 'down';
            bestDep.coneMat.opacity = 0;
            neutralizedCount += 1;
            setDeputiesDown(neutralizedCount);
            const nextScore = bankExtracted * 500 + neutralizedCount * 200;
            if (nextScore !== currentScore) {
              currentScore = nextScore;
              setScore(nextScore);
              onScoreRef.current?.(nextScore);
            }
            setStatusBanner('Deputy neutralized!');
          }
        }
      }

      if (landedAny) {
        hitMarkerTimer = 0.18;
        setHitMarker(true);
        playSfx('hit', mutedRef.current);
      }
    };
    shootFnRef.current = shoot;

    // Input state
    const keys = new Set<string>();
    const onKeyDown = (e: KeyboardEvent) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) {
        e.preventDefault();
      }
      keys.add(e.code);
      if (e.code === 'Space' || e.code === 'KeyF') shoot();
      if (e.code === 'KeyR') handleRestart();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keys.delete(e.code);
    };

    const canvas = engine.renderer.domElement;
    let dragging = false;
    let dragDist = 0;
    let lastX = 0;
    let lastY = 0;

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      dragDist = 0;
      lastX = e.clientX;
      lastY = e.clientY;
      canvas.focus();
      canvas.setPointerCapture(e.pointerId);
    };
    const onPointerMove = (e: PointerEvent) => {
      if (!dragging) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      dragDist += Math.hypot(dx, dy);
      pyaw -= dx * 0.0055;
      ppitch = THREE.MathUtils.clamp(ppitch - dy * 0.0035, -0.35, 0.35);
      lastX = e.clientX;
      lastY = e.clientY;
    };
    const onPointerUp = (e: PointerEvent) => {
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
      if (dragging && dragDist < 6) {
        shoot();
      }
      dragging = false;
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);

    engine.onResize((w, h) => {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });

    const resolvePlayerPos = (nx: number, nz: number): [number, number] => {
      let cx = THREE.MathUtils.clamp(nx, -WORLD_LIMIT, WORLD_LIMIT);
      let cz = THREE.MathUtils.clamp(nz, -WORLD_LIMIT, WORLD_LIMIT);
      for (const b of obstacles) {
        const minX = b.minX - PLAYER_RADIUS;
        const maxX = b.maxX + PLAYER_RADIUS;
        const minZ = b.minZ - PLAYER_RADIUS;
        const maxZ = b.maxZ + PLAYER_RADIUS;
        if (cx > minX && cx < maxX && cz > minZ && cz < maxZ) {
          const dL = Math.abs(cx - minX);
          const dR = Math.abs(maxX - cx);
          const dN = Math.abs(cz - minZ);
          const dS = Math.abs(maxZ - cz);
          const m = Math.min(dL, dR, dN, dS);
          if (m === dL) cx = minX;
          else if (m === dR) cx = maxX;
          else if (m === dN) cz = minZ;
          else cz = maxZ;
        }
      }
      return [cx, cz];
    };

    let rafId = 0;
    let lastNow = performance.now();
    let elapsed = 0;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const dt = Math.min((now - lastNow) / 1000, 0.05);
      lastNow = now;
      elapsed += dt;

      if (!runFinished) {
        remaining -= dt;
        if (remaining <= 0) {
          remaining = 0;
          finishRun('timeout');
        }

        // Turning input
        let turnInput = touchMoveRef.current.turn;
        if (keys.has('KeyQ') || keys.has('ArrowLeft')) turnInput += 1;
        if (keys.has('KeyE') || keys.has('ArrowRight')) turnInput -= 1;
        pyaw += turnInput * 2.2 * dt;

        // Movement input
        let fwd = touchMoveRef.current.fwd;
        let strafe = touchMoveRef.current.strafe;
        if (keys.has('KeyW') || keys.has('ArrowUp')) fwd += 1;
        if (keys.has('KeyS') || keys.has('ArrowDown')) fwd -= 1;
        if (keys.has('KeyD')) strafe += 1;
        if (keys.has('KeyA')) strafe -= 1;

        const moveMag = Math.hypot(fwd, strafe);
        if (moveMag > 0.01) {
          const nf = fwd / Math.max(1, moveMag);
          const ns = strafe / Math.max(1, moveMag);
          const speed = 7.6;
          const sinY = Math.sin(pyaw);
          const cosY = Math.cos(pyaw);
          const dx = (-sinY * nf + cosY * ns) * speed * dt;
          const dz = (-cosY * nf - sinY * ns) * speed * dt;
          [px, pz] = resolvePlayerPos(px + dx, pz + dz);
          walkPhase += dt * 9.5;
        }

        // Loot pickup
        for (const bag of lootBags) {
          if (bag.collected) continue;
          bag.mesh.rotation.y += dt * 1.8;
          bag.mesh.position.y = Math.sin(elapsed * 3.2 + bag.x) * 0.08;
          if (Math.hypot(bag.x - px, bag.z - pz) < 1.55) {
            bag.collected = true;
            bag.mesh.visible = false;
            carryCount += 1;
            setCarrying(carryCount);
            setStatusBanner(
              carryCount === 1
                ? 'Gold bag secured — deliver to the green wagon!'
                : `Carrying ${carryCount} gold bags — return to the wagon!`,
            );
            playSfx('pickup', mutedRef.current);
          }
        }

        // Extraction check
        const distExtract = Math.hypot(px - extractPos.x, pz - extractPos.y);
        extractZoneMat.opacity = 0.22 + Math.sin(elapsed * 3.5) * 0.08;
        if (distExtract < extractRadius && carryCount > 0) {
          bankExtracted += carryCount;
          carryCount = 0;
          setCarrying(0);
          setExtracted(bankExtracted);
          const nextScore = bankExtracted * 500 + neutralizedCount * 200;
          currentScore = nextScore;
          setScore(nextScore);
          onScoreRef.current?.(nextScore);
          playSfx('score', mutedRef.current);
          if (bankExtracted >= TOTAL_BAGS) {
            finishRun('victory');
          } else {
            setStatusBanner(
              `Extracted ${bankExtracted}/${TOTAL_BAGS} bags! Grab the rest before time runs out.`,
            );
          }
        }

        // Deputy FSM: patrol -> alert -> chase/fire
        for (const dep of deputies) {
          if (dep.state === 'down') {
            dep.tipAngle = Math.min(Math.PI / 2, dep.tipAngle + dt * 5.2);
            dep.root.rotation.x = dep.tipAngle;
            continue;
          }

          if (dep.hitFlash > 0) {
            dep.hitFlash -= dt;
          }

          const toPx = px - dep.x;
          const toPz = pz - dep.z;
          const dist = Math.hypot(toPx, toPz);
          const dirToPlayer = Math.atan2(toPx, toPz);
          const fwdX = Math.sin(dep.yaw);
          const fwdZ = Math.cos(dep.yaw);
          const dot = dist > 0.01 ? (toPx * fwdX + toPz * fwdZ) / dist : 1;

          const blocked = obstacles.some((b) => lineIntersectsBox2D(dep.x, dep.z, px, pz, b));
          const seesPlayer = dist < 11 && dot > 0.78 && !blocked;

          if (seesPlayer) {
            dep.alertTimer = 5.5;
            dep.state = dist < 8.5 ? 'chase' : 'alert';
          } else if (dep.alertTimer > 0) {
            dep.alertTimer -= dt;
            if (dep.alertTimer <= 0) dep.state = 'patrol';
          }

          if (dep.state === 'patrol') {
            dep.coneMat.color.setHex(0xc99c4a);
            dep.coneMat.opacity = 0.2;
            const wp = dep.waypoints[dep.wpIndex] ?? [dep.x, dep.z];
            const wx = wp[0] - dep.x;
            const wz = wp[1] - dep.z;
            const wd = Math.hypot(wx, wz);
            if (wd < 0.4) {
              dep.wpIndex = (dep.wpIndex + 1) % dep.waypoints.length;
            } else {
              const spd = 2.0;
              dep.x += (wx / wd) * spd * dt;
              dep.z += (wz / wd) * spd * dt;
              dep.yaw = Math.atan2(wx, wz);
            }
          } else if (dep.state === 'alert') {
            dep.coneMat.color.setHex(0xd97530);
            dep.coneMat.opacity = 0.28;
            dep.yaw = dirToPlayer;
          } else if (dep.state === 'chase') {
            dep.coneMat.color.setHex(0xc93b32);
            dep.coneMat.opacity = 0.34;
            dep.yaw = dirToPlayer;
            if (dist > 4.2 && !blocked) {
              const spd = 3.1;
              dep.x += (toPx / dist) * spd * dt;
              dep.z += (toPz / dist) * spd * dt;
            }
            dep.fireCooldown -= dt;
            if (dep.fireCooldown <= 0 && !blocked && dist < 13) {
              dep.fireCooldown = 1.15;
              const hitChance = dist < 6 ? 0.8 : 0.52;
              if (Math.random() < hitChance) {
                playerHp -= 11;
                damageFlashTimer = 0.18;
                setHitFlash(true);
                setHp(Math.max(0, Math.round(playerHp)));
                playSfx('hit', mutedRef.current);
                if (playerHp <= 0) {
                  finishRun('ko');
                }
              }
            }
          }

          dep.root.position.set(dep.x, 0, dep.z);
          dep.root.rotation.y = dep.yaw;
        }
      }

      // Camera & weapon rig animation
      const bobY = Math.sin(walkPhase) * 0.04;
      camera.position.set(px, PLAYER_EYE_Y + bobY, pz);
      camera.rotation.order = 'YXZ';
      camera.rotation.y = pyaw;
      camera.rotation.x = ppitch;

      fireTimer = Math.max(0, fireTimer - dt);
      recoilOffset = Math.max(0, recoilOffset - dt * 1.4);
      weaponPivot.position.set(
        0.32 + Math.cos(walkPhase * 0.5) * 0.012,
        -0.26 + Math.abs(Math.sin(walkPhase * 0.5)) * 0.014,
        -0.52 + recoilOffset * 0.4,
      );
      weaponPivot.rotation.x = recoilOffset * 1.25;

      if (muzzleTimer > 0) {
        muzzleTimer -= dt;
        if (muzzleTimer <= 0) {
          flashLight.intensity = 0;
          flashMesh.visible = false;
        }
      }

      if (damageFlashTimer > 0) {
        damageFlashTimer -= dt;
        if (damageFlashTimer <= 0) setHitFlash(false);
      }
      if (hitMarkerTimer > 0) {
        hitMarkerTimer -= dt;
        if (hitMarkerTimer <= 0) setHitMarker(false);
      }

      // Drifting desert dust
      dustPoints.rotation.y = elapsed * 0.012;

      hudTimer += dt;
      if (hudTimer >= 0.2 && !runFinished) {
        hudTimer = 0;
        setTimeLeft(Math.max(0, Math.ceil(remaining)));
      }

      engine.renderer.render(scene, camera);

      const fps = engine.recordFrame(now);
      if (fps !== lastReportedFps) {
        lastReportedFps = fps;
        onFpsRef.current?.(fps);
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      swapWeaponFnRef.current = null;
      shootFnRef.current = null;
      engineQualityRef.current = null;
      engine.dispose(
        scene,
        [],
        [
          sandstone.roughnessMap,
          sandstone.bumpMap,
          wood.roughnessMap,
          wood.bumpMap,
          bankSignTex,
          saloonSignTex,
          officeSignTex,
        ],
      );
    };
  }, [restartToken, handleRestart]);

  return (
    <div className="game-root">
      <div className="game-toolbar">
        <div className="game-hud-row">
          <span className="game-badge">HP {hp}</span>
          <span className="game-badge">Time {timeLeft}s</span>
          <span className="game-badge">Carrying {carrying}</span>
          <span className="game-badge">
            Extracted {extracted}/{TOTAL_BAGS}
          </span>
          <span className="game-badge">Deputies {deputiesDown}</span>
          <span className="game-badge">Score {score}</span>
        </div>

        <div className="game-hud-row">
          {(['revolver', 'shotgun', 'repeater'] as const).map((id) => (
            <button
              key={id}
              type="button"
              className={`game-chip ${loadout === id ? 'game-chip-active' : ''}`}
              onClick={() => handleLoadoutSelect(id)}
            >
              {LOADOUTS[id].label}
            </button>
          ))}
          <button
            type="button"
            className="arcade-btn arcade-btn-ghost"
            onClick={handleRestart}
          >
            Restart (R)
          </button>
        </div>
      </div>

      <div className="game-canvas-wrap">
        <div
          ref={hostRef}
          className="webgl-host"
          aria-label="Western Rob Run 3D viewport"
        />

        <div className={`game-overlay ${hitFlash ? 'damage-flash' : ''}`}>
          <div className="game-hud-row">
            <span className="game-badge">{statusBanner}</span>
          </div>

          <div
            className={`fps-reticle ${hitMarker ? 'fps-reticle-hit' : ''}`}
            aria-hidden="true"
          />

          {ended !== 'none' ? (
            <div className="game-end-card">
              <h3>
                {ended === 'victory'
                  ? 'Heist Extracted'
                  : ended === 'timeout'
                    ? 'Time Expired'
                    : 'Run Ended'}
              </h3>
              <p>
                Score {score} · Bags {extracted}/{TOTAL_BAGS} · Deputies {deputiesDown}
              </p>
              <button
                type="button"
                className="arcade-btn arcade-btn-primary"
                onClick={handleRestart}
              >
                Play Again
              </button>
            </div>
          ) : null}
        </div>
      </div>

      <div className="touch-controls" aria-label="Touch movement and fire controls">
        <div className="touch-dpad">
          <button
            type="button"
            className="touch-btn"
            onPointerDown={() => {
              touchMoveRef.current.fwd = 1;
            }}
            onPointerUp={() => {
              touchMoveRef.current.fwd = 0;
            }}
            onPointerLeave={() => {
              touchMoveRef.current.fwd = 0;
            }}
          >
            Fwd
          </button>
          <button
            type="button"
            className="touch-btn"
            onPointerDown={() => {
              touchMoveRef.current.fwd = -1;
            }}
            onPointerUp={() => {
              touchMoveRef.current.fwd = 0;
            }}
            onPointerLeave={() => {
              touchMoveRef.current.fwd = 0;
            }}
          >
            Back
          </button>
          <button
            type="button"
            className="touch-btn"
            onPointerDown={() => {
              touchMoveRef.current.strafe = -1;
            }}
            onPointerUp={() => {
              touchMoveRef.current.strafe = 0;
            }}
            onPointerLeave={() => {
              touchMoveRef.current.strafe = 0;
            }}
          >
            Left
          </button>
          <button
            type="button"
            className="touch-btn"
            onPointerDown={() => {
              touchMoveRef.current.strafe = 1;
            }}
            onPointerUp={() => {
              touchMoveRef.current.strafe = 0;
            }}
            onPointerLeave={() => {
              touchMoveRef.current.strafe = 0;
            }}
          >
            Right
          </button>
          <button
            type="button"
            className="touch-btn"
            onPointerDown={() => {
              touchMoveRef.current.turn = 1;
            }}
            onPointerUp={() => {
              touchMoveRef.current.turn = 0;
            }}
            onPointerLeave={() => {
              touchMoveRef.current.turn = 0;
            }}
          >
            Turn L
          </button>
          <button
            type="button"
            className="touch-btn"
            onPointerDown={() => {
              touchMoveRef.current.turn = -1;
            }}
            onPointerUp={() => {
              touchMoveRef.current.turn = 0;
            }}
            onPointerLeave={() => {
              touchMoveRef.current.turn = 0;
            }}
          >
            Turn R
          </button>
        </div>

        <button
          type="button"
          className="touch-btn arcade-btn-primary"
          onPointerDown={() => shootFnRef.current?.()}
        >
          Fire
        </button>
      </div>
    </div>
  );
}
