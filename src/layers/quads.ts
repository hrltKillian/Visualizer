// The shape of every non-fullscreen 2D layer (bars, discs, sprites): batches of instanced unit
// quads drawn additively into the layer pass. Each batch places its own corners in clip space and
// shades premultiplied linear HDR, so the camera is never used (kept for pass()).
import type { Node } from 'three/webgpu';
import {
  AdditiveBlending,
  Mesh,
  NodeMaterial,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
} from 'three/webgpu';

export interface QuadBatch {
  /** Instances of the unit quad: positionGeometry.xy in [−0.5, 0.5], uv() in [0, 1]. */
  count: number;
  /**
   * Clip-space corner. The quad must keep a positive determinant (counter-clockwise on screen):
   * a mirrored quad is back-facing and culled (spike A).
   */
  vertex: Node<'vec4'>;
  /** Premultiplied linear HDR: vec4(color · coverage, coverage). */
  fragment: Node<'vec4'>;
}

export interface QuadLayer {
  readonly scene: Scene;
  readonly camera: OrthographicCamera;
  dispose(): void;
}

function additiveMaterial({ vertex, fragment }: QuadBatch): NodeMaterial {
  const material = new NodeMaterial();
  material.vertexNode = vertex;
  material.fragmentNode = fragment;
  // Premultiplied additive (One, One): glows accumulate and alpha sums coverage.
  material.blending = AdditiveBlending;
  material.premultipliedAlpha = true;
  material.transparent = true;
  material.depthTest = false;
  material.depthWrite = false;
  return material;
}

export function createQuadLayer(batches: readonly QuadBatch[]): QuadLayer {
  const geometry = new PlaneGeometry(1, 1);
  const scene = new Scene();
  // Targets clear to alpha 0: the layer stays premultiplied over transparent black.
  scene.background = null;
  const materials = batches.map((batch) => {
    const material = additiveMaterial(batch);
    const mesh = new Mesh(geometry, material);
    // Mesh.count instances the quad without an instanceMatrix buffer (spike A).
    mesh.count = batch.count;
    // Corners are placed on the GPU: CPU bounds would cull wrongly.
    mesh.frustumCulled = false;
    scene.add(mesh);
    return material;
  });
  return {
    scene,
    camera: new OrthographicCamera(-1, 1, 1, -1, 0, 1),
    dispose() {
      geometry.dispose();
      for (const material of materials) material.dispose();
    },
  };
}
