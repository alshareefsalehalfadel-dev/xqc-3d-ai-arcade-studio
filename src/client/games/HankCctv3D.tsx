import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import type { HankCctvMetadata } from '../../shared/types.ts';
import { createManagedEngine, type ManagedEngine } from '../engine/Engine3D.ts';
import { createSterileTileTexture, createConcreteFloorTexture } from '../engine/textures.ts';
import { playSfx } from '../engine/sfx.ts';
import type { GameComponentProps } from './registry.ts';

type GamePhase = 'idle' | 'playing' | 'won' | 'lost';
type AnomalyKind = 'figure' | 'desk' | 'blackout' | 'door' | 'stalker';
type Wing = 'left' | 'right';

interface RoomDef {
  id: number;
  code: string;
  label: string;
  wing: Wing;
  offsetX: number;
  baseCamPos: [number, number, number];
  baseLookAt: [number, number, number];
  accentColor: number;
  anomalyKind: AnomalyKind;
}

const ROOMS: readonly RoomDef[] = [
  {
    id: 0,
    code: 'CAM 1',
    label: 'Macrodata Hall',
    wing: 'left',
    offsetX: 0,
    baseCamPos: [-4.2, 2.85, 5.2],
    baseLookAt: [0.4, 1.0, -1.6],
    accentColor: 0x3b6e6c,
    anomalyKind: 'figure',
  },
  {
    id: 1,
    code: 'CAM 2',
    label: 'Break Room',
    wing: 'left',
    offsetX: 40,
    baseCamPos: [4.0, 2.55, 4.9],
    baseLookAt: [0, 1.05, -1.2],
    accentColor: 0x6f5a44,
    anomalyKind: 'desk',
  },
  {
    id: 2,
    code: 'CAM 3',
    label: 'Wellness Corridor',
    wing: 'left',
    offsetX: 80,
    baseCamPos: [0, 2.35, 6.2],
    baseLookAt: [0, 1.25, -5.0],
    accentColor: 0x4c6e5d,
    anomalyKind: 'door',
  },
  {
    id: 3,
    code: 'CAM 4',
    label: 'Elevator Bay',
    wing: 'right',
    offsetX: 120,
    baseCamPos: [-3.4, 2.65, 5.3],
    baseLookAt: [0.5, 1.35, -3.5],
    accentColor: 0x56687a,
    anomalyKind: 'stalker',
  },
  {
    id: 4,
    code: 'CAM 5',
    label: 'Server Alcove',
    wing: 'right',
    offsetX: 160,
    baseCamPos: [0.2, 2.5, 5.6],
    baseLookAt: [0, 1.2, -3.4],
    accentColor: 0x446a5a,
    anomalyKind: 'blackout',
  },
  {
    id: 5,
    code: 'CAM 6',
    label: 'Director Office',
    wing: 'right',
    offsetX: 200,
    baseCamPos: [-3.9, 2.75, 5.0],
    baseLookAt: [0.2, 1.15, -1.8],
    accentColor: 0x5d576b,
    anomalyKind: 'figure',
  },
];

const SHIFT_DURATION_SEC = 75;
const HOUR_DURATION_SEC = SHIFT_DURATION_SEC / 6;

const CRT_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const CRT_FRAGMENT_SHADER = /* glsl */ `
  precision mediump float;
  uniform sampler2D tDiffuse;
  uniform float uTime;
  uniform vec2 uResolution;
  uniform float uGlitch;
  uniform float uAlert;
  uniform float uPowerLow;
  uniform float uBlackout;
  uniform float uCamSeed;
  varying vec2 vUv;

  float hash12(vec2 p) {
    vec3 p3 = fract(vec3(p.xyx) * 0.1031);
    p3 += dot(p3, p3.yzx + 33.33);
    return fract((p3.x + p3.y) * p3.z);
  }

  vec2 barrelDistort(vec2 uv) {
    vec2 cc = uv - 0.5;
    float dist = dot(cc, cc);
    return uv + cc * (dist * 0.085);
  }

  void main() {
    vec2 uv = barrelDistort(vUv);

    if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
      gl_FragColor = vec4(0.03, 0.04, 0.04, 1.0);
      return;
    }

    float tearBand = floor(uv.y * 28.0 + uTime * 22.0);
    float tearNoise = hash12(vec2(tearBand, uCamSeed + floor(uTime * 18.0)));
    float shift = (tearNoise - 0.5) * uGlitch * 0.065;
    vec2 sampleUv = vec2(clamp(uv.x + shift, 0.0, 1.0), uv.y);

    float chroma = 0.0018 + uGlitch * 0.011 + uAlert * 0.0028;
    float r = texture2D(tDiffuse, vec2(clamp(sampleUv.x + chroma, 0.0, 1.0), sampleUv.y)).r;
    float g = texture2D(tDiffuse, sampleUv).g;
    float b = texture2D(tDiffuse, vec2(clamp(sampleUv.x - chroma, 0.0, 1.0), sampleUv.y)).b;
    vec3 col = vec3(r, g, b);

    // Subtle phosphor corporate surveillance tint
    float luma = dot(col, vec3(0.299, 0.587, 0.114));
    vec3 phosphor = vec3(luma * 0.88, luma * 1.03, luma * 0.94);
    col = mix(col, phosphor, 0.38);

    // Scanlines
    float scan = sin(uv.y * uResolution.y * 1.45) * 0.5 + 0.5;
    col *= 0.88 + scan * 0.12;

    // Fine rolling refresh bar
    float bar = smoothstep(0.0, 0.12, abs(fract(uv.y - uTime * 0.14) - 0.5));
    col *= 0.93 + bar * 0.07;

    // Film grain / static burst
    float noise = hash12(uv * uResolution * 0.45 + vec2(uTime * 61.7, uCamSeed * 19.3));
    float grainStrength = 0.032 + uGlitch * 0.34 + uBlackout * 0.11;
    col += (noise - 0.5) * grainStrength;

    // Static snow mask on strong camera-switch glitch
    if (uGlitch > 0.35) {
      float snowMix = (uGlitch - 0.35) * 0.85;
      col = mix(col, vec3(noise * 0.85), snowMix);
    }

    // Subtle blackout & low-power dimming
    col *= (1.0 - uBlackout * 0.58);
    if (uPowerLow > 0.0) {
      float pulse = 0.5 + 0.5 * sin(uTime * 7.0);
      col = mix(col, col * vec3(1.12, 0.84, 0.78), uPowerLow * pulse * 0.42);
    }

    // Anomaly alert edge warmth
    vec2 edge = uv - 0.5;
    float edgeDist = length(edge);
    float alertVignette = smoothstep(0.38, 0.82, edgeDist) * uAlert;
    col = mix(col, vec3(0.48, 0.12, 0.1), alertVignette * 0.55);

    // Classic CRT vignette
    float vig = 1.0 - dot(edge * 1.25, edge * 1.25) * 0.55;
    col *= clamp(vig, 0.32, 1.0);

    gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
  }
`;

interface RoomRuntime {
  def: RoomDef;
  group: THREE.Group;
  blastDoor: THREE.Mesh;
  blastDoorTargetY: number;
  ceilingStripMat: THREE.MeshBasicMaterial;
  anomalyRoot: THREE.Group;
  anomalyDoorMat?: THREE.MeshBasicMaterial;
  anomalyDoorPanel?: THREE.Mesh;
  anomalyBasePos: THREE.Vector3;
  anomalyBaseRotY: number;
  animatedParts: THREE.Object3D[];
  serverLedMats: THREE.MeshBasicMaterial[];
  clockHand?: THREE.Object3D;
}

