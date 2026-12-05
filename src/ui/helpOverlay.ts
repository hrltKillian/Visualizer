// Help overlay (state.ui.help): a modal sheet listing the shortcut table by group, keys as <kbd>.
// The table is passed in, so the help and the keyboard handler can never disagree.
import './styles/helpOverlay.css';
import { el, iconButton, setVisible, unmounter, watch } from './dom.ts';
import { type Mount, SHORTCUT_GROUPS, type Shortcut, type ShortcutGroup } from './types.ts';

export interface ShortcutSection {
  group: ShortcutGroup;
  rows: Shortcut[];
}

/** Rows by group, in SHORTCUT_GROUPS order; groups without rows are left out. */
export function groupShortcuts(shortcuts: readonly Shortcut[]): ShortcutSection[] {
  return SHORTCUT_GROUPS.map((group) => ({
    group,
    rows: shortcuts.filter((shortcut) => shortcut.group === group),
  })).filter((section) => section.rows.length > 0);
}

/** 'Shift+P' → ['Shift', 'P']. A '+' with nothing on one side is a key itself ('+', 'Ctrl++'). */
export function keyParts(keys: string): string[] {
  return keys.split(/(?<=.)\+(?=.)/);
}

const TITLE_ID = 'help-title';

export function createHelpOverlay(shortcuts: readonly Shortcut[]): Mount {
  return (root, store, actions) => {
    const close = iconButton('close', 'Close', () => actions.toggleHelp());
    const sheet = el(
      'section',
      {
        class: 'help-sheet glass',
        // Focusable (not tabbable): a click inside keeps the focus in the dialog.
        attrs: {
          role: 'dialog',
          'aria-modal': 'true',
          'aria-labelledby': TITLE_ID,
          tabindex: -1,
        },
      },
      [
        el('header', { class: 'help-head' }, [
          el('h2', { class: 'help-title', text: 'Keyboard shortcuts', attrs: { id: TITLE_ID } }),
          close,
        ]),
        el(
          'div',
          { class: 'help-groups' },
          groupShortcuts(shortcuts).map(({ group, rows }) =>
            el('section', { class: 'help-group' }, [
              el('h3', { text: group }),
              el(
                'dl',
                {},
                rows.map((row) =>
                  el('div', { class: 'help-row' }, [
                    el('dt', { text: row.label }),
                    el(
                      'dd',
                      {},
                      keyParts(row.keys).map((key) => el('kbd', { text: key })),
                    ),
                  ]),
                ),
              ),
            ]),
          ),
        ),
      ],
    );
    const backdrop = el('div', { class: 'help fade' }, [sheet]);
    // A click outside the sheet closes it, like Escape (handled by the global shortcuts).
    backdrop.addEventListener('click', (event) => {
      if (event.target === backdrop) actions.toggleHelp();
    });
    // The close button is the only stop inside: Tab stays on it while the dialog is up.
    sheet.addEventListener('keydown', (event) => {
      if (event.key === 'Tab') {
        event.preventDefault();
        close.focus();
      }
    });

    let returnFocus: HTMLElement | null = null;
    const show = (open: boolean): void => {
      setVisible(backdrop, open);
      if (open) {
        returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        close.focus({ preventScroll: true });
      } else if (backdrop.contains(document.activeElement)) {
        // Not back into a text field (the landing's link field): it would swallow the shortcuts
        // the help just listed.
        if (returnFocus?.matches('input, textarea')) (document.activeElement as HTMLElement).blur();
        else returnFocus?.focus({ preventScroll: true });
      }
    };

    root.append(backdrop);
    return unmounter([watch(store, (state) => state.ui.help, show)], backdrop);
  };
}
