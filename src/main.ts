// Composition root: wiring only. Phase 3 plays a YouTube link (through the local yt-dlp API) or a
// dropped audio file through its offline analysis, with the demo timeline behind the landing.
import './ui/styles/tokens.css';
import { appError } from '../shared/errors.ts';
import { runAnalysis } from './analysis/runAnalysis.ts';
import { createActions } from './app/actions.ts';
import { createBackend } from './app/backend.ts';
import { createBindings } from './app/bindings.ts';
import { createDemoClock } from './app/demoClock.ts';
import { createFrameStep } from './app/frameStep.ts';
import { createLoop } from './app/loop.ts';
import { persistSettings, restoreSettings } from './app/persist.ts';
import { createPlayerSync } from './app/playerSync.ts';
import { createSession } from './app/session.ts';
import { initialState } from './app/state.ts';
import { notifyError } from './app/toasts.ts';
import { bindTrack, createTrackSwitch } from './app/trackSwitch.ts';
import type { AppState } from './app/types.ts';
import * as api from './audio/apiClient.ts';
import { decodeForAnalysis } from './audio/decode.ts';
import { createMediaClock } from './audio/mediaClock.ts';
import { createPlayer } from './audio/player.ts';
import { loadSource } from './audio/sources.ts';
import { createStorage, type StorageBackend } from './core/storage.ts';
import { createStore } from './core/store.ts';
import type { Store } from './core/types.ts';
import { createEngine } from './engine/engine.ts';
import type { Engine } from './engine/types.ts';
import { createDemoTrack } from './features/demoTimeline.ts';
import type { FeatureFrame } from './features/types.ts';
import { getLayerImpl } from './layers/registry.ts';
import { toggleFullscreen } from './platform/fullscreen.ts';
import { createMediaSession } from './platform/mediaSession.ts';
import { createReducedMotion } from './platform/reducedMotion.ts';
import { BUILTIN_PRESETS, DEFAULT_PRESET_ID, getBuiltin } from './presets/builtins.ts';
import { mountDropzone } from './ui/dropzone.ts';
import { mountErrorCard } from './ui/errorCard.ts';
import { createHelpOverlay } from './ui/helpOverlay.ts';
import { mountLanding } from './ui/landing.ts';
import { mountLoading } from './ui/loading.ts';
import { mountPanelHost } from './ui/panel/panelHost.ts';
import { mountPasteLink } from './ui/pasteLink.ts';
import { createShortcutHandler, createShortcuts } from './ui/shortcuts.ts';
import { mountStartGate } from './ui/startGate.ts';
import { mountToasts } from './ui/toasts.ts';
import { mountTrackInfo } from './ui/trackInfo.ts';
import { mountTransport } from './ui/transport.ts';
import type { Mount } from './ui/types.ts';

/** 32 bars at 128 bpm: two whole 16-bar demo loops, so the wrap lands on a downbeat. */
const DEMO_DURATION_S = 60;
const STORAGE_NAMESPACE = 'viz:v1';

function element(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`index.html has no #${id}`);
  return found;
}

/** Even reading `localStorage` throws when storage is blocked (cookies off, sandboxed frames). */
function localStorageOrNull(): StorageBackend | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

/** WebGL2 only: three r187 ignores a destroyed WebGPU device (its 'destroyed' reason is no loss). */
function loseWebGLContext(engine: Engine): void {
  engine.canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context')?.loseContext();
}

/**
 * Without a GPU nothing else can run: the error card stays alone, and its Back (the only button
 * GPU_UNAVAILABLE gets) reloads the page to try again. The card's type asks for these two only.
 */
function showGpuUnavailable(ui: HTMLElement, store: Store<AppState>): void {
  store.set({ status: 'error', error: appError('GPU_UNAVAILABLE') });
  const reload = (): void => location.reload();
  mountErrorCard(ui, store, { retryLoad: reload, dismissError: reload });
}

