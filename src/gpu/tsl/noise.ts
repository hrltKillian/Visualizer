// Cheap lattice noise for layers, built on an integer hash (no sin-based hashes: Metal's fast sin
// breaks them at large inputs). Costs per call, in a 3D lattice cell:
// - valueNoise: 8 PCG hashes (~15 integer ops each) + a trilinear blend;
// - gradientNoise / gradientNoiseD: 8 hashes + 8 dot products (+ ~40 ops for the derivatives);
// - fbm(p, n): n gradient noises; curl3: 3 gradientNoiseD.
// mx_fractal_noise_float (MaterialX Perlin) costs roughly 2–3× more per octave: avoid it per pixel.
// The noise bodies are real shader functions (Fn layouts), so many calls keep shaders small.
import { dot, Fn, floor, ivec3, mix, uint, uvec3, vec3, vec4 } from 'three/tsl';
import type { Node } from 'three/webgpu';

type Corner = readonly [number, number, number];
type Lanes = readonly [Node<'uint'>, Node<'uint'>, Node<'uint'>];

const UINT_TO_UNIT = 1 / 2 ** 32;

/** One round of PCG3D's cross-lane mixing (each lane adds the product of the two others). */
function crossMix([x0, y0, z0]: Lanes): Lanes {
  const x = x0.add(y0.mul(z0));
  const y = y0.add(z0.mul(x));
  return [x, y, z0.add(x.mul(y))];
}

/** PCG3D (Jarzynski & Olano 2020): three uints → three well-mixed uints (~15 integer ops). */
function pcg3d(v: Node<'uvec3'>): Node<'uvec3'> {
  const seeded = v.mul(uint(1664525)).add(uint(1013904223));
  const [x, y, z] = crossMix([seeded.x, seeded.y, seeded.z]);
  const xorShift = (lane: Node<'uint'>) => lane.bitXor(lane.shiftRight(uint(16)));
  return uvec3(...crossMix([xorShift(x), xorShift(y), xorShift(z)]));
}

/** Integer lattice cell (whole-number coordinates, negatives included) → hash in [0, 1)³. */
export function hash3(cell: Node<'vec3'>): Node<'vec3'> {
  return vec3(pcg3d(uvec3(ivec3(cell)))).mul(UINT_TO_UNIT);
}

/** Hash of the lattice corner `cell + corner`, in [0, 1)³. */
function cornerHash(cell: Node<'vec3'>, corner: Corner): Node<'vec3'> {
  return hash3(cell.add(vec3(...corner)));
}

/** Quintic fade 6t⁵ − 15t⁴ + 10t³ (C2-continuous across cells). */
function fade(f: Node<'vec3'>): Node<'vec3'> {
  return f
    .mul(f)
    .mul(f)
    .mul(f.mul(f.mul(6).sub(15)).add(10));
}

const valueNoiseFn = Fn(
  ([p]: [Node<'vec3'>]) => {
    const cell = floor(p);
    const u = fade(p.sub(cell));
    const at = (corner: Corner) => cornerHash(cell, corner).x;
    const near = mix(
      mix(at([0, 0, 0]), at([1, 0, 0]), u.x),
      mix(at([0, 1, 0]), at([1, 1, 0]), u.x),
      u.y,
    );
    const far = mix(
      mix(at([0, 0, 1]), at([1, 0, 1]), u.x),
      mix(at([0, 1, 1]), at([1, 1, 1]), u.x),
      u.y,
    );
    return mix(near, far, u.z);
  },
  { p: 'vec3', return: 'float' },
);

/** Value noise at `p` (lattice units), in [0, 1]. The cheapest; blockier than gradient noise. */
export function valueNoise(p: Node<'vec3'>): Node<'float'> {
  return valueNoiseFn(p);
}

