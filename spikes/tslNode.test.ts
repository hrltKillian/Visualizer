import { describe, expect, it } from 'vitest';

// Spike D: can Vitest's node environment (no DOM, no navigator.gpu) load three/webgpu and
// three/tsl and build TSL graphs? Nothing here needs a renderer: nodes are plain JS objects
// until a NodeBuilder compiles them. Dynamic imports keep a load failure inside the test.
describe('spike D: three/webgpu + three/tsl under Vitest (node)', () => {
  it('imports both entry points and they share one TSL instance', async () => {
    const [webgpu, tsl] = await Promise.all([import('three/webgpu'), import('three/tsl')]);

    expect(webgpu.REVISION).toBe('187');
    // three.webgpu.js re-exports three.tsl.js, so both paths must yield the same functions.
    expect(webgpu.TSL.uniform).toBe(tsl.uniform);
  });

  it('builds uniforms, operators, Fn and a node material without a renderer', async () => {
    const { MeshBasicNodeMaterial } = await import('three/webgpu');
    const { Fn, float, uniform, vec3 } = await import('three/tsl');

    const gain = uniform(1);
    gain.value = 2;
    expect(gain.isNode).toBe(true);
    expect(gain.value).toBe(2);

    const tinted = vec3(1, 0.5, 0.25).mul(gain);
    expect(tinted.isNode).toBe(true);

    const pulse = Fn(() => float(0.5).add(gain.mul(0.25)));
    const pulseCall = pulse();
    expect(pulseCall.isNode).toBe(true);

    const material = new MeshBasicNodeMaterial();
    material.colorNode = tinted.mul(pulseCall);
    expect(material.isNodeMaterial).toBe(true);
    expect(material.colorNode?.isNode).toBe(true);
  });
});
