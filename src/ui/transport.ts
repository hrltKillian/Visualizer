// Transport bar (bottom; status 'ready' unless the UI is hidden): play/pause, elapsed and total
// time, the seek bar drawn from the track's energy overview, volume, and the view buttons.
import './styles/transport.css';
import { SETTINGS_SCHEMA } from '../app/settings.ts';
import type { AppState } from '../app/types.ts';
import { clamp01 } from '../core/math.ts';
import {
  el,
  formatTime,
  iconButton,
  setIconButton,
  showsPlayerChrome,
  showWhen,
  svgPath,
  unmounter,
  watch,
} from './dom.ts';
import { SEEK_LONG_STEP_S, SEEK_STEP_S } from './shortcuts.ts';
import type { Mount } from './types.ts';

/** The curve's user space, stretched over the bar (preserveAspectRatio="none"). */
export const CURVE_WIDTH = 1000;
export const CURVE_HEIGHT = 100;
/** Silence still draws a thin band, so the whole bar reads as the track. */
const CURVE_FLOOR = 0.06;

/** Where `x` (px from the bar's left edge) falls along a bar `width` px wide, 0..1. */
export function fractionAt(x: number, width: number): number {
  return width > 0 ? clamp01(x / width) : 0;
}

/** The bar fraction 0..1 of `time`; 0 while the duration is unknown. */
export function fractionOf(time: number, duration: number): number {
  return duration > 0 ? clamp01(time / duration) : 0;
}

/** A seek-bar key: jump to a time, or step from the playing position (seekBy). */
export type SeekMove = { readonly to: number } | { readonly by: number };

const ARROW_DIRECTION: Readonly<Record<string, number>> = {
  ArrowLeft: -1,
  ArrowDown: -1,
  ArrowRight: 1,
  ArrowUp: 1,
};

/**
 * The ARIA slider keys: arrows ±5 s (Shift ±30 s, like the global seek rows), PageUp/PageDown
 * ±30 s, Home/End the ends. Space and other keys stay global shortcuts, and so do Alt+arrows (AV
 * offset) and Ctrl/Meta chords (the browser's).
 */
export function seekKeyMove(
  event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'altKey' | 'ctrlKey' | 'metaKey'>,
  duration: number,
): SeekMove | null {
  if (event.altKey || event.ctrlKey || event.metaKey) return null;
  switch (event.key) {
    case 'Home':
      return { to: 0 };
    case 'End':
      return { to: duration };
    case 'PageUp':
      return { by: SEEK_LONG_STEP_S };
    case 'PageDown':
      return { by: -SEEK_LONG_STEP_S };
  }
  const direction = ARROW_DIRECTION[event.key];
  if (direction === undefined) return null;
  return { by: direction * (event.shiftKey ? SEEK_LONG_STEP_S : SEEK_STEP_S) };
}

const round1 = (value: number): number => Math.round(value * 10) / 10;

/**
 * The energy curve as an SVG area mirrored around the middle line: the top edge left to right,
 * then the bottom edge back. Values are clamped to 0..1; under two points there is no curve.
 */
export function curvePath(overview: ArrayLike<number>): string {
  const count = overview.length;
  if (count < 2) return '';
  const mid = CURVE_HEIGHT / 2;
  const top: string[] = [];
  const bottom: string[] = [];
  for (let i = 0; i < count; i++) {
    const x = round1((i / (count - 1)) * CURVE_WIDTH);
    // `|| 0` also turns a NaN, which would void the whole path, into silence.
    const half = mid * (CURVE_FLOOR + (1 - CURVE_FLOOR) * clamp01(overview[i] || 0));
    top.push(`${x} ${round1(mid - half)}`);
    bottom.push(`${x} ${round1(mid + half)}`);
  }
  return `M${top.join('L')}L${bottom.reverse().join('L')}Z`;
}

/** One curve layer; CSS gives each its colour and clips it (played, hover preview). */
function curveLayer(className: string): SVGSVGElement {
  return svgPath(`0 0 ${CURVE_WIDTH} ${CURVE_HEIGHT}`, '', {
    class: `seek-curve ${className}`,
    preserveAspectRatio: 'none',
    'aria-hidden': 'true',
  });
}

const percent = (fraction: number): string => `${fraction * 100}%`;

