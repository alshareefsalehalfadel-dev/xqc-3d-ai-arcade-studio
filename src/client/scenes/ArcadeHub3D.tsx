import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { createManagedEngine } from '../engine/Engine3D.ts';
import {
  createConcreteFloorTexture,
  createPingPongTableTexture,
  createSandstoneTexture,
} from '../engine/textures.ts';
import { playSfx } from '../engine/sfx.ts';
import { GAME_REGISTRY } from '../games/registry.ts';
import type { GameSlug, LeaderboardEntry, QualityTier } from '../../shared/types.ts';

export type HubTargetView = 'hub' | 'swarm' | 'translator' | GameSlug;

export interface ArcadeHub3DProps {
  quality: QualityTier;
  muted: boolean;
  topScores: Partial<Record<GameSlug, LeaderboardEntry | null>>;
  onSelect: (view: HubTargetView) => void;
  onFpsChange?: (fps: number) => void;
}

interface PedestalSpec {
  id: HubTargetView;
  label: string;
  subtitle: string;
  accent: number;
  slug?: GameSlug;
}

const PEDESTAL_SPECS: readonly PedestalSpec[] = [
  {
    id: 'western-rob-run',
    label: 'Western Rob Run',
    subtitle: '3D Heist FPS',
    accent: 0xc98a3f,
    slug: 'western-rob-run',
  },
  {
    id: 'pong-master',
    label: 'Pong Master 3D',
    subtitle: 'Spin Table Tennis',
    accent: 0x3f84b5,
    slug: 'pong-master',
  },
  {
    id: 'hank-cctv',
    label: 'Hank CCTV Watch',
    subtitle: 'Surveillance Horror',
    accent: 0xb85c4a,
    slug: 'hank-cctv',
  },
  {
    id: 'asmon-td',
    label: 'Asmon Canyon TD',
    subtitle: 'Voxel Tower Defense',
    accent: 0x6f9c5f,
    slug: 'asmon-td',
  },
  {
    id: 'ridge-rush',
    label: 'Ridge Rush 3D',
    subtitle: 'Drift Time Trial',
    accent: 0xc26b36,
    slug: 'ridge-rush',
  },
  {
    id: 'swarm',
    label: 'Swarm Studio',
    subtitle: 'AI Orchestration Node',
    accent: 0x8d88a8,
  },
];

function buildWesternDiorama(sandstoneMap: THREE.CanvasTexture): THREE.Group {
  const g = new THREE.Group();
  const wallMat = new THREE.MeshStandardMaterial({
    map: sandstoneMap,
    color: 0xd9b385,
    roughness: 0.86,
  });
  const roofMat = new THREE.MeshStandardMaterial({ color: 0x6c4a2e, roughness: 0.9 });
  const goldMat = new THREE.MeshStandardMaterial({
    color: 0xd9a838,
    metalness: 0.72,
    roughness: 0.28,
  });
  const hatMat = new THREE.MeshStandardMaterial({ color: 0x3e2a1b, roughness: 0.85 });

  // Bank facade
  const body = new THREE.Mesh(new THREE.BoxGeometry(1.1, 0.72, 0.75), wallMat);
  body.position.set(0, 0.36, -0.05);
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  const parapet = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.22, 0.2), roofMat);
  parapet.position.set(0, 0.78, 0.24);
  parapet.castShadow = true;
  g.add(parapet);

  const door = new THREE.Mesh(
    new THREE.BoxGeometry(0.28, 0.42, 0.08),
    new THREE.MeshStandardMaterial({ color: 0x2c221b, roughness: 0.7 }),
  );
  door.position.set(0, 0.21, 0.33);
  g.add(door);

  // Gold bars in front
  for (let i = 0; i < 3; i += 1) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.08, 0.12), goldMat);
    bar.position.set((i - 1) * 0.19, 0.04, 0.5);
    bar.castShadow = true;
    g.add(bar);
  }

  // Stylized cowboy hat perched atop the bank parapet
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.48, 0.045, 20), hatMat);
  brim.position.set(0, 0.94, 0.02);
  brim.rotation.z = -0.1;
  brim.castShadow = true;
  g.add(brim);

  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.26, 0.24, 16), hatMat);
  crown.position.set(0, 1.07, 0.02);
  crown.rotation.z = -0.1;
  crown.castShadow = true;
  g.add(crown);

  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.255, 0.262, 0.05, 16), goldMat);
  band.position.set(0, 0.99, 0.02);
  band.rotation.z = -0.1;
  g.add(band);

  return g;
}

