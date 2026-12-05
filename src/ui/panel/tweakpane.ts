// The ONLY tweakpane importer: PanelApi over Tweakpane 4 + plugin-essentials. A thin adapter:
// bindings read live through getters, edits leave through the callbacks, no state is copied.
import '../styles/tweakpane-theme.css';
import type { BindingApi } from '@tweakpane/core';
import type { ButtonGridApi } from '@tweakpane/plugin-essentials';
import * as EssentialsPlugin from '@tweakpane/plugin-essentials';
import type { BindingParams, FolderApi } from 'tweakpane';
import { Pane } from 'tweakpane';
import { FEATURE_IDS, FEATURE_SOURCES, SOURCE_GROUPS } from '../../features/sources.ts';
import type { ParamDef } from '../../params/types.ts';
import { NO_SHORTCUTS_ATTRIBUTE } from '../shortcuts.ts';
import type { PanelApi } from '../types.ts';

/** Graph monitors sample at 30 Hz and keep 4 s: a one-frame hitch still shows. */
const GRAPH_INTERVAL_MS = 1000 / 30;
const GRAPH_BUFFER_SIZE = 120;

/** 'None', then every source grouped Energy / Rhythm / Timbre by a prefixed label. */
const SOURCE_OPTIONS = [
  { text: 'None', value: 'none' },
  ...SOURCE_GROUPS.flatMap((group) =>
    FEATURE_IDS.filter((id) => FEATURE_SOURCES[id].group === group).map((id) => ({
      text: `${group} · ${FEATURE_SOURCES[id].label}`,
      value: id,
    })),
  ),
];

/** Shared by a pane and its folders: refresh() pulls values, which is not a user edit. */
interface SyncState {
  pulling: boolean;
}

/** A binding target that reads through `get`, so refresh() and monitors show live values. */
function live<T>(get: () => T): { value: T } {
  return {
    get value() {
      return get();
    },
    // Edits leave through the change event instead, which also tells whether a drag ended.
    set value(_: T) {},
  };
}

function bindingParams(def: ParamDef): BindingParams {
  switch (def.kind) {
    case 'number':
      return { label: def.label, min: def.min, max: def.max, step: def.step };
    case 'rate':
      return { label: def.label, min: def.min, max: def.max };
    case 'select':
      return {
        label: def.label,
        options: def.options.map(({ label, value }) => ({ text: label, value })),
      };
    case 'toggle':
      return { label: def.label };
  }
}

export function createPanel(container: HTMLElement, options: { title?: string } = {}): PanelApi {
  const pane = new Pane({ container, title: options.title });
  pane.registerPlugin(EssentialsPlugin);
  const { element } = pane;
  // Sliders and lists take keys of their own: P or F there must not switch presets.
  element.setAttribute(NO_SHORTCUTS_ATTRIBUTE, '');
  return wrap(pane, { pulling: false }, () => {
    pane.dispose();
    element.remove();
  });
}

function wrap(folder: FolderApi, sync: SyncState, dispose: () => void): PanelApi {
  function listen<T>(
    binding: BindingApi<unknown, T>,
    set: (value: T, last: boolean) => void,
  ): void {
    binding.on('change', (event) => {
      if (!sync.pulling) set(event.value, event.last);
    });
  }

  return {
    folder(title, { expanded = true } = {}) {
      const child = folder.addFolder({ title, expanded });
      return wrap(child, sync, () => child.dispose());
    },

    param(def, get, set) {
      const binding = folder.addBinding(live(get), 'value', bindingParams(def));
      if (def.hint) binding.element.title = def.hint;
      listen(binding, set);
    },

    modulation(get, set) {
      const source = folder.addBinding(
        live(() => get().source),
        'value',
        {
          label: 'Mod',
          options: SOURCE_OPTIONS,
        },
      );
      listen(source, (value) => set({ source: value, amount: get().amount }));
      const amount = folder.addBinding(
        live(() => get().amount),
        'value',
        {
          label: 'Amount',
          min: -1,
          max: 1,
          step: 0.01,
        },
      );
      listen(amount, (value) => set({ source: get().source, amount: value }));
    },

    color(label, get, set) {
      listen(folder.addBinding(live(get), 'value', { label, view: 'color' }), set);
    },

    button(label, onClick) {
      folder.addButton({ title: label }).on('click', () => onClick());
    },

    buttons(labels, onClick) {
      const grid = folder.addBlade({
        view: 'buttongrid',
        size: [labels.length, 1],
        cells: (x: number) => ({ title: labels[x] ?? '' }),
      }) as ButtonGridApi;
      grid.on('click', (event) => onClick(event.index[0]));
    },

    monitor(label, get, { graph = false, min, max } = {}) {
      const params: BindingParams = graph
        ? {
            label,
            readonly: true,
            view: 'graph',
            min,
            max,
            interval: GRAPH_INTERVAL_MS,
            bufferSize: GRAPH_BUFFER_SIZE,
          }
        : { label, readonly: true };
      folder.addBinding(live(get), 'value', params);
    },

    refresh() {
      sync.pulling = true;
      try {
        folder.refresh();
      } finally {
        sync.pulling = false;
      }
    },

    clear() {
      // Disposing a blade removes it from its folder: iterate over a copy.
      for (const child of [...folder.children]) child.dispose();
    },

    dispose,
  };
}
