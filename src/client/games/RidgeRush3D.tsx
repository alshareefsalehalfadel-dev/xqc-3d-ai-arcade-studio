import { useCallback, useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { createManagedEngine, disposeObjectTree } from '../engine/Engine3D.ts';
import { playSfx } from '../engine/sfx.ts';
import { createAsphaltTexture, createSandstoneTexture } from '../engine/textures.ts';
import type { GhostPoint, RidgeRushMetadata, TrackId } from '../../shared/types.ts';
import type { GameComponentProps } from './registry.ts';

interface TrackSample {
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  bank: number;
  arcLen: number;
  t: number;
  curvature: number;
}

interface BuiltTrack {
  id: TrackId;
  name: string;
  samples: TrackSample[];
  totalLength: number;
  checkpointIndices: number[];
  boostPadIndices: number[];
  checkpointLights: THREE.MeshStandardMaterial[];
  boostTextures: THREE.CanvasTexture[];
  group: THREE.Group;
  roadHalfWidth: number;
}

interface SparkParticle {
  active: boolean;
  life: number;
  maxLife: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  scale: number;
  color: THREE.Color;
}

interface KartRig {
  root: THREE.Group;
  bodyTilt: THREE.Group;
  frontLeftPivot: THREE.Group;
  frontRightPivot: THREE.Group;
  wheelMeshes: THREE.Mesh[];
  exhaustFlames: THREE.Mesh[];
}

interface HudState {
  phase: 'ready' | 'racing' | 'finished';
  trackId: TrackId;
  lap: number;
  totalLaps: number;
  speedKmh: number;
  lapMs: number;
  totalMs: number;
  bestLapMs: number | null;
  checkpointIdx: number;
  driftTier: 0 | 1 | 2 | 3;
  driftBoosts: number;
  boostActive: boolean;
  score: number;
  wrongWay: boolean;
  ghostActive: boolean;
  contextLost: boolean;
  finishSummary: RidgeRushMetadata | null;
}

interface InputState {
  gas: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  drift: boolean;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const TOTAL_LAPS = 3;
const ROAD_WIDTH = 14.4;
const ROAD_HALF = ROAD_WIDTH * 0.5;
const SEGMENTS = 240;
const SPARK_COUNT = 72;
const GHOST_SAMPLE_INTERVAL_MS = 250;
const GHOST_MAX_POINTS = 160;
const MIN_VALID_LAP_MS = 12000;
const MAX_VALID_LAP_MS = 600000;
const MIN_VALID_TOTAL_MS = 36000;

const COLOR_TIER_1 = new THREE.Color(0x5c84b8); // Slate blue
const COLOR_TIER_2 = new THREE.Color(0xe09f3e); // Amber
const COLOR_TIER_3 = new THREE.Color(0xd93e2b); // Vermilion
const COLOR_PAD = new THREE.Color(0xe8a838);

const TRACK_DEFINITIONS: Record<TrackId, { name: string; points: Array<[number, number, number]> }> = {
  'ridge-hairpin': {
    name: 'Ridge Hairpin',
    points: [
      [0, 0.25, 50],
      [48, 0.45, 50],
      [86, 2.8, 34],
      [96, 6.4, -4],
      [72, 7.8, -44],
      [26, 5.5, -38],
      [8, 3.0, -6],
      [-18, 5.0, -30],
      [-60, 7.0, -52],
      [-96, 4.2, -26],
      [-88, 1.4, 24],
      [-50, 0.25, 48],
    ],
  },
  'canyon-switchback': {
    name: 'Canyon Switchback',
    points: [
      [0, 0.25, 56],
      [54, 0.5, 54],
      [100, 3.4, 28],
      [88, 6.0, -12],
      [48, 4.2, -8],
      [50, 7.4, -48],
      [8, 8.6, -68],
      [-36, 5.8, -46],
      [-30, 3.2, -10],
      [-70, 4.4, -26],
      [-102, 2.8, 10],
      [-76, 0.8, 48],
      [-38, 0.25, 56],
    ],
  },
};

function wrapAngle(rad: number): number {
  let r = rad;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function clampGhostCoord(v: number): number {
  return Math.max(-2000, Math.min(4000, Math.round(v * 100) / 100));
}

function clampGhostAngle(v: number): number {
  const w = wrapAngle(v);
  return Math.max(-6.3, Math.min(6.3, Math.round(w * 1000) / 1000));
}

function formatMs(ms: number): string {
  const clamped = Math.max(0, Math.round(ms));
  const mins = Math.floor(clamped / 60000);
  const secs = Math.floor((clamped % 60000) / 1000);
  const tenths = Math.floor((clamped % 1000) / 100);
  return `${String(mins)}:${String(secs).padStart(2, '0')}.${String(tenths)}`;
}

function createCheckeredBannerTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const cols = 16;
    const rows = 4;
    const cw = canvas.width / cols;
    const ch = canvas.height / rows;
    for (let y = 0; y < rows; y += 1) {
      for (let x = 0; x < cols; x += 1) {
        ctx.fillStyle = (x + y) % 2 === 0 ? '#ebe7df' : '#1b1f25';
        ctx.fillRect(x * cw, y * ch, cw, ch);
      }
    }
    ctx.strokeStyle = '#c43c2c';
    ctx.lineWidth = 8;
    ctx.strokeRect(4, 4, canvas.width - 8, canvas.height - 8);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createCheckpointSignTexture(label: string): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 96;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#20252d';
    ctx.fillRect(0, 0, 256, 96);
    ctx.fillStyle = '#d97a2b';
    ctx.fillRect(0, 0, 256, 10);
    ctx.fillRect(0, 86, 256, 10);
    ctx.strokeStyle = '#d97a2b';
    ctx.lineWidth = 4;
    ctx.strokeRect(6, 14, 244, 68);
    ctx.fillStyle = '#f0ede6';
    ctx.font = 'bold 44px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, 128, 50);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createBoostPadTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    ctx.fillStyle = '#1f252e';
    ctx.fillRect(0, 0, 128, 256);
    for (let i = 0; i < 4; i += 1) {
      const y = i * 64;
      ctx.fillStyle = i % 2 === 0 ? '#e09f3e' : '#c9432d';
      ctx.beginPath();
      ctx.moveTo(14, y + 48);
      ctx.lineTo(64, y + 12);
      ctx.lineTo(114, y + 48);
      ctx.lineTo(114, y + 60);
      ctx.lineTo(64, y + 26);
      ctx.lineTo(14, y + 60);
      ctx.closePath();
      ctx.fill();
    }
    ctx.strokeStyle = '#e8e4dc';
    ctx.lineWidth = 4;
    ctx.strokeRect(4, 2, 120, 252);
  }
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function buildTrack(id: TrackId, quality: 'high' | 'balanced'): BuiltTrack {
  const def = TRACK_DEFINITIONS[id];
  const controlPoints = def.points.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const curve = new THREE.CatmullRomCurve3(controlPoints, true, 'catmullrom', 0.5);
  const totalLength = curve.getLength();

  const rawPoints: THREE.Vector3[] = [];
  const rawTangents: THREE.Vector3[] = [];
  for (let i = 0; i < SEGMENTS; i += 1) {
    const t = i / SEGMENTS;
    rawPoints.push(curve.getPointAt(t));
    rawTangents.push(curve.getTangentAt(t).normalize());
  }

  // Smooth signed curvature for gentle track banking
  const samples: TrackSample[] = [];
  const tempQ = new THREE.Quaternion();
  const prevBanked: number[] = new Array(SEGMENTS).fill(0);

  for (let i = 0; i < SEGMENTS; i += 1) {
    const prevT = rawTangents[(i - 2 + SEGMENTS) % SEGMENTS]!;
    const nextT = rawTangents[(i + 2) % SEGMENTS]!;
    const crossY = prevT.x * nextT.z - prevT.z * nextT.x;
    prevBanked[i] = Math.max(-0.15, Math.min(0.15, crossY * 0.55));
  }

  let runningArc = 0;
  for (let i = 0; i < SEGMENTS; i += 1) {
    const pos = rawPoints[i]!;
    const tangent = rawTangents[i]!;
    if (i > 0) {
      runningArc += pos.distanceTo(rawPoints[i - 1]!);
    }
    const b0 = prevBanked[(i - 1 + SEGMENTS) % SEGMENTS] ?? 0;
    const b1 = prevBanked[i] ?? 0;
    const b2 = prevBanked[(i + 1) % SEGMENTS] ?? 0;
    const bank = (b0 + b1 * 2 + b2) * 0.25;

    const baseRight = new THREE.Vector3().crossVectors(tangent, WORLD_UP).normalize();
    tempQ.setFromAxisAngle(tangent, -bank);
    const right = baseRight.clone().applyQuaternion(tempQ).normalize();
    const up = new THREE.Vector3().crossVectors(right, tangent).normalize();

    samples.push({
      pos,
      tangent,
      right,
      up,
      bank,
      arcLen: runningArc,
      t: i / SEGMENTS,
      curvature: b1,
    });
  }

  const group = new THREE.Group();
  group.name = `track-${id}`;

  // 1. Desert floor with sandstone PBR texture
  const sandSet = createSandstoneTexture(22, 22);
  const groundGeo = new THREE.PlaneGeometry(520, 520);
  const groundMat = new THREE.MeshStandardMaterial({
    map: sandSet.map,
    roughnessMap: sandSet.roughnessMap,
    bumpMap: sandSet.bumpMap,
    bumpScale: 0.25,
    roughness: 0.94,
    metalness: 0.02,
    color: 0xc9a071,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.05;
  ground.receiveShadow = true;
  group.add(ground);

  // 2. Wide banked asphalt ribbon
  const asphaltPositions: number[] = [];
  const asphaltUvs: number[] = [];
  const asphaltIndices: number[] = [];

  const curbPositions: number[] = [];
  const curbColors: number[] = [];
  const curbIndices: number[] = [];

  const skirtPositions: number[] = [];
  const skirtIndices: number[] = [];

  const colorRed = new THREE.Color(0xb8382a);
  const colorWhite = new THREE.Color(0xe6e1d7);
  const colorShoulder = new THREE.Color(0x6d6c67);
  const curbWidth = 1.05;
  const curbLift = 0.09;

  for (let i = 0; i <= SEGMENTS; i += 1) {
    const s = samples[i % SEGMENTS]!;
    const vCoord = (i === SEGMENTS ? totalLength : s.arcLen) / 18;
    const leftEdge = s.pos.clone().addScaledVector(s.right, -ROAD_HALF);
    const rightEdge = s.pos.clone().addScaledVector(s.right, ROAD_HALF);

    asphaltPositions.push(leftEdge.x, leftEdge.y, leftEdge.z, rightEdge.x, rightEdge.y, rightEdge.z);
    asphaltUvs.push(0, vCoord, 1, vCoord);

    // Outer curb edge
    const leftCurbOuter = s.pos
      .clone()
      .addScaledVector(s.right, -(ROAD_HALF + curbWidth))
      .addScaledVector(s.up, curbLift);
    const rightCurbOuter = s.pos
      .clone()
      .addScaledVector(s.right, ROAD_HALF + curbWidth)
      .addScaledVector(s.up, curbLift);
    const leftCurbInner = leftEdge.clone().addScaledVector(s.up, 0.03);
    const rightCurbInner = rightEdge.clone().addScaledVector(s.up, 0.03);

    const isCorner = Math.abs(s.curvature) > 0.025;
    const stripeCol = isCorner ? (i % 2 === 0 ? colorRed : colorWhite) : i % 4 < 2 ? colorShoulder : colorWhite;

    // 4 verts per ring: leftOuter, leftInner, rightInner, rightOuter
    curbPositions.push(
      leftCurbOuter.x, leftCurbOuter.y, leftCurbOuter.z,
      leftCurbInner.x, leftCurbInner.y, leftCurbInner.z,
      rightCurbInner.x, rightCurbInner.y, rightCurbInner.z,
      rightCurbOuter.x, rightCurbOuter.y, rightCurbOuter.z,
    );
    for (let k = 0; k < 4; k += 1) {
      curbColors.push(stripeCol.r, stripeCol.g, stripeCol.b);
    }

    // Solid concrete embankment skirt down to desert floor
    const skirtBaseY = -0.3;
    skirtPositions.push(
      leftCurbOuter.x, leftCurbOuter.y, leftCurbOuter.z,
      leftCurbOuter.x, skirtBaseY, leftCurbOuter.z,
      rightCurbOuter.x, rightCurbOuter.y, rightCurbOuter.z,
      rightCurbOuter.x, skirtBaseY, rightCurbOuter.z,
    );

    if (i < SEGMENTS) {
      const a = i * 2;
      asphaltIndices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);

      const c = i * 4;
      // Left curb quad
      curbIndices.push(c, c + 1, c + 4, c + 1, c + 5, c + 4);
      // Right curb quad
      curbIndices.push(c + 2, c + 3, c + 6, c + 3, c + 7, c + 6);

      // Left skirt outward
      skirtIndices.push(c, c + 4, c + 1, c + 1, c + 4, c + 5);
      // Right skirt outward
      skirtIndices.push(c + 2, c + 3, c + 6, c + 3, c + 7, c + 6);
    }
  }

  const asphaltGeo = new THREE.BufferGeometry();
  asphaltGeo.setAttribute('position', new THREE.Float32BufferAttribute(asphaltPositions, 3));
  asphaltGeo.setAttribute('uv', new THREE.Float32BufferAttribute(asphaltUvs, 2));
  asphaltGeo.setIndex(asphaltIndices);
  asphaltGeo.computeVertexNormals();

  const asphaltTex = createAsphaltTexture(1, 1);
  const asphaltMat = new THREE.MeshStandardMaterial({
    map: asphaltTex,
    roughness: 0.86,
    metalness: 0.08,
    side: THREE.DoubleSide,
  });
  const asphaltMesh = new THREE.Mesh(asphaltGeo, asphaltMat);
  asphaltMesh.receiveShadow = true;
  group.add(asphaltMesh);

  const curbGeo = new THREE.BufferGeometry();
  curbGeo.setAttribute('position', new THREE.Float32BufferAttribute(curbPositions, 3));
  curbGeo.setAttribute('color', new THREE.Float32BufferAttribute(curbColors, 3));
  curbGeo.setIndex(curbIndices);
  curbGeo.computeVertexNormals();
  const curbMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.72,
    metalness: 0.06,
    side: THREE.DoubleSide,
  });
  const curbMesh = new THREE.Mesh(curbGeo, curbMat);
  curbMesh.receiveShadow = true;
  curbMesh.castShadow = true;
  group.add(curbMesh);

  const skirtGeo = new THREE.BufferGeometry();
  skirtGeo.setAttribute('position', new THREE.Float32BufferAttribute(skirtPositions, 3));
  skirtGeo.setIndex(skirtIndices);
  skirtGeo.computeVertexNormals();
  const skirtMat = new THREE.MeshStandardMaterial({
    color: 0x6f675d,
    roughness: 0.92,
    metalness: 0.04,
    side: THREE.DoubleSide,
  });
  const skirtMesh = new THREE.Mesh(skirtGeo, skirtMat);
  skirtMesh.receiveShadow = true;
  skirtMesh.castShadow = true;
  group.add(skirtMesh);

  // 3. Checkered Start/Finish line + Gantry
  const startSample = samples[0]!;
  const startBannerTex = createCheckeredBannerTexture();
  const lineMat = new THREE.MeshStandardMaterial({
    map: startBannerTex,
    roughness: 0.8,
    metalness: 0.05,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  const lineGeo = new THREE.PlaneGeometry(ROAD_WIDTH, 2.2);
  const startLine = new THREE.Mesh(lineGeo, lineMat);
  const startBasis = new THREE.Matrix4().makeBasis(
    startSample.right,
    startSample.up,
    startSample.tangent.clone().negate(),
  );
  startLine.position.copy(startSample.pos).addScaledVector(startSample.up, 0.04);
  startLine.quaternion.setFromRotationMatrix(startBasis);
  startLine.rotateX(-Math.PI / 2);
  startLine.receiveShadow = true;
  group.add(startLine);

  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x262c34,
    roughness: 0.45,
    metalness: 0.65,
  });
  const startGantry = new THREE.Group();
  startGantry.position.copy(startSample.pos);
  startGantry.quaternion.setFromRotationMatrix(startBasis);
  const gantryPillarGeo = new THREE.BoxGeometry(0.95, 8.6, 0.95);
  const startLeftP = new THREE.Mesh(gantryPillarGeo, steelMat);
  startLeftP.position.set(-(ROAD_HALF + 1.5), 4.2, 0);
  startLeftP.castShadow = true;
  const startRightP = new THREE.Mesh(gantryPillarGeo, steelMat);
  startRightP.position.set(ROAD_HALF + 1.5, 4.2, 0);
  startRightP.castShadow = true;
  const startBeamGeo = new THREE.BoxGeometry(ROAD_WIDTH + 4.4, 2.2, 0.65);
  const startBeamMat = new THREE.MeshStandardMaterial({
    map: startBannerTex,
    roughness: 0.55,
    metalness: 0.15,
  });
  const startBeam = new THREE.Mesh(startBeamGeo, startBeamMat);
  startBeam.position.set(0, 8.1, 0);
  startBeam.castShadow = true;
  startGantry.add(startLeftP, startRightP, startBeam);
  group.add(startGantry);

  // 4. 4 Overhead 3D Checkpoint Arches (CP1-CP4)
  const checkpointIndices = [
    Math.floor(SEGMENTS * 0.2),
    Math.floor(SEGMENTS * 0.4),
    Math.floor(SEGMENTS * 0.6),
    Math.floor(SEGMENTS * 0.8),
  ];
  const checkpointLights: THREE.MeshStandardMaterial[] = [];
  const cpPillarGeo = new THREE.BoxGeometry(0.75, 7.6, 0.75);
  const cpBeamGeo = new THREE.BoxGeometry(ROAD_WIDTH + 3.6, 1.8, 0.48);
  const cpLightGeo = new THREE.BoxGeometry(1.4, 0.45, 0.62);

  checkpointIndices.forEach((idx, cpNum) => {
    const s = samples[idx]!;
    const cpGroup = new THREE.Group();
    const basis = new THREE.Matrix4().makeBasis(
      s.right,
      s.up,
      s.tangent.clone().negate(),
    );
    cpGroup.position.copy(s.pos);
    cpGroup.quaternion.setFromRotationMatrix(basis);

    const pL = new THREE.Mesh(cpPillarGeo, steelMat);
    pL.position.set(-(ROAD_HALF + 1.35), 3.75, 0);
    pL.castShadow = true;
    const pR = new THREE.Mesh(cpPillarGeo, steelMat);
    pR.position.set(ROAD_HALF + 1.35, 3.75, 0);
    pR.castShadow = true;

    const signTex = createCheckpointSignTexture(`CP${cpNum + 1}`);
    const signMat = new THREE.MeshStandardMaterial({
      map: signTex,
      roughness: 0.52,
      metalness: 0.18,
    });
    const beam = new THREE.Mesh(cpBeamGeo, signMat);
    beam.position.set(0, 7.35, 0);
    beam.castShadow = true;

    const lightMat = new THREE.MeshStandardMaterial({
      color: 0xd98632,
      emissive: 0xd98632,
      emissiveIntensity: 0.35,
      roughness: 0.4,
      metalness: 0.1,
    });
    checkpointLights.push(lightMat);
    const lLight = new THREE.Mesh(cpLightGeo, lightMat);
    lLight.position.set(-(ROAD_HALF * 0.58), 6.2, 0);
    const rLight = new THREE.Mesh(cpLightGeo, lightMat);
    rLight.position.set(ROAD_HALF * 0.58, 6.2, 0);

    cpGroup.add(pL, pR, beam, lLight, rLight);
    group.add(cpGroup);
  });

  // 5. Striped 3D Boost Pads
  const boostPadIndices =
    id === 'ridge-hairpin'
      ? [18, 68, 114, 162, 206]
      : [20, 64, 108, 152, 198, 224];
  const boostTextures: THREE.CanvasTexture[] = [];
  const padGeo = new THREE.BoxGeometry(3.8, 0.1, 7.2);

  for (const idx of boostPadIndices) {
    const s = samples[idx % SEGMENTS]!;
    const padTex = createBoostPadTexture();
    boostTextures.push(padTex);
    const padMat = new THREE.MeshStandardMaterial({
      map: padTex,
      emissive: COLOR_PAD,
      emissiveMap: padTex,
      emissiveIntensity: 0.42,
      roughness: 0.38,
      metalness: 0.25,
    });
    const pad = new THREE.Mesh(padGeo, padMat);
    const basis = new THREE.Matrix4().makeBasis(
      s.right,
      s.up,
      s.tangent.clone().negate(),
    );
    const lateral = idx % 2 === 0 ? -2.2 : 2.2;
    pad.position.copy(s.pos).addScaledVector(s.right, lateral).addScaledVector(s.up, 0.08);
    pad.quaternion.setFromRotationMatrix(basis);
    pad.receiveShadow = true;
    group.add(pad);
  }

  // 6. Instanced guardrail bollard posts on outer edges
  const bollardGeo = new THREE.BoxGeometry(0.32, 1.05, 0.32);
  const bollardMat = new THREE.MeshStandardMaterial({
    color: 0xd9d4cb,
    roughness: 0.7,
    metalness: 0.2,
  });
  const bollardStep = quality === 'high' ? 4 : 6;
  const bollardCount = Math.ceil(SEGMENTS / bollardStep) * 2;
  const bollards = new THREE.InstancedMesh(bollardGeo, bollardMat, bollardCount);
  bollards.castShadow = quality === 'high';
  bollards.receiveShadow = true;
  const dummy = new THREE.Object3D();
  let bIdx = 0;
  for (let i = 0; i < SEGMENTS; i += bollardStep) {
    const s = samples[i]!;
    for (const side of [-1, 1]) {
      if (bIdx >= bollardCount) break;
      const p = s.pos
        .clone()
        .addScaledVector(s.right, side * (ROAD_HALF + curbWidth + 0.55))
        .addScaledVector(s.up, 0.5);
      dummy.position.copy(p);
      dummy.lookAt(p.clone().add(s.tangent));
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      bollards.setMatrixAt(bIdx, dummy.matrix);
      bIdx += 1;
    }
  }
  bollards.count = bIdx;
  bollards.instanceMatrix.needsUpdate = true;
  bollards.computeBoundingSphere();
  group.add(bollards);

  // 7. Instanced Desert Canyon Mesas & Rock Boulders (strictly outside track clearance!)
  const mesaTarget = quality === 'high' ? 46 : 28;
  const mesaGeo = new THREE.CylinderGeometry(1, 1.38, 1, 7);
  const mesaMat = new THREE.MeshStandardMaterial({
    roughness: 0.94,
    metalness: 0.02,
    flatShading: true,
  });
  const mesas = new THREE.InstancedMesh(mesaGeo, mesaMat, mesaTarget);
  mesas.castShadow = true;
  mesas.receiveShadow = true;

  const mesaPalette = [
    new THREE.Color(0x9e5f3d),
    new THREE.Color(0xb2704a),
    new THREE.Color(0x8a5136),
    new THREE.Color(0xc2855c),
  ];

  let seed = id === 'ridge-hairpin' ? 7331 : 9187;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  let placed = 0;
  let attempts = 0;
  while (placed < mesaTarget && attempts < 600) {
    attempts += 1;
    const angle = rand() * Math.PI * 2;
    const dist = 16 + rand() * 145;
    const x = Math.cos(angle) * dist * 1.15;
    const z = Math.sin(angle) * dist * 0.9;
    const radius = 6 + rand() * 14;
    const minClearance = ROAD_HALF + radius + 9;

    let clear = true;
    for (let j = 0; j < SEGMENTS; j += 4) {
      const sp = samples[j]!.pos;
      const dx = x - sp.x;
      const dz = z - sp.z;
      if (dx * dx + dz * dz < minClearance * minClearance) {
        clear = false;
        break;
      }
    }
    if (!clear) continue;

    const h = 8 + rand() * 26;
    dummy.position.set(x, h * 0.45, z);
    dummy.rotation.set(0, rand() * Math.PI * 2, 0);
    dummy.scale.set(radius, h, radius * (0.78 + rand() * 0.44));
    dummy.updateMatrix();
    mesas.setMatrixAt(placed, dummy.matrix);
    mesas.setColorAt(placed, mesaPalette[placed % mesaPalette.length]!);
    placed += 1;
  }
  mesas.count = placed;
  mesas.instanceMatrix.needsUpdate = true;
  if (mesas.instanceColor) mesas.instanceColor.needsUpdate = true;
  mesas.computeBoundingSphere();
  group.add(mesas);

  return {
    id,
    name: def.name,
    samples,
    totalLength,
    checkpointIndices,
    boostPadIndices,
    checkpointLights,
    boostTextures,
    group,
    roadHalfWidth: ROAD_HALF,
  };
}

function createKartRig(ghost: boolean): KartRig {
  const root = new THREE.Group();
  const bodyTilt = new THREE.Group();
  root.add(bodyTilt);

  const primaryMat = ghost
    ? new THREE.MeshStandardMaterial({
        color: 0x5c84b8,
        transparent: true,
        opacity: 0.44,
        depthWrite: false,
        roughness: 0.35,
        metalness: 0.25,
      })
    : new THREE.MeshStandardMaterial({
        color: 0xc43c2c,
        roughness: 0.38,
        metalness: 0.22,
      });

  const slateMat = ghost
    ? new THREE.MeshStandardMaterial({
        color: 0x3b587d,
        transparent: true,
        opacity: 0.38,
        depthWrite: false,
        roughness: 0.4,
        metalness: 0.2,
      })
    : new THREE.MeshStandardMaterial({
        color: 0x1e242c,
        roughness: 0.62,
        metalness: 0.35,
      });

  const chromeMat = ghost
    ? primaryMat
    : new THREE.MeshStandardMaterial({
        color: 0x9ca5b0,
        roughness: 0.28,
        metalness: 0.78,
      });

  const tireMat = ghost
    ? slateMat
    : new THREE.MeshStandardMaterial({
        color: 0x181a1f,
        roughness: 0.9,
        metalness: 0.08,
      });

  const helmetMat = ghost
    ? primaryMat
    : new THREE.MeshStandardMaterial({
        color: 0xe6e3dc,
        roughness: 0.3,
        metalness: 0.12,
      });

  // Floor pan & side pods (local +Z is forward)
  const pan = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.24, 2.95), slateMat);
  pan.position.set(0, 0.38, 0);
  pan.castShadow = !ghost;
  bodyTilt.add(pan);

  const podL = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.34, 1.85), primaryMat);
  podL.position.set(-0.92, 0.52, -0.08);
  podL.castShadow = !ghost;
  const podR = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.34, 1.85), primaryMat);
  podR.position.set(0.92, 0.52, -0.08);
  podR.castShadow = !ghost;
  bodyTilt.add(podL, podR);

  // Nose fairing pointing +Z
  const nose = new THREE.Mesh(new THREE.BoxGeometry(1.18, 0.36, 1.15), primaryMat);
  nose.position.set(0, 0.56, 1.05);
  nose.rotation.x = 0.16;
  nose.castShadow = !ghost;
  bodyTilt.add(nose);

  const frontWing = new THREE.Mesh(new THREE.BoxGeometry(2.05, 0.1, 0.42), slateMat);
  frontWing.position.set(0, 0.34, 1.62);
  frontWing.castShadow = !ghost;
  bodyTilt.add(frontWing);

  // Cockpit seat + minimalist helmeted driver
  const seatBack = new THREE.Mesh(new THREE.BoxGeometry(0.86, 0.65, 0.18), slateMat);
  seatBack.position.set(0, 0.78, -0.45);
  seatBack.rotation.x = -0.22;
  bodyTilt.add(seatBack);

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.52, 0.42), slateMat);
  torso.position.set(0, 0.85, -0.14);
  bodyTilt.add(torso);

  const helmet = new THREE.Mesh(new THREE.SphereGeometry(0.28, 12, 10), helmetMat);
  helmet.position.set(0, 1.28, -0.08);
  helmet.castShadow = !ghost;
  bodyTilt.add(helmet);

  if (!ghost) {
    const visor = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.14, 0.18), slateMat);
    visor.position.set(0, 1.3, 0.16);
    bodyTilt.add(visor);
  }

  // Rear spoiler with pylons & endplates
  const pylonGeo = new THREE.BoxGeometry(0.1, 0.68, 0.24);
  const pylonL = new THREE.Mesh(pylonGeo, slateMat);
  pylonL.position.set(-0.56, 0.86, -1.28);
  const pylonR = new THREE.Mesh(pylonGeo, slateMat);
  pylonR.position.set(0.56, 0.86, -1.28);
  const wing = new THREE.Mesh(new THREE.BoxGeometry(2.12, 0.12, 0.52), slateMat);
  wing.position.set(0, 1.22, -1.36);
  wing.rotation.x = -0.15;
  wing.castShadow = !ghost;
  const endGeo = new THREE.BoxGeometry(0.08, 0.34, 0.58);
  const endL = new THREE.Mesh(endGeo, primaryMat);
  endL.position.set(-1.08, 1.24, -1.36);
  const endR = new THREE.Mesh(endGeo, primaryMat);
  endR.position.set(1.08, 1.24, -1.36);
  bodyTilt.add(pylonL, pylonR, wing, endL, endR);

  // Twin exhaust pipes & boost cones
  const exhaustGeo = new THREE.CylinderGeometry(0.11, 0.13, 0.65, 10);
  const exL = new THREE.Mesh(exhaustGeo, chromeMat);
  exL.rotation.x = Math.PI / 2 - 0.12;
  exL.position.set(-0.34, 0.56, -1.48);
  const exR = new THREE.Mesh(exhaustGeo, chromeMat);
  exR.rotation.x = Math.PI / 2 - 0.12;
  exR.position.set(0.34, 0.56, -1.48);
  bodyTilt.add(exL, exR);

  const exhaustFlames: THREE.Mesh[] = [];
  if (!ghost) {
    const flameGeo = new THREE.ConeGeometry(0.12, 0.72, 8);
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0xf0a040,
      transparent: true,
      opacity: 0.88,
    });
    for (const x of [-0.34, 0.34]) {
      const flame = new THREE.Mesh(flameGeo, flameMat);
      flame.rotation.x = -Math.PI / 2;
      flame.position.set(x, 0.52, -2.06);
      flame.visible = false;
      bodyTilt.add(flame);
      exhaustFlames.push(flame);
    }
  }

  // 4 Wheels (front pivots steer!)
  const wheelMeshes: THREE.Mesh[] = [];
  const wheelGeo = new THREE.CylinderGeometry(0.36, 0.36, 0.34, 14);
  wheelGeo.rotateZ(Math.PI / 2);
  const rearWheelGeo = new THREE.CylinderGeometry(0.42, 0.42, 0.44, 14);
  rearWheelGeo.rotateZ(Math.PI / 2);

  const frontLeftPivot = new THREE.Group();
  frontLeftPivot.position.set(1.02, 0.36, 1.05);
  const flMesh = new THREE.Mesh(wheelGeo, tireMat);
  flMesh.castShadow = !ghost;
  frontLeftPivot.add(flMesh);

  const frontRightPivot = new THREE.Group();
  frontRightPivot.position.set(-1.02, 0.36, 1.05);
  const frMesh = new THREE.Mesh(wheelGeo, tireMat);
  frMesh.castShadow = !ghost;
  frontRightPivot.add(frMesh);

  const rlMesh = new THREE.Mesh(rearWheelGeo, tireMat);
  rlMesh.position.set(1.1, 0.42, -1.04);
  rlMesh.castShadow = !ghost;
  const rrMesh = new THREE.Mesh(rearWheelGeo, tireMat);
  rrMesh.position.set(-1.1, 0.42, -1.04);
  rrMesh.castShadow = !ghost;

  wheelMeshes.push(flMesh, frMesh, rlMesh, rrMesh);
  root.add(frontLeftPivot, frontRightPivot, rlMesh, rrMesh);

  return { root, bodyTilt, frontLeftPivot, frontRightPivot, wheelMeshes, exhaustFlames };
}

