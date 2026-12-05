// Main-thread side of the analysis Worker: one worker per run, terminated on done, error or abort.
import { appError } from '../../shared/errors.ts';
import type { DecodedAudio } from '../audio/types.ts';
import type { AnalyzeRequest } from './analyze.worker.ts';
import type { AnalyzeMessage, FeatureTimeline } from './types.ts';

export interface AnalysisResult {
  timeline: FeatureTimeline;
  /** The decoded mono, transferred back (the caller's `decoded.mono` is detached meanwhile). */
  mono: Float32Array;
}

/**
 * Analyses `decoded` in a module Worker, reporting 0..1 progress. Rejects with the worker's
 * AppError (ANALYSIS_FAILED) or with CANCELLED when `signal` aborts (the worker is terminated).
 */
export function runAnalysis(
  decoded: DecodedAudio,
  signal: AbortSignal,
  onProgress: (ratio: number) => void,
): Promise<AnalysisResult> {
  if (signal.aborted) return Promise.reject(appError('CANCELLED'));
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('./analyze.worker.ts', import.meta.url), {
      type: 'module',
    });
    const finish = (): void => {
      worker.terminate();
      signal.removeEventListener('abort', onAbort);
    };
    const fail = (detail: string): void => {
      finish();
      reject(appError('ANALYSIS_FAILED', detail));
    };
    const onAbort = (): void => {
      finish();
      reject(appError('CANCELLED'));
    };
    signal.addEventListener('abort', onAbort);
    worker.addEventListener('message', (event: MessageEvent<AnalyzeMessage>) => {
      const message = event.data;
      if (message.type === 'progress') {
        onProgress(message.ratio);
        return;
      }
      finish();
      if (message.type === 'done') resolve({ timeline: message.timeline, mono: message.mono });
      else reject(message.error);
    });
    // A worker that fails to load or throws outside its handler (or a message that cannot be read).
    worker.addEventListener('error', (event) =>
      fail(event.message || 'The analysis worker failed.'),
    );
    worker.addEventListener('messageerror', () => fail('Unreadable message from the worker.'));
    const { mono, sampleRate } = decoded;
    const request: AnalyzeRequest = { mono, sampleRate };
    // Transferred, not copied: decode allocated it for this run only.
    worker.postMessage(request, mono.buffer instanceof ArrayBuffer ? [mono.buffer] : []);
  });
}
