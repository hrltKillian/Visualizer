import { uniform } from 'three/tsl';
import { describe, expect, it } from 'vitest';
import { param } from './uniforms.ts';

describe('param', () => {
  it('returns the uniform of a key', () => {
    const node = uniform(0.5);
    expect(param({ warp: node }, 'warp')).toBe(node);
  });

  it('throws on a key without a uniform', () => {
    expect(() => param({}, 'warp')).toThrow(/'warp'/);
  });
});
