// Composition root: wiring only. Phase 1 plays the demo timeline through the full render path.
import './ui/styles/tokens.css';
import { ERROR_TEXT } from '../shared/errors.ts';
import { createActions } from './app/actions.ts';
import { createBindings } from './app/bindings.ts';
import { createDemoClock } from './app/demoClock.ts';
import { createFrameStep } from './app/frameStep.ts';
import { createLoop } from './app/loop.ts';
import { SETTINGS_SCHEMA } from './app/settings.ts';
import { initialState } from './app/state.ts';
import { createStore } from './core/store.ts';
import { createEngine } from './engine/engine.ts';
import type { Engine } from './engine/types.ts';
import { createDemoTrack } from './features/demoTimeline.ts';
import { resolveProfile } from './features/profiles.ts';
import { createSampler } from './features/sampler.ts';
import type { FeatureFrame } from './features/types.ts';
import { getLayerImpl } from './layers/registry.ts';
import { defaultValues } from './params/schema.ts';
import { toggleFullscreen } from './platform/fullscreen.ts';
import { createReducedMotion } from './platform/reducedMotion.ts';
import { BUILTIN_PRESETS, DEFAULT_PRESET_ID, getBuiltin } from './presets/builtins.ts';
import { type DebugSectionDeps, mountDebugSection } from './ui/panel/debugSection.ts';
import { createPanel } from './ui/panel/tweakpane.ts';
import { createShortcutHandler, createShortcuts } from './ui/shortcuts.ts';

/** 32 bars at 128 bpm: two whole 16-bar demo loops, so the wrap lands on a downbeat. */
const DEMO_DURATION_S = 60;

function element(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`index.html has no #${id}`);
  return found;
}

/** Minimal stand-in until Phase 2's error card. */
function showGpuUnavailable(ui: HTMLElement): void {
  const { title, message } = ERROR_TEXT.GPU_UNAVAILABLE;
  const card = document.createElement('div');
  card.setAttribute('role', 'alert');
  card.style.cssText =
    'position:absolute;inset:0;margin:auto;width:fit-content;height:fit-content;max-width:360px;' +
    'padding:20px 24px;border:1px solid var(--hairline);border-radius:var(--radius-m);' +
    'background:var(--glass);text-align:center';
  const heading = document.createElement('strong');
  heading.textContent = title;
  const text = document.createElement('p');
  text.style.cssText = 'margin:8px 0 0;color:var(--muted);font-size:var(--fs-s)';
  text.textContent = message;
  card.append(heading, text);
  ui.append(card);
}

/** WebGL2 only: three r187 ignores a destroyed WebGPU device (its 'destroyed' reason is no loss). */
function loseWebGLContext(engine: Engine): void {
  engine.canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
}

/** The debug pane exists only while settings.debug is on (D): no monitor polls when hidden. */
function bindDebugPanel(ui: HTMLElement, deps: DebugSectionDeps): void {
  const dock = document.createElement('div');
  dock.className = 'panel-dock';
  ui.append(dock);
  let unmount: (() => void) | null = null;
  const show = (debug: boolean): void => {
    if (debug && !unmount) {
      const panel = createPanel(dock);
      const unmountSection = mountDebugSection(panel, deps);
      unmount = () => {
        unmountSection();
        panel.dispose();
      };
    } else if (!debug && unmount) {
      unmount();
      unmount = null;
    }
  };
  show(deps.store.get().settings.debug);
  deps.store.select((state) => state.settings.debug, show);
}

async function main(): Promise<void> {
  const query = new URLSearchParams(location.search);
  const stage = element('stage');
  const ui = element('ui');
  // Nothing is read from storage before Phase 2: every boot starts from the defaults.
  const settings = { ...defaultValues(SETTINGS_SCHEMA), debug: query.has('debug') };
  const preset = getBuiltin(DEFAULT_PRESET_ID);
  if (!preset) throw new Error(`Missing default preset '${DEFAULT_PRESET_ID}'`);
  const store = createStore(
    initialState({ settings, preset: structuredClone(preset), presetOriginId: DEFAULT_PRESET_ID }),
  );

  const engine = await createEngine({
    host: stage,
    layers: getLayerImpl,
    quality: settings.quality,
    forceWebGL: query.has('webgl'),
    onDeviceLost: () => console.warn('GPU device lost: the renderer was recreated.'),
  }).catch((error: unknown) => {
    // Neither WebGPU nor WebGL2 initialised.
    console.error(error);
    return null;
  });
  if (!engine) {
    showGpuUnavailable(ui);
    return;
  }

  const track = createDemoTrack(DEMO_DURATION_S);
  const profile = resolveProfile(settings.profile, track.timeline);
  const sampler = createSampler(track, profile);
  engine.setTimeline(track.timeline);

  const bindings = createBindings({
    store,
    engine,
    track: { sampler, timeline: track.timeline, profile },
    accentTarget: document.documentElement,
  });
  const reducedMotion = createReducedMotion(() => store.get().settings.reducedMotion);
  const frameStep = createFrameStep({
    engine,
    sampler,
    settings: () => store.get().settings,
    profile: bindings.profile,
    reducedMotion: reducedMotion.get,
  });
  const actions = createActions({
    store,
    builtins: BUILTIN_PRESETS,
    fullscreen: { toggle: () => toggleFullscreen() },
  });
  createShortcutHandler(createShortcuts(store.get), actions);

  let lastFrame: Readonly<FeatureFrame> | null = null;
  frameStep.addHook((_, frame) => {
    lastFrame = frame;
  });
  bindDebugPanel(ui, {
    engine,
    frame: () => lastFrame,
    profile: bindings.profile,
    actions,
    store,
    loseDevice: engine.backend === 'webgl2' ? () => loseWebGLContext(engine) : undefined,
  });

  const demo = createDemoClock(track.timeline.duration, () => store.get().playing);
  const loop = createLoop({
    heard: demo.heard,
    frameStep,
    fpsCap: () => store.get().settings.fpsCap,
    exporting: () => store.get().exporting,
  });
  loop.start();

  // Read-only handle for the console in dev; production exposes nothing.
  if (import.meta.env.DEV) {
    Object.defineProperty(window, '__viz', { value: Object.freeze({ engine, store }) });
  }
}

void main();
