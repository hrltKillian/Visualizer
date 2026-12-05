// Iterative radix-2 FFT of a real frame, as a power spectrum. All buffers are allocated once per
// instance: the STFT calls it ~100 times per second of audio, so a call allocates nothing.

/** A real-input FFT of one fixed power-of-two size. */
export interface RealFft {
  readonly size: number;
  /** Writes |X[k]|² for k = 0..size/2 into `out` (length >= size/2 + 1). `input` is not modified. */
  power(input: Float64Array, out: Float64Array): void;
}

/**
 * Creates a real FFT of `size` samples (a power of two >= 4). The real frame is packed into a
 * complex one of half the size (even samples → real, odd → imaginary), transformed, then split
 * back into the real spectrum: half the work of a plain complex FFT.
 */
export function createRealFft(size: number): RealFft {
  if (size < 4 || (size & (size - 1)) !== 0) {
    throw new Error(`FFT size must be a power of two >= 4, got ${size}`);
  }
  const half = size / 2;
  const re = new Float64Array(half);
  const im = new Float64Array(half);
  const bitReversed = bitReversalTable(half);
  // Complex-FFT twiddles e^(−2πi·j/half), j < half/2.
  const twRe = new Float64Array(half / 2);
  const twIm = new Float64Array(half / 2);
  for (let j = 0; j < half / 2; j++) {
    twRe[j] = Math.cos((2 * Math.PI * j) / half);
    twIm[j] = -Math.sin((2 * Math.PI * j) / half);
  }
  // Split twiddles e^(−2πi·k/size), k <= half.
  const spRe = new Float64Array(half + 1);
  const spIm = new Float64Array(half + 1);
  for (let k = 0; k <= half; k++) {
    spRe[k] = Math.cos((2 * Math.PI * k) / size);
    spIm[k] = -Math.sin((2 * Math.PI * k) / size);
  }

  function power(input: Float64Array, out: Float64Array): void {
    for (let n = 0; n < half; n++) {
      const j = bitReversed[n] as number;
      re[j] = input[2 * n] as number;
      im[j] = input[2 * n + 1] as number;
    }
    for (let len = 2; len <= half; len <<= 1) {
      const span = len >> 1;
      const stride = half / len;
      // Twiddle-outer order: each twiddle is loaded once per stage.
      for (let j = 0; j < span; j++) {
        const wr = twRe[j * stride] as number;
        const wi = twIm[j * stride] as number;
        for (let a = j; a < half; a += len) {
          const b = a + span;
          const br = re[b] as number;
          const bi = im[b] as number;
          const xr = br * wr - bi * wi;
          const xi = br * wi + bi * wr;
          const ar = re[a] as number;
          const ai = im[a] as number;
          re[b] = ar - xr;
          im[b] = ai - xi;
          re[a] = ar + xr;
          im[a] = ai + xi;
        }
      }
    }
    // Z = FFT(even + i·odd): E[k] = (Z[k] + conj Z[−k]) / 2, O[k] = (Z[k] − conj Z[−k]) / 2i,
    // X[k] = E[k] + e^(−2πik/size)·O[k].
    for (let k = 0; k <= half; k++) {
      const p = k === half ? 0 : k;
      const q = k === 0 ? 0 : half - k;
      const a = re[p] as number;
      const b = im[p] as number;
      const c = re[q] as number;
      const d = im[q] as number;
      const er = (a + c) * 0.5;
      const ei = (b - d) * 0.5;
      const or = (b + d) * 0.5;
      const oi = (c - a) * 0.5;
      const wr = spRe[k] as number;
      const wi = spIm[k] as number;
      const xr = er + or * wr - oi * wi;
      const xi = ei + or * wi + oi * wr;
      out[k] = xr * xr + xi * xi;
    }
  }

  return { size, power };
}

function bitReversalTable(n: number): Uint32Array {
  const bits = Math.log2(n);
  const table = new Uint32Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b);
    table[i] = r;
  }
  return table;
}