function buildPongDiorama(tableTex: THREE.CanvasTexture): {
  group: THREE.Group;
  ball: THREE.Mesh;
} {
  const g = new THREE.Group();
  const legMat = new THREE.MeshStandardMaterial({
    color: 0x313844,
    metalness: 0.4,
    roughness: 0.5,
  });
  const topMat = new THREE.MeshStandardMaterial({
    map: tableTex,
    roughness: 0.38,
    metalness: 0.08,
  });
  const woodMat = new THREE.MeshStandardMaterial({ color: 0xa67449, roughness: 0.65 });
  const rubberMat = new THREE.MeshStandardMaterial({ color: 0xb63f38, roughness: 0.55 });

  // Base legs
  for (const lx of [-0.46, 0.46]) {
    for (const lz of [-0.62, 0.62]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.42, 0.06), legMat);
      leg.position.set(lx, 0.21, lz);
      leg.castShadow = true;
      g.add(leg);
    }
  }

  const slab = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.06, 0.98), topMat);
  slab.position.set(0, 0.45, 0);
  slab.castShadow = true;
  slab.receiveShadow = true;
  g.add(slab);

  const net = new THREE.Mesh(
    new THREE.BoxGeometry(0.025, 0.16, 1.02),
    new THREE.MeshStandardMaterial({
      color: 0xe6e9ef,
      transparent: true,
      opacity: 0.72,
      roughness: 0.8,
    }),
  );
  net.position.set(0, 0.55, 0);
  g.add(net);

  // Two angled paddles
  for (const side of [-1, 1]) {
    const pGroup = new THREE.Group();
    const blade = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.028, 18), rubberMat);
    blade.rotation.z = Math.PI / 2;
    blade.castShadow = true;
    const handle = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.032, 0.16, 10), woodMat);
    handle.position.set(0, -0.19, 0);
    pGroup.add(blade, handle);
    pGroup.position.set(side * 0.62, 0.74, side * 0.14);
    pGroup.rotation.z = side * 0.25;
    pGroup.rotation.x = side * 0.18;
    g.add(pGroup);
  }

  const ball = new THREE.Mesh(
    new THREE.SphereGeometry(0.06, 16, 16),
    new THREE.MeshStandardMaterial({ color: 0xf4f5f7, roughness: 0.22 }),
  );
  ball.position.set(0, 0.82, 0);
  ball.castShadow = true;
  g.add(ball);

  return { group: g, ball };
}

function buildCctvDiorama(): THREE.Group {
  const g = new THREE.Group();
  const deskMat = new THREE.MeshStandardMaterial({ color: 0x3a404a, roughness: 0.68 });
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x22262e,
    metalness: 0.35,
    roughness: 0.45,
  });
  const screenMat = new THREE.MeshStandardMaterial({
    color: 0x455a5e,
    emissive: 0x213134,
    emissiveIntensity: 0.6,
    roughness: 0.25,
  });
  const amberMat = new THREE.MeshStandardMaterial({
    color: 0xd97d48,
    emissive: 0x7c3416,
    emissiveIntensity: 0.75,
    roughness: 0.3,
  });

  const desk = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.14, 0.76), deskMat);
  desk.position.set(0, 0.07, 0);
  desk.castShadow = true;
  desk.receiveShadow = true;
  g.add(desk);

  const configs: Array<[number, number, number]> = [
    [-0.4, 0.42, 0.34],
    [0, 0.44, 0],
    [0.4, 0.42, -0.34],
  ];
  for (const [x, y, ry] of configs) {
    const mon = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.3, 0.06), frameMat);
    mon.position.set(x, y, -0.05 + Math.abs(x) * 0.22);
    mon.rotation.y = ry;
    mon.castShadow = true;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.36, 0.22), screenMat);
    screen.position.set(0, 0, 0.032);
    mon.add(screen);
    const stand = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.08), frameMat);
    stand.position.set(x, 0.22, -0.05 + Math.abs(x) * 0.22);
    g.add(mon, stand);
  }

  // Overhead dome/box camera arm
  const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.96, 10), frameMat);
  mast.position.set(0.48, 0.48, -0.26);
  g.add(mast);

  const cam = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.14, 0.32), frameMat);
  cam.position.set(0.34, 0.96, -0.14);
  cam.rotation.set(0.35, -0.45, 0);
  cam.castShadow = true;
  const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.05, 0.08, 12), amberMat);
  lens.rotation.x = Math.PI / 2;
  lens.position.set(0, 0, 0.18);
  cam.add(lens);
  g.add(cam);

  return g;
}