function findClosestSampleIndex(samples: TrackSample[], x: number, z: number, hintIdx: number): number {
  const n = samples.length;
  let bestIdx = hintIdx % n;
  let bestD2 = Number.POSITIVE_INFINITY;

  // Fast local window first
  for (let offset = -18; offset <= 18; offset += 1) {
    const idx = (hintIdx + offset + n) % n;
    const p = samples[idx]!.pos;
    const dx = x - p.x;
    const dz = z - p.z;
    const d2 = dx * dx + dz * dz;
    if (d2 < bestD2) {
      bestD2 = d2;
      bestIdx = idx;
    }
  }

  // Fallback full scan if far from hint
  if (bestD2 > 28 * 28) {
    for (let i = 0; i < n; i += 1) {
      const p = samples[i]!.pos;
      const dx = x - p.x;
      const dz = z - p.z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD2) {
        bestD2 = d2;
        bestIdx = i;
      }
    }
  }
  return bestIdx;
}

function computeRaceScore(totalMs: number, bestLapMs: number, driftBoosts: number): number {
  const parTotalMs = 90000;
  const parLapMs = 30000;
  const timeBonus = Math.max(0, Math.round((parTotalMs - totalMs) * 0.22));
  const lapBonus = Math.max(0, Math.round((parLapMs - bestLapMs) * 0.35));
  const driftBonus = Math.min(8000, driftBoosts * 250);
  return Math.max(1000, Math.min(50000, 12000 + timeBonus + lapBonus + driftBonus));
}

