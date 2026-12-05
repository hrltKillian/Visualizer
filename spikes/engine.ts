// Phase 1 dev harness for src/engine (temporary, deleted once the app loop drives the engine).
// Two inline test layers exercise every gpu/tsl helper; the feature frame and timeline are fake.
// Keys: x = apply the other preset (crossfade), v = values edit (blend/opacity, no rebuild),
// q = cycle quality, p = next palette, l = toggle a 1080×1920 size lock, r = reset,
// space = play/pause, k = lose the WebGL context (?webgl only: device-loss recovery).
// Query: ?webgl forces the WebGL2 backend.
import { abs, atan, length, max, smoothstep, uniform, vec3, vec4 } from 'three/tsl';
import type { FeatureTimeline } from '../src/analysis/types.ts';
import { BAND_COUNT, CURVE_IDS, HIT_IDS, WAVE_SIZE } from '../src/analysis/types.ts';
import { SETTINGS_SCHEMA } from '../src/app/settings.ts';
import { PALETTE_SCHEMA } from '../src/color/palette.params.ts';
import { PALETTES } from '../src/color/palettes.ts';
import { createEngine } from '../src/engine/engine.ts';
import { POST_SCHEMA } from '../src/engine/post.params.ts';
import { QUALITY_LEVELS, type QualityLevel } from '../src/engine/types.ts';
import { FEATURE_IDS, type FeatureId, PULSE_IDS, type PulseId } from '../src/features/sources.ts';
import type { FeatureFrame, Profile } from '../src/features/types.ts';
import { historyAt, spectrumAt, waveAt } from '../src/gpu/tsl/audio.ts';
import { createFullscreenLayer } from '../src/gpu/tsl/fullscreen.ts';
import { curl3, fbm, valueNoise } from '../src/gpu/tsl/noise.ts';
import { centeredUV, pixelSize } from '../src/gpu/tsl/space.ts';
import { fullSchema } from '../src/layers/catalog.ts';
import type { LayerContext, LayerImpl, VariantId } from '../src/layers/types.ts';
import { defaultState, defaultValues, defineSchema } from '../src/params/schema.ts';
import type { ParamState } from '../src/params/types.ts';
import type { LayerConfig, Preset } from '../src/presets/types.ts';

const TAU = Math.PI * 2;
const BPM = 120;

function u(ctx: LayerContext, key: string) {
  const node = ctx.u[key];
  if (!node) throw new Error(`missing uniform ${key}`);
  return node;
}

// ---- test layers

const GRADIENT: LayerImpl = {
  meta: {
    id: 'background.testGradient',
    type: 'background',
    label: 'Test gradient',
    description: 'fbm + curl warp + value-noise grain, palette-mapped',
    params: defineSchema({
      warp: {
        kind: 'number',
        label: 'Warp',
        min: 0,
        max: 2,
        default: 0.8,
        mod: { source: 'energy', amount: 0.3 },
      },
      flow: { kind: 'rate', label: 'Flow', min: 0, max: 2, default: 0.25 },
      level: { kind: 'number', label: 'Level', min: 0, max: 1, default: 0.45 },
    }),
    render: {
      scale: 0.5,
      msaa: false,
      depth: false,
      cost: 1,
      defaultBlend: 'normal',
      stateful: false,
    },
  },
  create(ctx) {
    const p = centeredUV(ctx.shared.resolution);
    const flow = u(ctx, 'flow');
    const warp = curl3(vec3(p.mul(0.7), flow.mul(0.3)))
      .xy.mul(u(ctx, 'warp'))
      .mul(0.08);
    const n = fbm(vec3(p.add(warp).mul(1.4), flow.mul(0.5)), 5);
    const sparkle = valueNoise(vec3(p.mul(40), flow)).mul(0.06);
    const color = ctx.palette(n.mul(0.5).add(0.45).add(sparkle)).mul(u(ctx, 'level'));
    return createFullscreenLayer(vec4(color, 1));
  },
};

