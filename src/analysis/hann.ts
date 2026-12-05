// Analysis window for the STFT.

/**
 * Periodic Hann window of `size` samples: w[n] = 0.5 − 0.5·cos(2πn / size). Periodic (not
 * symmetric) so that overlapped frames sum to a constant and the FFT sees one exact period.
 */
export function hann(size: number): Float64Array {
  const w = new Float64Array(size);
  for (let n = 0; n < size; n++) w[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / size);
  return w;
}
