// Module Worker entry: runs the whole-track analysis off the main thread and posts AnalyzeMessages.
// Every typed array goes back by transfer (no copy of the ~6 MB timeline or the mono).
import { appError } from '../../shared/errors.ts';
import { analyzeTrack } from './analyzeTrack.ts';
import type { AnalyzeMessage, FeatureTimeline } from './types.ts';

/** What runAnalysis posts: the mono at ANALYSIS_RATE, transferred in. */
export interface AnalyzeRequest {
  mono: Float32Array;
  sampleRate: number;
}

/** Distinct transferable buffers: a buffer listed twice (shared views) would throw DataCloneError. */
function transferables(arrays: readonly ArrayBufferView[]): ArrayBuffer[] {
  const buffers = new Set<ArrayBuffer>();
  for (const array of arrays) {
    if (array.buffer instanceof ArrayBuffer) buffers.add(array.buffer);
  }
  return [...buffers];
}

function timelineArrays(timeline: FeatureTimeline): ArrayBufferView[] {
  return [
    timeline.spectrum,
    timeline.bandEdgesHz,
    timeline.beats.times,
    ...Object.values(timeline.curves),
    ...Object.values(timeline.onsets).flatMap((list) => [list.times, list.strengths]),
  ];
}

function post(message: AnalyzeMessage, transfer: ArrayBuffer[] = []): void {
  self.postMessage(message, { transfer });
}

self.addEventListener('message', (event: MessageEvent<AnalyzeRequest>) => {
  const { mono, sampleRate } = event.data;
  let lastPercent = -1;
  try {
    const timeline = analyzeTrack(mono, sampleRate, (ratio: number) => {
      // At most one message per percent: the UI cannot show finer steps.
      const percent = Math.floor(ratio * 100);
      if (percent <= lastPercent) return;
      lastPercent = percent;
      post({ type: 'progress', ratio });
    });
    post({ type: 'done', timeline, mono }, transferables([...timelineArrays(timeline), mono]));
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    post({ type: 'error', error: appError('ANALYSIS_FAILED', message) });
  }
});