const RING: LayerImpl = {
  meta: {
    id: 'spectrum.testRing',
    type: 'spectrum',
    label: 'Test ring',
    description: 'spectrum ring + waveform wobble + 2 s look-ahead history ring',
    params: defineSchema({
      radius: {
        kind: 'number',
        label: 'Radius',
        min: 0.1,
        max: 0.9,
        default: 0.42,
        mod: { source: 'bass', amount: 0.1 },
      },
      amplitude: {
        kind: 'number',
        label: 'Amplitude',
        min: 0,
        max: 0.5,
        default: 0.22,
        mod: { source: 'level', amount: 0.3 },
      },
      width: { kind: 'number', label: 'Width (ref px)', min: 1, max: 20, default: 3 },
      spin: { kind: 'rate', label: 'Spin', min: -1, max: 1, default: 0.05 },
      trigger: {
        kind: 'select',
        label: 'Trigger',
        options: [
          { value: 'kick', label: 'Kick' },
          { value: 'snare', label: 'Snare' },
          { value: 'none', label: 'None' },
        ],
        default: 'kick',
        trigger: true,
        safety: 'lum',
      },
    }),
    render: { scale: 0.5, msaa: false, depth: false, cost: 1, defaultBlend: 'add', stateful: true },
  },
  create(ctx) {
    const { shared } = ctx;
    const p = centeredUV(shared.resolution);
    const r = length(p);
    const around = atan(p.y, p.x).div(TAU).add(0.5).add(u(ctx, 'spin')).fract();
    const band = abs(around.mul(2).sub(1)).mul(BAND_COUNT - 1);
    const radius = u(ctx, 'radius')
      .add(spectrumAt(shared, band).mul(u(ctx, 'amplitude')))
      .add(waveAt(shared, around.mul(WAVE_SIZE - 1)).mul(0.03));
    const halfWidth = pixelSize(shared.resolution).mul(u(ctx, 'width'));
    const line = smoothstep(halfWidth.mul(2), halfWidth, abs(r.sub(radius)));
    const ahead = historyAt(shared, shared.time.add(2), band);
    const echo = smoothstep(0.012, 0, abs(r.sub(u(ctx, 'radius').add(0.3).add(ahead.mul(0.15)))));
    const hit = uniform(0);
    const intensity = line.mul(hit.mul(2).add(1)).add(echo.mul(0.35));
    const color = ctx.palette(around).mul(intensity).mul(shared.glow.mul(1.5));
    const layer = createFullscreenLayer(vec4(color, max(line, echo.mul(0.35))));
    return {
      ...layer,
      update(frame) {
        const event = frame.events('trigger');
        hit.value = Math.max(hit.value * Math.exp(-frame.tick.dt * 8), event.hit);
      },
      reset() {
        hit.value = 0;
      },
    };
  },
};

const LAYERS = new Map<string, LayerImpl>([GRADIENT, RING].map((impl) => [impl.meta.id, impl]));

// ---- presets

function layer(
  impl: LayerImpl,
  uid: string,
  values: Record<string, number | string | boolean>,
): LayerConfig {
  const state: ParamState = defaultState(fullSchema(impl.meta));
  return {
    uid,
    variant: impl.meta.id,
    enabled: true,
    state: { values: { ...state.values, ...values }, mods: state.mods },
  };
}

function preset(name: string, seed: number, layers: LayerConfig[]): Preset {
  return {
    format: 'visualizer-preset',
    version: 1,
    name,
    seed,
    layers,
    post: defaultState(POST_SCHEMA),
    palette: {
      source: 'library',
      libraryId: 'neon-night',
      custom: null,
      state: defaultState(PALETTE_SCHEMA),
    },
  };
}

const PRESET_A = preset('A', 1, [
  layer(GRADIENT, 'bg', {}),
  layer(RING, 'ring', { trigger: 'kick' }),
]);
const PRESET_B = preset('B', 2, [
  layer(GRADIENT, 'bg', { paletteShift: 0.35, warp: 1.6 }),
  layer(RING, 'ring', { blend: 'screen', radius: 0.3, trigger: 'snare' }),
  layer(RING, 'ring2', { blend: 'lighten', radius: 0.6, width: 6, spin: -0.1 }),
  layer(GRADIENT, 'shade', { blend: 'multiply', opacity: 0.5, level: 1, paletteShift: 0.8 }),
]);

// ---- fake audio

const RECENT = 8;

function record<K extends string, V>(ids: readonly K[], value: (id: K) => V): Record<K, V> {
  return Object.fromEntries(ids.map((id) => [id, value(id)])) as Record<K, V>;
}