function buildTdDiorama(sandstoneMap: THREE.CanvasTexture): {
  group: THREE.Group;
  turretHead: THREE.Group;
} {
  const g = new THREE.Group();
  const canyonMat = new THREE.MeshStandardMaterial({
    map: sandstoneMap,
    color: 0xa97d52,
    roughness: 0.92,
  });
  const grassMat = new THREE.MeshStandardMaterial({ color: 0x628052, roughness: 0.9 });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x45505e,
    metalness: 0.55,
    roughness: 0.35,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xbb9144,
    metalness: 0.6,
    roughness: 0.32,
  });

  // Terraced voxel canyon steps
  const blocks: Array<[number, number, number, number, number, number, THREE.Material]> = [
    [0, 0.08, 0, 1.32, 0.16, 1.15, canyonMat],
    [-0.36, 0.24, -0.18, 0.58, 0.2, 0.72, canyonMat],
    [0.36, 0.24, 0.24, 0.54, 0.2, 0.58, canyonMat],
    [-0.36, 0.36, -0.18, 0.56, 0.06, 0.7, grassMat],
    [0.36, 0.36, 0.24, 0.52, 0.06, 0.56, grassMat],
  ];
  for (const [x, y, z, w, h, d, mat] of blocks) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.castShadow = true;
    m.receiveShadow = true;
    g.add(m);
  }

  // Twin-barrel voxel turret
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.24, 0.18, 8), steelMat);
  base.position.set(-0.36, 0.48, -0.18);
  base.castShadow = true;
  g.add(base);

  const turretHead = new THREE.Group();
  turretHead.position.set(-0.36, 0.62, -0.18);
  const housing = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.18, 0.32), steelMat);
  housing.castShadow = true;
  turretHead.add(housing);
  for (const bx of [-0.07, 0.07]) {
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.036, 0.42, 10), brassMat);
    barrel.rotation.x = Math.PI / 2;
    barrel.position.set(bx, 0.01, 0.28);
    barrel.castShadow = true;
    turretHead.add(barrel);
  }
  g.add(turretHead);

  // Incoming voxel enemy cubes along the canyon path
  const enemyMat = new THREE.MeshStandardMaterial({ color: 0x8a3d35, roughness: 0.6 });
  for (let i = 0; i < 3; i += 1) {
    const e = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.14), enemyMat);
    e.position.set(0.06 + i * 0.14, 0.23, 0.34 - i * 0.26);
    e.castShadow = true;
    g.add(e);
  }

  return { group: g, turretHead };
}

