import * as THREE from 'three';

function createCanvas(size = 256): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Could not initialize 2D context for procedural texture');
  return [canvas, ctx];
}

function makeTexture(canvas: HTMLCanvasElement, repeatX = 1, repeatY = 1, isColor = true): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  if (isColor) tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

export interface PbrTextureSet {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  bumpMap: THREE.CanvasTexture;
}

export function createWoodPlankTexture(repeatX = 2, repeatY = 2): PbrTextureSet {
  const [c, ctx] = createCanvas(256);
  const [r, rctx] = createCanvas(256);
  ctx.fillStyle = '#5c402a';
  ctx.fillRect(0, 0, 256, 256);
  rctx.fillStyle = '#c8c8c8';
  rctx.fillRect(0, 0, 256, 256);

  for (let i = 0; i < 8; i++) {
    const y = i * 32;
    const tone = i % 2 === 0 ? '#664830' : '#533925';
    ctx.fillStyle = tone;
    ctx.fillRect(0, y + 1, 256, 30);
    ctx.fillStyle = '#2f1f13';
    ctx.fillRect(0, y, 256, 2);
    rctx.fillStyle = i % 2 === 0 ? '#b8b8b8' : '#d2d2d2';
    rctx.fillRect(0, y + 2, 256, 28);
    // wood grain lines
    for (let g = 0; g < 10; g++) {
      ctx.fillStyle = 'rgba(28, 17, 9, 0.22)';
      ctx.fillRect(0, y + 4 + g * 2.5, 256, 1);
    }
  }
  return {
    map: makeTexture(c, repeatX, repeatY, true),
    roughnessMap: makeTexture(r, repeatX, repeatY, false),
    bumpMap: makeTexture(r, repeatX, repeatY, false),
  };
}

export function createSandstoneTexture(repeatX = 6, repeatY = 6): PbrTextureSet {
  const [c, ctx] = createCanvas(256);
  const [r, rctx] = createCanvas(256);
  ctx.fillStyle = '#b98d5c';
  ctx.fillRect(0, 0, 256, 256);
  rctx.fillStyle = '#e0e0e0';
  rctx.fillRect(0, 0, 256, 256);

  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 1800; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const s = 1 + rand() * 3;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(222, 186, 134, 0.28)' : 'rgba(116, 77, 42, 0.22)';
    ctx.fillRect(x, y, s, s);
    const rv = Math.floor(190 + rand() * 55);
    rctx.fillStyle = `rgb(${rv},${rv},${rv})`;
    rctx.fillRect(x, y, s, s);
  }
  return {
    map: makeTexture(c, repeatX, repeatY, true),
    roughnessMap: makeTexture(r, repeatX, repeatY, false),
    bumpMap: makeTexture(r, repeatX, repeatY, false),
  };
}

export function createAsphaltTexture(repeatX = 1, repeatY = 12): THREE.CanvasTexture {
  const [c, ctx] = createCanvas(256);
  ctx.fillStyle = '#23262c';
  ctx.fillRect(0, 0, 256, 256);
  let seed = 4242;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };
  for (let i = 0; i < 2400; i++) {
    const x = rand() * 256;
    const y = rand() * 256;
    const v = 28 + Math.floor(rand() * 34);
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`;
    ctx.fillRect(x, y, 2, 2);
  }
  // dashed center line
  ctx.fillStyle = '#e09f3e';
  ctx.fillRect(124, 16, 8, 96);
  ctx.fillRect(124, 144, 8, 96);
  // shoulder stripes
  ctx.fillStyle = '#d4d8e0';
  ctx.fillRect(8, 0, 6, 256);
  ctx.fillRect(242, 0, 6, 256);
  return makeTexture(c, repeatX, repeatY, true);
}

export function createSterileTileTexture(repeatX = 4, repeatY = 4): THREE.CanvasTexture {
  const [c, ctx] = createCanvas(256);
  ctx.fillStyle = '#cfd6d9';
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = '#9aa6ac';
  ctx.lineWidth = 4;
  for (let x = 0; x <= 256; x += 64) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, 256);
    ctx.stroke();
  }
  for (let y = 0; y <= 256; y += 64) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(256, y);
    ctx.stroke();
  }
  return makeTexture(c, repeatX, repeatY, true);
}

export function createConcreteFloorTexture(repeatX = 6, repeatY = 6): THREE.CanvasTexture {
  const [c, ctx] = createCanvas(256);
  ctx.fillStyle = '#20242b';
  ctx.fillRect(0, 0, 256, 256);
  ctx.strokeStyle = '#2c323c';
  ctx.lineWidth = 2;
  ctx.strokeRect(2, 2, 124, 124);
  ctx.strokeRect(130, 2, 124, 124);
  ctx.strokeRect(2, 130, 124, 124);
  ctx.strokeRect(130, 130, 124, 124);
  return makeTexture(c, repeatX, repeatY, true);
}

export function createPingPongTableTexture(): THREE.CanvasTexture {
  const [c, ctx] = createCanvas(512);
  ctx.fillStyle = '#1b4768';
  ctx.fillRect(0, 0, 512, 512);
  ctx.strokeStyle = '#f2f3f5';
  ctx.lineWidth = 10;
  ctx.strokeRect(8, 8, 496, 496);
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(256, 8);
  ctx.lineTo(256, 504);
  ctx.stroke();
  return makeTexture(c, 1, 1, true);
}
