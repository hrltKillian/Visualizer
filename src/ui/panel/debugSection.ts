// Debug folder of the panel: frame stats, live features, the analysed track with the resolved
// profile, and the controls needed to exercise the engine (preset, device loss).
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
  // The demo has no analysis: its track monitors read 0.
  const analysis = () => store.get().analysis;

  root.param(
    PRESET_PARAM,
    () => store.get().presetOriginId ?? '',
    (value) => {
      if (typeof value === 'string') actions.applyPreset(value);
    },
  );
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

  // Monitors are numeric only (PanelApi): the resolved profile shows through its values.
  const track = root.folder('Track');
  track.monitor('BPM', () => analysis()?.bpm ?? 0);
  track.monitor('Beat confidence', () => analysis()?.beatConfidence ?? 0);
  track.monitor('Decode (ms)', () => analysis()?.decodeMs ?? 0);
  track.monitor('Analysis (ms)', () => analysis()?.analysisMs ?? 0);
  track.monitor('Reactivity', () => deps.profile().reactivity);
  track.monitor('Kick threshold', () => deps.profile().onsetThreshold.kick);
  track.monitor('Snare threshold', () => deps.profile().onsetThreshold.snare);
  track.monitor('Hat threshold', () => deps.profile().onsetThreshold.hat);

  // The preset row only re-reads on refresh (monitors poll by themselves): P may change it.
  const unsubscribe = store.select(
    (state) => state.presetOriginId,
    () => root.refresh(),
  );

  return () => {
    unsubscribe();
    root.dispose();
  };
}
