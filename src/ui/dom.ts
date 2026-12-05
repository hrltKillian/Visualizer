// Tiny DOM helpers shared by the views (elements, visibility, icons, unmounting) and the pure
// time formatter. components.css styles what these helpers build.
import './styles/components.css';
import type { AppState } from '../app/types.ts';
import type { Store, Unsubscribe } from '../core/types.ts';

export type AttrValue = string | number | boolean | null | undefined;

type Listeners = { [K in keyof HTMLElementEventMap]?: (event: HTMLElementEventMap[K]) => void };

export interface ElementProps {
  /** Space-separated class names. */
  class?: string;
  text?: string;
  attrs?: Readonly<Record<string, AttrValue>>;
  on?: Listeners;
}

/** The attribute text for `value`: `true` is an empty (present) attribute; false/null/undefined, none. */
export function attributeValue(value: AttrValue): string | null {
  if (value === false || value === null || value === undefined) return null;
  return value === true ? '' : String(value);
}

export function setAttr(element: Element, name: string, value: AttrValue): void {
  const text = attributeValue(value);
  if (text === null) element.removeAttribute(name);
  else element.setAttribute(name, text);
}

/** Creates an element with its classes, text, attributes, listeners and children in one call. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: ElementProps = {},
  children: readonly (Node | string)[] = [],
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  if (props.class) element.className = props.class;
  if (props.text !== undefined) element.textContent = props.text;
  for (const [name, value] of Object.entries(props.attrs ?? {})) setAttr(element, name, value);
  for (const [type, listener] of Object.entries(props.on ?? {})) {
    element.addEventListener(type, listener as EventListener);
  }
  element.append(...children);
  return element;
}

/**
 * Fades a `.fade` element in or out. A hidden element turns inert at once, so it takes no focus
 * or click while it fades.
 */
export function setVisible(element: HTMLElement, visible: boolean): void {
  element.classList.toggle('is-visible', visible);
  element.inert = !visible;
}

/** Runs `render` with the selected slice now, then on every change of it. */
export function watch<T, K>(
  store: Store<T>,
  selector: (state: T) => K,
  render: (value: K) => void,
): Unsubscribe {
  render(selector(store.get()));
  return store.select(selector, (value) => render(value));
}

/** Keeps `element` visible exactly while `predicate(state)` holds. */
export function showWhen<T>(
  store: Store<T>,
  element: HTMLElement,
  predicate: (state: T) => boolean,
): Unsubscribe {
  return watch(store, predicate, (visible) => setVisible(element, visible));
}

/** The player chrome (track info, transport) shows while a track is ready, unless hidden (H). */
export function showsPlayerChrome(state: Pick<AppState, 'status' | 'ui'>): boolean {
  return state.status === 'ready' && !state.ui.hidden;
}

/** A view's unmount function: runs its cleanups (subscriptions, listeners), then removes its nodes. */
export function unmounter(cleanups: readonly (() => void)[], ...nodes: Element[]): () => void {
  return () => {
    for (const cleanup of cleanups) cleanup();
    for (const node of nodes) node.remove();
  };
}

// 24 × 24 glyphs drawn for this app: 1.75 px round strokes, except the filled transport glyphs.
const ICON_PATHS = {
  play: 'M8 5.14v13.72a1 1 0 0 0 1.52.85l10.86-6.86a1 1 0 0 0 0-1.7L9.52 4.29A1 1 0 0 0 8 5.14z',
  pause: 'M7 5h3v14H7zM14 5h3v14h-3z',
  volume:
    'M11 5 6.5 9H4a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h2.5l4.5 4zM15.5 9a4.5 4.5 0 0 1 0 6M18.5 6a8.5 8.5 0 0 1 0 12',
  muted: 'M11 5 6.5 9H4a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h2.5l4.5 4zM16 9.5l5 5M21 9.5l-5 5',
  sliders:
    'M4 7h9M17 7h3M4 17h3M11 17h9M13 7a2 2 0 1 0 4 0a2 2 0 1 0-4 0M7 17a2 2 0 1 0 4 0a2 2 0 1 0-4 0',
  fullscreen:
    'M4 9V5a1 1 0 0 1 1-1h4M15 4h4a1 1 0 0 1 1 1v4M20 15v4a1 1 0 0 1-1 1h-4M9 20H5a1 1 0 0 1-1-1v-4',
  help: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M9.6 9.3a2.5 2.5 0 0 1 4.9.7c0 1.7-2.5 2.3-2.5 3.8M12 17h.01',
  alert: 'M3 12a9 9 0 1 0 18 0a9 9 0 1 0-18 0M12 7.5V13M12 16.5h.01',
  close: 'M6 6l12 12M18 6 6 18',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  music: 'M9 18V6l11-2v12M9 18a3 3 0 1 1-6 0a3 3 0 1 1 6 0M20 16a3 3 0 1 1-6 0a3 3 0 1 1 6 0',
  upload: 'M12 15V4M7.5 8.5 12 4l4.5 4.5M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3',
} as const;

export type IconName = keyof typeof ICON_PATHS;

const FILLED_ICONS: ReadonlySet<IconName> = new Set(['play', 'pause']);
const SVG_NS = 'http://www.w3.org/2000/svg';

/** An <svg> holding one <path>: icons, and the seek bar's curve layers. */
export function svgPath(
  viewBox: string,
  d: string,
  attrs: Readonly<Record<string, AttrValue>>,
): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  for (const [name, value] of Object.entries(attrs)) setAttr(svg, name, value);
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', d);
  svg.append(path);
  return svg;
}

/** A decorative glyph: its button carries the accessible name. */
export function icon(name: IconName): SVGSVGElement {
  return svgPath('0 0 24 24', ICON_PATHS[name], {
    class: FILLED_ICONS.has(name) ? 'icon icon-filled' : 'icon',
    'aria-hidden': 'true',
  });
}

/** A round icon-only button; `label` is its accessible name and tooltip. */
export function iconButton(
  name: IconName,
  label: string,
  onClick: () => void,
  className = '',
): HTMLButtonElement {
  return el(
    'button',
    {
      class: `icon-btn ${className}`.trim(),
      attrs: { type: 'button', 'aria-label': label, title: label },
      on: { click: () => onClick() },
    },
    [icon(name)],
  );
}

/** Swaps an icon button's glyph and name (play/pause, mute/unmute). */
export function setIconButton(button: HTMLButtonElement, name: IconName, label: string): void {
  button.replaceChildren(icon(name));
  button.setAttribute('aria-label', label);
  button.title = label;
}

/** m:ss, or h:mm:ss from one hour. Negative and non-finite times read 0:00. */
export function formatTime(seconds: number): string {
  const total = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = String(total % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${String(minutes).padStart(2, '0')}:${secs}` : `${minutes}:${secs}`;
}
