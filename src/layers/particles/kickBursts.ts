// particles.kickBursts: each accepted trigger event spawns a ring range of the particle pool as a
// spherical shell (directions hashed from index, seed and burst). Sparks drag (exp(−k·dt)), bend in
// curl noise and cool from the bright end of the palette as they die; they are drawn as additive
// soft streaks along their velocity, in perspective.
import {
  cos,
  dot,
  exp,
  float,
  instanceIndex,
  length,
  max,
  mix,
  normalize,
  positionGeometry,
  select,
  sin,
  smoothstep,
  sqrt,
  uniform,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl';
import type { Node, UniformNode } from 'three/webgpu';
import { clamp } from '../../core/math.ts';
import { curl3, hash3 } from '../../gpu/tsl/noise.ts';
import { pixelSize, REFERENCE_SHORT_SIDE, toNdc } from '../../gpu/tsl/space.ts';
import { createQuadLayer, type QuadBatch } from '../quads.ts';
import type { LayerContext, LayerImpl } from '../types.ts';
import { param } from '../uniforms.ts';
import { KICK_BURSTS_META } from './kickBursts.params.ts';
import {
  createParticleSystem,
  type ParticleBehaviour,
  type ParticleSystem,
  particleCount,
} from './particleSystem.ts';

/** Particles at quality Max (plan §7.2). */
const BUDGET = 262144;
const TAU = Math.PI * 2;
const REF_PX = 2 / REFERENCE_SHORT_SIDE;
/** Longest simulated step, seconds: a stall never throws the sparks across the screen. */
const MAX_DT = 0.1;
/** The weakest hit fires this share of a full burst, and launches at this share of the speed. */
const MIN_BURST_SHARE = 0.35;
const MIN_SPEED_SHARE = 0.6;
/** Launch speed jitter: the shell's thickness. */
const SHELL_SPREAD = 0.3;
/** Sparks start on a small sphere, not a point: a burst never begins as one blinding dot. */
const SPAWN_RADIUS = 0.12;
/** Lifetime jitter around the life param. */
const LIFE_MIN = 0.55;
const LIFE_MAX = 1.45;
/** Curl noise frequency (lattice cells per short-side unit) and its drift per motion second. */
const CURL_SCALE = 1.6;
const CURL_DRIFT = 0.15;
/** w = 1 − z · PERSPECTIVE: sparks flying at the viewer grow. */
const PERSPECTIVE = 0.35;
const MIN_W = 0.25;
/** A streak is as long as the distance travelled in this time. */
const STREAK_S = 1 / 90;
/** Light of one spark at the full budget; fewer sparks each shine brighter. */
const GAIN = 1.2;
const FADE_IN_S = 0.14;
/** Palette positions at birth (hot) and death (cool). */
const HOT = 0.82;
const COOL = 0.35;
const TWINKLE_GAIN = 5;
const TWINKLE_SHARPNESS = 16;
/** Twinkle rates, radians per motion second. */
const TWINKLE_MIN = 18;
const TWINKLE_SPREAD = 30;
/** Gaussian sprite exp(−FALLOFF·r²), renormalised to reach exactly 0 at the quad's rim. */
const FALLOFF = 6;
const RIM = Math.exp(-FALLOFF);

/**
 * A burst is a shell: uniform directions on the sphere, a launch speed scaled by the hit
 * `strength`, a jittered lifetime. Live sparks drag and bend in curl noise.
 */
function shellBehaviour(
  { shared, u }: LayerContext,
  seed: Node<'float'>,
  strength: UniformNode<'float'>,
): ParticleBehaviour {
  const drag = param(u, 'drag');
  const turbulence = param(u, 'turbulence');
  return {
    spawn({ index, position, velocity, life }, { burst }) {
      const cell = vec3(index.toFloat(), burst, seed);
      const a = hash3(cell).toVar();
      const b = hash3(cell.add(vec3(0, 0, 1 << 16)));
      // Uniform direction on the sphere: z uniform in [−1, 1], azimuth uniform.
      const z = a.x.mul(2).sub(1);
      const azimuth = a.y.mul(TAU);
      const ring = sqrt(z.mul(z).oneMinus().max(0));
      const dir = vec3(ring.mul(cos(azimuth)), ring.mul(sin(azimuth)), z).toVar();
      const launch = param(u, 'speed')
        .mul(strength.mul(1 - MIN_SPEED_SHARE).add(MIN_SPEED_SHARE))
        .mul(a.z.sub(0.5).mul(SHELL_SPREAD).add(1));
      position.assign(dir.mul(SPAWN_RADIUS));
      velocity.assign(dir.mul(launch));
      life.assign(vec2(0, param(u, 'life').mul(mix(LIFE_MIN, LIFE_MAX, b.x))));
    },
    step({ position, velocity }, dt) {
      const flowAt = position.mul(CURL_SCALE).add(vec3(0, 0, shared.motion.mul(CURL_DRIFT)));
      const next = velocity
        .mul(exp(drag.mul(dt).negate()))
        .add(curl3(flowAt).mul(turbulence.mul(dt)))
        .toVar();
      velocity.assign(next);
      position.assign(position.add(next.mul(dt)));
    },
  };
}

/**
 * One soft quad per particle, stretched along its projected velocity and placed in perspective;
 * it cools from HOT to COOL along the palette and twinkles with `sparkle`.
 */
function sparkSprites(
  { shared, palette, u }: LayerContext,
  system: ParticleSystem,
  seed: Node<'float'>,
): QuadBatch {
  const { position, velocity, life } = system.attributes;
  const corner = positionGeometry.xy;
  const age = life.x;
  const k = age.div(max(life.y, 1e-3)).saturate();
  const planar = velocity.xy;
  const along = normalize(planar.add(vec2(1e-6, 0)));
  // (along, across) has determinant +1: the quad keeps its winding.
  const across = vec2(along.y.negate(), along.x);
  const radius = max(
    param(u, 'size').mul(REF_PX).mul(k.mul(-0.4).add(1)),
    pixelSize(shared.resolution).mul(0.75),
  );
  const streak = radius.add(length(planar).mul(STREAK_S));
  const offset = along
    .mul(corner.x.mul(streak.mul(2)))
    .add(across.mul(corner.y.mul(radius.mul(2))));
  // Dead particles collapse to a point: zero-area quads raster nothing.
  const shown = select(age.lessThan(life.y), offset, vec2(0, 0));
  const w = max(position.z.mul(-PERSPECTIVE).add(1), MIN_W);

  const twinkleSeed = hash3(vec3(instanceIndex.toFloat(), seed, 7));
  const twinkle = sin(
    shared.motion
      .mul(twinkleSeed.x.mul(TWINKLE_SPREAD).add(TWINKLE_MIN))
      .add(twinkleSeed.y.mul(TAU)),
  )
    .mul(0.5)
    .add(0.5)
    .pow(TWINKLE_SHARPNESS)
    .mul(param(u, 'sparkle'))
    .mul(TWINKLE_GAIN);
  const fade = smoothstep(0, FADE_IN_S, age).mul(k.oneMinus().pow(2));
  // A streak spreads the light of a dot over its length (partly: fast sparks should still read).
  const intensity = fade
    .mul(radius.div(streak).sqrt())
    .mul(twinkle.add(1))
    .mul(shared.glow)
    .mul(GAIN * Math.sqrt(BUDGET / system.count));
  const tint = varying(vec4(palette(mix(HOT, COOL, k)).mul(intensity), intensity));

  const local = varying(corner.mul(2));
  const spot = exp(dot(local, local).mul(-FALLOFF))
    .sub(RIM)
    .div(1 - RIM)
    .max(0);
  return {
    count: system.count,
    vertex: vec4(toNdc(shared.resolution, position.xy.add(shown)), 0, w),
    fragment: vec4(tint.rgb.mul(spot), tint.a.saturate().mul(spot)),
  };
}

export const KICK_BURSTS: LayerImpl = {
  meta: KICK_BURSTS_META,
  async create(ctx) {
    const count = particleCount(BUDGET, ctx.quality, ctx.backend);
    const seed = float(ctx.rng.int(1 << 16));
    const strength = uniform(1);
    const system = createParticleSystem(ctx.renderer, count, shellBehaviour(ctx, seed, strength));
    const layer = createQuadLayer([sparkSprites(ctx, system, seed)]);
    const dispose = (): void => {
      layer.dispose();
      system.dispose();
    };
    try {
      await system.compile();
    } catch (error) {
      dispose();
      throw error;
    }

    let lastMotion: number | null = null;
    return {
      ...layer,
      update(frame) {
        const { hit } = frame.events('trigger');
        if (frame.tick.seeked) {
          system.reset();
        } else if (hit > 0) {
          strength.value = hit;
          const share = MIN_BURST_SHARE + (1 - MIN_BURST_SHARE) * hit;
          system.burst(count * frame.params.get('burst') * share);
        }
        // The motion clock's step: frozen while paused, slowed by reduced motion and speed.
        const dt = lastMotion === null ? 0 : clamp(frame.motion - lastMotion, 0, MAX_DT);
        lastMotion = frame.motion;
        system.update(dt);
      },
      reset() {
        system.reset();
        lastMotion = null;
      },
      dispose,
    };
  },
};
