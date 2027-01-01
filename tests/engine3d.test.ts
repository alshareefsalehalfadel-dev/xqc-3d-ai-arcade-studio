import { describe, it, expect, vi } from 'vitest';
import * as THREE from 'three';
import { disposeObjectTree } from '../src/client/engine/Engine3D.ts';

describe('Engine3D GPU resource disposal', () => {
  it('disposes shared geometries, materials, textures, and render targets exactly once', () => {
    const scene = new THREE.Scene();
    const sharedGeo = new THREE.BoxGeometry(1, 1, 1);
    const tex = new THREE.Texture();
    const sharedMat = new THREE.MeshStandardMaterial({ map: tex });
    const rt = new THREE.WebGLRenderTarget(128, 128);

    const geoSpy = vi.spyOn(sharedGeo, 'dispose');
    const matSpy = vi.spyOn(sharedMat, 'dispose');
    const texSpy = vi.spyOn(tex, 'dispose');
    const rtSpy = vi.spyOn(rt, 'dispose');

    const m1 = new THREE.Mesh(sharedGeo, sharedMat);
    const m2 = new THREE.Mesh(sharedGeo, sharedMat);
    scene.add(m1, m2);

    const stats = disposeObjectTree(scene, [rt]);
    expect(stats).toEqual({
      geometries: 1,
      materials: 1,
      textures: 1,
      renderTargets: 1,
    });
    expect(geoSpy).toHaveBeenCalledTimes(1);
    expect(matSpy).toHaveBeenCalledTimes(1);
    expect(texSpy).toHaveBeenCalledTimes(1);
    expect(rtSpy).toHaveBeenCalledTimes(1);
  });
});
