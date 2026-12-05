import { describe, expect, it } from 'vitest';
import { FEATURE_IDS, type FeatureId } from '../features/sources.ts';
import { createParamSet } from '../params/paramSet.ts';
import { defaultState, defineSchema } from '../params/schema.ts';
import { createParamUniforms } from './paramUniforms.ts';

const SCHEMA = defineSchema({
  size: { kind: 'number', label: 'Size', min: 0, max: 2, default: 0.5 },
  spin: { kind: 'rate', label: 'Spin', min: 0, max: 4, default: 2 },
  mode: {
    kind: 'select',
    label: 'Mode',
    options: [
      { value: 'line', label: 'Line' },
      { value: 'ring', label: 'Ring' },
    ],
    default: 'line',
  },
  mirror: { kind: 'toggle', label: 'Mirror', default: false },
  count: { kind: 'number', label: 'Count', min: 1, max: 64, default: 8, rebuild: true },
});

const silent = Object.fromEntries(FEATURE_IDS.map((id) => [id, 0])) as Record<FeatureId, number>;
const SIGNALS = { values: silent, safe: silent };
const CONTEXT = { reactivity: 1, reducedMotion: false };

describe('createParamUniforms', () => {
  it('has one float uniform per non-structural param', () => {
    const { nodes } = createParamUniforms(SCHEMA);
    expect(Object.keys(nodes)).toEqual(['size', 'spin', 'mode', 'mirror']);
    for (const node of Object.values(nodes)) expect(node.isUniformNode).toBe(true);
  });

  it('writes values, rate phases, option indices and toggles', () => {
    const params = createParamSet(SCHEMA);
    const state = defaultState(SCHEMA);
    params.setState({ ...state, values: { ...state.values, mode: 'ring', mirror: true } });
    params.evaluate(SIGNALS, 0.5, 1, CONTEXT);
    const uniforms = createParamUniforms(SCHEMA);
    uniforms.write(params);
    expect(uniforms.nodes.size?.value).toBe(0.5);
    expect(uniforms.nodes.spin?.value).toBe(1);
    expect(uniforms.nodes.mode?.value).toBe(1);
    expect(uniforms.nodes.mirror?.value).toBe(1);
  });
});
