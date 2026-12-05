import { describe, expect, it } from 'vitest';
import { LOAD_STEPS } from '../audio/types.ts';
import {
  createStepTimer,
  formatStepTime,
  progressLabel,
  STEP_LABELS,
  stepState,
  stepsFor,
} from './loading.ts';

describe('stepsFor', () => {
  it('lists the network steps for YouTube only', () => {
    expect(stepsFor('youtube')).toEqual(LOAD_STEPS);
    expect(stepsFor('file')).toEqual(['decoding', 'analyzing']);
    expect(stepsFor(null)).toEqual(['decoding', 'analyzing']);
  });

  it('labels every step', () => {
    expect(LOAD_STEPS.map((step) => STEP_LABELS[step])).toEqual([
      'Fetching info',
      'Downloading',
      'Decoding',
      'Analyzing',
    ]);
  });
});

describe('stepState', () => {
  const steps = stepsFor('youtube');

  it('marks the steps before the running one done, and the later ones pending', () => {
    expect(steps.map((step) => stepState(steps, 'decoding', step))).toEqual([
      'done',
      'done',
      'active',
      'pending',
    ]);
  });

  it('keeps every step pending before the first report, or for a step of another kind', () => {
    expect(steps.map((step) => stepState(steps, null, step))).toEqual(steps.map(() => 'pending'));
    const file = stepsFor('file');
    expect(file.map((step) => stepState(file, 'downloading', step))).toEqual([
      'pending',
      'pending',
    ]);
  });
});

describe('progressLabel', () => {
  it('shows a rounded percentage on the active step once it reports progress', () => {
    expect(progressLabel('active', 0.424)).toBe('42%');
    expect(progressLabel('active', 1.2)).toBe('100%');
    expect(progressLabel('active', 0)).toBe('');
    expect(progressLabel('done', 0.5)).toBe('');
    expect(progressLabel('pending', 0.5)).toBe('');
  });
});

describe('formatStepTime', () => {
  it('reads seconds with one decimal', () => {
    expect(formatStepTime(0)).toBe('0.0 s');
    expect(formatStepTime(840)).toBe('0.8 s');
    expect(formatStepTime(12_350)).toBe('12.3 s');
    expect(formatStepTime(-5)).toBe('0.0 s');
  });
});

describe('createStepTimer', () => {
  it('times the running step live and freezes a step once the next one starts', () => {
    const timer = createStepTimer();
    timer.enter(1, 'decoding', 1000);
    expect(timer.elapsed('decoding', 1300)).toBe(300);
    timer.enter(1, 'analyzing', 1500);
    expect(timer.elapsed('decoding', 9000)).toBe(500);
    expect(timer.elapsed('analyzing', 2100)).toBe(600);
    expect(timer.elapsed('fetching', 2100)).toBeNull();
  });

  it('ignores a repeated step (progress reports) and stops on null', () => {
    const timer = createStepTimer();
    timer.enter(1, 'analyzing', 0);
    timer.enter(1, 'analyzing', 400);
    expect(timer.elapsed('analyzing', 500)).toBe(500);
    timer.enter(1, null, 700);
    expect(timer.elapsed('analyzing', 2000)).toBe(700);
  });

  it('starts over for a newer load, even on the same step', () => {
    const timer = createStepTimer();
    timer.enter(1, 'decoding', 0);
    timer.enter(1, 'analyzing', 3000);
    // File B dropped while file A decodes: still 'loading', still 'decoding', a new id.
    timer.enter(2, 'decoding', 3500);
    expect(timer.elapsed('decoding', 3600)).toBe(100);
    expect(timer.elapsed('analyzing', 3600)).toBeNull();
  });
});
