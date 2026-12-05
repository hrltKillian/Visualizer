// The renderer facade (Engine contract): stacks, crossfade, palette, timeline and post chain, with
// device loss recovered inside so the app's references stay valid.
import type { WebGPURenderer } from 'three/webgpu';
import { HalfFloatType, RenderTarget } from 'three/webgpu';
import { DEFAULT_PALETTE_ID, getPalette } from '../color/palettes.ts';
import type { ResolvedPalette } from '../color/types.ts';
import type { VariantId } from '../layers/types.ts';
import type { ModulationContext } from '../params/types.ts';
import { classifyChange } from '../presets/changes.ts';
import type { Preset } from '../presets/types.ts';
import { createCrossfade } from './compositor.ts';
import { createFrameMeter } from './debugStats.ts';
import { buildStack, type LayerStack, type StackFrame } from './layerStack.ts';
import { createPaletteGpu, DEFAULT_PALETTE_FADE_S } from './paletteTexture.ts';
import { createPostChain, type PostChain, type PostFrame } from './post.ts';
import { QUALITY_PROFILES } from './quality.ts';
import { backendOf, createRenderer } from './renderer.ts';
import { createSharedInputs } from './sharedNodes.ts';
import { createHistoryTexture } from './timelineTexture.ts';
import type { Engine, EngineOptions, RenderInput, StackHandle, TransitionTiming } from './types.ts';
import { createViewport } from './viewport.ts';

/** Preset switch crossfade, seconds (edits pass their own, e.g. 0.2). */
export const DEFAULT_CROSSFADE_S = 0.6;
/** Motion speed factor under reduced motion. */
const REDUCED_MOTION_SPEED = 0.5;

interface Incoming {
  stack: LayerStack;
  startTime: number;
  duration: number;
}

function defaultPalette(): ResolvedPalette {
  const palette = getPalette(DEFAULT_PALETTE_ID);
  if (!palette) throw new Error(`Missing default palette '${DEFAULT_PALETTE_ID}'`);
  return palette;
}

function createCanvas(host: HTMLElement): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  host.append(canvas);
  return canvas;
}

function superseded(): DOMException {
  return new DOMException('Superseded by a newer prepare', 'AbortError');
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError';
}

