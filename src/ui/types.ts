// UI contracts: how views mount, the panel adapter, and the single shortcut table.
import type { Actions, AppState } from '../app/types.ts';
import type { Store } from '../core/types.ts';
import type { Modulation, ParamDef, ParamValue } from '../params/types.ts';

/** Every ui/*.ts view: render once, subscribe to its own slices, return an unmount function. */
export type Mount = (root: HTMLElement, store: Store<AppState>, actions: Actions) => () => void;

/** The only surface of ui/panel/tweakpane.ts (the only file importing tweakpane). */
export interface PanelApi {
  folder(title: string, options?: { expanded?: boolean }): PanelApi;
  param(
    def: ParamDef,
    get: () => ParamValue,
    set: (value: ParamValue, last: boolean) => void,
  ): void;
  modulation(get: () => Modulation, set: (modulation: Modulation) => void): void;
  color(label: string, get: () => string, set: (hex: string) => void): void;
  button(label: string, onClick: () => void): void;
  buttons(labels: readonly string[], onClick: (index: number) => void): void;
  monitor(
    label: string,
    get: () => number,
    options?: { graph?: boolean; min?: number; max?: number },
  ): void;
  refresh(): void;
  clear(): void;
  dispose(): void;
}

export const SHORTCUT_GROUPS = ['Playback', 'View', 'Visuals', 'App'] as const;
export type ShortcutGroup = (typeof SHORTCUT_GROUPS)[number];

export interface ShortcutMatch {
  /** Letters/symbols, compared with event.key case-insensitively (AZERTY-safe). */
  key?: string;
  /** Digits and layout-independent keys, compared with event.code (e.g. 'Digit1'). */
  code?: string;
  shift?: boolean;
  alt?: boolean;
  /** Also fire on auto-repeat while the key is held (seek, volume, AV offset). Default false. */
  repeat?: boolean;
}

export interface Shortcut {
  id: string;
  group: ShortcutGroup;
  label: string;
  /** Shown in the help overlay, e.g. 'Shift+←'. */
  keys: string;
  match: ShortcutMatch;
  run(actions: Actions): void;
}
