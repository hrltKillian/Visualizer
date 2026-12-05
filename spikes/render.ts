// Spike A (rendering), phase 0 only: never imported by src, deleted by phase 1.
// Retires the rendering risks: one HalfFloat pass per layer, a uniform-driven compositor, a
// permanent 2-slot crossfade graph, stack rebuild with compileAsync, trails, bloom, AgX and grain.
// Keys: x = crossfade A <-> B (0.6 s), r = rebuild stack B from scratch, b = cycle the blend
// modes of the non-background layers (must not recompile), c = clear trails.
// Query: ?webgl forces the WebGL2 backend.

import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import {
  cos,
  exp,
  Fn,
  hash,
  instancedArray,
  instanceIndex,
  int,
  max,
  mix,
  mx_fractal_noise_float,
  pass,
  positionGeometry,
  renderOutput,
  screenCoordinate,
  select,
  sin,
  smoothstep,
  texture,
  uint,
  uniform,
  uniformArray,
  uv,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { ComputeNode, Node, PassNode, UniformNode } from 'three/webgpu';
import {
  AdditiveBlending,
  AgXToneMapping,
  Color,
  HalfFloatType,
  InstancedMesh,
  Mesh,
  MeshBasicNodeMaterial,
  NodeMaterial,
  OrthographicCamera,
  PlaneGeometry,
  QuadMesh,
  RenderPipeline,
  RenderTarget,
  Scene,
  TimestampQuery,
  Vector2,
  WebGPURenderer,
} from 'three/webgpu';
import type { Backend } from '../src/engine/types.ts';

const TAU = Math.PI * 2;
const BAR_COUNT = 64;
const TIP_HDR = 4;
const PARTICLE_SIZE = 0.012;
const PARTICLE_GAIN = 0.35;
const CROSSFADE_S = 0.6;
const WATCH_FRAMES = 30;
const HUD_INTERVAL_MS = 250;
const MAX_DT = 0.1;
// Plan defaults (section 8): trails 0.35, bloom 0.9 / 0.5 / 0.9, grain 0.05.
const TRAILS = 0.35;
const GRAIN = 0.05;
const BLEND_MODES = ['normal', 'add', 'screen'] as const;

type BlendMode = (typeof BLEND_MODES)[number];
type Palette4 = readonly [Color, Color, Color, Color];

interface Style {
  /** Background ramp, linear, every channel < 0.6 so the fbm layer stays dim. */
  readonly bg: Palette4;
  readonly bar: Color;
  readonly tip: Color;
  readonly particle: Color;
  readonly warp: number;
  readonly spin: number;
  readonly swirl: number;
}

interface LayerCompute {
  readonly init: ComputeNode;
  readonly step: ComputeNode;
}

interface Layer {
  readonly scene: Scene;
  readonly camera: OrthographicCamera;
  readonly compute: LayerCompute | null;
  dispose(): void;
}

interface LayerSpec {
  readonly build: (style: Style) => Layer;
  readonly scale: number;
  readonly opacity: number;
  readonly blend: BlendMode;
}

/** One layer position of a crossfade slot: the pass and uniforms outlive the layers mounted in it. */
interface SlotLayer {
  readonly spec: LayerSpec;
  readonly pass: PassNode;
  readonly opacity: UniformNode<'float'>;
  readonly blend: UniformNode<'int'>;
  layer: Layer | null;
}

type Slot = readonly SlotLayer[];

interface SpikeStats {
  backend: Backend;
  fps: number;
  cpuMs: number;
  gpuMs: number | null;
  lastCompileMs: number | null;
  worstFrameAfterSwitchMs: number | null;
  frames: number;
}

// ---- renderer

const hud = requireElement('hud');

const renderer = new WebGPURenderer({
  antialias: false,
  alpha: true,
  forceWebGL: new URLSearchParams(location.search).has('webgl'),
  trackTimestamp: true,
});
await renderer.init();
renderer.toneMapping = AgXToneMapping;
document.body.append(renderer.domElement);

const backend: Backend = 'isWebGPUBackend' in renderer.backend ? 'webgpu' : 'webgl2';
// WebGPU turns trackTimestamp off without 'timestamp-query'; WebGL keeps it on and resolves to
// undefined when EXT_disjoint_timer_query_webgl2 is missing.
const timestamps = 'trackTimestamp' in renderer.backend && renderer.backend.trackTimestamp === true;
const particleCount = backend === 'webgpu' ? 65536 : 16384;

// ---- shared uniforms (written by the loop only: no TSL time/deltaTime/frameId)

const uTime = uniform(0);
const uDt = uniform(0);
const uMix = uniform(0);
const uFrameSeed = uniform(0, 'uint');
/** Short-side units ([-1, 1] on the short side) to NDC. */
const uFit = uniform(new Vector2(1, 1));
const uBg = uniform(new Color(0x020206));
const spectrum = uniformArray<'float'>(new Array<number>(BAR_COUNT).fill(0), 'float');

new ResizeObserver(([entry]) => {
  if (!entry || entry.contentRect.width === 0 || entry.contentRect.height === 0) return;
  const { width, height } = entry.contentRect;
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.setSize(width, height, false);
  const aspect = width / height;
  uFit.value.set(Math.min(1 / aspect, 1), Math.min(aspect, 1));
}).observe(renderer.domElement);

// ---- graph: built once, never swapped

const LAYER_SPECS: readonly LayerSpec[] = [
  { build: buildBackground, scale: 0.5, opacity: 1, blend: 'normal' },
  { build: buildBars, scale: 1, opacity: 1, blend: 'add' },
  { build: buildParticles, scale: 1, opacity: 0.9, blend: 'screen' },
];

const STYLE_A: Style = {
  bg: [new Color(0x05030f), new Color(0x1b1145), new Color(0x3d2a8a), new Color(0x7a5cc0)],
  bar: new Color(0x1fb5ff),
  tip: new Color(0xe8fbff),
  particle: new Color(0xffb347),
  warp: 1.2,
  spin: 0.12,
  swirl: 0.5,
};

const slotA = createSlot();
const slotB = createSlot();
const crossfade = mix(composite(slotA), composite(slotB), smoothstep(0, 1, uMix));
const trail = createTrail(vec4(crossfade, 1));

const pipeline = new RenderPipeline(renderer);
pipeline.outputColorTransform = false;
pipeline.outputNode = grainDither(
  renderOutput(trail.output.add(bloom(trail.output, 0.9, 0.5, 0.9))),
);

// ---- stats + input

const spike: SpikeStats = {
  backend,
  fps: 0,
  cpuMs: 0,
  gpuMs: null,
  lastCompileMs: null,
  worstFrameAfterSwitchMs: null,
  frames: 0,
};
// No `declare global`: spikes/export.ts types window.__spike differently in the same program.
Object.assign(window, {
  __spike: spike,
  __debug: { renderer, spectrum, slots: () => [slotA, slotB] },
});

const interval = { start: performance.now(), frames: 0, cpu: 0, gpu: 0, gpuSamples: 0 };
const drawingSize = new Vector2();
let mixTarget = 0;
let watchLeft = 0;
let rebuilds = 0;
let rebuilding = false;
let lastTime: number | null = null;

await loadStack(slotA, STYLE_A);
await loadStack(slotB, styleB(rebuilds));

addEventListener('keydown', (event) => {
  if (event.repeat) return;
  if (event.key === 'x') {
    mixTarget = 1 - mixTarget;
    startWatch(WATCH_FRAMES);
  } else if (event.key === 'r') {
    void rebuildB();
  } else if (event.key === 'b') {
    cycleBlendModes();
    startWatch(WATCH_FRAMES);
  } else if (event.key === 'c') {
    trail.clear();
  } else if (event.key === 'p') {
    // Toggle the particle layer to inspect the bars underneath (uniform-only change).
    for (const slot of [slotA, slotB]) {
      const particles = slot[2];
      if (particles) particles.opacity.value = particles.opacity.value > 0 ? 0 : 0.9;
    }
  }
});

void renderer.setAnimationLoop((time) => {
  const frameMs = lastTime === null ? 0 : time - lastTime;
  lastTime = time;
  const cpuStart = performance.now();
  renderFrame(Math.min(frameMs / 1000, MAX_DT));
  recordFrame(frameMs, performance.now() - cpuStart);
  sampleGpu();
});

// ---- frame

function renderFrame(dt: number): void {
  uDt.value = dt;
  uTime.value += dt;
  uFrameSeed.value = spike.frames >>> 0;
  const step = dt / CROSSFADE_S;
  uMix.value =
    mixTarget > uMix.value ? Math.min(uMix.value + step, 1) : Math.max(uMix.value - step, 0);
  writeSpectrum(uTime.value);
  trail.damp.value = Math.exp(-dt / (TRAILS * 1.2));
  // Only stacks on screen draw and simulate: one stack outside a crossfade, both during it.
  runSlot(slotA, uMix.value < 1);
  runSlot(slotB, uMix.value > 0);
  renderer.getDrawingBufferSize(drawingSize);
  trail.render(drawingSize);
  pipeline.render();
}

function runSlot(slot: Slot, active: boolean): void {
  for (const { layer } of slot) {
    if (!layer) continue;
    layer.scene.visible = active;
    if (active && layer.compute) renderer.compute(layer.compute.step);
  }
}

/** Fake animated spectrum, written through the node's .array (copied to the GPU every render). */
function writeSpectrum(t: number): void {
  const kick = Math.max(0, Math.sin(t * TAU * 2)) ** 12;
  for (let i = 0; i < BAR_COUNT; i += 1) {
    const band = i / BAR_COUNT;
    const wave = 0.5 + 0.5 * Math.sin(t * 2.3 + i * 0.41) * Math.cos(t * 0.9 - i * 0.13);
    spectrum.array[i] = 0.08 + wave * (0.75 - 0.4 * band) + kick * (1 - band);
  }
}

// ---- stacks

/** Stack B: a warm look, hue-rotated on every rebuild so a fresh stack is visibly new. */
function styleB(rebuild: number): Style {
  // Hue rotation keeps the max channel, so the background stays under 0.6 linear.
  const hue = (hex: number) => new Color(hex).offsetHSL(rebuild * 0.17, 0, 0);
  return {
    bg: [hue(0x0a0302), hue(0x3a0d06), hue(0x8a2e0c), hue(0xc4702a)],
    bar: hue(0xff2d7a),
    tip: hue(0xffe0f0),
    particle: hue(0x3dffb0),
    warp: 2,
    spin: -0.2,
    swirl: -0.8,
  };
}

function createSlot(): Slot {
  // Placeholders until loadStack mounts the first layers: a pass needs a scene and a camera.
  return LAYER_SPECS.map((spec) => ({
    spec,
    pass: pass(new Scene(), new OrthographicCamera(), {
      type: HalfFloatType,
      samples: 0,
      depthBuffer: false,
    }).setResolutionScale(spec.scale),
    opacity: uniform(spec.opacity),
    blend: uniform(BLEND_MODES.indexOf(spec.blend), 'int'),
    layer: null,
  }));
}

/** Build, compile on the pass targets, then mount all layers at once (no half-built stack). */
async function loadStack(slot: Slot, style: Style): Promise<void> {
  const start = performance.now();
  const fresh = slot.map((entry) => ({ entry, layer: entry.spec.build(style) }));
  for (const { entry, layer } of fresh) await compileLayer(layer, entry.pass);
  for (const { entry, layer } of fresh) mount(entry, layer);
  spike.lastCompileMs = performance.now() - start;
}

async function compileLayer(layer: Layer, target: PassNode): Promise<void> {
  // compileAsync snapshots the render target synchronously, so restore it before awaiting:
  // frames rendered meanwhile must not inherit the pass target (PassNode.compileAsync does).
  renderer.setRenderTarget(target.renderTarget);
  const compiled = renderer.compileAsync(layer.scene, layer.camera);
  renderer.setRenderTarget(null);
  await compiled;
  if (layer.compute) await renderer.compileComputeAsync([layer.compute.init, layer.compute.step]);
}

function mount(entry: SlotLayer, layer: Layer): void {
  entry.layer?.dispose();
  entry.layer = layer;
  entry.pass.scene = layer.scene;
  entry.pass.camera = layer.camera;
  if (layer.compute) renderer.compute(layer.compute.init);
}

async function rebuildB(): Promise<void> {
  if (rebuilding) return;
  rebuilding = true;
  // Watch from the key press (frames during the compile) until 30 frames after the swap.
  startWatch(Number.POSITIVE_INFINITY);
  try {
    rebuilds += 1;
    await loadStack(slotB, styleB(rebuilds));
    watchLeft = WATCH_FRAMES;
  } finally {
    rebuilding = false;
  }
}

function cycleBlendModes(): void {
  for (const { spec, blend } of [...slotA, ...slotB]) {
    if (spec.blend !== 'normal') blend.value = (blend.value + 1) % BLEND_MODES.length;
  }
}

// ---- layers (short-side units, mapped to NDC by uFit; one Scene + Camera each)

function makeLayer(
  object: Mesh,
  disposables: readonly { dispose(): void }[],
  compute: LayerCompute | null = null,
): Layer {
  const scene = new Scene();
  // Passes clear to alpha 0, so each layer stays premultiplied over transparent black.
  scene.background = null;
  // Vertices are placed by positionNode: CPU bounds would cull wrongly.
  object.frustumCulled = false;
  scene.add(object);
  return {
    scene,
    camera: new OrthographicCamera(-1, 1, 1, -1, -1, 1),
    compute,
    dispose: () => {
      for (const item of disposables) item.dispose();
    },
  };
}

function additiveMaterial(): MeshBasicNodeMaterial {
  return new MeshBasicNodeMaterial({
    blending: AdditiveBlending,
    transparent: true,
    depthWrite: false,
  });
}

function buildBackground(style: Style): Layer {
  const fbm = (p: Node) => mx_fractal_noise_float(p, 4, 2, 0.5);
  const p = uv().sub(0.5).mul(2).div(uFit).mul(1.4);
  const t = uTime.mul(0.06);
  const warp = vec2(fbm(vec3(p, t)), fbm(vec3(p.add(vec2(5.2, 1.3)), t)));
  const n = fbm(vec3(p.add(warp.mul(style.warp)), t.mul(0.7)));
  const material = new MeshBasicNodeMaterial();
  material.colorNode = paletteRamp(n.mul(0.6).add(0.5), style.bg);
  const geometry = new PlaneGeometry(2, 2);
  return makeLayer(new Mesh(geometry, material), [geometry, material]);
}

function buildBars(style: Style): Layer {
  const angle = instanceIndex
    .toFloat()
    .mul(TAU / BAR_COUNT)
    .add(uTime.mul(style.spin));
  const dir = vec2(cos(angle), sin(angle));
  const radial = positionGeometry.y.mul(spectrum.element(instanceIndex).mul(0.35)).add(0.32);
  // Columns (perp, dir) must keep det = +1, or every bar is back-facing and culled.
  const side = positionGeometry.x.mul(0.022);
  const p = dir.mul(radial).add(vec2(dir.y, dir.x.negate()).mul(side));
  const material = additiveMaterial();
  // positionNode runs after the instanceMatrix transform and replaces it: placement is all here.
  material.positionNode = vec3(p.mul(uFit), 0);
  material.colorNode = mix(rgb(style.bar), rgb(style.tip).mul(TIP_HDR), smoothstep(0.6, 1, uv().y));
  const geometry = new PlaneGeometry(1, 1).translate(0, 0.5, 0);
  const mesh = new InstancedMesh(geometry, material, BAR_COUNT);
  return makeLayer(mesh, [geometry, material, mesh]);
}

function buildParticles(style: Style): Layer {
  const positions = instancedArray(particleCount, 'vec3');
  const velocities = instancedArray(particleCount, 'vec3');

  const init = Fn(() => {
    const angle = hash(instanceIndex).mul(TAU);
    const radius = hash(instanceIndex.add(uint(particleCount)))
      .mul(0.7)
      .add(0.15);
    positions
      .element(instanceIndex)
      .assign(vec3(cos(angle).mul(radius), sin(angle).mul(radius), 0));
    velocities.element(instanceIndex).assign(vec3(0));
  })().compute(particleCount);

  const step = Fn(() => {
    const position = positions.element(instanceIndex);
    const velocity = velocities.element(instanceIndex);
    const p = position.xy.toVar();
    const r = max(p.length(), 0.05);
    const radial = p.div(r);
    const tangent = vec2(radial.y.negate(), radial.x);
    const flow = vec2(sin(p.y.mul(5).add(uTime)), cos(p.x.mul(5).sub(uTime.mul(1.3))));
    const force = tangent
      .mul(style.swirl)
      .sub(radial.mul(r.sub(0.55).mul(2)))
      .add(flow.mul(0.3));
    const v = velocity.xy
      .mul(exp(uDt.mul(-1.5)))
      .add(force.mul(uDt))
      .toVar();
    velocity.assign(vec3(v, 0));
    position.assign(vec3(p.add(v.mul(uDt)), 0));
  })().compute(particleCount);

  const material = additiveMaterial();
  const center = positions.toAttribute().xy;
  material.positionNode = vec3(center.add(positionGeometry.xy.mul(PARTICLE_SIZE)).mul(uFit), 0);
  material.colorNode = rgb(style.particle).mul(PARTICLE_GAIN);
  material.opacityNode = smoothstep(0, 0.5, uv().sub(0.5).length()).oneMinus();
  const geometry = new PlaneGeometry(1, 1);
  const mesh = new Mesh(geometry, material);
  // Mesh.count instances the quad without an instanceMatrix buffer.
  mesh.count = particleCount;
  return makeLayer(mesh, [geometry, material, positions.value, velocities.value, init, step], {
    init,
    step,
  });
}

// ---- TSL helpers

function rgb(color: Color): Node<'vec3'> {
  return vec3(color.r, color.g, color.b);
}

/** 4-stop piecewise-linear ramp over t in [0, 1]. */
function paletteRamp(t: Node<'float'>, [c0, c1, c2, c3]: Palette4): Node<'vec3'> {
  const s = t.saturate().mul(3);
  const low = mix(rgb(c0), rgb(c1), s.saturate());
  const mid = mix(low, rgb(c2), s.sub(1).saturate());
  return mix(mid, rgb(c3), s.sub(2).saturate());
}

/** Premultiplied blend chosen by a uniform int: changing mode or opacity never recompiles. */
function blendLayer(acc: Node<'vec3'>, src: Node<'vec4'>, mode: UniformNode<'int'>): Node<'vec3'> {
  const normal = acc.mul(src.a.saturate().oneMinus()).add(src.rgb);
  const add = acc.add(src.rgb);
  const screen = acc.add(src.rgb.mul(max(acc.oneMinus(), 0)));
  return select(
    mode.equal(int(BLEND_MODES.indexOf('add'))),
    add,
    select(mode.equal(int(BLEND_MODES.indexOf('screen'))), screen, normal),
  );
}

function composite(slot: Slot): Node<'vec3'> {
  return slot.reduce<Node<'vec3'>>(
    (acc, entry) => blendLayer(acc, entry.pass.mul(entry.opacity), entry.blend),
    uBg.rgb,
  );
}

/** Seeded per frame (not TSL time): monochrome grain plus ±0.5/255 anti-banding dither. */
function grainDither(color: Node<'vec4'>): Node<'vec4'> {
  const seed = screenCoordinate.x
    .toUint()
    .add(screenCoordinate.y.toUint().mul(uint(65536)))
    .add(uFrameSeed.mul(uint(0x9e3779b9)));
  const grain = hash(seed).sub(0.5).mul(GRAIN);
  const dither = hash(seed.bitXor(uint(0x5bd1e995)))
    .sub(0.5)
    .div(255);
  return vec4(color.rgb.add(grain).add(dither), 1);
}

/**
 * Ping-pong trail: out = max(input, previous · damp). Unlike AfterImageNode there is no 0.1
 * mask (it cut faint trails to black) and clear() resets the history. Rendering the quad pulls
 * the layer passes of `input` first (their updateBefore runs once per frame).
 */
function createTrail(input: Node<'vec4'>) {
  const options = { type: HalfFloatType, depthBuffer: false };
  let read = new RenderTarget(1, 1, options);
  let write = new RenderTarget(1, 1, options);
  const previous = texture(read.texture);
  const output = texture(write.texture);
  const damp = uniform(0);
  const material = new NodeMaterial();
  material.fragmentNode = max(input, previous.mul(damp));
  const quad = new QuadMesh(material);
  let needsClear = true;
  return {
    output,
    damp,
    clear: () => {
      needsClear = true;
    },
    render: (size: Vector2) => {
      read.setSize(size.x, size.y);
      write.setSize(size.x, size.y);
      if (needsClear) {
        renderer.setRenderTarget(read);
        renderer.clear();
        needsClear = false;
      }
      previous.value = read.texture;
      renderer.setRenderTarget(write);
      quad.render(renderer);
      renderer.setRenderTarget(null);
      output.value = write.texture;
      [read, write] = [write, read];
    },
  };
}

// ---- measurements

function requireElement(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`spike: #${id} is missing`);
  return element;
}

