// Decodes the original bytes into the analysis input: one mono channel at ANALYSIS_RATE.
// Playback never uses this: the <audio> element keeps reading the original bytes.
import { appError } from '../../shared/errors.ts';
import { ANALYSIS_RATE } from '../analysis/types.ts';
import type { DecodedAudio } from './types.ts';

/** Averages every channel into a NEW mono array (never a view of the decoder's channel data). */
export function mixdown(channels: readonly Float32Array[]): Float32Array {
  const length = channels[0]?.length ?? 0;
  const mono = new Float32Array(length);
  for (const channel of channels) {
    for (let i = 0; i < length; i++) mono[i] = (mono[i] as number) + (channel[i] as number);
  }
  const scale = 1 / Math.max(1, channels.length);
  for (let i = 0; i < length; i++) mono[i] = (mono[i] as number) * scale;
  return mono;
}

/**
 * Decodes and resamples to ANALYSIS_RATE (the context rate), then mixes down to mono. Rejects
 * with DECODE_FAILED when the browser cannot read the bytes or they hold no samples.
 */
export async function decodeForAnalysis(bytes: ArrayBuffer): Promise<DecodedAudio> {
  let buffer: AudioBuffer;
  try {
    // decodeAudioData detaches its argument: the copy keeps the caller's bytes usable.
    buffer = await new OfflineAudioContext(1, 1, ANALYSIS_RATE).decodeAudioData(bytes.slice(0));
  } catch (error) {
    throw appError('DECODE_FAILED', error instanceof Error ? error.message : String(error));
  }
  if (buffer.length === 0) throw appError('DECODE_FAILED', 'The file holds no audio samples.');
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, c) =>
    buffer.getChannelData(c),
  );
  return { sampleRate: buffer.sampleRate, mono: mixdown(channels), duration: buffer.duration };
}
