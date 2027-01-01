import * as THREE from 'three';
import type { QualityTier } from '../../shared/types.ts';

export interface DisposalStats {
  geometries: number;
  materials: number;
  textures: number;
  renderTargets: number;
}

const TEXTURE_KEYS = [
  'map',
  'normalMap',
  'bumpMap',
  'roughnessMap',
  'metalnessMap',
  'emissiveMap',
  'aoMap',
  'alphaMap',
  'envMap',
  'specularMap',
] as const;

export function disposeMaterial(
  material: THREE.Material,
  seenMaterials: Set<THREE.Material>,
  seenTextures: Set<THREE.Texture>,
  stats: DisposalStats,
): void {
  if (seenMaterials.has(material)) return;
  seenMaterials.add(material);

  const rec = material as unknown as Record<string, unknown>;
  for (const key of TEXTURE_KEYS) {
    const val = rec[key];
    if (val instanceof THREE.Texture && !seenTextures.has(val)) {
      seenTextures.add(val);
      val.dispose();
      stats.textures += 1;
    }
  }
  if (material instanceof THREE.ShaderMaterial && material.uniforms) {
    for (const uniform of Object.values(material.uniforms)) {
      if (uniform?.value instanceof THREE.Texture && !seenTextures.has(uniform.value)) {
        seenTextures.add(uniform.value);
        uniform.value.dispose();
        stats.textures += 1;
      }
    }
  }
  material.dispose();
  stats.materials += 1;
}

export function disposeObjectTree(
  root: THREE.Object3D,
  extraRenderTargets: THREE.WebGLRenderTarget[] = [],
  extraTextures: THREE.Texture[] = [],
): DisposalStats {
  const stats: DisposalStats = {
    geometries: 0,
    materials: 0,
    textures: 0,
    renderTargets: 0,
  };
  const seenGeos = new Set<THREE.BufferGeometry>();
  const seenMats = new Set<THREE.Material>();
  const seenTex = new Set<THREE.Texture>();

  root.traverse((obj) => {
    const mesh = obj as THREE.Mesh;
    if (mesh.geometry && mesh.geometry instanceof THREE.BufferGeometry && !seenGeos.has(mesh.geometry)) {
      seenGeos.add(mesh.geometry);
      mesh.geometry.dispose();
      stats.geometries += 1;
    }
    if (mesh.material) {
      if (Array.isArray(mesh.material)) {
        for (const m of mesh.material) {
          disposeMaterial(m, seenMats, seenTex, stats);
        }
      } else if (mesh.material instanceof THREE.Material) {
        disposeMaterial(mesh.material, seenMats, seenTex, stats);
      }
    }
  });

  for (const tex of extraTextures) {
    if (!seenTex.has(tex)) {
      seenTex.add(tex);
      tex.dispose();
      stats.textures += 1;
    }
  }

  for (const rt of extraRenderTargets) {
    rt.dispose();
    stats.renderTargets += 1;
  }

  return stats;
}

export interface ManagedEngine {
  renderer: THREE.WebGLRenderer;
  width: number;
  height: number;
  onResize: (cb: (width: number, height: number) => void) => void;
  setQuality: (quality: QualityTier) => void;
  recordFrame: (nowMs: number) => number;
  dispose: (
    scene: THREE.Object3D,
    renderTargets?: THREE.WebGLRenderTarget[],
    extraTextures?: THREE.Texture[],
  ) => DisposalStats;
}

export function createManagedEngine(
  container: HTMLElement,
  quality: QualityTier,
  onContextLost?: () => void,
): ManagedEngine {
  const renderer = new THREE.WebGLRenderer({
    antialias: quality === 'high',
    powerPreference: 'high-performance',
    alpha: false,
    preserveDrawingBuffer: false,
  });

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.32;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = quality === 'high' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;

  const canvas = renderer.domElement;
  canvas.className = 'webgl-canvas';
  canvas.setAttribute('role', 'img');
  canvas.tabIndex = 0;

  const rect = container.getBoundingClientRect();
  let width = Math.max(320, Math.round(rect.width || 960));
  let height = Math.max(180, Math.round(rect.height || 540));

  const applyDpr = (tier: QualityTier) => {
    const dpr = Math.min(window.devicePixelRatio || 1, tier === 'high' ? 2 : 1.25);
    renderer.setPixelRatio(dpr);
    renderer.shadowMap.type = tier === 'high' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;
    renderer.setSize(width, height, false);
  };

  applyDpr(quality);
  container.replaceChildren(canvas);

  const resizeListeners: Array<(w: number, h: number) => void> = [];
  const ro = new ResizeObserver((entries) => {
    const entry = entries[0];
    if (!entry) return;
    const nw = Math.max(240, Math.round(entry.contentRect.width));
    const nh = Math.max(160, Math.round(entry.contentRect.height));
    if (nw !== width || nh !== height) {
      width = nw;
      height = nh;
      renderer.setSize(width, height, false);
      for (const cb of resizeListeners) cb(width, height);
    }
  });
  ro.observe(container);

  const handleContextLost = (e: Event) => {
    e.preventDefault();
    onContextLost?.();
  };
  canvas.addEventListener('webglcontextlost', handleContextLost, false);

  let fpsFrames = 0;
  let fpsLast = performance.now();
  let currentFps = 60;

  return {
    renderer,
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    onResize(cb) {
      resizeListeners.push(cb);
    },
    setQuality(tier) {
      applyDpr(tier);
    },
    recordFrame(nowMs) {
      fpsFrames += 1;
      const elapsed = nowMs - fpsLast;
      if (elapsed >= 500) {
        currentFps = Math.round((fpsFrames * 1000) / elapsed);
        fpsFrames = 0;
        fpsLast = nowMs;
      }
      return currentFps;
    },
    dispose(scene, renderTargets = [], extraTextures = []) {
      ro.disconnect();
      canvas.removeEventListener('webglcontextlost', handleContextLost);
      const stats = disposeObjectTree(scene, renderTargets, extraTextures);
      renderer.renderLists.dispose();
      renderer.dispose();
      if (canvas.parentElement === container) {
        container.removeChild(canvas);
      }
      return stats;
    },
  };
}