function startWatch(frames: number): void {
  watchLeft = frames;
  spike.worstFrameAfterSwitchMs = 0;
}

function recordFrame(frameMs: number, cpuMs: number): void {
  spike.frames += 1;
  if (watchLeft > 0) {
    spike.worstFrameAfterSwitchMs = Math.max(spike.worstFrameAfterSwitchMs ?? 0, frameMs);
    watchLeft -= 1;
  }
  interval.frames += 1;
  interval.cpu += cpuMs;
  const now = performance.now();
  const elapsed = now - interval.start;
  if (elapsed < HUD_INTERVAL_MS) return;
  spike.fps = (interval.frames * 1000) / elapsed;
  spike.cpuMs = interval.cpu / interval.frames;
  if (interval.gpuSamples > 0) spike.gpuMs = interval.gpu / interval.gpuSamples;
  Object.assign(interval, { start: now, frames: 0, cpu: 0, gpu: 0, gpuSamples: 0 });
  drawHud();
}

/**
 * Timestamp queries. r187's own per-frame total can sum an unfinished pass pair (start or end
 * left at 0), giving absurd values: sum the per-pass durations of the last frame, dropping
 * pairs outside [0, 100) ms.
 */
interface QueryPool {
  timestamps: Map<string, number>;
  frames: number[];
}