export const mountTransport: Mount = (root, store, actions) => {
  const play = iconButton('play', 'Play', () => actions.togglePlay(), 'transport-play');
  const elapsed = el('span', { class: 'time', text: formatTime(0) });
  const total = el('span', { class: 'time', text: formatTime(0) });
  const layers = ['seek-base', 'seek-hover', 'seek-played'].map(curveLayer);
  const tip = el('span', { class: 'seek-tip', attrs: { 'aria-hidden': 'true' } });
  const seek = el(
    'div',
    {
      class: 'seek',
      attrs: { role: 'slider', tabindex: 0, 'aria-label': 'Seek', 'aria-valuemin': 0 },
    },
    [...layers, el('span', { class: 'seek-head' }), tip],
  );
  const mute = iconButton('volume', 'Mute', () => actions.toggleMute());
  // Native controls follow the schema: its range, never a copy of it.
  const { min, max, step } = SETTINGS_SCHEMA.volume;
  const volume = el('input', {
    class: 'range',
    attrs: { type: 'range', min, max, step, 'aria-label': 'Volume' },
    on: { input: () => actions.setVolume(volume.valueAsNumber) },
  });
  const volumeGroup = el('div', { class: 'transport-volume' }, [mute, volume]);
  const settings = iconButton('sliders', 'Settings', () => actions.togglePanel());
  const help = iconButton('help', 'Keyboard shortcuts', () => actions.toggleHelp());
  help.setAttribute('aria-haspopup', 'dialog');
  const bar = el(
    'section',
    { class: 'transport glass fade player-chrome', attrs: { 'aria-label': 'Player controls' } },
    [
      play,
      elapsed,
      seek,
      total,
      volumeGroup,
      el('span', { class: 'transport-sep', attrs: { 'aria-hidden': 'true' } }),
      settings,
      iconButton('fullscreen', 'Fullscreen', () => actions.toggleFullscreen()),
      help,
    ],
  );

  // The last track's length: a new load clears the track while the bar is still fading out.
  let duration = 0;
  let dragging = false;

  const showFraction = (fraction: number): void => {
    const time = fraction * duration;
    seek.style.setProperty('--played', percent(fraction));
    elapsed.textContent = formatTime(time);
    seek.setAttribute('aria-valuenow', String(Math.round(time)));
    seek.setAttribute('aria-valuetext', `${formatTime(time)} of ${formatTime(duration)}`);
  };
  // While dragging, the bar follows the pointer, not the (still unseeked) playback position.
  const renderPosition = (position: number): void => {
    if (!dragging) showFraction(fractionOf(position, duration));
  };
  const renderTrack = (track: AppState['track']): void => {
    if (!track) return;
    duration = track.duration;
    total.textContent = formatTime(duration);
    seek.setAttribute('aria-valuemax', String(Math.round(duration)));
    renderPosition(store.get().position);
  };
  const renderOverview = (analysis: AppState['analysis']): void => {
    if (!analysis) return;
    const d = curvePath(analysis.overview);
    for (const layer of layers) layer.firstElementChild?.setAttribute('d', d);
  };

  const fractionFrom = (event: PointerEvent): number => {
    const rect = seek.getBoundingClientRect();
    return fractionAt(event.clientX - rect.left, rect.width);
  };
  const hover = (fraction: number): void => {
    seek.classList.add('is-hovering');
    seek.style.setProperty('--hover', percent(fraction));
    tip.textContent = formatTime(fraction * duration);
  };
  const endDrag = (): void => {
    dragging = false;
    seek.classList.remove('is-dragging');
  };

  seek.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return;
    dragging = true;
    seek.classList.add('is-dragging');
    // Capture keeps the drag alive when the pointer leaves the bar.
    seek.setPointerCapture(event.pointerId);
    const fraction = fractionFrom(event);
    hover(fraction);
    showFraction(fraction);
  });
  seek.addEventListener('pointermove', (event) => {
    const fraction = fractionFrom(event);
    hover(fraction);
    if (dragging) showFraction(fraction);
  });
  // One seek when the drag ends: scrubbing does not restart the audio on every move.
  seek.addEventListener('pointerup', (event) => {
    if (!dragging) return;
    endDrag();
    actions.seek(fractionFrom(event) * duration);
  });
  seek.addEventListener('pointercancel', () => {
    endDrag();
    renderPosition(store.get().position);
  });
  seek.addEventListener('pointerleave', () => {
    if (!dragging) seek.classList.remove('is-hovering');
  });
  // Handled keys stop here: the window's shortcut table would otherwise run them a second time
  // (or, for ↑/↓, change the volume instead of the slider's value).
  seek.addEventListener('keydown', (event) => {
    const move = seekKeyMove(event, duration);
    if (move === null) return;
    event.preventDefault();
    event.stopPropagation();
    if ('to' in move) actions.seek(move.to);
    else actions.seekBy(move.by);
  });

  root.append(bar);
  return unmounter(
    [
      showWhen(store, bar, showsPlayerChrome),
      watch(store, (state) => state.track, renderTrack),
      watch(store, (state) => state.analysis, renderOverview),
      watch(store, (state) => state.position, renderPosition),
      watch(
        store,
        (state) => state.playing,
        (playing) => setIconButton(play, playing ? 'pause' : 'play', playing ? 'Pause' : 'Play'),
      ),
      watch(
        store,
        (state) => state.muted,
        (muted) => {
          setIconButton(mute, muted ? 'muted' : 'volume', muted ? 'Unmute' : 'Mute');
          volumeGroup.classList.toggle('is-muted', muted);
        },
      ),
      watch(
        store,
        (state) => state.settings.volume,
        (level) => {
          volume.value = String(level);
          volume.style.setProperty('--fill', percent((level - min) / (max - min)));
        },
      ),
      watch(
        store,
        (state) => state.ui.panel,
        (open) => settings.setAttribute('aria-pressed', String(open)),
      ),
    ],
    bar,
  );
};