function fakeFrame(): FeatureFrame {
  return {
    time: 0,
    dt: 0,
    seeked: false,
    values: record<FeatureId, number>(FEATURE_IDS, () => 0),
    safe: record<FeatureId, number>(FEATURE_IDS, () => 0),
    hits: record<PulseId, number>(PULSE_IDS, () => 0),
    safeHits: record<PulseId, number>(PULSE_IDS, () => 0),
    recent: record(PULSE_IDS, () => new Float32Array(RECENT).fill(-1e3)),
    recentSafe: record(PULSE_IDS, () => new Float32Array(RECENT).fill(-1e3)),
    spectrum: new Float32Array(BAND_COUNT),
    waveform: new Float32Array(WAVE_SIZE),
    beat: { index: 0, phase: 0, count: 0, bar: 0, barPhase: 0, bpm: BPM, confidence: 1 },
    section: null,
  };
}

function syntheticBand(t: number, band: number): number {
  const b = band / BAND_COUNT;
  const kick = Math.max(0, Math.sin(t * TAU * (BPM / 60) * 0.5)) ** 16;
  const wave = 0.5 + 0.5 * Math.sin(t * 2.3 + band * 0.41) * Math.cos(t * 0.9 - band * 0.13);
  return Math.min(1, 0.05 + wave * (0.6 - 0.35 * b) + kick * (1 - b));
}

function updateFrame(frame: FeatureFrame, t: number, dt: number): void {
  const beats = (t * BPM) / 60;
  const previousBeats = ((t - dt) * BPM) / 60;
  const crossed = Math.floor(beats) !== Math.floor(previousBeats) && dt > 0;
  const phase = beats - Math.floor(beats);
  const kick = Math.exp(-(phase * 60) / BPM / 0.18);
  const snarePhase = (beats + 1) % 2;
  const snare = Math.exp(-(snarePhase * 60) / BPM / 0.15);
  const level = 0.5 + 0.3 * Math.sin(t * 0.7);
  const curves = { level, energy: 0.5 + 0.4 * Math.sin(t * 0.2), bass: kick, mid: 0.5, high: 0.4 };
  Object.assign(frame.values, curves, { brightness: 0.5, flux: 0.3, kick, snare, hat: 0.2 });
  Object.assign(frame.values, { beat: kick, beatPhase: phase, barPhase: (beats / 4) % 1 });
  Object.assign(frame.safe, frame.values);
  frame.hits.kick = crossed ? 1 : 0;
  frame.hits.snare = crossed && Math.floor(beats) % 2 === 1 ? 0.8 : 0;
  frame.safeHits.kick = frame.hits.kick;
  frame.safeHits.snare = frame.hits.snare;
  for (let b = 0; b < BAND_COUNT; b++) frame.spectrum[b] = syntheticBand(t, b);
  for (let i = 0; i < WAVE_SIZE; i++) {
    frame.waveform[i] = 0.6 * Math.sin((i / WAVE_SIZE) * TAU * 3 + t * 4) * level;
  }
  frame.time = t;
  frame.dt = dt;
  Object.assign(frame.beat, { index: Math.floor(beats), phase, count: beats });
}

function fakeTimeline(seconds: number): FeatureTimeline {
  const hop = 0.01;
  const frames = Math.round(seconds / hop);
  const spectrum = new Float32Array(frames * BAND_COUNT);
  for (let f = 0; f < frames; f++) {
    for (let b = 0; b < BAND_COUNT; b++) spectrum[f * BAND_COUNT + b] = syntheticBand(f * hop, b);
  }
  return {
    version: 1,
    hop,
    frames,
    duration: seconds,
    bandEdgesHz: new Float32Array(BAND_COUNT + 1),
    spectrum,
    curves: record(CURVE_IDS, () => new Float32Array(frames)),
    onsets: record(HIT_IDS, () => ({ times: new Float64Array(0), strengths: new Float32Array(0) })),
    beats: { times: new Float64Array(0), bpm: BPM, confidence: 1, downbeat: 0 },
    stats: {
      duration: seconds,
      bpm: BPM,
      beatConfidence: 1,
      onsetRate: record(HIT_IDS, () => 1),
      dynamicRangeDb: 20,
      bassRatio: 0.3,
      meanLevel: 0.5,
      fluxMean: 0.3,
    },
    sections: null,
  };
}