function buildKartDiorama(): THREE.Group {
  const g = new THREE.Group();
  const roadMat = new THREE.MeshStandardMaterial({ color: 0x2a2f38, roughness: 0.85 });
  const redCurb = new THREE.MeshStandardMaterial({ color: 0xb8463a, roughness: 0.7 });
  const whiteCurb = new THREE.MeshStandardMaterial({ color: 0xe3e6ea, roughness: 0.7 });
  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0xc26b36,
    metalness: 0.3,
    roughness: 0.38,
  });
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x1b1e23, roughness: 0.9 });
  const frameMat = new THREE.MeshStandardMaterial({
    color: 0x3b414c,
    metalness: 0.5,
    roughness: 0.4,
  });

  // Curved asphalt slab
  const slab = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.1, 1.05), roadMat);
  slab.position.set(0, 0.05, 0);
  slab.castShadow = true;
  slab.receiveShadow = true;
  g.add(slab);

  // Apex curb blocks
  for (let i = 0; i < 6; i += 1) {
    const curb = new THREE.Mesh(
      new THREE.BoxGeometry(0.22, 0.06, 0.14),
      i % 2 === 0 ? redCurb : whiteCurb,
    );
    curb.position.set(-0.55 + i * 0.22, 0.11, -0.42);
    g.add(curb);
  }

  // Drift kart chassis angled into turn
  const kart = new THREE.Group();
  kart.position.set(0.02, 0.2, 0.04);
  kart.rotation.y = 0.36;

  const chassis = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.12, 0.82), bodyMat);
  chassis.castShadow = true;
  kart.add(chassis);

  const nose = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.1, 0.28), bodyMat);
  nose.position.set(0, 0.01, 0.48);
  nose.castShadow = true;
  kart.add(nose);

  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.22), frameMat);
  seat.position.set(0, 0.15, -0.06);
  kart.add(seat);

  const wing = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.04, 0.18), frameMat);
  wing.position.set(0, 0.34, -0.36);
  kart.add(wing);

  for (const wx of [-0.28, 0.28]) {
    for (const wz of [-0.28, 0.28]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.09, 14), tireMat);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.set(wx, -0.02, wz);
      wheel.castShadow = true;
      kart.add(wheel);
    }
  }
  g.add(kart);

  return g;
}

function buildSwarmDiorama(): { group: THREE.Group; ring: THREE.Group } {
  const g = new THREE.Group();
  const baseMat = new THREE.MeshStandardMaterial({
    color: 0x3b404d,
    metalness: 0.45,
    roughness: 0.42,
  });
  const coreMat = new THREE.MeshStandardMaterial({
    color: 0x8d88a8,
    metalness: 0.5,
    roughness: 0.3,
  });
  const brassMat = new THREE.MeshStandardMaterial({
    color: 0xc2a167,
    metalness: 0.65,
    roughness: 0.28,
  });

  const hex = new THREE.Mesh(new THREE.CylinderGeometry(0.54, 0.62, 0.14, 6), baseMat);
  hex.position.set(0, 0.07, 0);
  hex.castShadow = true;
  hex.receiveShadow = true;
  g.add(hex);

  const spire = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.16, 0.5, 6), baseMat);
  spire.position.set(0, 0.34, 0);
  g.add(spire);

  const core = new THREE.Mesh(new THREE.OctahedronGeometry(0.26, 0), coreMat);
  core.position.set(0, 0.72, 0);
  core.castShadow = true;
  g.add(core);

  const ring = new THREE.Group();
  ring.position.set(0, 0.72, 0);
  for (let i = 0; i < 4; i += 1) {
    const a = (i / 4) * Math.PI * 2;
    const node = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 0.14), brassMat);
    node.position.set(Math.cos(a) * 0.52, Math.sin(a * 2) * 0.08, Math.sin(a) * 0.52);
    node.castShadow = true;
    ring.add(node);

    const strut = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.02, 0.02), baseMat);
    strut.position.set(Math.cos(a) * 0.26, 0, Math.sin(a) * 0.26);
    strut.rotation.y = -a;
    ring.add(strut);
  }
  g.add(ring);

  return { group: g, ring };
}

