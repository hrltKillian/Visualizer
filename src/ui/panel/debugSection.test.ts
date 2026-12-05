import { describe, expect, it, vi } from 'vitest';
import { SETTINGS_SCHEMA } from '../../app/settings.ts';
import { initialState } from '../../app/state.ts';
import type { Actions, AppState } from '../../app/types.ts';
import { createStore } from '../../core/store.ts';
import { PROFILES } from '../../features/profiles.ts';
import { defaultValues } from '../../params/schema.ts';
import { sanitizePreset } from '../../presets/sanitize.ts';
import type { PanelApi } from '../types.ts';
import { mountDebugSection } from './debugSection.ts';

/** Records rows and monitors as 'Folder/Label' paths. */
function fakePanel(
  path = '',
  record = { rows: [] as string[], monitors: new Map<string, () => number>() },
) {
  const api: PanelApi = {
    folder: (title) => fakePanel(`${path}${title}/`, record).api,
    param: (def) => record.rows.push(`${path}${def.label}`),
    modulation: () => {},
    color: () => {},
    button: (label) => record.rows.push(`${path}${label}`),
    buttons: () => {},
    monitor: (label, get) => record.monitors.set(`${path}${label}`, get),
    refresh: () => {},
    clear: () => {},
    dispose: () => {},
  };
  return { api, record };
}

function setup() {
  const store = createStore<AppState>(
    initialState({
      settings: defaultValues(SETTINGS_SCHEMA),
      preset: sanitizePreset({}),
      presetOriginId: null,
    }),
  );
  const { api, record } = fakePanel();
  mountDebugSection(api, {
    engine: {
      backend: 'webgl2',
      stats: () => ({
        fps: 60,
        cpuMs: 2,
        gpuMs: null,
        backend: 'webgl2',
        pixels: 1e6,
        drawCalls: 9,
      }),
    },
    frame: () => null,
    profile: () => PROFILES.electronic,
    actions: { applyPreset: vi.fn() } as unknown as Actions,
    store,
  });
  return { store, record };
}

describe('mountDebugSection', () => {
  it('keeps the preset row and leaves the settings rows to the Settings folder', () => {
    const { record } = setup();
    expect(record.rows).toEqual(['Debug/Preset']);
  });

  it('monitors the analysed track (0 on the demo) and the resolved profile', () => {
    const { store, record } = setup();
    const read = (label: string) => record.monitors.get(`Debug/Track/${label}`)?.();
    expect(read('BPM')).toBe(0);
    expect(read('Analysis (ms)')).toBe(0);
    store.set({
      analysis: {
        bpm: 124,
        beatConfidence: 0.8,
        overview: new Float32Array(4),
        decodeMs: 180,
        analysisMs: 950,
      },
    });
    expect(read('BPM')).toBe(124);
    expect(read('Beat confidence')).toBe(0.8);
    expect(read('Decode (ms)')).toBe(180);
    expect(read('Analysis (ms)')).toBe(950);
    expect(read('Kick threshold')).toBe(PROFILES.electronic.onsetThreshold.kick);
  });
});