const PROFILE: Profile = {
  id: 'electronic',
  onsetThreshold: record(HIT_IDS, () => 0.2),
  envelopes: record([...CURVE_IDS, 'spectrum'] as const, () => ({ attack: 0.01, release: 0.2 })),
  pulseDecay: record(PULSE_IDS, () => 0.18),
  reactivity: 1,
};

// ---- engine + loop

const hud = document.getElementById('hud') as HTMLElement;
const stage = document.getElementById('stage') as HTMLElement;
const query = new URLSearchParams(location.search);
let qualityIndex = 0;
let deviceLosses = 0;
const engine = await createEngine({
  host: stage,
  layers: (id: VariantId) => LAYERS.get(id),
  quality: QUALITY_LEVELS[qualityIndex] as QualityLevel,
  forceWebGL: query.has('webgl'),
  onDeviceLost: () => {
    deviceLosses++;
  },
});
const settings = defaultValues(SETTINGS_SCHEMA);
const frame = fakeFrame();
engine.setTimeline(fakeTimeline(60));
let shown = PRESET_A;
let paletteIndex = 0;
let unlock: (() => void) | null = null;
let playing = true;
let time = 0;
let frameIndex = 0;
let last: number | null = null;
let lastApplyMs: number | null = null;
await engine.apply(shown);
Object.assign(window, { __engine: engine, __frame: frame, __presets: [PRESET_A, PRESET_B] });

addEventListener('keydown', (event) => {
  if (event.repeat) return;
  if (event.key === 'x') {
    shown = shown === PRESET_A ? PRESET_B : PRESET_A;
    const start = performance.now();
    void engine.apply(shown).then(() => {
      lastApplyMs = performance.now() - start;
    });
  } else if (event.key === 'v') {
    const ring = shown.layers[1] as LayerConfig;
    const blend = ring.state.values.blend === 'add' ? 'normal' : 'add';
    const opacity = blend === 'add' ? 1 : 0.6;
    const edited = {
      ...ring,
      state: { ...ring.state, values: { ...ring.state.values, blend, opacity } },
    };
    shown = { ...shown, layers: shown.layers.map((l) => (l === ring ? edited : l)) };
    void engine.apply(shown, 0.2);
  } else if (event.key === 'q') {
    qualityIndex = (qualityIndex + 1) % QUALITY_LEVELS.length;
    void engine.setQuality(QUALITY_LEVELS[qualityIndex] as QualityLevel);
  } else if (event.key === 'p') {
    paletteIndex = (paletteIndex + 1) % PALETTES.length;
    engine.setPalette(PALETTES[paletteIndex] as (typeof PALETTES)[number]);
  } else if (event.key === 'l') {
    if (unlock) {
      unlock();
      unlock = null;
    } else {
      unlock = engine.lockSize(1080, 1920);
    }
  } else if (event.key === 'r') {
    engine.reset();
  } else if (event.key === ' ') {
    playing = !playing;
  } else if (event.key === 'k') {
    const context = engine.canvas.getContext('webgl2');
    context?.getExtension('WEBGL_lose_context')?.loseContext();
  }
});

function loop(now: number): void {
  requestAnimationFrame(loop);
  const dt = last === null ? 0 : Math.min((now - last) / 1000, 0.1);
  last = now;
  if (playing) time += dt;
  updateFrame(frame, time, playing ? dt : 0);
  engine.render({
    tick: { time, dt, frame: frameIndex++, seeked: frameIndex === 1, playing },
    frame,
    settings,
    profile: PROFILE,
    reducedMotion: false,
  });
  if (frameIndex % 15 === 0) drawHud();
}
requestAnimationFrame(loop);

function drawHud(): void {
  const s = engine.stats();
  hud.textContent = [
    `${s.backend}  ${s.fps.toFixed(1)} fps  cpu ${s.cpuMs.toFixed(2)} ms  ${(s.pixels / 1e6).toFixed(2)} Mpx  ${s.drawCalls} draws`,
    `preset ${shown.name}  quality ${QUALITY_LEVELS[qualityIndex]}  palette ${PALETTES[paletteIndex]?.name}`,
    `last apply ${lastApplyMs === null ? 'n/a' : `${lastApplyMs.toFixed(0)} ms`}  locked ${unlock !== null}  playing ${playing}  device losses ${deviceLosses}`,
    'x preset · v values · q quality · p palette · l lock · r reset · space play · k lose ctx',
  ].join('\n');
}