export async function createEngine(options: EngineOptions): Promise<Engine> {
  const { host, forceWebGL = false } = options;
  let profile = QUALITY_PROFILES[options.quality];
  let canvas = createCanvas(host);
  let renderer: WebGPURenderer = await createRenderer(canvas, { forceWebGL });
  let backend = backendOf(renderer);

  // Renderer-independent node graphs and data: they survive a device loss.
  const empty = new RenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
  const crossfade = createCrossfade(empty.texture);
  const shared = createSharedInputs(createHistoryTexture(null));
  const palette = createPaletteGpu(defaultPalette());
  let post: PostChain = createPostChain(renderer, crossfade.output, shared.nodes.frameSeed);
  const meter = createFrameMeter();
  const size = { width: 1, height: 1 };

  let current: LayerStack | null = null;
  let incoming: Incoming | null = null;
  let pending: { id: number; stack: LayerStack } | null = null;
  let applied: Preset | null = null;
  /** Accumulated Tick.dt: transitions are timed on it, so an export replays them exactly. */
  let clock = 0;
  let motion = 0;
  let reducedMotion = false;
  let prepareToken = 0;
  let applyToken = 0;
  /** Bumped on device loss: stacks built for an older renderer are discarded. */
  let generation = 0;
  let recovery: Promise<void> | null = null;
  let disposed = false;
  let queue: Promise<unknown> = Promise.resolve();

  const modulation: ModulationContext = { reactivity: 1, reducedMotion: false };
  // Created on the first frame (it holds the FeatureFrame), then mutated in place.
  let stackFrame: StackFrame | null = null;
  const postFrame: PostFrame = {
    dt: 0,
    intensity: 1,
    reducedMotion: false,
    flash: 0,
    width: 1,
    height: 1,
  };

  const viewport = createViewport({
    host,
    renderer: () => renderer,
    profile: () => profile,
    onResize(width, height) {
      size.width = width;
      size.height = height;
      shared.setResolution(width, height);
    },
  });

  /** Jobs that swap stacks run one at a time, in call order. */
  function serial<T>(job: () => Promise<T>): Promise<T> {
    const run = queue.then(job);
    queue = run.catch(() => undefined);
    return run;
  }

  async function prepare(preset: Preset): Promise<StackHandle> {
    if (recovery) await recovery;
    if (disposed) throw superseded();
    const token = ++prepareToken;
    const built = generation;
    const stack = await buildStack(preset, {
      renderer,
      backend,
      quality: profile,
      shared: shared.nodes,
      palette: palette.lookup,
      layers: options.layers,
      width: size.width,
      height: size.height,
    });
    if (token !== prepareToken || built !== generation || disposed) {
      stack.dispose();
      throw superseded();
    }
    pending?.stack.dispose();
    pending = { id: token, stack };
    return { id: token };
  }

  /** Ends the running crossfade at once: the incoming stack becomes the current one. */
  function finishTransition(): void {
    if (!incoming) return;
    current?.dispose();
    current = incoming.stack;
    incoming = null;
  }

  function transition(handle: StackHandle, timing: TransitionTiming): void {
    // Superseded or already shown: nothing to do.
    if (!pending || pending.id !== handle.id) return;
    // Two slots only: a crossfade still running completes before the next one starts.
    finishTransition();
    incoming = { stack: pending.stack, ...timing };
    pending = null;
  }

  /** The crossfade amount this frame (0 = current only); completes the transition at 1. */
  function advanceTransition(): number {
    if (!incoming) return 0;
    const elapsed = clock - incoming.startTime;
    if (elapsed <= 0) return 0;
    if (incoming.duration > 0 && elapsed < incoming.duration) return elapsed / incoming.duration;
    finishTransition();
    return 0;
  }

  /** prepare + transition from now. A superseded build (newer prepare, device loss) is dropped. */
  async function show(preset: Preset, duration: number): Promise<void> {
    try {
      const handle = await prepare(preset);
      transition(handle, { startTime: clock, duration });
    } catch (error) {
      if (!isAbort(error)) throw error;
    }
  }

  /** The working preset again, cut in (quality change, device loss). */
  async function rebuild(): Promise<void> {
    if (applied) await show(applied, 0);
  }

  async function applyNow(preset: Preset, crossfadeS: number): Promise<void> {
    const change = classifyChange(applied, preset, {
      // The registry answers undefined for any id it does not know.
      layer: (id) => options.layers(id as VariantId)?.meta,
    });
    if (change === 'structure') {
      await show(preset, reducedMotion ? 0 : crossfadeS);
    } else if (change === 'values') {
      // The newest stack is the one this preset describes (the outgoing one may differ).
      (incoming?.stack ?? current)?.setState(preset);
    }
    post.setState(preset.post);
    palette.params.setState(preset.palette.state);
    // Kept even when the build was dropped: a device-loss rebuild then shows this preset.
    applied = preset;
  }

  function disposeStacks(): void {
    current?.dispose();
    incoming?.stack.dispose();
    pending?.stack.dispose();
    current = null;
    incoming = null;
    pending = null;
  }

  /** Same host, new canvas and renderer; node graphs and textures are reused as they are. */
  async function recover(): Promise<void> {
    generation++;
    disposeStacks();
    post.dispose();
    renderer.dispose();
    canvas.remove();
    canvas = createCanvas(host);
    renderer = await createRenderer(canvas, { forceWebGL });
    backend = backendOf(renderer);
    renderer.onDeviceLost = onDeviceLost;
    post = createPostChain(renderer, crossfade.output, shared.nodes.frameSeed);
    if (applied) post.setState(applied.post);
    viewport.refresh();
  }

  function onDeviceLost(): void {
    if (recovery || disposed) return;
    recovery = recover().finally(() => {
      recovery = null;
    });
    void recovery.then(() => serial(rebuild)).then(() => options.onDeviceLost?.());
  }
  renderer.onDeviceLost = onDeviceLost;

  function draw(stack: LayerStack, frame: StackFrame): void {
    stack.update(frame);
    stack.render();
  }

  function render(input: RenderInput): void {
    if (recovery || disposed) return;
    meter.begin();
    const { tick, frame, settings } = input;
    reducedMotion = input.reducedMotion;
    clock += tick.dt;
    // Paused: motion and rate phases freeze, while dt keeps transitions and edits live.
    const motionDt = tick.playing ? tick.dt * (reducedMotion ? REDUCED_MOTION_SPEED : 1) : 0;
    motion += motionDt * settings.speed;
    modulation.reactivity = settings.reactivity * input.profile.reactivity;
    modulation.reducedMotion = reducedMotion;

    palette.params.evaluate(frame, motionDt, settings.speed, modulation);
    palette.update(tick.dt);
    post.evaluate(frame, motionDt, settings.speed, modulation);
    shared.update(tick, frame, motion, settings.intensity);
    shared.setPaletteColors(palette.background, palette.accent);
    if (tick.seeked) post.clearTrails();

    const amount = advanceTransition();
    stackFrame ??= { tick, frame, motion, motionDt, speed: 0, modulation, ...size, reducedMotion };
    stackFrame.tick = tick;
    stackFrame.frame = frame;
    stackFrame.motion = motion;
    stackFrame.motionDt = motionDt;
    stackFrame.speed = settings.speed;
    stackFrame.width = size.width;
    stackFrame.height = size.height;
    stackFrame.reducedMotion = reducedMotion;
    // Hidden stacks neither update nor render: one stack, two during a crossfade.
    const shown = amount > 0 ? (incoming?.stack ?? null) : null;
    if (current) draw(current, stackFrame);
    if (shown) draw(shown, stackFrame);
    const base = current?.texture ?? empty.texture;
    crossfade.set(base, shown?.texture ?? base, amount);

    postFrame.dt = tick.dt;
    postFrame.intensity = settings.intensity;
    postFrame.reducedMotion = reducedMotion;
    postFrame.flash = palette.params.get('flash');
    postFrame.width = size.width;
    postFrame.height = size.height;
    post.render(postFrame);
    meter.end(renderer.info.render.drawCalls, size.width * size.height);
  }

  return {
    get backend() {
      return backend;
    },
    get canvas() {
      return canvas;
    },
    prepare,
    transition,
    apply(preset, crossfadeS = DEFAULT_CROSSFADE_S) {
      const token = ++applyToken;
      // Latest wins: an apply still queued when a newer one arrives is skipped.
      return serial(async () => {
        if (token === applyToken) await applyNow(preset, crossfadeS);
      });
    },
    setPalette(next, fadeS = DEFAULT_PALETTE_FADE_S) {
      palette.setPalette(next, reducedMotion ? 0 : fadeS);
    },
    setTimeline(timeline) {
      shared.setHistory(createHistoryTexture(timeline));
    },
    setQuality(level) {
      profile = QUALITY_PROFILES[level];
      viewport.refresh();
      return serial(rebuild);
    },
    lockSize: viewport.lock,
    reset() {
      motion = 0;
      palette.params.reset();
      post.clearTrails();
      current?.reset();
      incoming?.stack.reset();
    },
    render,
    stats: () => meter.read(backend),
    dispose() {
      disposed = true;
      viewport.dispose();
      disposeStacks();
      post.dispose();
      palette.dispose();
      shared.dispose();
      empty.dispose();
      renderer.dispose();
      canvas.remove();
    },
  };
}