async function main(): Promise<void> {
  const query = new URLSearchParams(location.search);
  const stage = element('stage');
  const ui = element('ui');

  // The storage only reports failures on writes, which start after the store exists.
  const storage = createStorage({
    backend: localStorageOrNull(),
    namespace: STORAGE_NAMESPACE,
    onError: (code) => notifyError(store, code),
  });
  const restored = restoreSettings(storage);
  // `?debug` forces debug on for this visit only: storage keeps the saved flag (see persist).
  const debugForced = query.has('debug');
  const settings = debugForced ? { ...restored, debug: true } : restored;
  const preset = getBuiltin(DEFAULT_PRESET_ID);
  if (!preset) throw new Error(`Missing default preset '${DEFAULT_PRESET_ID}'`);
  const store = createStore(
    initialState({ settings, preset: structuredClone(preset), presetOriginId: DEFAULT_PRESET_ID }),
  );
  const persistence = persistSettings(store, storage, {
    visitOnly: debugForced ? { debug: restored.debug } : {},
  });
  addEventListener('pagehide', persistence.flush);
  // Before anything shows (the GPU_UNAVAILABLE card included): the UI's CSS reads the attribute.
  const reducedMotion = createReducedMotion({
    setting: () => store.get().settings.reducedMotion,
    onSettingChange: (cb) => store.select((state) => state.settings.reducedMotion, cb),
    root: document.documentElement,
  });

  const engine = await createEngine({
    host: stage,
    layers: getLayerImpl,
    quality: settings.quality,
    forceWebGL: query.has('webgl'),
    onDeviceLost: () => notifyError(store, 'DEVICE_LOST'),
  }).catch((error: unknown) => {
    // Neither WebGPU nor WebGL2 initialised.
    console.error(error);
    return null;
  });
  if (!engine) {
    showGpuUnavailable(ui, store);
    return;
  }

  // Visuals: the demo drives them until a track is activated.
  const demoTrack = createDemoTrack(DEMO_DURATION_S);
  const demoClock = createDemoClock(demoTrack.timeline.duration, () => store.get().playing);
  const boot = bindTrack(demoTrack, settings.profile);
  const bindings = createBindings({
    store,
    engine,
    track: boot,
    accentTarget: document.documentElement,
  });
  const frameStep = createFrameStep({
    engine,
    sampler: boot.sampler,
    settings: () => store.get().settings,
    profile: bindings.profile,
    reducedMotion: reducedMotion.get,
  });

  // Audio: one player, its heard-time clock, and the session that loads tracks into both.
  const player = createPlayer();
  const mediaClock = createMediaClock({
    player,
    avOffsetMs: () => store.get().settings.avOffsetMs,
  });
  const tracks = createTrackSwitch({
    engine,
    frameStep,
    bindings,
    settings: () => store.get().settings,
    demo: { track: demoTrack, heard: demoClock.heard },
    media: mediaClock,
  });
  const session = createSession({
    store,
    player,
    loadSource,
    decode: decodeForAnalysis,
    analyze: runAnalysis,
    activate: tracks.activate,
    now: () => performance.now(),
  });
  // The local API: health and the Recent row, read once now and after each YouTube load.
  const backend = createBackend({ store, api });
  void backend.refresh();
  const actions = createActions({
    store,
    builtins: BUILTIN_PRESETS,
    fullscreen: { toggle: () => toggleFullscreen() },
    session,
    player,
    backend,
  });
  createPlayerSync({ store, player, frameStep });
  createMediaSession({ store, actions });

  // UI: z-index variables set the stacking, so the mount order does not matter.
  const shortcuts = createShortcuts(store.get);
  createShortcutHandler(shortcuts, actions);
  const views: readonly Mount[] = [
    mountLanding,
    mountDropzone,
    mountPasteLink,
    mountLoading,
    mountTrackInfo,
    mountTransport,
    mountErrorCard,
    mountToasts,
    createHelpOverlay(shortcuts),
    mountStartGate,
  ];
  for (const mount of views) mount(ui, store, actions);

  let lastFrame: Readonly<FeatureFrame> | null = null;
  frameStep.addHook((_, frame) => {
    lastFrame = frame;
  });
  mountPanelHost(ui, {
    engine,
    frame: () => lastFrame,
    profile: bindings.profile,
    actions,
    store,
    loseDevice: engine.backend === 'webgl2' ? () => loseWebGLContext(engine) : undefined,
  });

  const loop = createLoop({
    heard: tracks.heard,
    frameStep,
    fpsCap: () => store.get().settings.fpsCap,
    exporting: () => store.get().exporting,
  });
  loop.start();

  // Read-only handle for the console in dev (manual QA); production exposes nothing.
  if (import.meta.env.DEV) {
    Object.defineProperty(window, '__viz', {
      value: Object.freeze({ engine, store, actions, session, backend }),
    });
  }
}

void main();
