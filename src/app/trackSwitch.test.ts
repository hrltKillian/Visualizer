import { describe, expect, it, vi } from 'vitest';
import type { HeardTime } from '../core/types.ts';
import { createDemoTrack } from '../features/demoTimeline.ts';
import { autoProfile, PROFILES } from '../features/profiles.ts';
import { defaultValues } from '../params/schema.ts';
import type { TrackBinding } from './bindings.ts';
import { SETTINGS_SCHEMA, type Settings } from './settings.ts';
import { bindTrack, createTrackSwitch } from './trackSwitch.ts';

const DEMO = createDemoTrack(8);
const SONG = createDemoTrack(12, 100);

const heardAt = (time: number) => (): HeardTime => ({ time, seeked: false, playing: true });

function setup() {
  let settings: Settings = { ...defaultValues(SETTINGS_SCHEMA), profile: 'electronic' };
  const engine = { setTimeline: vi.fn() };
  const frameStep = { setSampler: vi.fn() };
  const bindings = { setTrack: vi.fn((_: TrackBinding) => undefined) };
  const demoHeard = vi.fn(heardAt(1));
  const mediaHeard = vi.fn(heardAt(2));
  const tracks = createTrackSwitch({
    engine,
    frameStep,
    bindings,
    settings: () => settings,
    demo: { track: DEMO, heard: demoHeard },
    media: { heard: mediaHeard },
  });
  const useProfile = (profile: Settings['profile']): void => {
    settings = { ...settings, profile };
  };
  return { tracks, engine, frameStep, bindings, demoHeard, mediaHeard, useProfile };
}

describe('bindTrack', () => {
  it('resolves the profile against the track and samples it', () => {
    const bound = bindTrack(SONG, 'auto');
    expect(bound.timeline).toBe(SONG.timeline);
    expect(bound.profile).toEqual(autoProfile(SONG.timeline));
    expect(
      bound.sampler.sample({ time: 1, dt: 0, frame: 0, seeked: true, playing: true }).time,
    ).toBe(1);
    expect(bindTrack(SONG, 'calm').profile).toBe(PROFILES.calm);
  });
});

describe('createTrackSwitch', () => {
  it('activates the demo at creation', () => {
    const { tracks, engine, frameStep, bindings, demoHeard, mediaHeard } = setup();
    expect(engine.setTimeline).toHaveBeenCalledExactlyOnceWith(DEMO.timeline);
    expect(frameStep.setSampler).toHaveBeenCalledExactlyOnceWith(tracks.sampler);
    expect(bindings.setTrack).toHaveBeenCalledExactlyOnceWith({
      sampler: tracks.sampler,
      timeline: DEMO.timeline,
      profile: PROFILES.electronic,
    });
    expect(tracks.heard(100).time).toBe(1);
    expect(demoHeard).toHaveBeenCalledWith(100);
    expect(mediaHeard).not.toHaveBeenCalled();
  });

  it('switches everything to a real track, with the profile setting of the moment', () => {
    const { tracks, engine, frameStep, bindings, mediaHeard, useProfile } = setup();
    const demoSampler = tracks.sampler;
    useProfile('auto');
    tracks.activate(SONG);
    expect(tracks.sampler).not.toBe(demoSampler);
    expect(engine.setTimeline).toHaveBeenLastCalledWith(SONG.timeline);
    expect(frameStep.setSampler).toHaveBeenLastCalledWith(tracks.sampler);
    expect(bindings.setTrack).toHaveBeenLastCalledWith({
      sampler: tracks.sampler,
      timeline: SONG.timeline,
      profile: autoProfile(SONG.timeline),
    });
    expect(tracks.heard(200).time).toBe(2);
    expect(mediaHeard).toHaveBeenCalledWith(200);
  });

  it('returns to the demo on null, with a fresh sampler (envelopes restart clean)', () => {
    const { tracks, engine, bindings, demoHeard } = setup();
    const firstDemoSampler = tracks.sampler;
    tracks.activate(SONG);
    tracks.activate(null);
    expect(tracks.sampler).not.toBe(firstDemoSampler);
    expect(engine.setTimeline).toHaveBeenLastCalledWith(DEMO.timeline);
    expect(bindings.setTrack).toHaveBeenLastCalledWith(
      expect.objectContaining({ timeline: DEMO.timeline, sampler: tracks.sampler }),
    );
    demoHeard.mockClear();
    expect(tracks.heard(300).time).toBe(1);
    expect(demoHeard).toHaveBeenCalledWith(300);
  });
});
