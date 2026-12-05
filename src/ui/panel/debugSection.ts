// Debug folder of the panel: frame stats, live features, the resolved profile and the controls
// needed to exercise the engine (preset, profile, quality, device loss).
import { SETTINGS_SCHEMA, type Settings } from '../../app/settings.ts';
import type { Actions, AppState } from '../../app/types.ts';
import type { Store } from '../../core/types.ts';
import type { Engine } from '../../engine/types.ts';
import { FEATURE_SOURCES, type FeatureId, PULSE_IDS } from '../../features/sources.ts';
import type { FeatureFrame, Profile } from '../../features/types.ts';
import type { SelectParam } from '../../params/types.ts';
import { BUILTIN_PRESETS, DEFAULT_PRESET_ID } from '../../presets/builtins.ts';
import type { PanelApi } from '../types.ts';

export interface DebugSectionDeps {
  engine: Pick<Engine, 'stats' | 'backend'>;
  /** The latest sampled frame, null before the first one. */
  frame(): Readonly<FeatureFrame> | null;
  /** The resolved profile: Auto shows its calibrated thresholds here. */
  profile(): Profile;
  actions: Actions;
  store: Store<AppState>;
  /** Dev only: forces a device loss to exercise the engine's recovery. */
  loseDevice?(): void;
}

const BACKEND_LABELS = { webgpu: 'WebGPU', webgl2: 'WebGL2' } as const;
/** Headroom above 60 fps so the cap and 120 Hz displays both read clearly. */
const FPS_GRAPH_MAX = 120;
const GRAPHED_CURVES = ['level', 'bass', 'mid', 'high'] as const satisfies readonly FeatureId[];

const PRESET_PARAM: SelectParam = {
  kind: 'select',
  label: 'Preset',
  options: BUILTIN_PRESETS.map(({ id, preset }) => ({ value: id, label: preset.name })),
  default: DEFAULT_PRESET_ID,
};

export function mountDebugSection(panel: PanelApi, deps: DebugSectionDeps): () => void {
  const { engine, store, actions } = deps;
  const root = panel.folder('Debug');
  const feature = (view: 'values' | 'safe', id: FeatureId) => () => deps.frame()?.[view][id] ?? 0;

  const setting = <K extends 'profile' | 'quality'>(key: K): void => {
    root.param(
      SETTINGS_SCHEMA[key],
      () => store.get().settings[key],
      // The list only offers the schema's options, and setSetting sanitizes anyway.
      (value) => actions.setSetting(key, value as Settings[K]),
    );
  };

  root.param(
    PRESET_PARAM,
    () => store.get().presetOriginId ?? '',
    (value) => {
      if (typeof value === 'string') actions.applyPreset(value);
    },
  );
  setting('profile');
  setting('quality');
  if (deps.loseDevice) root.button('Lose GPU device', deps.loseDevice);

  const renderer = root.folder(`Renderer · ${BACKEND_LABELS[engine.backend]}`);
  renderer.monitor('FPS', () => engine.stats().fps);
  renderer.monitor('', () => engine.stats().fps, { graph: true, min: 0, max: FPS_GRAPH_MAX });
  renderer.monitor('CPU (ms)', () => engine.stats().cpuMs);
  renderer.monitor('Pixels (M)', () => engine.stats().pixels / 1e6);
  renderer.monitor('Draw calls', () => engine.stats().drawCalls);

  const features = root.folder('Features');
  for (const id of GRAPHED_CURVES) {
    const { label } = FEATURE_SOURCES[id];
    features.monitor(label, feature('values', id), { graph: true, min: 0, max: 1 });
  }
  for (const id of PULSE_IDS) {
    const { label } = FEATURE_SOURCES[id];
    features.monitor(label, feature('values', id));
    features.monitor(`${label} (safe)`, feature('safe', id));
  }

  const beat = root.folder('Beat & profile');
  beat.monitor('BPM', () => deps.frame()?.beat.bpm ?? 0);
  beat.monitor('Confidence', () => deps.frame()?.beat.confidence ?? 0);
  beat.monitor('Reactivity', () => deps.profile().reactivity);
  beat.monitor('Kick threshold', () => deps.profile().onsetThreshold.kick);
  beat.monitor('Snare threshold', () => deps.profile().onsetThreshold.snare);
  beat.monitor('Hat threshold', () => deps.profile().onsetThreshold.hat);

  // Inputs only re-read on refresh (monitors poll by themselves): P, D or another view may change them.
  const refresh = (): void => root.refresh();
  const unsubscribes = [
    store.select((state) => state.presetOriginId, refresh),
    store.select((state) => state.settings, refresh),
  ];

  return () => {
    for (const unsubscribe of unsubscribes) unsubscribe();
    root.dispose();
  };
}
