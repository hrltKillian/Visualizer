import { describe, expect, it } from 'vitest';
import { createFrameMeter } from './debugStats.ts';

describe('createFrameMeter', () => {
  it('averages fps and CPU time over a 500 ms window', () => {
    let clock = 0;
    const meter = createFrameMeter(() => clock);
    // 31 frames (30 intervals) of 2 ms CPU each, one every 1000/60 ms.
    for (let frame = 0; frame <= 30; frame++) {
      meter.begin();
      clock += 2;
      meter.end(12, 1920 * 1080);
      clock += 1000 / 60 - 2;
    }
    const stats = meter.read('webgpu');
    expect(stats.fps).toBeCloseTo(60, 0);
    expect(stats.cpuMs).toBeCloseTo(2, 5);
    expect(stats).toMatchObject({ gpuMs: null, backend: 'webgpu', drawCalls: 12, pixels: 2073600 });
  });

  it('reports zeros until the first window completes', () => {
    let clock = 0;
    const meter = createFrameMeter(() => clock);
    for (let frame = 0; frame < 3; frame++) {
      meter.begin();
      clock += 5;
      meter.end(3, 100);
    }
    expect(meter.read('webgl2')).toMatchObject({ fps: 0, cpuMs: 0, drawCalls: 3, pixels: 100 });
  });

  it('returns snapshots that later frames do not mutate', () => {
    const clock = 0;
    const meter = createFrameMeter(() => clock);
    const before = meter.read('webgpu');
    meter.begin();
    meter.end(7, 1);
    expect(before.drawCalls).toBe(0);
  });
});
