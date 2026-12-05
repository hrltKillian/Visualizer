// The common shape of fullscreen layers (and of the stack composite): one clip-space quad.
import { positionGeometry, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';
import { Mesh, NodeMaterial, OrthographicCamera, PlaneGeometry, Scene } from 'three/webgpu';

export interface FullscreenLayer {
  readonly scene: Scene;
  readonly camera: OrthographicCamera;
  dispose(): void;
}

/**
 * A quad covering the whole target whose fragment output is `colorNode` (linear HDR, premultiplied
 * alpha), written as is: no blending, no depth, no tone mapping. `uv()` spans 0..1 over the quad.
 */
export function createFullscreenLayer(colorNode: Node<'vec4'>): FullscreenLayer {
  const geometry = new PlaneGeometry(2, 2);
  const material = new NodeMaterial();
  // Clip-space placement: the quad covers any target whatever the camera (kept for pass()).
  material.vertexNode = vec4(positionGeometry.xy, 0, 1);
  // fragmentNode bypasses the material output stage, so alpha is never forced to 1.
  material.fragmentNode = colorNode;
  material.depthTest = false;
  material.depthWrite = false;
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false;
  const scene = new Scene();
  // Targets clear to alpha 0: a layer stays premultiplied over transparent black.
  scene.background = null;
  scene.add(mesh);
  return {
    scene,
    camera: new OrthographicCamera(-1, 1, 1, -1, 0, 1),
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}
