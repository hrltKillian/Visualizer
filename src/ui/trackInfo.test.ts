import { describe, expect, it } from 'vitest';
import { bpmLabel, CONFIDENT_BEAT } from './trackInfo.ts';

describe('bpmLabel', () => {
  it('rounds a confident tempo', () => {
    expect(bpmLabel(127.6, 0.9)).toEqual({ text: '128 BPM', uncertain: false });
    expect(bpmLabel(90, CONFIDENT_BEAT)).toEqual({ text: '90 BPM', uncertain: false });
  });

  it("prefixes '~' below the confidence threshold", () => {
    expect(bpmLabel(140, 0.39)).toEqual({ text: '~140 BPM', uncertain: true });
  });

  it('shows no chip when no tempo was found', () => {
    expect(bpmLabel(0, 1)).toBeNull();
    expect(bpmLabel(Number.NaN, 1)).toBeNull();
  });
});
