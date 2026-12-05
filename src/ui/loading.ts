// Loading card (status 'loading'): the steps of the running load (pending, active with its
// progress, done) with their elapsed times, the track's thumbnail and title once known, Cancel,
// and an aria-live announcement per step.
import './styles/loading.css';
import type { LoadState } from '../app/types.ts';
import { LOAD_STEPS, type LoadStep } from '../audio/types.ts';
import { clamp01 } from '../core/math.ts';
import { el, icon, setVisible, unmounter, watch } from './dom.ts';
import type { Mount } from './types.ts';

export const STEP_LABELS: Readonly<Record<LoadStep, string>> = {
  fetching: 'Fetching info',
  downloading: 'Downloading',
  decoding: 'Decoding',
  analyzing: 'Analyzing',
};

/** A local file has no network steps. */
const FILE_STEPS: readonly LoadStep[] = ['decoding', 'analyzing'];

/** Running times refresh this often (ms) while the card is up. */
const TICK_MS = 100;

/** The steps the card lists for a source kind. */
export function stepsFor(kind: LoadState['kind']): readonly LoadStep[] {
  return kind === 'youtube' ? LOAD_STEPS : FILE_STEPS;
}

export type StepState = 'pending' | 'active' | 'done';

/** Steps before the running one are done; all are pending until the first step reports. */
export function stepState(
  steps: readonly LoadStep[],
  current: LoadStep | null,
  step: LoadStep,
): StepState {
  const at = current === null ? -1 : steps.indexOf(current);
  if (at === -1) return 'pending';
  const index = steps.indexOf(step);
  if (index < at) return 'done';
  return index === at ? 'active' : 'pending';
}

/** '42%' on the active step once it reports progress, '' otherwise. */
export function progressLabel(state: StepState, progress: number): string {
  return state === 'active' && progress > 0 ? `${Math.round(clamp01(progress) * 100)}%` : '';
}

/** A step's elapsed time, e.g. '0.8 s'. */
export function formatStepTime(ms: number): string {
  return `${(Math.max(0, ms) / 1000).toFixed(1)} s`;
}

/** Wall-clock span of each step, fed with explicit timestamps (the view passes performance.now()). */
export interface StepTimer {
  /**
   * Makes `step` of load `load` (LoadState.id) the running one at `now` (ms) and stops the
   * previous one there. A new load id starts over, even when the step is the same.
   */
  enter(load: number, step: LoadStep | null, now: number): void;
  /** Milliseconds `step` ran (so far, if it still runs); null if it never ran. */
  elapsed(step: LoadStep, now: number): number | null;
}

export function createStepTimer(): StepTimer {
  const spans = new Map<LoadStep, { start: number; end: number | null }>();
  let currentLoad: number | null = null;
  let current: LoadStep | null = null;
  return {
    enter(load, step, now) {
      if (load !== currentLoad) {
        currentLoad = load;
        spans.clear();
        current = null;
      }
      if (step === current) return;
      const running = current === null ? undefined : spans.get(current);
      if (running) running.end = now;
      current = step;
      if (step !== null) spans.set(step, { start: now, end: null });
    },
    elapsed(step, now) {
      const span = spans.get(step);
      return span ? (span.end ?? now) - span.start : null;
    },
  };
}

interface StepRow {
  step: LoadStep;
  row: HTMLLIElement;
  progress: HTMLElement;
  time: HTMLElement;
}

function stepRow(step: LoadStep): StepRow {
  const progress = el('span', { class: 'step-progress' });
  const time = el('span', { class: 'step-time' });
  const row = el('li', { class: 'loading-step' }, [
    el('span', { class: 'step-mark' }, [icon('check')]),
    el('span', { text: STEP_LABELS[step] }),
    progress,
    time,
  ]);
  return { step, row, progress, time };
}

export const mountLoading: Mount = (root, store, actions) => {
  const title = el('p', { class: 'loading-title' });
  const thumb = el('div', { class: 'loading-thumb', attrs: { hidden: true } });
  const list = el('ol', { class: 'loading-steps' });
  const card = el(
    'section',
    { class: 'loading card glass fade', attrs: { 'aria-label': 'Loading' } },
    [
      el('header', { class: 'loading-head' }, [
        thumb,
        el('div', { class: 'loading-head-text' }, [
          el('p', { class: 'loading-eyebrow', text: 'Loading' }),
          title,
        ]),
      ]),
      list,
      el(
        'button',
        {
          class: 'btn loading-cancel',
          attrs: { type: 'button', 'aria-keyshortcuts': 'Escape' },
          on: { click: () => actions.cancelLoad() },
        },
        ['Cancel'],
      ),
    ],
  );
  // Outside the card, which is inert while hidden: a live region must exist before it speaks.
  const live = el('p', { class: 'visually-hidden', attrs: { role: 'status' } });

  // A YouTube track's thumbnail, once its info is known. Swapped only when the URL changes: the
  // card re-renders every TICK_MS.
  let shownThumb: string | null = null;
  const renderThumb = (url: string | null): void => {
    if (url === shownThumb) return;
    shownThumb = url;
    thumb.hidden = url === null;
    if (url === null) {
      thumb.replaceChildren();
      return;
    }
    const img = el('img', { attrs: { src: url, alt: '', decoding: 'async' } });
    img.addEventListener('load', () => img.classList.add('is-loaded'), { once: true });
    img.addEventListener('error', () => thumb.replaceChildren(icon('music')), { once: true });
    thumb.replaceChildren(img);
  };

  const timer = createStepTimer();
  let shownSteps: readonly LoadStep[] = [];
  let rows: StepRow[] = [];

  const render = (): void => {
    const { status, load, track } = store.get();
    // Once the load ends, the card keeps its last content while it fades out.
    if (status !== 'loading') return;
    const now = performance.now();
    timer.enter(load.id, load.step, now);
    const steps = stepsFor(load.kind);
    if (steps !== shownSteps) {
      shownSteps = steps;
      rows = steps.map(stepRow);
      list.replaceChildren(...rows.map(({ row }) => row));
    }
    title.textContent = track?.title ?? '';
    renderThumb(track?.thumbnailUrl ?? null);
    for (const { step, row, progress, time } of rows) {
      const state = stepState(steps, load.step, step);
      row.dataset.state = state;
      row.style.setProperty(
        '--progress',
        state === 'active' ? String(clamp01(load.progress)) : '0',
      );
      progress.textContent = progressLabel(state, load.progress);
      const ms = timer.elapsed(step, now);
      time.textContent = ms === null ? '' : formatStepTime(ms);
    }
  };

  let interval = 0;
  const onLoading = (loading: boolean): void => {
    setVisible(card, loading);
    window.clearInterval(interval);
    if (!loading) return;
    render();
    interval = window.setInterval(render, TICK_MS);
  };
  const announce = (step: LoadStep | null): void => {
    if (step !== null) live.textContent = `${STEP_LABELS[step]}…`;
  };

  root.append(card, live);
  return unmounter(
    [
      watch(store, (state) => state.status === 'loading', onLoading),
      store.select((state) => state.load, render),
      store.select((state) => state.track, render),
      store.select((state) => state.load.step, announce),
      () => window.clearInterval(interval),
    ],
    card,
    live,
  );
};