interface ActiveAnomaly {
  roomId: number;
  kind: AnomalyKind;
  severity: number; // 0..1
  ageSec: number;
}

interface SimState {
  phase: GamePhase;
  activeCam: number;
  elapsedSec: number;
  power: number;
  threat: number;
  leftDoorSealed: boolean;
  rightDoorSealed: boolean;
  score: number;
  anomaliesCleared: number;
  glitchTimer: number;
  nextSpawnTimer: number;
  anomalies: Map<number, ActiveAnomaly>;
  completedEmitted: boolean;
  lastHudSync: number;
  lastScoreEmitted: number;
  lastFpsEmitted: number;
  pointerOffsetX: number;
  pointerOffsetY: number;
  alarmCooldown: number;
  powerOutTimer: number;
}

interface HudSnapshot {
  phase: GamePhase;
  activeCam: number;
  clockText: string;
  hourReached: number;
  powerPct: number;
  threatPct: number;
  score: number;
  anomaliesCleared: number;
  leftDoorSealed: boolean;
  rightDoorSealed: boolean;
  alertRooms: number[];
  activeAnomalyKind: AnomalyKind | null;
  statusNote: string;
}

function formatShiftClock(elapsedSec: number): string {
  const clamped = Math.min(SHIFT_DURATION_SEC, Math.max(0, elapsedSec));
  const totalMinutes = Math.floor((clamped / SHIFT_DURATION_SEC) * 360);
  const hourNum = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  const displayHour = hourNum === 0 ? 12 : hourNum;
  return `${displayHour}:${String(mins).padStart(2, '0')} AM`;
}

function createFigureMesh(): THREE.Group {
  const g = new THREE.Group();
  const darkMat = new THREE.MeshStandardMaterial({
    color: 0x0d1014,
    roughness: 0.9,
    metalness: 0.08,
  });
  const eyeMat = new THREE.MeshBasicMaterial({ color: 0xbac7bf });

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.56, 1.05, 0.28), darkMat);
  torso.position.y = 1.18;
  g.add(torso);

  const head = new THREE.Mesh(new THREE.SphereGeometry(0.19, 10, 8), darkMat);
  head.position.y = 1.9;
  g.add(head);

  const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.68, 0.2), darkMat);
  leftLeg.position.set(-0.15, 0.34, 0);
  g.add(leftLeg);

  const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.68, 0.2), darkMat);
  rightLeg.position.set(0.15, 0.34, 0);
  g.add(rightLeg);

  const leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.82, 0.16), darkMat);
  leftArm.position.set(-0.36, 1.15, 0);
  leftArm.rotation.z = 0.08;
  g.add(leftArm);

  const rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.82, 0.16), darkMat);
  rightArm.position.set(0.36, 1.15, 0);
  rightArm.rotation.z = -0.08;
  g.add(rightArm);

  const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.025, 0.02), eyeMat);
  eyeL.position.set(-0.07, 1.92, 0.18);
  g.add(eyeL);
  const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.025, 0.02), eyeMat);
  eyeR.position.set(0.07, 1.92, 0.18);
  g.add(eyeR);

  return g;
}

function createDeskCluster(
  deskMat: THREE.Material,
  metalMat: THREE.Material,
  crtCaseMat: THREE.Material,
  crtScreenMat: THREE.Material,
): THREE.Group {
  const g = new THREE.Group();
  const top = new THREE.Mesh(new THREE.BoxGeometry(1.65, 0.08, 0.88), deskMat);
  top.position.y = 0.78;
  top.castShadow = true;
  top.receiveShadow = true;
  g.add(top);

  const legGeo = new THREE.BoxGeometry(0.07, 0.76, 0.07);
  const offsets: Array<[number, number]> = [
    [-0.72, -0.34],
    [0.72, -0.34],
    [-0.72, 0.34],
    [0.72, 0.34],
  ];
  for (const [lx, lz] of offsets) {
    const leg = new THREE.Mesh(legGeo, metalMat);
    leg.position.set(lx, 0.38, lz);
    g.add(leg);
  }

  // Retro CRT monitor
  const crtBody = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.38, 0.42), crtCaseMat);
  crtBody.position.set(0, 1.02, -0.14);
  crtBody.castShadow = true;
  g.add(crtBody);

  const crtScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.38, 0.27), crtScreenMat);
  crtScreen.position.set(0, 1.03, 0.075);
  g.add(crtScreen);

  const kb = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.04, 0.18), crtCaseMat);
  kb.position.set(0, 0.84, 0.22);
  g.add(kb);

  // Chair
  const seat = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.07, 0.46), metalMat);
  seat.position.set(0, 0.48, 0.78);
  g.add(seat);
  const back = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.5, 0.06), metalMat);
  back.position.set(0, 0.75, 0.99);
  g.add(back);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 0.44, 6), metalMat);
  stem.position.set(0, 0.24, 0.78);
  g.add(stem);

  return g;
}