const gradientNoiseFn = Fn(
  ([p]: [Node<'vec3'>]) => {
    const cell = floor(p);
    const w = p.sub(cell);
    const u = fade(w);
    const du = w
      .mul(w)
      .mul(30)
      .mul(w.mul(w.sub(2)).add(1));
    // Random gradients in [−1, 1]³ and their projections onto the offset to each corner.
    const gradientAt = (corner: Corner) => cornerHash(cell, corner).mul(2).sub(1);
    const project = (gradient: Node<'vec3'>, corner: Corner) =>
      dot(gradient, w.sub(vec3(...corner)));
    const ga = gradientAt([0, 0, 0]);
    const gb = gradientAt([1, 0, 0]);
    const gc = gradientAt([0, 1, 0]);
    const gd = gradientAt([1, 1, 0]);
    const ge = gradientAt([0, 0, 1]);
    const gf = gradientAt([1, 0, 1]);
    const gg = gradientAt([0, 1, 1]);
    const gh = gradientAt([1, 1, 1]);
    const va = project(ga, [0, 0, 0]);
    const vb = project(gb, [1, 0, 0]);
    const vc = project(gc, [0, 1, 0]);
    const vd = project(gd, [1, 1, 0]);
    const ve = project(ge, [0, 0, 1]);
    const vf = project(gf, [1, 0, 1]);
    const vg = project(gg, [0, 1, 1]);
    const vh = project(gh, [1, 1, 1]);
    // Trilinear coefficients (Inigo Quilez, "gradient noise derivatives").
    const k1 = vb.sub(va);
    const k2 = vc.sub(va);
    const k3 = ve.sub(va);
    const k4 = va.sub(vb).sub(vc).add(vd);
    const k5 = va.sub(vc).sub(ve).add(vg);
    const k6 = va.sub(vb).sub(ve).add(vf);
    const k7 = vb.add(vc).sub(va).sub(vd).add(ve).sub(vf).sub(vg).add(vh);
    const value = va
      .add(k1.mul(u.x))
      .add(k2.mul(u.y))
      .add(k3.mul(u.z))
      .add(k4.mul(u.x).mul(u.y))
      .add(k5.mul(u.y).mul(u.z))
      .add(k6.mul(u.z).mul(u.x))
      .add(k7.mul(u.x).mul(u.y).mul(u.z));
    const gradient = ga
      .add(gb.sub(ga).mul(u.x))
      .add(gc.sub(ga).mul(u.y))
      .add(ge.sub(ga).mul(u.z))
      .add(ga.sub(gb).sub(gc).add(gd).mul(u.x.mul(u.y)))
      .add(ga.sub(gc).sub(ge).add(gg).mul(u.y.mul(u.z)))
      .add(ga.sub(gb).sub(ge).add(gf).mul(u.z.mul(u.x)))
      .add(gb.add(gc).sub(ga).sub(gd).add(ge).sub(gf).sub(gg).add(gh).mul(u.x.mul(u.y).mul(u.z)))
      .add(
        du.mul(
          vec3(k1, k2, k3)
            .add(u.yzx.mul(vec3(k4, k5, k6)))
            .add(u.zxy.mul(vec3(k6, k4, k5)))
            .add(u.yzx.mul(u.zxy).mul(k7)),
        ),
      );
    return vec4(value, gradient);
  },
  { p: 'vec3', return: 'vec4' },
);

/**
 * Gradient (Perlin-style) noise at `p` (lattice units) with its analytic derivatives:
 * vec4(value ≈ [−1, 1], ∂/∂x, ∂/∂y, ∂/∂z).
 */
export function gradientNoiseD(p: Node<'vec3'>): Node<'vec4'> {
  return gradientNoiseFn(p);
}

/** Gradient noise at `p` (lattice units), ≈ [−1, 1], smooth (C2). */
export function gradientNoise(p: Node<'vec3'>): Node<'float'> {
  return gradientNoiseD(p).x;
}

/**
 * Fractal sum of `octaves` gradient noises (frequency ×2, amplitude ×0.5 per octave, each octave
 * offset to decorrelate the lattices), normalised to ≈ [−1, 1]. Cost grows linearly with octaves.
 */
export function fbm(p: Node<'vec3'>, octaves: number): Node<'float'> {
  let sum = gradientNoise(p);
  let amplitude = 1;
  let total = 1;
  for (let octave = 1; octave < octaves; octave++) {
    amplitude *= 0.5;
    total += amplitude;
    const offset = vec3(octave * 17.13, octave * -31.71, octave * 7.37);
    sum = sum.add(gradientNoise(p.mul(2 ** octave).add(offset)).mul(amplitude));
  }
  return sum.div(total);
}

/**
 * Divergence-free flow at `p` (lattice units): the curl of three decorrelated gradient noises.
 * Unnormalised (components typically within ±3); scale it to the wanted speed.
 */
export function curl3(p: Node<'vec3'>): Node<'vec3'> {
  const a = gradientNoiseD(p);
  const b = gradientNoiseD(p.add(vec3(31.41, -47.85, 12.67)));
  const c = gradientNoiseD(p.add(vec3(-23.31, 71.93, -19.37)));
  // (value, ∂x, ∂y, ∂z): curl ψ = (∂ψz/∂y − ∂ψy/∂z, ∂ψx/∂z − ∂ψz/∂x, ∂ψy/∂x − ∂ψx/∂y).
  return vec3(c.z.sub(b.w), a.w.sub(c.y), b.y.sub(a.z));
}
