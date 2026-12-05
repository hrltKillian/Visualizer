// Shared GPU particle machinery: position/velocity/life storage buffers and ONE compute pass per
// frame (clear after a reset, spawn the queued ring range, step the live particles), plus the count
// policy. What a spawn and a step do is the layer's behaviour; the system only ages and recycles.
import { Fn, If, instancedArray, instanceIndex, uint, uniform, vec2 } from 'three/tsl';
import type { Node, WebGPURenderer } from 'three/webgpu';
import { WEBGL2_MAX_PARTICLES } from '../../engine/quality.ts';
import type { Backend, QualityProfile } from '../../engine/types.ts';

/** Particle count of a variant: its Max budget × the quality share, capped on WebGL2. */
export function particleCount(budget: number, quality: QualityProfile, backend: Backend): number {
  const count = Math.max(1, Math.round(budget * quality.particles));
  return backend === 'webgl2' ? Math.min(count, WEBGL2_MAX_PARTICLES) : count;
}

/** One particle's storage elements, inside the compute pass. */
export interface Particle {
  readonly index: Node<'uint'>;
  readonly position: Node<'vec3'>;
  readonly velocity: Node<'vec3'>;
  /** x = age, y = lifetime (seconds): alive while age < lifetime. */
  readonly life: Node<'vec2'>;
}

export interface SpawnInfo {
  /** Rank of the particle in its burst: 0 … size − 1. */
  readonly rank: Node<'uint'>;
  /** Burst counter (a whole number since the last reset): hash it for per-burst randomness. */
  readonly burst: Node<'float'>;
}

export interface ParticleBehaviour {
  /** Writes a fresh particle: position, velocity and life (age 0, a lifetime). */
  spawn(particle: Particle, info: SpawnInfo): void;
  /** Moves a live particle by `dt` seconds; the system has already aged it. */
  step(particle: Particle, dt: Node<'float'>): void;
}

export interface ParticleSystem {
  readonly count: number;
  /** Per-instance reads of the buffers, for the draw's vertex stage. */
  readonly attributes: {
    readonly position: Node<'vec3'>;
    readonly velocity: Node<'vec3'>;
    readonly life: Node<'vec2'>;
  };
  /** Precompiles the compute pipeline: create() awaits it, so a crossfade never compiles. */
  compile(): Promise<void>;
  /** Queues `size` particles for the next update; the oldest are recycled once the pool is full. */
  burst(size: number): void;
  /** Dispatches the frame: clear after reset(), spawn the queued burst, step the rest by `dt`. */
  update(dt: number): void;
  /** Every particle is dead from the next update on. */
  reset(): void;
  dispose(): void;
}

export function createParticleSystem(
  renderer: WebGPURenderer,
  count: number,
  behaviour: ParticleBehaviour,
): ParticleSystem {
  const positions = instancedArray(count, 'vec3');
  const velocities = instancedArray(count, 'vec3');
  // Zero-filled: every particle starts dead (age 0 is not below lifetime 0).
  const lives = instancedArray(count, 'vec2');
  const dt = uniform(0);
  const clear = uniform(0);
  const spawnStart = uniform(0, 'uint');
  const spawnSize = uniform(0, 'uint');
  const burstId = uniform(0);

  const kernel = Fn(() => {
    const index = instanceIndex;
    const particle: Particle = {
      index,
      position: positions.element(index),
      velocity: velocities.element(index),
      life: lives.element(index),
    };
    // Rank in the queued ring range [spawnStart, spawnStart + spawnSize), modulo the pool.
    const rank = index.add(uint(count)).sub(spawnStart).mod(uint(count));
    If(clear.greaterThan(0.5), () => {
      particle.life.assign(vec2(0, 0));
    })
      .ElseIf(rank.lessThan(spawnSize), () => {
        behaviour.spawn(particle, { rank, burst: burstId });
      })
      .ElseIf(particle.life.x.lessThan(particle.life.y), () => {
        particle.life.assign(vec2(particle.life.x.add(dt), particle.life.y));
        behaviour.step(particle, dt);
      });
  })().compute(count);

  let cursor = 0;
  let queued = 0;
  let bursts = 0;
  let clearing = false;

  return {
    count,
    attributes: {
      position: positions.toAttribute(),
      velocity: velocities.toAttribute(),
      life: lives.toAttribute(),
    },
    compile: () => renderer.compileComputeAsync(kernel),
    burst(size) {
      queued = Math.min(queued + Math.max(0, Math.round(size)), count);
    },
    update(dtValue) {
      dt.value = dtValue;
      clear.value = clearing ? 1 : 0;
      spawnStart.value = cursor;
      spawnSize.value = clearing ? 0 : queued;
      if (!clearing && queued > 0) {
        bursts++;
        burstId.value = bursts;
        cursor = (cursor + queued) % count;
      }
      queued = 0;
      clearing = false;
      renderer.compute(kernel);
    },
    reset() {
      clearing = true;
      queued = 0;
      cursor = 0;
      bursts = 0;
    },
    dispose() {
      kernel.dispose();
      positions.value.dispose();
      velocities.value.dispose();
      lives.value.dispose();
    },
  };
}