function buildRooms(scene: THREE.Scene): {
  rooms: RoomRuntime[];
  sharedTextures: THREE.Texture[];
} {
  const tileTex = createSterileTileTexture(5, 5);
  const concreteTex = createConcreteFloorTexture(4, 4);

  const floorMat = new THREE.MeshStandardMaterial({
    map: tileTex,
    roughness: 0.78,
    metalness: 0.04,
    color: 0xc8d2d0,
  });
  const corridorFloorMat = new THREE.MeshStandardMaterial({
    map: tileTex,
    roughness: 0.65,
    metalness: 0.06,
    color: 0xd9e1e0,
  });
  const concreteMat = new THREE.MeshStandardMaterial({
    map: concreteTex,
    roughness: 0.85,
    metalness: 0.08,
  });
  const wallMat = new THREE.MeshStandardMaterial({
    color: 0xc8cfd1,
    roughness: 0.88,
    metalness: 0.02,
  });
  const wainscotMat = new THREE.MeshStandardMaterial({
    color: 0x3b494e,
    roughness: 0.72,
    metalness: 0.12,
  });
  const ceilingMat = new THREE.MeshStandardMaterial({
    color: 0x9aa4a7,
    roughness: 0.95,
  });
  const deskMat = new THREE.MeshStandardMaterial({
    color: 0xe3e7e5,
    roughness: 0.55,
    metalness: 0.08,
  });
  const woodTableMat = new THREE.MeshStandardMaterial({
    color: 0x5c4330,
    roughness: 0.62,
    metalness: 0.05,
  });
  const obsidianMat = new THREE.MeshStandardMaterial({
    color: 0x20262b,
    roughness: 0.34,
    metalness: 0.48,
  });
  const metalMat = new THREE.MeshStandardMaterial({
    color: 0x4b555c,
    roughness: 0.42,
    metalness: 0.68,
  });
  const brushedSteelMat = new THREE.MeshStandardMaterial({
    color: 0x89949b,
    roughness: 0.32,
    metalness: 0.78,
  });
  const blastDoorMat = new THREE.MeshStandardMaterial({
    color: 0x353c42,
    roughness: 0.38,
    metalness: 0.8,
  });
  const blastHazardMat = new THREE.MeshStandardMaterial({
    color: 0xb8862b,
    roughness: 0.55,
    metalness: 0.25,
  });
  const crtCaseMat = new THREE.MeshStandardMaterial({
    color: 0xb8bdb7,
    roughness: 0.6,
    metalness: 0.12,
  });
  const crtScreenMat = new THREE.MeshBasicMaterial({ color: 0x4a7f6c });
  const dividerMat = new THREE.MeshStandardMaterial({
    color: 0x3a645d,
    roughness: 0.82,
    metalness: 0.05,
  });
  const glassMat = new THREE.MeshStandardMaterial({
    color: 0x95b6ba,
    roughness: 0.14,
    metalness: 0.15,
    transparent: true,
    opacity: 0.36,
  });
  const plantFoliageMat = new THREE.MeshStandardMaterial({
    color: 0x3f5d47,
    roughness: 0.85,
  });
  const rackMat = new THREE.MeshStandardMaterial({
    color: 0x1d2329,
    roughness: 0.48,
    metalness: 0.65,
  });

  const rooms: RoomRuntime[] = [];

  for (const def of ROOMS) {
    const group = new THREE.Group();
    group.position.set(def.offsetX, 0, 0);
    scene.add(group);

    const w = def.id === 2 ? 6.4 : 12.0;
    const d = def.id === 2 ? 15.0 : 12.0;
    const h = 4.0;

    // Floor & ceiling
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d),
      def.id === 2 ? corridorFloorMat : def.id === 4 ? concreteMat : floorMat,
    );
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    group.add(floor);

    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(w, d), ceilingMat);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.y = h;
    group.add(ceiling);

    // Walls
    const backWall = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.3), wallMat);
    backWall.position.set(0, h / 2, -d / 2);
    backWall.receiveShadow = true;
    group.add(backWall);

    const frontWall = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.3), wallMat);
    frontWall.position.set(0, h / 2, d / 2);
    group.add(frontWall);

    const leftWall = new THREE.Mesh(new THREE.BoxGeometry(0.3, h, d), wallMat);
    leftWall.position.set(-w / 2, h / 2, 0);
    leftWall.receiveShadow = true;
    group.add(leftWall);

    const rightWall = new THREE.Mesh(new THREE.BoxGeometry(0.3, h, d), wallMat);
    rightWall.position.set(w / 2, h / 2, 0);
    rightWall.receiveShadow = true;
    group.add(rightWall);

    // Baseboard wainscot strip
    const wainBack = new THREE.Mesh(new THREE.BoxGeometry(w, 0.9, 0.34), wainscotMat);
    wainBack.position.set(0, 0.45, -d / 2);
    group.add(wainBack);
    const wainLeft = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.9, d), wainscotMat);
    wainLeft.position.set(-w / 2, 0.45, 0);
    group.add(wainLeft);
    const wainRight = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.9, d), wainscotMat);
    wainRight.position.set(w / 2, 0.45, 0);
    group.add(wainRight);

    // Ceiling fluorescent light strips
    const ceilingStripMat = new THREE.MeshBasicMaterial({ color: 0xe6f0ee });
    const stripCount = def.id === 2 ? 3 : 2;
    for (let s = 0; s < stripCount; s++) {
      const sz = stripCount === 3 ? -4.2 + s * 4.2 : -2.6 + s * 5.2;
      const strip = new THREE.Mesh(
        new THREE.BoxGeometry(def.id === 2 ? 2.4 : 5.4, 0.12, 0.42),
        ceilingStripMat,
      );
      strip.position.set(0, h - 0.08, sz);
      group.add(strip);
    }

    // Blast door frame on wing side wall (visibly slams down when wing sealed!)
    const doorSide = def.wing === 'left' ? -1 : 1;
    const doorFrameX = doorSide * (w / 2 - 0.28);
    const doorZ = def.id === 2 ? 1.5 : 0.6;
    const frameTop = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.38, 2.7), metalMat);
    frameTop.position.set(doorFrameX, 3.05, doorZ);
    group.add(frameTop);

    const frameL = new THREE.Mesh(new THREE.BoxGeometry(0.45, 3.1, 0.26), metalMat);
    frameL.position.set(doorFrameX, 1.55, doorZ - 1.28);
    group.add(frameL);
    const frameR = new THREE.Mesh(new THREE.BoxGeometry(0.45, 3.1, 0.26), metalMat);
    frameR.position.set(doorFrameX, 1.55, doorZ + 1.28);
    group.add(frameR);

    const blastDoor = new THREE.Mesh(new THREE.BoxGeometry(0.26, 2.95, 2.38), blastDoorMat);
    const hazardStripe = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.22, 2.36), blastHazardMat);
    hazardStripe.position.y = -1.25;
    blastDoor.add(hazardStripe);
    // Open position sits tucked above frame
    blastDoor.position.set(doorFrameX, 4.15, doorZ);
    group.add(blastDoor);

    const anomalyRoot = new THREE.Group();
    anomalyRoot.visible = false;
    group.add(anomalyRoot);

    const animatedParts: THREE.Object3D[] = [];
    const serverLedMats: THREE.MeshBasicMaterial[] = [];
    let anomalyDoorMat: THREE.MeshBasicMaterial | undefined;
    let anomalyDoorPanel: THREE.Mesh | undefined;
    let clockHand: THREE.Object3D | undefined;
    const anomalyBasePos = new THREE.Vector3(0, 0, -2.5);
    let anomalyBaseRotY = 0;

    // Room-specific architecture & anomaly prop
    if (def.id === 0) {
      // CAM 1: Macrodata Hall
      const div1 = new THREE.Mesh(new THREE.BoxGeometry(4.2, 1.18, 0.14), dividerMat);
      div1.position.set(0.3, 0.59, -1.6);
      group.add(div1);
      const div2 = new THREE.Mesh(new THREE.BoxGeometry(0.14, 1.18, 3.4), dividerMat);
      div2.position.set(0.3, 0.59, -1.6);
      group.add(div2);

      const deskPositions: Array<[number, number, number]> = [
        [-0.9, -2.4, 0],
        [1.5, -2.4, 0],
        [-0.9, -0.8, Math.PI],
        [1.5, -0.8, Math.PI],
      ];
      for (const [dx, dz, ry] of deskPositions) {
        const dMesh = createDeskCluster(deskMat, metalMat, crtCaseMat, crtScreenMat);
        dMesh.position.set(dx, 0, dz);
        dMesh.rotation.y = ry;
        group.add(dMesh);
      }

      // Potted minimalist plant
      const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.22, 0.5, 8), deskMat);
      pot.position.set(4.5, 0.25, -4.4);
      group.add(pot);
      const bush = new THREE.Mesh(new THREE.DodecahedronGeometry(0.55, 0), plantFoliageMat);
      bush.position.set(4.5, 0.98, -4.4);
      group.add(bush);

      // Filing cabinet
      const cab = new THREE.Mesh(new THREE.BoxGeometry(0.8, 1.65, 0.58), brushedSteelMat);
      cab.position.set(-4.6, 0.825, -5.1);
      group.add(cab);

      // Anomaly: shadow figure stepping down center aisle toward camera
      const fig = createFigureMesh();
      anomalyRoot.add(fig);
      anomalyBasePos.set(0.2, 0, -4.6);
      anomalyBaseRotY = -0.35;
      anomalyRoot.position.copy(anomalyBasePos);
    } else if (def.id === 1) {
      // CAM 2: Break Room
      const carpet = new THREE.Mesh(
        new THREE.BoxGeometry(6.8, 0.04, 4.4),
        new THREE.MeshStandardMaterial({ color: 0x612b29, roughness: 0.95 }),
      );
      carpet.position.set(0, 0.02, -1.2);
      carpet.receiveShadow = true;
      group.add(carpet);

      const table = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.14, 1.4), woodTableMat);
      table.position.set(0, 0.78, -1.2);
      table.castShadow = true;
      group.add(table);
      const pedL = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.75, 0.95), obsidianMat);
      pedL.position.set(-1.1, 0.375, -1.2);
      group.add(pedL);
      const pedR = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.75, 0.95), obsidianMat);
      pedR.position.set(1.1, 0.375, -1.2);
      group.add(pedR);

      // Chairs facing table
      for (const side of [-1, 1]) {
        const chair = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.88, 0.55), metalMat);
        chair.position.set(0, 0.44, -1.2 + side * 1.15);
        group.add(chair);
      }

      // Water cooler
      const cooler = new THREE.Mesh(new THREE.BoxGeometry(0.45, 1.1, 0.45), deskMat);
      cooler.position.set(-4.3, 0.55, -4.6);
      group.add(cooler);
      const jug = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.18, 0.48, 10), glassMat);
      jug.position.set(-4.3, 1.34, -4.6);
      group.add(jug);

      // Wall clock
      const clockRim = new THREE.Mesh(new THREE.CylinderGeometry(0.44, 0.44, 0.08, 18), obsidianMat);
      clockRim.rotation.x = Math.PI / 2;
      clockRim.position.set(0, 2.75, -5.8);
      group.add(clockRim);
      const clockFace = new THREE.Mesh(new THREE.CircleGeometry(0.38, 18), deskMat);
      clockFace.position.set(0, 2.75, -5.75);
      group.add(clockFace);
      clockHand = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.28, 0.03), obsidianMat);
      clockHand.position.set(0, 2.75, -5.72);
      group.add(clockHand);

      // Anomaly: floating tipped terminal desk
      const floated = createDeskCluster(deskMat, metalMat, crtCaseMat, crtScreenMat);
      floated.position.set(0, 0, 0);
      anomalyRoot.add(floated);
      anomalyBasePos.set(0.2, 1.35, -1.8);
      anomalyRoot.position.copy(anomalyBasePos);
    } else if (def.id === 2) {
      // CAM 3: Wellness Corridor
      // Perspective wall ribs & frosted glass partitions
      for (let i = -2; i <= 2; i++) {
        const z = i * 2.6;
        const ribL = new THREE.Mesh(new THREE.BoxGeometry(0.22, h, 0.28), brushedSteelMat);
        ribL.position.set(-2.95, h / 2, z);
        group.add(ribL);
        const ribR = new THREE.Mesh(new THREE.BoxGeometry(0.22, h, 0.28), brushedSteelMat);
        ribR.position.set(2.95, h / 2, z);
        group.add(ribR);
      }
      const glassPart = new THREE.Mesh(new THREE.BoxGeometry(0.08, 2.5, 4.2), glassMat);
      glassPart.position.set(-1.55, 1.25, -2.1);
      group.add(glassPart);

      // Minimalist bench & bonsai
      const bench = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.45, 2.2), woodTableMat);
      bench.position.set(2.2, 0.225, -0.8);
      group.add(bench);

      const planter = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.28, 0.48, 8), obsidianMat);
      planter.position.set(-2.2, 0.24, -4.4);
      group.add(planter);
      const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.42, 8, 6), plantFoliageMat);
      canopy.position.set(-2.2, 0.85, -4.4);
      group.add(canopy);

      // End corridor anomaly doorway
      const endFrame = new THREE.Mesh(new THREE.BoxGeometry(2.1, 2.85, 0.26), metalMat);
      endFrame.position.set(0, 1.425, -7.25);
      group.add(endFrame);

      anomalyDoorMat = new THREE.MeshBasicMaterial({ color: 0x1a1f22 });
      const glowBack = new THREE.Mesh(new THREE.PlaneGeometry(1.72, 2.56), anomalyDoorMat);
      glowBack.position.set(0, 1.29, -7.28);
      group.add(glowBack);

      anomalyDoorPanel = new THREE.Mesh(new THREE.BoxGeometry(1.74, 2.56, 0.12), brushedSteelMat);
      anomalyDoorPanel.position.set(0, 1.29, -7.12);
      group.add(anomalyDoorPanel);

      // Anomaly marker: crimson light-spill veil & eerie silhouette inside door slit
      const silhouette = createFigureMesh();
      silhouette.scale.set(0.9, 0.96, 0.9);
      anomalyRoot.add(silhouette);
      anomalyBasePos.set(0, 0, -6.5);
      anomalyRoot.position.copy(anomalyBasePos);
    } else if (def.id === 3) {
      // CAM 4: Elevator Bay
      const elevSurround = new THREE.Mesh(new THREE.BoxGeometry(4.6, 3.2, 0.42), obsidianMat);
      elevSurround.position.set(0, 1.6, -5.65);
      group.add(elevSurround);

      const elevDoorL = new THREE.Mesh(new THREE.BoxGeometry(1.22, 2.65, 0.14), brushedSteelMat);
      elevDoorL.position.set(-0.66, 1.325, -5.42);
      group.add(elevDoorL);
      const elevDoorR = new THREE.Mesh(new THREE.BoxGeometry(1.22, 2.65, 0.14), brushedSteelMat);
      elevDoorR.position.set(0.66, 1.325, -5.42);
      group.add(elevDoorR);

      const floorSign = new THREE.Mesh(
        new THREE.BoxGeometry(0.9, 0.28, 0.12),
        new THREE.MeshBasicMaterial({ color: 0xb9853b }),
      );
      floorSign.position.set(0, 2.95, -5.36);
      group.add(floorSign);

      // Reception podium & stanchions
      const podium = new THREE.Mesh(new THREE.BoxGeometry(1.4, 1.05, 0.65), woodTableMat);
      podium.position.set(-2.6, 0.525, -1.6);
      group.add(podium);

      for (const sx of [-2.2, 2.2]) {
        const post = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.92, 8), brushedSteelMat);
        post.position.set(sx, 0.46, -3.5);
        group.add(post);
        const base = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.06, 8), obsidianMat);
        base.position.set(sx, 0.03, -3.5);
        group.add(base);
      }

      // Partition pillar where stalker peeks out
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.9, h, 0.9), wallMat);
      pillar.position.set(2.8, h / 2, -2.6);
      group.add(pillar);

      const stalker = createFigureMesh();
      anomalyRoot.add(stalker);
      anomalyBasePos.set(2.05, 0, -2.45);
      anomalyBaseRotY = -0.6;
      anomalyRoot.position.copy(anomalyBasePos);
    } else if (def.id === 4) {
      // CAM 5: Server Alcove
      for (const side of [-1, 1]) {
        for (let r = 0; r < 3; r++) {
          const rz = -3.6 + r * 2.1;
          const rack = new THREE.Mesh(new THREE.BoxGeometry(1.3, 2.55, 1.35), rackMat);
          rack.position.set(side * 2.6, 1.275, rz);
          rack.castShadow = true;
          group.add(rack);

          for (let l = 0; l < 4; l++) {
            const ledMat = new THREE.MeshBasicMaterial({
              color: (r + l) % 3 === 0 ? 0xc08a38 : 0x4da072,
            });
            serverLedMats.push(ledMat);
            const ledBar = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.07, 0.65), ledMat);
            ledBar.position.set(side * 1.92, 0.72 + l * 0.44, rz);
            group.add(ledBar);
          }
        }
      }
      // Overhead cable tray
      const tray = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.14, 9.2), metalMat);
      tray.position.set(0, 3.25, -1.0);
      group.add(tray);

      // Mobile CRT cart
      const cart = createDeskCluster(obsidianMat, metalMat, crtCaseMat, crtScreenMat);
      cart.scale.set(0.75, 0.9, 0.75);
      cart.position.set(0, 0, -3.5);
      group.add(cart);
      animatedParts.push(cart);

      const anomalyFig = createFigureMesh();
      anomalyRoot.add(anomalyFig);
      anomalyBasePos.set(0, 0, -4.4);
      anomalyRoot.position.copy(anomalyBasePos);
    } else {
      // CAM 6: Director Office
      const dirTable = new THREE.Mesh(new THREE.BoxGeometry(4.6, 0.18, 2.0), obsidianMat);
      dirTable.position.set(0.2, 0.82, -1.6);
      dirTable.castShadow = true;
      group.add(dirTable);

      const leg1 = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.76, 1.3), metalMat);
      leg1.position.set(-1.3, 0.38, -1.6);
      group.add(leg1);
      const leg2 = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.76, 1.3), metalMat);
      leg2.position.set(1.7, 0.38, -1.6);
      group.add(leg2);

      // Executive high-back chair
      const execSeat = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.12, 0.65), obsidianMat);
      execSeat.position.set(0.2, 0.52, -3.05);
      group.add(execSeat);
      const execBack = new THREE.Mesh(new THREE.BoxGeometry(0.72, 1.15, 0.12), obsidianMat);
      execBack.position.set(0.2, 1.12, -3.34);
      group.add(execBack);

      // Minimalist glass wall divider & monolith plaque
      const glassWall = new THREE.Mesh(new THREE.BoxGeometry(5.2, 3.0, 0.1), glassMat);
      glassWall.position.set(-3.1, 1.5, -5.2);
      group.add(glassWall);

      const plaque = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.3, 0.12), brushedSteelMat);
      plaque.position.set(0.2, 2.25, -5.78);
      group.add(plaque);

      const monolith = new THREE.Mesh(new THREE.BoxGeometry(0.45, 0.85, 0.35), deskMat);
      monolith.position.set(0.2, 1.32, -1.6);
      group.add(monolith);

      const dirFig = createFigureMesh();
      anomalyRoot.add(dirFig);
      anomalyBasePos.set(0.2, 0, -4.4);
      anomalyRoot.position.copy(anomalyBasePos);
    }

    rooms.push({
      def,
      group,
      blastDoor,
      blastDoorTargetY: 4.15,
      ceilingStripMat,
      anomalyRoot,
      anomalyDoorMat,
      anomalyDoorPanel,
      anomalyBasePos,
      anomalyBaseRotY,
      animatedParts,
      serverLedMats,
      clockHand,
    });
  }

  return {
    rooms,
    sharedTextures: [tileTex, concreteTex],
  };
}