function lastFrameMs(pool: QueryPool | undefined): number {
  const frame = pool?.frames.at(-1);
  if (pool === undefined || frame === undefined) return 0;
  let total = 0;
  for (const [uid, ms] of pool.timestamps) {
    if (uid.endsWith(`:f${frame}`) && ms >= 0 && ms < 100) total += ms;
  }
  return total;
}

function sampleGpu(): void {
  if (!timestamps) return;
  const pools = (renderer.backend as unknown as { timestampQueryPool: Record<string, QueryPool> })
    .timestampQueryPool;
  void Promise.all([
    renderer.resolveTimestampsAsync(TimestampQuery.RENDER),
    renderer.resolveTimestampsAsync(TimestampQuery.COMPUTE),
  ]).then(([render]) => {
    if (render === undefined) return;
    interval.gpu +=
      lastFrameMs(pools[TimestampQuery.RENDER]) + lastFrameMs(pools[TimestampQuery.COMPUTE]);
    interval.gpuSamples += 1;
  });
}

function drawHud(): void {
  const ms = (value: number | null) => (value === null ? 'n/a' : `${value.toFixed(2)} ms`);
  const megapixels = (drawingSize.x * drawingSize.y) / 1e6;
  hud.textContent = [
    `${spike.backend}  ${spike.fps.toFixed(1)} fps  ${megapixels.toFixed(2)} Mpx`,
    `cpu ${ms(spike.cpuMs)}  gpu ${ms(spike.gpuMs)}`,
    `last compile ${ms(spike.lastCompileMs)}`,
    `worst frame after x/r/b ${ms(spike.worstFrameAfterSwitchMs)}`,
    `mix ${uMix.value.toFixed(2)}  rebuilds ${rebuilds}  particles ${particleCount}`,
    'x crossfade · r rebuild B · b cycle blend · c clear trails',
  ].join('\n');
}
