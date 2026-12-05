// Hosts the Tweakpane panel in its dock: it exists while the Settings panel is open or debug is on,
// and is rebuilt whenever either flag flips (no pane, no polling monitors, while both are off).
import '../styles/panel.css';
import type { AppState } from '../../app/types.ts';
import { el, watch } from '../dom.ts';
import { type DebugSectionDeps, mountDebugSection } from './debugSection.ts';
import { mountSettingsSection } from './settingsSection.ts';
import { createPanel } from './tweakpane.ts';

export type PanelLayout = 'closed' | 'settings' | 'debug' | 'settings+debug';

/** What the pane shows. With debug alone Settings is collapsed: opening the panel expands it. */
export function panelLayout(state: Pick<AppState, 'ui' | 'settings'>): PanelLayout {
  const { panel } = state.ui;
  if (state.settings.debug) return panel ? 'settings+debug' : 'debug';
  return panel ? 'settings' : 'closed';
}

export function mountPanelHost(ui: HTMLElement, deps: DebugSectionDeps): () => void {
  const dock = el('div', { class: 'panel-dock' });
  ui.append(dock);
  let unmount: (() => void) | null = null;

  const build = (layout: PanelLayout): void => {
    unmount?.();
    unmount = null;
    if (layout === 'closed') return;
    // createPanel marks the pane NO_SHORTCUTS_ATTRIBUTE: its sliders and lists keep their keys.
    const panel = createPanel(dock);
    const sections = [mountSettingsSection(panel, deps, { expanded: layout !== 'debug' })];
    if (layout !== 'settings') sections.push(mountDebugSection(panel, deps));
    unmount = () => {
      for (const unmountSection of sections) unmountSection();
      panel.dispose();
    };
  };

  const unsubscribe = watch(deps.store, panelLayout, build);
  return () => {
    unsubscribe();
    unmount?.();
    dock.remove();
  };
}