export function HankCctv3D({
  quality,
  muted,
  onRunComplete,
  onScoreChange,
  onFpsChange,
}: GameComponentProps<HankCctvMetadata>) {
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
  const rtRef = useRef<THREE.WebGLRenderTarget | null>(null);

  const simRef = useRef<SimState>({
    phase: 'idle',
    activeCam: 0,
    elapsedSec: 0,
    power: 100,
    threat: 0,
    leftDoorSealed: false,
    rightDoorSealed: false,
    score: 0,
    anomaliesCleared: 0,
    glitchTimer: 0.2,
    nextSpawnTimer: 3.5,
    anomalies: new Map(),
    completedEmitted: false,
    lastHudSync: 0,
    lastScoreEmitted: -1,
    lastFpsEmitted: -1,
    pointerOffsetX: 0,
    pointerOffsetY: 0,
    alarmCooldown: 0,
    powerOutTimer: 0,
  });

  const [hud, setHud] = useState<HudSnapshot>({
    phase: 'idle',
    activeCam: 0,
    clockText: '12:00 AM',
    hourReached: 0,
    powerPct: 100,
    threatPct: 0,
    score: 0,
    anomaliesCleared: 0,
    leftDoorSealed: false,
    rightDoorSealed: false,
    alertRooms: [],
    activeAnomalyKind: null,
    statusNote: 'Monitor all 6 rooms until 6:00 AM',
  });

  const syncHud = useCallback((s: SimState, noteOverride?: string) => {
    const activeAnomaly = s.anomalies.get(s.activeCam) ?? null;
    const hourReached = Math.min(6, Math.floor(s.elapsedSec / HOUR_DURATION_SEC));
    let statusNote = noteOverride ?? 'Feeds nominal';
    if (!noteOverride) {
      if (s.phase === 'idle') statusNote = 'Press Start Shift to begin 12:00 AM monitoring';
      else if (s.phase === 'won') statusNote = 'Shift complete — facility cleared to 6:00 AM';
      else if (s.phase === 'lost') statusNote = 'Containment breach — sector offline';
      else if (s.power <= 0) statusNote = 'POWER DEPLETED — doors forced open';
      else if (activeAnomaly) statusNote = `ANOMALY DETECTED: ${activeAnomaly.kind.toUpperCase()} — press Space to purge`;
      else if (s.anomalies.size > 0) statusNote = `${s.anomalies.size} active anomaly alert${s.anomalies.size > 1 ? 's' : ''}`;
    }
    setHud({
      phase: s.phase,
      activeCam: s.activeCam,
      clockText: formatShiftClock(s.elapsedSec),
      hourReached,
      powerPct: Math.max(0, Math.round(s.power)),
      threatPct: Math.min(100, Math.round(s.threat)),
      score: Math.round(s.score),
      anomaliesCleared: s.anomaliesCleared,
      leftDoorSealed: s.leftDoorSealed,
      rightDoorSealed: s.rightDoorSealed,
      alertRooms: Array.from(s.anomalies.keys()).sort((a, b) => a - b),
      activeAnomalyKind: activeAnomaly ? activeAnomaly.kind : null,
      statusNote,
    });
  }, []);

  const startShift = useCallback(() => {
    const s = simRef.current;
    s.phase = 'playing';
    s.activeCam = 0;
    s.elapsedSec = 0;
    s.power = 100;
    s.threat = 0;
    s.leftDoorSealed = false;
    s.rightDoorSealed = false;
    s.score = 0;
    s.anomaliesCleared = 0;
    s.glitchTimer = 0.25;
    s.nextSpawnTimer = 3.2;
    s.anomalies.clear();
    s.completedEmitted = false;
    s.lastScoreEmitted = -1;
    s.alarmCooldown = 0;
    s.powerOutTimer = 0;
    playSfx('click', mutedRef.current);
    onScoreChangeRef.current?.(0);
    syncHud(s, 'Shift started — watch CAM 1–6');
  }, [syncHud]);

  const switchCam = useCallback(
    (camId: number) => {
      const s = simRef.current;
      if (camId < 0 || camId >= ROOMS.length) return;
      if (s.activeCam === camId) return;
      s.activeCam = camId;
      s.glitchTimer = 0.22;
      playSfx('click', mutedRef.current);
      syncHud(s);
    },
    [syncHud],
  );

  const toggleDoor = useCallback(
    (wing: Wing) => {
      const s = simRef.current;
      if (s.phase !== 'playing') return;
      if (s.power <= 0.5) {
        playSfx('alarm', mutedRef.current);
        syncHud(s, 'Insufficient power to actuate blast doors');
        return;
      }
      if (wing === 'left') s.leftDoorSealed = !s.leftDoorSealed;
      else s.rightDoorSealed = !s.rightDoorSealed;
      s.glitchTimer = Math.max(s.glitchTimer, 0.08);
      playSfx('door', mutedRef.current);
      syncHud(s, `${wing === 'left' ? 'Left' : 'Right'} wing blast doors ${(wing === 'left' ? s.leftDoorSealed : s.rightDoorSealed) ? 'SEALED' : 'OPEN'}`);
    },
    [syncHud],
  );

  const purgeActiveAnomaly = useCallback(() => {
    const s = simRef.current;
    if (s.phase !== 'playing') return;
    if (s.power <= 1) {
      playSfx('alarm', mutedRef.current);
      syncHud(s, 'Power exhausted — purge offline');
      return;
    }
    const found = s.anomalies.get(s.activeCam);
    if (!found) {
      s.power = Math.max(0, s.power - 1.5);
      s.glitchTimer = Math.max(s.glitchTimer, 0.1);
      playSfx('click', mutedRef.current);
      syncHud(s, 'No anomaly on current camera (-1.5% power)');
      return;
    }
    s.anomalies.delete(s.activeCam);
    s.power = Math.max(0, s.power - 4);
    s.anomaliesCleared = Math.min(60, s.anomaliesCleared + 1);
    s.threat = Math.max(0, s.threat - 10);
    s.score = Math.min(30000, s.score + 180 + Math.round((1 - found.severity) * 90));
    s.glitchTimer = 0.36;
    playSfx('purge', mutedRef.current);
    onScoreChangeRef.current?.(Math.round(s.score));
    syncHud(s, `${ROOMS[s.activeCam]?.code ?? 'CAM'} purged (+${180 + Math.round((1 - found.severity) * 90)} pts)`);
  }, [syncHud]);

  useEffect(() => {
    engineRef.current?.setQuality(quality);
    if (rtRef.current) {
      const rw = quality === 'high' ? 960 : 640;
      const rh = quality === 'high' ? 540 : 360;
      rtRef.current.setSize(rw, rh);
    }
  }, [quality]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.code.startsWith('Digit')) {
        const digit = Number(e.code.slice(5));
        if (digit >= 1 && digit <= 6) {
          switchCam(digit - 1);
          return;
        }
      }
      if (e.code === 'KeyQ') {
        toggleDoor('left');
      } else if (e.code === 'KeyE') {
        toggleDoor('right');
      } else if (e.code === 'Space') {
        e.preventDefault();
        if (simRef.current.phase === 'idle') startShift();
        else purgeActiveAnomaly();
      } else if (e.code === 'KeyR') {
        startShift();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [purgeActiveAnomaly, startShift, switchCam, toggleDoor]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const engine = createManagedEngine(host, qualityRef.current);
    engineRef.current = engine;

    const worldScene = new THREE.Scene();
    worldScene.background = new THREE.Color(0x161c20);
    worldScene.fog = new THREE.FogExp2(0x1b2326, 0.042);

    // Low-cost shared lighting rig moved dynamically to active room
    const hemi = new THREE.HemisphereLight(0xdce8e6, 0x3b4448, 1.05);
    worldScene.add(hemi);

    const dirLight = new THREE.DirectionalLight(0xeef5f3, 1.15);
    dirLight.position.set(4, 7, 5);
    dirLight.castShadow = true;
    dirLight.shadow.mapSize.set(512, 512);
    dirLight.shadow.camera.near = 0.5;
    dirLight.shadow.camera.far = 26;
    const d = 8;
    dirLight.shadow.camera.left = -d;
    dirLight.shadow.camera.right = d;
    dirLight.shadow.camera.top = d;
    dirLight.shadow.camera.bottom = -d;
    worldScene.add(dirLight);
    worldScene.add(dirLight.target);

    const roomPoint = new THREE.PointLight(0xdaf0ea, 18, 16, 1.4);
    roomPoint.position.set(0, 3.2, -1.2);
    worldScene.add(roomPoint);

    const { rooms, sharedTextures } = buildRooms(worldScene);

    const cam = new THREE.PerspectiveCamera(58, 16 / 9, 0.1, 40);

    // Offscreen WebGLRenderTarget + CRT Shader Post Pass
    const rtW = qualityRef.current === 'high' ? 960 : 640;
    const rtH = qualityRef.current === 'high' ? 540 : 360;
    const renderTarget = new THREE.WebGLRenderTarget(rtW, rtH, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      format: THREE.RGBAFormat,
    });
    rtRef.current = renderTarget;

    const postScene = new THREE.Scene();
    const postCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const crtMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: renderTarget.texture },
        uTime: { value: 0 },
        uResolution: { value: new THREE.Vector2(rtW, rtH) },
        uGlitch: { value: 0 },
        uAlert: { value: 0 },
        uPowerLow: { value: 0 },
        uBlackout: { value: 0 },
        uCamSeed: { value: 1.0 },
      },
      vertexShader: CRT_VERTEX_SHADER,
      fragmentShader: CRT_FRAGMENT_SHADER,
      depthWrite: false,
      depthTest: false,
    });
    const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), crtMat);
    postScene.add(quad);

    const onPointerMove = (e: PointerEvent) => {
      const rect = host.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      simRef.current.pointerOffsetX = ((e.clientX - rect.left) / rect.width - 0.5) * 2;
      simRef.current.pointerOffsetY = ((e.clientY - rect.top) / rect.height - 0.5) * 2;
    };
    host.addEventListener('pointermove', onPointerMove);

    let rafId = 0;
    let lastMs = performance.now();
    let totalTime = 0;

    const finishRun = (won: boolean) => {
      const s = simRef.current;
      if (s.completedEmitted) return;
      s.completedEmitted = true;
      s.phase = won ? 'won' : 'lost';
      const hourReached = won ? 6 : Math.min(5, Math.floor(s.elapsedSec / HOUR_DURATION_SEC));
      const powerLeftPct = Math.max(0, Math.min(100, Math.round(s.power)));
      if (won) {
        s.score = Math.min(30000, Math.round(s.score + 1200 + powerLeftPct * 15));
        playSfx('score', mutedRef.current);
      } else {
        s.score = Math.min(30000, Math.round(s.score + hourReached * 120));
        playSfx('alarm', mutedRef.current);
      }
      onScoreChangeRef.current?.(Math.round(s.score));
      onRunCompleteRef.current(Math.round(s.score), {
        survivedTo6AM: won,
        hourReached,
        anomaliesCleared: Math.min(60, s.anomaliesCleared),
        powerLeftPct,
      });
      syncHud(s);
    };

    const tick = (nowMs: number) => {
      rafId = requestAnimationFrame(tick);
      const dt = Math.min((nowMs - lastMs) / 1000, 0.05);
      lastMs = nowMs;
      totalTime += dt;

      const s = simRef.current;
      s.glitchTimer = Math.max(0, s.glitchTimer - dt);
      s.alarmCooldown = Math.max(0, s.alarmCooldown - dt);

      if (s.phase === 'playing') {
        s.elapsedSec += dt;

        // Power drain: baseline feed + sealed doors
        const doorDrain = (s.leftDoorSealed ? 1.25 : 0) + (s.rightDoorSealed ? 1.25 : 0);
        const baseDrain = 0.42;
        s.power = Math.max(0, s.power - (baseDrain + doorDrain) * dt);

        if (s.power <= 0) {
          s.leftDoorSealed = false;
          s.rightDoorSealed = false;
          s.powerOutTimer += dt;
          s.threat = Math.min(100, s.threat + dt * 11.5);
          if (s.powerOutTimer > 6.0 || s.threat >= 100) {
            finishRun(false);
          }
        }

        // Spawn anomalies escalating gently through the night
        s.nextSpawnTimer -= dt;
        const progress = Math.min(1, s.elapsedSec / SHIFT_DURATION_SEC);
        if (s.nextSpawnTimer <= 0 && s.anomalies.size < 4) {
          const candidates = ROOMS.filter((r) => !s.anomalies.has(r.id));
          if (candidates.length > 0) {
            const pick = candidates[Math.floor(Math.random() * candidates.length)];
            if (pick) {
              s.anomalies.set(pick.id, {
                roomId: pick.id,
                kind: pick.anomalyKind,
                severity: 0.08,
                ageSec: 0,
              });
              s.glitchTimer = Math.max(s.glitchTimer, pick.id === s.activeCam ? 0.3 : 0.14);
              if (s.alarmCooldown <= 0) {
                playSfx('alarm', mutedRef.current);
                s.alarmCooldown = 2.6;
              }
            }
          }
          s.nextSpawnTimer = Math.max(3.6, 8.2 - progress * 4.2) + Math.random() * 1.8;
        }

        // Update active anomalies & threat buildup
        let threatRate = 0;
        for (const anom of s.anomalies.values()) {
          const roomDef = ROOMS[anom.roomId];
          if (!roomDef) continue;
          const sealed = roomDef.wing === 'left' ? s.leftDoorSealed : s.rightDoorSealed;
          anom.ageSec += dt;
          anom.severity = Math.min(1, anom.severity + dt * (sealed ? 0.025 : 0.075));
          threatRate += (sealed ? 1.15 : 4.1) * (0.65 + anom.severity * 0.7);
        }
        if (s.anomalies.size === 0) {
          s.threat = Math.max(0, s.threat - dt * 1.4);
        } else {
          s.threat = Math.min(100, s.threat + threatRate * dt);
        }

        // Passive survival score trickle
        s.score = Math.min(30000, s.score + dt * 12);
        const roundedScore = Math.round(s.score);
        if (roundedScore !== s.lastScoreEmitted && nowMs - s.lastHudSync >= 140) {
          s.lastScoreEmitted = roundedScore;
          onScoreChangeRef.current?.(roundedScore);
        }

        if (s.threat >= 100) {
          finishRun(false);
        } else if (s.elapsedSec >= SHIFT_DURATION_SEC) {
          finishRun(true);
        }
      }

      // Animate room props & active room lighting
      const activeRoom = rooms[s.activeCam];
      let activeBlackoutAmt = 0;
      let activeAlertAmt = 0;

      for (const room of rooms) {
        const sealed = room.def.wing === 'left' ? s.leftDoorSealed : s.rightDoorSealed;
        room.blastDoorTargetY = sealed ? 1.52 : 4.15;
        room.blastDoor.position.y += (room.blastDoorTargetY - room.blastDoor.position.y) * Math.min(1, dt * 12);

        const anom = s.anomalies.get(room.def.id);
        const isBlackout = anom?.kind === 'blackout' || (s.power <= 0 && s.phase === 'playing');

        if (room.clockHand) {
          room.clockHand.rotation.z = -totalTime * 0.6;
        }
        if (room.serverLedMats.length > 0) {
          for (let i = 0; i < room.serverLedMats.length; i++) {
            const mat = room.serverLedMats[i];
            if (!mat) continue;
            const blink = Math.sin(totalTime * (3 + (i % 5)) + i * 1.7) > -0.2;
            mat.color.setHex(
              isBlackout
                ? blink
                  ? 0xb8382c
                  : 0x220c0b
                : i % 3 === 0
                  ? blink
                    ? 0xd29a3b
                    : 0x3b2c15
                  : blink
                    ? 0x4ca674
                    : 0x162d20,
            );
          }
        }

        if (anom) {
          room.anomalyRoot.visible = true;
          const sev = anom.severity;
          if (anom.kind === 'figure') {
            room.anomalyRoot.position.set(
              room.anomalyBasePos.x + Math.sin(totalTime * 1.4) * 0.14,
              0,
              room.anomalyBasePos.z + sev * 3.15,
            );
            room.anomalyRoot.rotation.y = room.anomalyBaseRotY + Math.sin(totalTime * 0.9) * 0.12;
          } else if (anom.kind === 'desk') {
            room.anomalyRoot.position.set(
              room.anomalyBasePos.x + Math.sin(totalTime * 1.7) * 0.35,
              room.anomalyBasePos.y + Math.sin(totalTime * 2.5) * 0.24 + sev * 0.55,
              room.anomalyBasePos.z + sev * 0.9,
            );
            room.anomalyRoot.rotation.set(
              Math.sin(totalTime * 1.2) * 0.26,
              totalTime * 0.55,
              0.38 + Math.cos(totalTime * 1.5) * 0.2,
            );
          } else if (anom.kind === 'door') {
            room.anomalyRoot.position.set(0, 0, -6.55 + sev * 2.8);
            if (room.anomalyDoorMat) {
              const pulse = 0.72 + Math.sin(totalTime * 7.5) * 0.28;
              room.anomalyDoorMat.color.setRGB(0.85 * pulse, 0.1, 0.08);
            }
            if (room.anomalyDoorPanel) {
              room.anomalyDoorPanel.position.x = 0.28 + sev * 0.85;
            }
          } else if (anom.kind === 'stalker') {
            room.anomalyRoot.position.set(
              room.anomalyBasePos.x - sev * 1.55,
              0,
              room.anomalyBasePos.z + sev * 2.1,
            );
            room.anomalyRoot.rotation.z = 0.14 + sev * 0.14;
            room.anomalyRoot.rotation.y = room.anomalyBaseRotY;
          } else if (anom.kind === 'blackout') {
            room.anomalyRoot.position.set(
              room.anomalyBasePos.x,
              0,
              room.anomalyBasePos.z + sev * 2.6,
            );
          }
        } else {
          room.anomalyRoot.visible = false;
          if (room.anomalyDoorMat) room.anomalyDoorMat.color.setHex(0x1a1f22);
          if (room.anomalyDoorPanel) room.anomalyDoorPanel.position.x = 0;
        }

        // Fluorescent ceiling flicker
        if (isBlackout) {
          const flick = Math.sin(totalTime * 31.0) * Math.cos(totalTime * 17.3) > 0.25 ? 0.55 : 0.1;
          room.ceilingStripMat.color.setRGB(flick * 0.8, flick * 0.86, flick * 0.84);
        } else {
          const subtle = 0.94 + Math.sin(totalTime * 12.0 + room.def.id) * 0.03;
          room.ceilingStripMat.color.setRGB(0.9 * subtle, 0.94 * subtle, 0.93 * subtle);
        }
      }

      if (activeRoom) {
        const ox = activeRoom.def.offsetX;
        const [cx, cy, cz] = activeRoom.def.baseCamPos;
        const [lx, ly, lz] = activeRoom.def.baseLookAt;
        const swayX = Math.sin(totalTime * 0.28) * 0.42 + s.pointerOffsetX * 0.35;
        const swayY = Math.cos(totalTime * 0.21) * 0.12 - s.pointerOffsetY * 0.16;
        cam.position.set(ox + cx, cy, cz);
        cam.lookAt(ox + lx + swayX, ly + swayY, lz);

        dirLight.position.set(ox + 4.5, 6.8, 4.8);
        dirLight.target.position.set(ox, 0.5, -1.5);
        dirLight.target.updateMatrixWorld();

        const anom = s.anomalies.get(activeRoom.def.id);
        const isBlackout = anom?.kind === 'blackout' || (s.power <= 0 && s.phase === 'playing');
        roomPoint.position.set(ox, 3.15, -1.4);
        if (isBlackout) {
          const flick = Math.sin(totalTime * 29.0) > 0.35 ? 11 : 2.2;
          roomPoint.intensity = flick;
          roomPoint.color.setHex(0x9fb0aa);
          activeBlackoutAmt = 1.0 - flick / 16;
          hemi.intensity = 0.26;
          dirLight.intensity = 0.22;
        } else if (anom?.kind === 'door') {
          roomPoint.intensity = 18 + Math.sin(totalTime * 6.0) * 6;
          roomPoint.color.setHex(0xd46a5c);
          hemi.intensity = 0.85;
          dirLight.intensity = 0.95;
        } else {
          roomPoint.intensity = 18;
          roomPoint.color.setHex(0xdcf0eb);
          hemi.intensity = 1.05;
          dirLight.intensity = 1.12;
        }
        activeAlertAmt = anom ? 0.35 + anom.severity * 0.65 : 0;
      }

      // Pass 1: Render live 3D room to offscreen WebGLRenderTarget
      engine.renderer.setRenderTarget(renderTarget);
      engine.renderer.clear();
      engine.renderer.render(worldScene, cam);

      // Pass 2: Fullscreen GLSL CRT post-processing pass
      crtMat.uniforms.uTime!.value = totalTime;
      crtMat.uniforms.uResolution!.value.set(
        qualityRef.current === 'high' ? 960 : 640,
        qualityRef.current === 'high' ? 540 : 360,
      );
      crtMat.uniforms.uGlitch!.value = Math.min(1, s.glitchTimer * 3.8);
      crtMat.uniforms.uAlert!.value = activeAlertAmt;
      crtMat.uniforms.uPowerLow!.value = s.power < 25 ? (25 - s.power) / 25 : 0;
      crtMat.uniforms.uBlackout!.value = activeBlackoutAmt;
      crtMat.uniforms.uCamSeed!.value = s.activeCam + 1.0;

      engine.renderer.setRenderTarget(null);
      engine.renderer.render(postScene, postCam);

      const fps = engine.recordFrame(nowMs);
      if (fps !== s.lastFpsEmitted) {
        s.lastFpsEmitted = fps;
        onFpsChangeRef.current?.(fps);
      }

      if (nowMs - s.lastHudSync >= 140) {
        s.lastHudSync = nowMs;
        syncHud(s);
      }
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      cancelAnimationFrame(rafId);
      host.removeEventListener('pointermove', onPointerMove);
      rtRef.current = null;
      engineRef.current = null;
      // Dispose postScene resources alongside worldScene + renderTarget + shared textures
      engine.dispose(worldScene, [renderTarget], sharedTextures);
      quad.geometry.dispose();
      crtMat.dispose();
    };
  }, [syncHud]);

  const activeRoomDef = ROOMS[hud.activeCam] ?? ROOMS[0]!;

  return (
    <div className="game-root">
      <div className="game-toolbar">
        <div className="game-hud-row">
          <span className="game-badge">{hud.clockText}</span>
          <span className={hud.powerPct <= 25 ? 'game-chip game-chip-active' : 'game-chip'}>
            Power {hud.powerPct}%
          </span>
          <span className={hud.threatPct >= 65 ? 'game-chip game-chip-active' : 'game-chip'}>
            Breach {hud.threatPct}%
          </span>
          <span className="game-chip">Cleared {hud.anomaliesCleared}</span>
          <span className="game-chip">Score {hud.score}</span>
        </div>
        <div className="game-hud-row">
          <button
            type="button"
            className={hud.leftDoorSealed ? 'arcade-btn arcade-btn-danger' : 'arcade-btn'}
            onClick={() => toggleDoor('left')}
            disabled={hud.phase !== 'playing'}
          >
            {hud.leftDoorSealed ? 'Open Left [Q]' : 'Seal Left [Q]'}
          </button>
          <button
            type="button"
            className={hud.rightDoorSealed ? 'arcade-btn arcade-btn-danger' : 'arcade-btn'}
            onClick={() => toggleDoor('right')}
            disabled={hud.phase !== 'playing'}
          >
            {hud.rightDoorSealed ? 'Open Right [E]' : 'Seal Right [E]'}
          </button>
          <button
            type="button"
            className={hud.activeAnomalyKind ? 'arcade-btn arcade-btn-primary' : 'arcade-btn'}
            onClick={purgeActiveAnomaly}
            disabled={hud.phase !== 'playing'}
          >
            Purge Anomaly [Space]
          </button>
          <button type="button" className="arcade-btn" onClick={startShift}>
            Restart [R]
          </button>
        </div>
      </div>

      <div className="game-canvas-wrap">
        <div className="webgl-host" ref={hostRef} />

        {hud.phase === 'idle' && (
          <div className="game-overlay">
            <h2>Hank CCTV — Night Shift 3D</h2>
            <p>
              Six live Severance-style security feeds rendered through a WebGL CRT pass. Swap cameras with 1–6,
              seal Left (Q) or Right (E) blast doors to slow breaches, and Purge (Space) anomalies before 6:00 AM.
            </p>
            <button type="button" className="arcade-btn arcade-btn-primary" onClick={startShift}>
              Start 12:00 AM Shift
            </button>
          </div>
        )}

        {(hud.phase === 'won' || hud.phase === 'lost') && (
          <div className="game-overlay">
            <h2>{hud.phase === 'won' ? '6:00 AM — Shift Survived' : 'Sector Containment Breach'}</h2>
            <p>
              Hour reached: {hud.hourReached}:00 AM · Anomalies cleared: {hud.anomaliesCleared} · Power left:{' '}
              {hud.powerPct}% · Final score: {hud.score}
            </p>
            <button type="button" className="arcade-btn arcade-btn-primary" onClick={startShift}>
              Run Next Shift [R]
            </button>
          </div>
        )}
      </div>

      <div className="cctv-grid">
        {ROOMS.map((room) => {
          const isActive = hud.activeCam === room.id;
          const isAlert = hud.alertRooms.includes(room.id);
          const btnClass = [
            'cctv-btn',
            isActive ? 'cctv-btn-active' : '',
            isAlert ? 'cctv-btn-alert' : '',
          ]
            .filter(Boolean)
            .join(' ');
          return (
            <button key={room.id} type="button" className={btnClass} onClick={() => switchCam(room.id)}>
              {room.code} · {room.label} [{room.id + 1}]
              {room.wing === 'left' ? (hud.leftDoorSealed ? ' · SEALED' : '') : hud.rightDoorSealed ? ' · SEALED' : ''}
              {isAlert ? ' · ALERT' : ''}
            </button>
          );
        })}
      </div>

      <div className="game-hud-row">
        <span className="game-chip">
          {activeRoomDef.code}: {activeRoomDef.label} ({activeRoomDef.wing === 'left' ? 'Left Wing' : 'Right Wing'})
        </span>
        <span className="game-chip">{hud.statusNote}</span>
      </div>
    </div>
  );
}
