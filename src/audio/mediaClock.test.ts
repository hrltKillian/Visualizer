import { describe, expect, it } from 'vitest';
import { createRng } from '../core/rng.ts';
import { createMediaClock } from './mediaClock.ts';

/** A player whose media time, pause state and latency the test drives. */
function fakePlayer() {
  return {
    time: 0,
    paused: false,
    latency: 0,
    mediaTime() {
      return this.time;
    },
    outputLatency() {
      return this.latency;
    },
  };
}

function setup(offsetMs = 0) {
  const player = fakePlayer();
  const settings = { offsetMs };
  const clock = createMediaClock({ player, avOffsetMs: () => settings.offsetMs });
  return { player, settings, clock };
}

const FRAME_MS = 1000 / 60;

describe('createMediaClock', () => {
  it('flags the first reading as a discontinuity and starts at the media time', () => {
    const { player, clock } = setup();
    player.time = 12;
    expect(clock.heard(0)).toEqual({ time: 12, seeked: true, playing: true });
    expect(clock.heard(FRAME_MS).seeked).toBe(false);
  });

  it('stays monotonic and smooth while the coarse media time jitters', () => {
    const { player, clock } = setup();
    const rng = createRng(7);
    const times: number[] = [];
    for (let frame = 0; frame < 600; frame++) {
      const nowMs = frame * FRAME_MS;
      // Media time updated every ~23 ms (a coarse audio-clock tick) plus ±5 ms of jitter.
      const trueS = 10 + nowMs / 1000;
      player.time = Math.floor(trueS / 0.023) * 0.023 + (rng.next() - 0.5) * 0.01;
      const heard = clock.heard(nowMs);
      if (frame > 0) expect(heard.seeked).toBe(false);
      times.push(heard.time);
    }
    for (let i = 1; i < times.length; i++) {
      const step = (times[i] as number) - (times[i - 1] as number);
      expect(step).toBeGreaterThanOrEqual(0);
      // Each step stays near one frame (16.7 ms): no visible stutter.
      expect(Math.abs(step - FRAME_MS / 1000)).toBeLessThan(0.006);
    }
    // And the estimate tracks the true media time.
    expect(Math.abs((times.at(-1) as number) - (10 + 599 * (FRAME_MS / 1000)))).toBeLessThan(0.02);
  });

  it('snaps to a seek and flags it exactly once', () => {
    const { player, clock } = setup();
    clock.heard(0);
    player.time = FRAME_MS / 1000;
    clock.heard(FRAME_MS);
    player.time = 42;
    expect(clock.heard(2 * FRAME_MS)).toEqual({ time: 42, seeked: true, playing: true });
    player.time = 42 + FRAME_MS / 1000;
    const next = clock.heard(3 * FRAME_MS);
    expect(next.seeked).toBe(false);
    expect(next.time).toBeCloseTo(42 + FRAME_MS / 1000, 6);
  });

  it('freezes while paused, even though the frame time runs on', () => {
    const { player, clock } = setup();
    player.time = 5;
    clock.heard(0);
    player.paused = true;
    const paused = clock.heard(FRAME_MS);
    expect(paused).toEqual({ time: 5, seeked: false, playing: false });
    expect(clock.heard(10_000)).toEqual(paused);
  });

  it('flags a jump made while paused', () => {
    const { player, clock } = setup();
    player.time = 5;
    player.paused = true;
    clock.heard(0);
    player.time = 30;
    expect(clock.heard(FRAME_MS)).toEqual({ time: 30, seeked: true, playing: false });
    expect(clock.heard(2 * FRAME_MS).seeked).toBe(false);
  });

  it('subtracts the output latency and the AV offset (positive offset = visuals later)', () => {
    const { player, settings, clock } = setup(20);
    player.time = 10;
    player.latency = 0.03;
    expect(clock.heard(0).time).toBeCloseTo(10 - 0.03 - 0.02, 9);
    settings.offsetMs = -40;
    // A 60 ms offset change is a jump for the visuals.
    const earlier = clock.heard(0);
    expect(earlier.time).toBeCloseTo(10 - 0.03 + 0.04, 9);
    expect(earlier.seeked).toBe(true);
  });

  it('does not flag small AV-offset nudges', () => {
    const { player, settings, clock } = setup();
    player.paused = true;
    player.time = 3;
    clock.heard(0);
    settings.offsetMs = 10;
    const nudged = clock.heard(FRAME_MS);
    expect(nudged.seeked).toBe(false);
    expect(nudged.time).toBeCloseTo(2.99, 9);
  });

  it('flags an output-latency jump (Bluetooth, first read once the output starts)', () => {
    const { player, clock } = setup();
    player.time = 10;
    player.latency = 0.003;
    clock.heard(0);
    player.time = 10 + FRAME_MS / 1000;
    player.latency = 0.2;
    const jumped = clock.heard(FRAME_MS);
    expect(jumped.seeked).toBe(true);
    expect(jumped.time).toBeCloseTo(10 + FRAME_MS / 1000 - 0.2, 6);
    player.time = 10 + (2 * FRAME_MS) / 1000;
    expect(clock.heard(2 * FRAME_MS).seeked).toBe(false);
  });

  it('flags the return to a tab hidden while playing, not a paused one', () => {
    const { player, clock } = setup();
    player.time = 10;
    clock.heard(0);
    // Hidden 30 s: rAF stopped while the media ran on, so extrapolation shows no error.
    player.time = 40;
    expect(clock.heard(30_000)).toMatchObject({ time: 40, seeked: true });
    player.time = 40 + FRAME_MS / 1000;
    expect(clock.heard(30_000 + FRAME_MS).seeked).toBe(false);

    player.paused = true;
    expect(clock.heard(60_000).seeked).toBe(false);
  });

  it('does not flag a slow frame or a GC pause as a discontinuity', () => {
    const { player, clock } = setup();
    player.time = 10;
    clock.heard(0);
    player.time = 10.3;
    expect(clock.heard(300)).toMatchObject({ time: 10.3, seeked: false });
  });

  it('never reports a negative time at the start of a track', () => {
    const { player, clock } = setup(100);
    player.latency = 0.05;
    expect(clock.heard(0).time).toBe(0);
  });
});