export function RidgeRush3D({
  quality,
  muted,
  onRunComplete,
  onScoreChange,
  onFpsChange,
  bestGhost,
  onGhostComplete,
}: GameComponentProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const qualityRef = useRef(quality);
  const mutedRef = useRef(muted);
  const bestGhostRef = useRef(bestGhost);
  const onRunCompleteRef = useRef(onRunComplete);
  const onScoreChangeRef = useRef(onScoreChange);
  const onFpsChangeRef = useRef(onFpsChange);
  const onGhostCompleteRef = useRef(onGhostComplete);
  const lastFpsRef = useRef<number>(-1);
  const lastReportedScoreRef = useRef<number>(-1);

  const inputRef = useRef<InputState>({
    gas: false,
    brake: false,
    left: false,
    right: false,
    drift: false,
  });

  const actionsRef = useRef<{
    startOrRestart: (nextTrack?: TrackId) => void;
    setQuality: (q: 'high' | 'balanced') => void;
  } | null>(null);

  const [hud, setHud] = useState<HudState>({
    phase: 'ready',
    trackId: 'ridge-hairpin',
    lap: 1,
    totalLaps: TOTAL_LAPS,
    speedKmh: 0,
    lapMs: 0,
    totalMs: 0,
    bestLapMs: null,
    checkpointIdx: 0,
    driftTier: 0,
    driftBoosts: 0,
    boostActive: false,
    score: 0,
    wrongWay: false,
    ghostActive: Boolean(bestGhost?.path && bestGhost.path.length >= 2),
    contextLost: false,
    finishSummary: null,
  });

  const [touchActive, setTouchActive] = useState<InputState>({
    gas: false,
    brake: false,
    left: false,
    right: false,
    drift: false,
  });

  useEffect(() => {
    qualityRef.current = quality;
    actionsRef.current?.setQuality(quality);
  }, [quality]);

  useEffect(() => {
    mutedRef.current = muted;
  }, [muted]);

  useEffect(() => {
    bestGhostRef.current = bestGhost;
  }, [bestGhost]);

  useEffect(() => {
    onRunCompleteRef.current = onRunComplete;
    onScoreChangeRef.current = onScoreChange;
    onFpsChangeRef.current = onFpsChange;
    onGhostCompleteRef.current = onGhostComplete;
  }, [onRunComplete, onScoreChange, onFpsChange, onGhostComplete]);

  const setTouchKey = useCallback((key: keyof InputState, down: boolean) => {
    inputRef.current[key] = down;
    setTouchActive((prev) => (prev[key] === down ? prev : { ...prev, [key]: down }));
  }, []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const engine = createManagedEngine(container, qualityRef.current, () => {
      setHud((prev) => ({ ...prev, contextLost: true }));
    });

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xd8e0e8);
    scene.fog = new THREE.Fog(0xd4cdc0, 92, 290);

    const camera = new THREE.PerspectiveCamera(58, engine.width / engine.height, 0.25, 420);
    engine.onResize((w, h) => {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    });

    // Global Illumination style lighting rig
    const hemi = new THREE.HemisphereLight(0xf5f1e6, 0x8d6747, 0.96);
    scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xfff1d6, 1.9);
    sun.position.set(55, 85, 42);
    sun.castShadow = true;
    const shadowRes = qualityRef.current === 'high' ? 2048 : 1024;
    sun.shadow.mapSize.set(shadowRes, shadowRes);
    sun.shadow.camera.near = 10;
    sun.shadow.camera.far = 230;
    sun.shadow.camera.left = -58;
    sun.shadow.camera.right = 58;
    sun.shadow.camera.top = 58;
    sun.shadow.camera.bottom = -58;
    sun.shadow.bias = -0.0005;
    scene.add(sun);
    scene.add(sun.target);

    const rim = new THREE.DirectionalLight(0x98b5d4, 0.45);
    rim.position.set(-60, 42, -55);
    scene.add(rim);

    // Build initial track
    let currentTrackId: TrackId = 'ridge-hairpin';
    let track = buildTrack(currentTrackId, qualityRef.current);
    scene.add(track.group);

    // Player kart + translucent slate-blue ghost kart
    const kart = createKartRig(false);
    scene.add(kart.root);

    const ghostKart = createKartRig(true);
    ghostKart.root.visible = false;
    scene.add(ghostKart.root);

    // 3-tier InstancedMesh drift sparks pool
    const sparkGeo = new THREE.OctahedronGeometry(0.18, 0);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
    });
    const sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, SPARK_COUNT);
    sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    sparkMesh.frustumCulled = false;
    const sparks: SparkParticle[] = Array.from({ length: SPARK_COUNT }, () => ({
      active: false,
      life: 0,
      maxLife: 0.4,
      pos: new THREE.Vector3(0, -100, 0),
      vel: new THREE.Vector3(),
      scale: 0,
      color: COLOR_TIER_1.clone(),
    }));
    const sparkDummy = new THREE.Object3D();
    for (let i = 0; i < SPARK_COUNT; i += 1) {
      sparkDummy.position.set(0, -100, 0);
      sparkDummy.scale.set(0, 0, 0);
      sparkDummy.updateMatrix();
      sparkMesh.setMatrixAt(i, sparkDummy.matrix);
      sparkMesh.setColorAt(i, COLOR_TIER_1);
    }
    sparkMesh.instanceMatrix.needsUpdate = true;
    if (sparkMesh.instanceColor) sparkMesh.instanceColor.needsUpdate = true;
    scene.add(sparkMesh);

    let sparkCursor = 0;
    const spawnSpark = (pos: THREE.Vector3, vel: THREE.Vector3, color: THREE.Color, maxLife = 0.34, scale = 1) => {
      const p = sparks[sparkCursor]!;
      sparkCursor = (sparkCursor + 1) % SPARK_COUNT;
      p.active = true;
      p.life = 0;
      p.maxLife = maxLife;
      p.pos.copy(pos);
      p.vel.copy(vel);
      p.scale = scale;
      p.color.copy(color);
    };

    // Mutable simulation state
    let phase: 'ready' | 'racing' | 'finished' = 'ready';
    const kPos = new THREE.Vector3();
    const kVel = new THREE.Vector3();
    let kYaw = 0;
    let kSpeed = 0;
    let sampleIdx = 0;
    let visualRoll = 0;
    let visualPitch = 0;
    let visualSlipYaw = 0;
    let wheelSpin = 0;

    let drifting = false;
    let driftDir = 0;
    let driftCharge = 0;
    let driftTier: 0 | 1 | 2 | 3 = 0;
    let boostTimer = 0;
    let boostPower = 0;
    let padCooldown = 0;
    let sparkSpawnAccum = 0;

    let lap = 1;
    let checkpointIdx = 0;
    let lapElapsedMs = 0;
    let totalElapsedMs = 0;
    let bestLapMs: number | null = null;
    let driftBoosts = 0;
    let score = 0;
    let runSubmitted = false;
    let finishSummary: RidgeRushMetadata | null = null;

    // Ghost telemetry recording
    let currentLapPath: GhostPoint[] = [];
    let lastGhostSampleMs = -999;

    const camPos = new THREE.Vector3();
    const camLook = new THREE.Vector3();
    const desiredCamPos = new THREE.Vector3();
    const desiredCamLook = new THREE.Vector3();

    const resetCheckpointLights = () => {
      for (const m of track.checkpointLights) {
        m.color.setHex(0xd98632);
        m.emissive.setHex(0xd98632);
        m.emissiveIntensity = 0.35;
      }
    };

    const placeKartAtStart = () => {
      const start = track.samples[0]!;
      kPos.copy(start.pos).addScaledVector(start.up, 0.08);
      kVel.set(0, 0, 0);
      kYaw = Math.atan2(start.tangent.x, start.tangent.z);
      kSpeed = 0;
      sampleIdx = 0;
      visualRoll = 0;
      visualPitch = 0;
      visualSlipYaw = 0;
      drifting = false;
      driftDir = 0;
      driftCharge = 0;
      driftTier = 0;
      boostTimer = 0;
      boostPower = 0;
      padCooldown = 0;

      lap = 1;
      checkpointIdx = 0;
      lapElapsedMs = 0;
      totalElapsedMs = 0;
      bestLapMs = null;
      driftBoosts = 0;
      score = 0;
      runSubmitted = false;
      finishSummary = null;
      currentLapPath = [];
      lastGhostSampleMs = -999;
      resetCheckpointLights();

      const forward = new THREE.Vector3(Math.sin(kYaw), 0, Math.cos(kYaw));
      camPos.copy(kPos).addScaledVector(forward, -11.5).add(new THREE.Vector3(0, 4.9, 0));
      camLook.copy(kPos).addScaledVector(forward, 5).add(new THREE.Vector3(0, 1.3, 0));
      camera.position.copy(camPos);
      camera.lookAt(camLook);

      for (const s of sparks) s.active = false;
    };

    const startOrRestart = (nextTrack?: TrackId) => {
      if (nextTrack && nextTrack !== currentTrackId) {
        scene.remove(track.group);
        disposeObjectTree(track.group);
        currentTrackId = nextTrack;
        track = buildTrack(currentTrackId, qualityRef.current);
        scene.add(track.group);
      }
      placeKartAtStart();
      phase = 'racing';
      playSfx('click', mutedRef.current);
      setHud({
        phase: 'racing',
        trackId: currentTrackId,
        lap: 1,
        totalLaps: TOTAL_LAPS,
        speedKmh: 0,
        lapMs: 0,
        totalMs: 0,
        bestLapMs: null,
        checkpointIdx: 0,
        driftTier: 0,
        driftBoosts: 0,
        boostActive: false,
        score: 0,
        wrongWay: false,
        ghostActive: Boolean(bestGhostRef.current?.track_id === currentTrackId && bestGhostRef.current.path.length >= 2),
        contextLost: false,
        finishSummary: null,
      });
    };

    actionsRef.current = {
      startOrRestart,
      setQuality: (q) => engine.setQuality(q),
    };

    placeKartAtStart();

    // Keyboard controls
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      const code = e.code;
      if (code === 'ArrowUp' || code === 'ArrowDown' || code === 'ArrowLeft' || code === 'ArrowRight' || code === 'Space') {
        e.preventDefault();
      }
      if (code === 'KeyW' || code === 'ArrowUp') inputRef.current.gas = true;
      if (code === 'KeyS' || code === 'ArrowDown') inputRef.current.brake = true;
      if (code === 'KeyA' || code === 'ArrowLeft') inputRef.current.left = true;
      if (code === 'KeyD' || code === 'ArrowRight') inputRef.current.right = true;
      if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'Space') inputRef.current.drift = true;
      if (code === 'KeyR') {
        startOrRestart();
      } else if (phase === 'ready' && (code === 'KeyW' || code === 'ArrowUp' || code === 'Enter' || code === 'Space')) {
        startOrRestart();
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      const code = e.code;
      if (code === 'KeyW' || code === 'ArrowUp') inputRef.current.gas = false;
      if (code === 'KeyS' || code === 'ArrowDown') inputRef.current.brake = false;
      if (code === 'KeyA' || code === 'ArrowLeft') inputRef.current.left = false;
      if (code === 'KeyD' || code === 'ArrowRight') inputRef.current.right = false;
      if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'Space') inputRef.current.drift = false;
    };

    const clearInputs = () => {
      inputRef.current.gas = false;
      inputRef.current.brake = false;
      inputRef.current.left = false;
      inputRef.current.right = false;
      inputRef.current.drift = false;
    };

    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    window.addEventListener('blur', clearInputs);

    // Animation loop
    let rafId = 0;
    let lastNow = performance.now();
    let hudTimer = 0;

    const tempForward = new THREE.Vector3();
    const tempRight = new THREE.Vector3();
    const tempVelSpark = new THREE.Vector3();
    const tempPosSpark = new THREE.Vector3();
    const tempBasis = new THREE.Matrix4();
    const tempRotQ = new THREE.Quaternion();
    const tempTrackQ = new THREE.Quaternion();

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min((now - lastNow) / 1000, 0.05);
      lastNow = now;

      const fps = engine.recordFrame(now);
      if (fps !== lastFpsRef.current) {
        lastFpsRef.current = fps;
        onFpsChangeRef.current?.(fps);
      }

      // Scroll boost pad textures subtly
      for (const tex of track.boostTextures) {
        tex.offset.y = (tex.offset.y - dt * 1.4) % 1;
      }

      const inp = inputRef.current;
      let wrongWay = false;

      if (phase === 'racing') {
        const dtMs = dt * 1000;
        lapElapsedMs += dtMs;
        totalElapsedMs += dtMs;
        padCooldown = Math.max(0, padCooldown - dt);

        if (boostTimer > 0) {
          boostTimer = Math.max(0, boostTimer - dt);
          if (boostTimer === 0) boostPower = 0;
        }

        // Steering input: +1 left, -1 right
        const steer = (inp.left ? 1 : 0) - (inp.right ? 1 : 0);
        const maxBaseSpeed = 29.0; // Tuned so 510-552m circuits exceed 12,000ms server floor
        const maxSpeed = maxBaseSpeed + boostPower;
        const accel = inp.gas ? 24.5 + boostPower * 1.15 : 0;
        const brakeDecel = inp.brake ? (kSpeed > 1 ? 30 : 12) : 0;

        // Drift engagement & 3-tier spark charge
        const wantsDrift = inp.drift && kSpeed > 10.5 && (steer !== 0 || drifting);
        if (wantsDrift) {
          if (!drifting) {
            drifting = true;
            driftDir = steer !== 0 ? steer : 1;
          }
          driftCharge += dt * (steer * driftDir > 0 ? 1.15 : 0.72);
          driftTier = driftCharge >= 2.05 ? 3 : driftCharge >= 1.25 ? 2 : driftCharge >= 0.55 ? 1 : 0;
        } else if (drifting) {
          // Release drift turbo boost if charged
          if (driftTier > 0) {
            const tierPower = driftTier === 3 ? 6.2 : driftTier === 2 ? 4.8 : 3.4;
            const tierDur = driftTier === 3 ? 1.85 : driftTier === 2 ? 1.25 : 0.75;
            boostPower = Math.max(boostPower, tierPower);
            boostTimer = Math.max(boostTimer, tierDur);
            driftBoosts += 1;
            score = Math.min(50000, score + driftTier * 150);
            playSfx('boost', mutedRef.current);

            const burstCol = driftTier === 3 ? COLOR_TIER_3 : driftTier === 2 ? COLOR_TIER_2 : COLOR_TIER_1;
            for (let b = 0; b < 14; b += 1) {
              const ang = (b / 14) * Math.PI * 2;
              tempVelSpark.set(Math.cos(ang) * 7, 2.2 + Math.random() * 3.5, Math.sin(ang) * 7);
              tempPosSpark.copy(kPos).add(new THREE.Vector3(0, 0.45, 0));
              spawnSpark(tempPosSpark, tempVelSpark, burstCol, 0.42, 1.35);
            }
          }
          drifting = false;
          driftDir = 0;
          driftCharge = 0;
          driftTier = 0;
        }

        // Yaw turning
        const speedTurnScale = Math.min(1, Math.abs(kSpeed) / 9.5);
        const turnSign = kSpeed >= -0.5 ? 1 : -1;
        const turnRate = drifting ? 1.65 * driftDir + steer * 0.78 : steer * 1.95;
        kYaw = wrapAngle(kYaw + turnRate * speedTurnScale * turnSign * dt);

        // Lateral-slip velocity decomposition
        tempForward.set(Math.sin(kYaw), 0, Math.cos(kYaw));
        tempRight.set(-Math.cos(kYaw), 0, Math.sin(kYaw));

        let forwardSpeed = kVel.dot(tempForward);
        let lateralSpeed = kVel.dot(tempRight);

        forwardSpeed += accel * dt;
        if (inp.brake) {
          forwardSpeed -= brakeDecel * dt;
        } else if (!inp.gas) {
          forwardSpeed *= Math.exp(-1.5 * dt);
        }
        if (boostTimer > 0) {
          forwardSpeed += 8.5 * dt;
        }
        // Subtle drift cornering drag
        if (drifting) {
          forwardSpeed *= Math.exp(-0.22 * dt);
        }
        forwardSpeed = Math.max(-9, Math.min(maxSpeed, forwardSpeed));

        const grip = drifting ? 2.15 : 8.8;
        lateralSpeed *= Math.exp(-grip * dt);

        kVel.copy(tempForward).multiplyScalar(forwardSpeed).addScaledVector(tempRight, lateralSpeed);
        kPos.x += kVel.x * dt;
        kPos.z += kVel.z * dt;
        kSpeed = forwardSpeed;

        // Track surface projection & outer barrier containment
        const prevSampleIdx = sampleIdx;
        sampleIdx = findClosestSampleIndex(track.samples, kPos.x, kPos.z, sampleIdx);
        const s = track.samples[sampleIdx]!;

        const relX = kPos.x - s.pos.x;
        const relZ = kPos.z - s.pos.z;
        let latOffset = relX * s.right.x + relZ * s.right.z;
        const maxLat = track.roadHalfWidth + 0.35;
        if (Math.abs(latOffset) > maxLat) {
          const sign = Math.sign(latOffset);
          const push = latOffset - sign * maxLat;
          kPos.x -= s.right.x * push;
          kPos.z -= s.right.z * push;
          latOffset = sign * maxLat;
          // Scrub excess outward velocity cleanly
          const vn = kVel.x * s.right.x + kVel.z * s.right.z;
          if (vn * sign > 0) {
            kVel.x -= s.right.x * vn * 1.15;
            kVel.z -= s.right.z * vn * 1.15;
            kSpeed *= 0.88;
          }
        }
        kPos.y = s.pos.y + (latOffset * Math.tan(-s.bank)) * 0.55 + 0.06;

        // Wrong way check
        wrongWay = kSpeed > 4 && tempForward.dot(s.tangent) < -0.45;

        // Boost pad check
        if (padCooldown <= 0) {
          for (const padIdx of track.boostPadIndices) {
            const ps = track.samples[padIdx % SEGMENTS]!;
            const dx = kPos.x - ps.pos.x;
            const dz = kPos.z - ps.pos.z;
            if (dx * dx + dz * dz < 16) {
              boostPower = Math.max(boostPower, 5.8);
              boostTimer = Math.max(boostTimer, 1.35);
              padCooldown = 0.8;
              score = Math.min(50000, score + 100);
              playSfx('boost', mutedRef.current);
              break;
            }
          }
        }

        // Checkpoint progression
        const nextCpTarget = track.checkpointIndices[checkpointIdx];
        if (nextCpTarget !== undefined) {
          const distAhead = (sampleIdx - nextCpTarget + SEGMENTS) % SEGMENTS;
          if (distAhead >= 0 && distAhead < 22) {
            const lightMat = track.checkpointLights[checkpointIdx];
            if (lightMat) {
              lightMat.color.setHex(0x2a8f5c);
              lightMat.emissive.setHex(0x2a8f5c);
              lightMat.emissiveIntensity = 0.55;
            }
            checkpointIdx += 1;
            playSfx('pickup', mutedRef.current);
          }
        }

        // Lap completion check
        if (checkpointIdx >= track.checkpointIndices.length && prevSampleIdx > SEGMENTS - 26 && sampleIdx < 24) {
          const completedLapMs = Math.max(100, Math.round(lapElapsedMs));
          const isNewBest = bestLapMs === null || completedLapMs < bestLapMs;
          if (isNewBest) {
            bestLapMs = completedLapMs;
          }

          // Finalize ghost sample for this lap
          if (currentLapPath.length < GHOST_MAX_POINTS) {
            currentLapPath.push([
              Math.min(MAX_VALID_LAP_MS, completedLapMs),
              clampGhostCoord(kPos.x),
              clampGhostCoord(kPos.z),
              clampGhostAngle(kYaw),
            ]);
          }
          if (
            isNewBest &&
            completedLapMs >= MIN_VALID_LAP_MS &&
            completedLapMs <= MAX_VALID_LAP_MS &&
            currentLapPath.length >= 10
          ) {
            onGhostCompleteRef.current?.(currentTrackId, completedLapMs, currentLapPath.slice(0, GHOST_MAX_POINTS));
          }

          playSfx('score', mutedRef.current);
          if (lap >= TOTAL_LAPS) {
            phase = 'finished';
            const finalTotalMs = Math.max(MIN_VALID_TOTAL_MS, Math.round(totalElapsedMs));
            const finalBestMs = Math.max(MIN_VALID_LAP_MS, Math.round(bestLapMs ?? completedLapMs));
            score = computeRaceScore(finalTotalMs, finalBestMs, driftBoosts);
            finishSummary = {
              trackId: currentTrackId,
              bestLapMs: finalBestMs,
              totalMs: finalTotalMs,
              maxDriftBoosts: Math.min(200, driftBoosts),
            };
            if (!runSubmitted) {
              runSubmitted = true;
              onRunCompleteRef.current(score, { ...finishSummary });
            }
          } else {
            lap += 1;
            checkpointIdx = 0;
            lapElapsedMs = 0;
            currentLapPath = [];
            lastGhostSampleMs = -999;
            resetCheckpointLights();
          }
        }

        // Record ghost telemetry ~250ms, capped <= 160 points per lap
        if (
          phase === 'racing' &&
          lapElapsedMs - lastGhostSampleMs >= GHOST_SAMPLE_INTERVAL_MS &&
          currentLapPath.length < GHOST_MAX_POINTS - 1
        ) {
          lastGhostSampleMs = lapElapsedMs;
          currentLapPath.push([
            Math.min(MAX_VALID_LAP_MS, Math.max(0, Math.round(lapElapsedMs))),
            clampGhostCoord(kPos.x),
            clampGhostCoord(kPos.z),
            clampGhostAngle(kYaw),
          ]);
        }

        // Dynamic body roll, pitch, slip yaw & wheel rotation
        const speedRatio = Math.min(1, Math.abs(kSpeed) / maxBaseSpeed);
        const targetRoll = -(drifting ? driftDir * 0.14 + steer * 0.04 : steer * 0.08) * speedRatio;
        const targetPitch = (inp.gas ? -0.04 : inp.brake ? 0.055 : 0) - (boostTimer > 0 ? 0.04 : 0);
        const targetSlip = drifting ? driftDir * 0.24 + steer * 0.06 : 0;

        const damp = 1 - Math.exp(-10 * dt);
        visualRoll += (targetRoll - visualRoll) * damp;
        visualPitch += (targetPitch - visualPitch) * damp;
        visualSlipYaw += (targetSlip - visualSlipYaw) * damp;
        wheelSpin += kSpeed * dt * 2.4;

        // Front steering visuals
        const frontWheelAngle = steer * 0.42;
        kart.frontLeftPivot.rotation.y = frontWheelAngle;
        kart.frontRightPivot.rotation.y = frontWheelAngle;

        // Drift spark emission from rear tires
        if (drifting && kSpeed > 10) {
          sparkSpawnAccum += dt * (driftTier >= 2 ? 55 : 32);
          const col = driftTier === 3 ? COLOR_TIER_3 : driftTier === 2 ? COLOR_TIER_2 : COLOR_TIER_1;
          while (sparkSpawnAccum >= 1) {
            sparkSpawnAccum -= 1;
            const side = Math.random() > 0.5 ? 1 : -1;
            tempPosSpark
              .copy(kPos)
              .addScaledVector(tempForward, -1.1)
              .addScaledVector(tempRight, side * 1.05)
              .add(new THREE.Vector3(0, 0.22, 0));
            tempVelSpark
              .copy(tempForward)
              .multiplyScalar(-4 - Math.random() * 4)
              .addScaledVector(tempRight, side * (2.5 + Math.random() * 3.5))
              .add(new THREE.Vector3(0, 2 + Math.random() * 2.8, 0));
            spawnSpark(tempPosSpark, tempVelSpark, col, 0.28 + driftTier * 0.05, 0.8 + driftTier * 0.28);
          }
        } else {
          sparkSpawnAccum = 0;
        }

        // Update live score subtly
        if (score !== lastReportedScoreRef.current) {
          lastReportedScoreRef.current = score;
          onScoreChangeRef.current?.(score);
        }
      } else if (phase === 'ready') {
        // Gentle idle showroom pan behind the starting grid
        const tIdle = now * 0.00035;
        const start = track.samples[0]!;
        desiredCamPos
          .copy(start.pos)
          .addScaledVector(start.tangent, -12.5)
          .addScaledVector(start.right, Math.sin(tIdle) * 4.2)
          .add(new THREE.Vector3(0, 5.2, 0));
        desiredCamLook
          .copy(start.pos)
          .addScaledVector(start.tangent, 6)
          .add(new THREE.Vector3(0, 1.4, 0));
        camera.position.lerp(desiredCamPos, 1 - Math.exp(-3 * dt));
        camera.lookAt(desiredCamLook);
      }

      // Apply kart transform aligned to track surface normal
      const curSample = track.samples[sampleIdx]!;
      kart.root.position.copy(kPos);
      tempBasis.makeBasis(curSample.right, curSample.up, curSample.tangent);
      tempTrackQ.setFromRotationMatrix(tempBasis);
      const trackYaw = Math.atan2(curSample.tangent.x, curSample.tangent.z);
      tempRotQ.setFromAxisAngle(WORLD_UP, wrapAngle(kYaw + visualSlipYaw - trackYaw));
      kart.root.quaternion.copy(tempTrackQ).multiply(tempRotQ);

      kart.bodyTilt.rotation.z = visualRoll;
      kart.bodyTilt.rotation.x = visualPitch;
      for (const wm of kart.wheelMeshes) {
        wm.rotation.x = wheelSpin;
      }
      const flameOn = boostTimer > 0 && phase === 'racing';
      for (const flame of kart.exhaustFlames) {
        flame.visible = flameOn;
        if (flameOn) {
          const pulse = 0.8 + Math.random() * 0.55;
          flame.scale.set(1, pulse, 1);
        }
      }

      // Keep sun shadow frustum centered around kart
      sun.position.set(kPos.x + 48, kPos.y + 78, kPos.z + 36);
      sun.target.position.copy(kPos);

      // Update translucent 3D Ghost Kart interpolation
      const ghost = bestGhostRef.current;
      if (phase === 'racing' && ghost && ghost.track_id === currentTrackId && ghost.path.length >= 2) {
        const pts = ghost.path;
        const tMs = lapElapsedMs % Math.max(1000, ghost.lap_ms);
        let segA = pts[0]!;
        let segB = pts[pts.length - 1]!;
        if (tMs <= segA[0]) {
          segB = segA;
        } else if (tMs >= segB[0]) {
          segA = segB;
        } else {
          for (let i = 0; i < pts.length - 1; i += 1) {
            const p0 = pts[i]!;
            const p1 = pts[i + 1]!;
            if (tMs >= p0[0] && tMs <= p1[0]) {
              segA = p0;
              segB = p1;
              break;
            }
          }
        }
        const span = Math.max(1, segB[0] - segA[0]);
        const alpha = segA === segB ? 0 : Math.max(0, Math.min(1, (tMs - segA[0]) / span));
        const gx = segA[1] + (segB[1] - segA[1]) * alpha;
        const gz = segA[2] + (segB[2] - segA[2]) * alpha;
        const dYaw = wrapAngle(segB[3] - segA[3]);
        const gyaw = wrapAngle(segA[3] + dYaw * alpha);
        const gsIdx = findClosestSampleIndex(track.samples, gx, gz, 0);
        const gs = track.samples[gsIdx]!;

        ghostKart.root.visible = true;
        ghostKart.root.position.set(gx, gs.pos.y + 0.14, gz);
        ghostKart.root.rotation.set(0, gyaw, 0);
      } else {
        ghostKart.root.visible = false;
      }

      // Update InstancedMesh sparks
      for (let i = 0; i < SPARK_COUNT; i += 1) {
        const p = sparks[i]!;
        if (!p.active) continue;
        p.life += dt;
        if (p.life >= p.maxLife) {
          p.active = false;
          sparkDummy.position.set(0, -100, 0);
          sparkDummy.scale.set(0, 0, 0);
          sparkDummy.updateMatrix();
          sparkMesh.setMatrixAt(i, sparkDummy.matrix);
          continue;
        }
        p.vel.y -= 14 * dt;
        p.pos.addScaledVector(p.vel, dt);
        const ratio = 1 - p.life / p.maxLife;
        sparkDummy.position.copy(p.pos);
        sparkDummy.rotation.set(p.life * 10, p.life * 7, 0);
        sparkDummy.scale.setScalar(p.scale * ratio);
        sparkDummy.updateMatrix();
        sparkMesh.setMatrixAt(i, sparkDummy.matrix);
        sparkMesh.setColorAt(i, p.color);
      }
      sparkMesh.instanceMatrix.needsUpdate = true;
      if (sparkMesh.instanceColor) sparkMesh.instanceColor.needsUpdate = true;

      // Spring-damped chase camera + FOV kick
      if (phase === 'racing' || phase === 'finished') {
        tempForward.set(Math.sin(kYaw), 0, Math.cos(kYaw));
        tempRight.set(-Math.cos(kYaw), 0, Math.sin(kYaw));
        const sway = drifting ? -driftDir * 1.15 : 0;
        desiredCamPos
          .copy(kPos)
          .addScaledVector(tempForward, -10.8)
          .addScaledVector(tempRight, sway)
          .add(new THREE.Vector3(0, 4.45, 0));
        desiredCamLook
          .copy(kPos)
          .addScaledVector(tempForward, 6.2)
          .add(new THREE.Vector3(0, 1.35, 0));

        const posLerp = 1 - Math.exp(-7.2 * dt);
        const lookLerp = 1 - Math.exp(-11.5 * dt);
        camPos.lerp(desiredCamPos, posLerp);
        camLook.lerp(desiredCamLook, lookLerp);
        camera.position.copy(camPos);
        camera.lookAt(camLook);

        const targetFov = boostTimer > 0 ? 68 : 58 + Math.min(4, Math.abs(kSpeed) * 0.12);
        if (Math.abs(camera.fov - targetFov) > 0.05) {
          camera.fov += (targetFov - camera.fov) * (1 - Math.exp(-6.5 * dt));
          camera.updateProjectionMatrix();
        }
      }

      engine.renderer.render(scene, camera);

      // Throttled HUD sync (~15Hz)
      hudTimer += dt;
      if (hudTimer >= 0.065) {
        hudTimer = 0;
        const speedKmh = Math.round(Math.abs(kSpeed) * 5.2);
        const hasGhost = Boolean(bestGhostRef.current?.track_id === currentTrackId && bestGhostRef.current.path.length >= 2);
        setHud((prev) => ({
          ...prev,
          phase,
          trackId: currentTrackId,
          lap,
          speedKmh,
          lapMs: Math.round(lapElapsedMs),
          totalMs: Math.round(totalElapsedMs),
          bestLapMs,
          checkpointIdx,
          driftTier,
          driftBoosts,
          boostActive: boostTimer > 0,
          score,
          wrongWay,
          ghostActive: hasGhost,
          finishSummary,
        }));
      }
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
      window.removeEventListener('blur', clearInputs);
      actionsRef.current = null;
      engine.dispose(scene);
    };
  }, []);

  const switchTrack = (nextTrack: TrackId) => {
    actionsRef.current?.startOrRestart(nextTrack);
  };

  return (
    <div className="game-root">
      <div className="game-toolbar">
        <div className="game-hud-row">
          <span className="game-badge">{`LAP ${hud.lap}/${hud.totalLaps}`}</span>
          <span className="game-badge">{`${hud.speedKmh} KM/H`}</span>
          <span className="game-badge">{`TIME ${formatMs(hud.lapMs)}`}</span>
          <span className="game-badge">{`BEST ${hud.bestLapMs !== null ? formatMs(hud.bestLapMs) : '--:--.-'}`}</span>
          <span className="game-badge">{`CP ${Math.min(hud.checkpointIdx, 4)}/4`}</span>
          <span className="game-badge">
            {hud.boostActive
              ? 'BOOST ACTIVE'
              : hud.wrongWay
                ? 'WRONG WAY'
                : hud.driftTier > 0
                  ? `DRIFT T${hud.driftTier}`
                  : hud.ghostActive
                    ? 'GHOST ON'
                    : `BOOSTS ${hud.driftBoosts}`}
          </span>
        </div>

        <div className="game-hud-row" role="group" aria-label="Circuit selection">
          <button
            type="button"
            className={`game-chip ${hud.trackId === 'ridge-hairpin' ? 'game-chip-active' : ''}`}
            onClick={() => switchTrack('ridge-hairpin')}
          >
            Ridge Hairpin
          </button>
          <button
            type="button"
            className={`game-chip ${hud.trackId === 'canyon-switchback' ? 'game-chip-active' : ''}`}
            onClick={() => switchTrack('canyon-switchback')}
          >
            Canyon Switchback
          </button>
          <button
            type="button"
            className="arcade-btn"
            onClick={() => actionsRef.current?.startOrRestart()}
          >
            Restart (R)
          </button>
        </div>
      </div>

      <div className="game-canvas-wrap">
        <div ref={mountRef} className="webgl-host" aria-label="Ridge Rush 3D drift circuit viewport" />

        {hud.contextLost && (
          <div className="game-overlay">
            <h3>WebGL Context Lost</h3>
            <p>Graphics driver reset the 3D viewport. Reload the circuit to continue.</p>
            <button
              type="button"
              className="arcade-btn arcade-btn-primary"
              onClick={() => actionsRef.current?.startOrRestart()}
            >
              Recover Viewport
            </button>
          </div>
        )}

        {hud.phase === 'ready' && !hud.contextLost && (
          <div className="game-overlay">
            <h3>Ridge Rush 3D</h3>
            <p>
              Banked canyon drift kart racer. Chain 3-tier drifts (Slate, Amber, Vermilion), hit arrow boost pads,
              clear CP1-CP4 for 3 laps, and race your translucent best-lap ghost.
            </p>
            <p className="controls-note mono">WASD / Arrows Drive - Shift / Space Drift - R Restart</p>
            <button
              type="button"
              className="arcade-btn arcade-btn-primary"
              onClick={() => actionsRef.current?.startOrRestart()}
            >
              Start Race
            </button>
          </div>
        )}

        {hud.phase === 'finished' && hud.finishSummary && !hud.contextLost && (
          <div className="game-overlay">
            <h3>Race Complete</h3>
            <div className="game-hud-row">
              <span className="game-badge">{`SCORE ${hud.score.toLocaleString()}`}</span>
              <span className="game-badge">{`TOTAL ${formatMs(hud.finishSummary.totalMs)}`}</span>
              <span className="game-badge">{`BEST ${formatMs(hud.finishSummary.bestLapMs)}`}</span>
              <span className="game-badge">{`BOOSTS ${hud.finishSummary.maxDriftBoosts}`}</span>
            </div>
            <button
              type="button"
              className="arcade-btn arcade-btn-primary"
              onClick={() => actionsRef.current?.startOrRestart()}
            >
              Race Again
            </button>
          </div>
        )}
      </div>

      <div className="touch-controls" aria-label="Touch driving controls">
        <div className="touch-dpad">
          <button
            type="button"
            className={`touch-btn ${touchActive.left ? 'game-chip-active' : ''}`}
            onPointerDown={() => setTouchKey('left', true)}
            onPointerUp={() => setTouchKey('left', false)}
            onPointerLeave={() => setTouchKey('left', false)}
            onPointerCancel={() => setTouchKey('left', false)}
          >
            LEFT
          </button>
          <button
            type="button"
            className={`touch-btn ${touchActive.right ? 'game-chip-active' : ''}`}
            onPointerDown={() => setTouchKey('right', true)}
            onPointerUp={() => setTouchKey('right', false)}
            onPointerLeave={() => setTouchKey('right', false)}
            onPointerCancel={() => setTouchKey('right', false)}
          >
            RIGHT
          </button>
        </div>
        <div className="touch-dpad">
          <button
            type="button"
            className={`touch-btn ${touchActive.brake ? 'game-chip-active' : ''}`}
            onPointerDown={() => setTouchKey('brake', true)}
            onPointerUp={() => setTouchKey('brake', false)}
            onPointerLeave={() => setTouchKey('brake', false)}
            onPointerCancel={() => setTouchKey('brake', false)}
          >
            BRAKE
          </button>
          <button
            type="button"
            className={`touch-btn ${touchActive.drift ? 'game-chip-active' : ''}`}
            onPointerDown={() => setTouchKey('drift', true)}
            onPointerUp={() => setTouchKey('drift', false)}
            onPointerLeave={() => setTouchKey('drift', false)}
            onPointerCancel={() => setTouchKey('drift', false)}
          >
            DRIFT
          </button>
          <button
            type="button"
            className={`touch-btn ${touchActive.gas ? 'game-chip-active' : ''}`}
            onPointerDown={() => setTouchKey('gas', true)}
            onPointerUp={() => setTouchKey('gas', false)}
            onPointerLeave={() => setTouchKey('gas', false)}
            onPointerCancel={() => setTouchKey('gas', false)}
          >
            GAS
          </button>
        </div>
      </div>
    </div>
  );
}