export function ArcadeHub3D({
  quality,
  muted,
  topScores,
  onSelect,
  onFpsChange,
}: ArcadeHub3DProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const qualityRef = useRef<QualityTier>(quality);
  const mutedRef = useRef<boolean>(muted);
  const onSelectRef = useRef(onSelect);
  const onFpsRef = useRef(onFpsChange);
  const engineQualityFnRef = useRef<((q: QualityTier) => void) | null>(null);

  const [hoveredId, setHoveredId] = useState<HubTargetView | null>(null);

  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    onFpsRef.current = onFpsChange;
  }, [onFpsChange]);

  useEffect(() => {
    qualityRef.current = quality;
    engineQualityFnRef.current?.(quality);
  }, [quality]);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    const engine = createManagedEngine(container, qualityRef.current);
    engineQualityFnRef.current = (tier) => engine.setQuality(tier);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x282f3a);
    scene.fog = new THREE.FogExp2(0x282f3a, 0.026);

    const camera = new THREE.PerspectiveCamera(46, engine.width / engine.height, 0.1, 120);

    // Sunlit architectural gallery lighting
    const hemi = new THREE.HemisphereLight(0xf6f0e4, 0x303642, 1.05);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff1d6, 1.65);
    sun.position.set(11, 18, 12);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.camera.near = 2;
    sun.shadow.camera.far = 48;
    const d = 14;
    sun.shadow.camera.left = -d;
    sun.shadow.camera.right = d;
    sun.shadow.camera.top = d;
    sun.shadow.camera.bottom = -d;
    sun.shadow.bias = -0.0005;
    scene.add(sun);

    const skyFill = new THREE.DirectionalLight(0x9fb8d1, 0.55);
    skyFill.position.set(-10, 10, -8);
    scene.add(skyFill);

    // Shared procedural PBR textures
    const floorTex = createConcreteFloorTexture(10, 10);
    const sandstone = createSandstoneTexture(2, 2);
    const tableTex = createPingPongTableTexture();

    // Warm slate floor
    const floor = new THREE.Mesh(
      new THREE.CylinderGeometry(20, 20, 0.2, 48),
      new THREE.MeshStandardMaterial({
        map: floorTex,
        color: 0x343c49,
        roughness: 0.72,
        metalness: 0.12,
      }),
    );
    floor.position.y = -0.1;
    floor.receiveShadow = true;
    scene.add(floor);

    // Architectural concentric plinth rings
    const ringMat = new THREE.MeshStandardMaterial({
      color: 0x454e5d,
      roughness: 0.62,
      metalness: 0.18,
    });
    const innerRing = new THREE.Mesh(new THREE.RingGeometry(4.2, 4.45, 48), ringMat);
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 0.01;
    innerRing.receiveShadow = true;
    scene.add(innerRing);

    const outerRing = new THREE.Mesh(new THREE.RingGeometry(8.1, 8.5, 48), ringMat);
    outerRing.rotation.x = -Math.PI / 2;
    outerRing.position.y = 0.01;
    outerRing.receiveShadow = true;
    scene.add(outerRing);

    // Skylight beam frame & architectural colonnade pillars
    const stoneMat = new THREE.MeshStandardMaterial({
      color: 0x4c5461,
      roughness: 0.8,
      metalness: 0.08,
    });
    const beamMat = new THREE.MeshStandardMaterial({
      color: 0x2f3540,
      roughness: 0.65,
      metalness: 0.25,
    });

    for (let i = 0; i < 8; i += 1) {
      const a = (i / 8) * Math.PI * 2;
      const px = Math.cos(a) * 12.2;
      const pz = Math.sin(a) * 12.2;
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.9, 8.6, 0.9), stoneMat);
      pillar.position.set(px, 4.3, pz);
      pillar.castShadow = true;
      pillar.receiveShadow = true;
      scene.add(pillar);

      const cap = new THREE.Mesh(new THREE.BoxGeometry(1.22, 0.36, 1.22), beamMat);
      cap.position.set(px, 8.6, pz);
      scene.add(cap);
    }

    // Overhead skylight beams letting sunlit glow down
    for (let i = -2; i <= 2; i += 1) {
      const beam = new THREE.Mesh(new THREE.BoxGeometry(24, 0.42, 0.52), beamMat);
      beam.position.set(0, 8.85, i * 3.8);
      beam.castShadow = true;
      scene.add(beam);
    }
    const headerRing = new THREE.Mesh(new THREE.TorusGeometry(12.2, 0.32, 8, 48), beamMat);
    headerRing.rotation.x = Math.PI / 2;
    headerRing.position.y = 8.8;
    scene.add(headerRing);

    // Build 6 interactive rotating 3D diorama pedestals in a crisp semi-circle
    interface PedestalEntry {
      spec: PedestalSpec;
      hitMesh: THREE.Mesh;
      ringMat: THREE.MeshStandardMaterial;
      turntable: THREE.Group;
      baseY: number;
      currentLift: number;
      pongBall?: THREE.Mesh;
      tdTurret?: THREE.Group;
      swarmRing?: THREE.Group;
    }

    const pedestals: PedestalEntry[] = [];
    const hitTargets: THREE.Mesh[] = [];
    const pedestalMat = new THREE.MeshStandardMaterial({
      color: 0x262c36,
      roughness: 0.48,
      metalness: 0.25,
    });
    const capMat = new THREE.MeshStandardMaterial({
      color: 0x3b4351,
      roughness: 0.42,
      metalness: 0.3,
    });

    const arcRadius = 6.2;
    const startAngle = -Math.PI * 0.78;
    const endAngle = -Math.PI * 0.22;

    PEDESTAL_SPECS.forEach((spec, idx) => {
      const t = PEDESTAL_SPECS.length === 1 ? 0.5 : idx / (PEDESTAL_SPECS.length - 1);
      const angle = startAngle + (endAngle - startAngle) * t;
      const x = Math.cos(angle) * arcRadius;
      const z = Math.sin(angle) * arcRadius;

      const root = new THREE.Group();
      root.position.set(x, 0, z);
      root.lookAt(0, 0, 5.5);

      const column = new THREE.Mesh(new THREE.CylinderGeometry(1.02, 1.18, 1.12, 24), pedestalMat);
      column.position.y = 0.56;
      column.castShadow = true;
      column.receiveShadow = true;
      root.add(column);

      const cap = new THREE.Mesh(new THREE.CylinderGeometry(1.08, 1.06, 0.14, 24), capMat);
      cap.position.y = 1.18;
      cap.castShadow = true;
      cap.receiveShadow = true;
      root.add(cap);

      const accentRingMat = new THREE.MeshStandardMaterial({
        color: spec.accent,
        emissive: spec.accent,
        emissiveIntensity: 0.22,
        roughness: 0.35,
        metalness: 0.35,
      });
      const accentRing = new THREE.Mesh(new THREE.TorusGeometry(1.07, 0.045, 10, 32), accentRingMat);
      accentRing.rotation.x = Math.PI / 2;
      accentRing.position.y = 1.24;
      root.add(accentRing);

      const turntable = new THREE.Group();
      turntable.position.y = 1.28;

      let pongBall: THREE.Mesh | undefined;
      let tdTurret: THREE.Group | undefined;
      let swarmRing: THREE.Group | undefined;

      if (spec.id === 'western-rob-run') {
        turntable.add(buildWesternDiorama(sandstone.map));
      } else if (spec.id === 'pong-master') {
        const built = buildPongDiorama(tableTex);
        turntable.add(built.group);
        pongBall = built.ball;
      } else if (spec.id === 'hank-cctv') {
        turntable.add(buildCctvDiorama());
      } else if (spec.id === 'asmon-td') {
        const built = buildTdDiorama(sandstone.map);
        turntable.add(built.group);
        tdTurret = built.turretHead;
      } else if (spec.id === 'ridge-rush') {
        turntable.add(buildKartDiorama());
      } else {
        const built = buildSwarmDiorama();
        turntable.add(built.group);
        swarmRing = built.ring;
      }

      root.add(turntable);

      // Generous invisible raycast collider per pedestal
      const hitMesh = new THREE.Mesh(
        new THREE.CylinderGeometry(1.25, 1.25, 2.7, 16),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      hitMesh.position.y = 1.35;
      hitMesh.userData.hubTarget = spec.id;
      root.add(hitMesh);
      hitTargets.push(hitMesh);

      scene.add(root);
      pedestals.push({
        spec,
        hitMesh,
        ringMat: accentRingMat,
        turntable,
        baseY: 1.28,
        currentLift: 0,
        pongBall,
        tdTurret,
        swarmRing,
      });
    });

    // Subtle sunlit dust motes suspended in gallery skylight
    const moteCount = 120;
    const motePositions = new Float32Array(moteCount * 3);
    for (let i = 0; i < moteCount; i += 1) {
      motePositions[i * 3] = (Math.random() - 0.5) * 20;
      motePositions[i * 3 + 1] = 0.8 + Math.random() * 7.2;
      motePositions[i * 3 + 2] = (Math.random() - 0.5) * 18;
    }
    const moteGeo = new THREE.BufferGeometry();
    moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
    const motes = new THREE.Points(
      moteGeo,
      new THREE.PointsMaterial({
        color: 0xffe8c2,
        size: 0.06,
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
      }),
    );
    scene.add(motes);

    // Orbit camera state
    let orbitYaw = 0;
    let orbitPitch = 0.34;
    let orbitDist = 11.4;
    let dragging = false;
    let dragMoved = false;
    let lastX = 0;
    let lastY = 0;
    let idleTimer = 0;
    let activeHover: HubTargetView | null = null;

    const raycaster = new THREE.Raycaster();
    const pointerNdc = new THREE.Vector2(99, 99);
    const canvas = engine.renderer.domElement;

    const updatePointer = (clientX: number, clientY: number) => {
      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      pointerNdc.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointerNdc.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    };

    const pickTarget = (): HubTargetView | null => {
      raycaster.setFromCamera(pointerNdc, camera);
      const hits = raycaster.intersectObjects(hitTargets, false);
      const first = hits[0];
      if (!first) return null;
      return (first.object.userData.hubTarget as HubTargetView | undefined) ?? null;
    };

    const onPointerDown = (e: PointerEvent) => {
      dragging = true;
      dragMoved = false;
      lastX = e.clientX;
      lastY = e.clientY;
      idleTimer = 3.0;
      updatePointer(e.clientX, e.clientY);
      canvas.setPointerCapture(e.pointerId);
    };

    const onPointerMove = (e: PointerEvent) => {
      updatePointer(e.clientX, e.clientY);
      if (dragging) {
        const dx = e.clientX - lastX;
        const dy = e.clientY - lastY;
        if (Math.hypot(dx, dy) > 2) dragMoved = true;
        orbitYaw = THREE.MathUtils.clamp(orbitYaw - dx * 0.006, -0.82, 0.82);
        orbitPitch = THREE.MathUtils.clamp(orbitPitch + dy * 0.005, 0.16, 0.68);
        lastX = e.clientX;
        lastY = e.clientY;
        idleTimer = 3.0;
      } else {
        const picked = pickTarget();
        if (picked !== activeHover) {
          activeHover = picked;
          setHoveredId(picked);
        }
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      if (canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
      if (dragging && !dragMoved) {
        updatePointer(e.clientX, e.clientY);
        const picked = pickTarget();
        if (picked) {
          playSfx('click', mutedRef.current);
          onSelectRef.current(picked);
        }
      }
      dragging = false;
    };

    const onPointerLeave = () => {
      if (!dragging && activeHover !== null) {
        activeHover = null;
        setHoveredId(null);
      }
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      orbitDist = THREE.MathUtils.clamp(orbitDist + e.deltaY * 0.006, 6.8, 15.8);
      idleTimer = 2.5;
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('pointerleave', onPointerLeave);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    engine.onResize((w, h) => {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });

    const targetLook = new THREE.Vector3(0, 1.45, -4.4);
    let rafId = 0;
    let lastNow = performance.now();
    let elapsed = 0;
    let lastReportedFps = 0;

    const tick = (now: number) => {
      rafId = requestAnimationFrame(tick);
      const dt = Math.min((now - lastNow) / 1000, 0.05);
      lastNow = now;
      elapsed += dt;

      if (!dragging) {
        if (idleTimer > 0) {
          idleTimer -= dt;
        } else {
          orbitYaw = Math.sin(elapsed * 0.14) * 0.24;
        }
      }

      const cx = targetLook.x + Math.sin(orbitYaw) * Math.cos(orbitPitch) * orbitDist;
      const cy = targetLook.y + Math.sin(orbitPitch) * orbitDist;
      const cz = targetLook.z + Math.cos(orbitYaw) * Math.cos(orbitPitch) * orbitDist;
      camera.position.set(cx, cy, cz);
      camera.lookAt(targetLook);

      for (let i = 0; i < pedestals.length; i += 1) {
        const p = pedestals[i];
        if (!p) continue;
        const isHovered = activeHover === p.spec.id;
        p.turntable.rotation.y += dt * (isHovered ? 1.15 : 0.36);

        const targetLift = isHovered ? 0.16 : 0;
        p.currentLift += (targetLift - p.currentLift) * Math.min(1, dt * 10);
        p.turntable.position.y = p.baseY + p.currentLift;

        p.ringMat.emissiveIntensity = isHovered ? 0.72 : 0.2;

        if (p.pongBall) {
          const swing = Math.sin(elapsed * 3.1);
          p.pongBall.position.x = swing * 0.48;
          p.pongBall.position.y = 0.62 + Math.abs(Math.cos(elapsed * 3.1)) * 0.28;
        }
        if (p.tdTurret) {
          p.tdTurret.rotation.y = Math.sin(elapsed * 1.4) * 0.55;
        }
        if (p.swarmRing) {
          p.swarmRing.rotation.y -= dt * 0.9;
        }
      }

      motes.rotation.y = elapsed * 0.018;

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
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('pointerleave', onPointerLeave);
      canvas.removeEventListener('wheel', onWheel);
      engineQualityFnRef.current = null;
      engine.dispose(scene, [], [sandstone.roughnessMap, sandstone.bumpMap, floorTex, tableTex]);
    };
  }, []);

  const hoveredSpec = PEDESTAL_SPECS.find((p) => p.id === hoveredId) ?? null;

  return (
    <div className="game-root hub-3d-wrap">
      <div className="game-canvas-wrap">
        <div
          ref={hostRef}
          className="webgl-host"
          aria-label="XQC 3D AI Arcade Showcase Gallery"
        />

        <div className="game-overlay hub-overlay-top">
          <div className="game-hud-row">
            <span className="game-badge">Sunlit Gallery · Drag to orbit · Click any pedestal</span>
            {hoveredSpec ? (
              <span className="game-badge">
                {hoveredSpec.label} — {hoveredSpec.subtitle}
              </span>
            ) : null}
          </div>
        </div>
      </div>

      <div className="hub-dock" role="navigation" aria-label="Quick launch arcade dock">
        {GAME_REGISTRY.map((spec) => {
          const entry = topScores[spec.slug];
          return (
            <button
              key={spec.slug}
              type="button"
              className="arcade-btn arcade-btn-primary hub-dock-btn"
              onClick={() => {
                playSfx('click', muted);
                onSelect(spec.slug);
              }}
            >
              <span>{spec.shortTitle}</span>
              <span className="game-badge">
                {entry ? `${entry.score} ${spec.scoreUnit}` : 'No score'}
              </span>
            </button>
          );
        })}

        <button
          type="button"
          className="arcade-btn arcade-btn-ghost hub-dock-btn"
          onClick={() => {
            playSfx('click', muted);
            onSelect('swarm');
          }}
        >
          <span>Swarm Board</span>
          <span className="game-badge">AI</span>
        </button>

        <button
          type="button"
          className="arcade-btn arcade-btn-ghost hub-dock-btn"
          onClick={() => {
            playSfx('click', muted);
            onSelect('translator');
          }}
        >
          <span>Prompt Translator</span>
          <span className="game-badge">Spec</span>
        </button>
      </div>
    </div>
  );
}
