// "Click to start" (state.autoplayBlocked): a full-window button over the player. Its click is the
// user gesture the autoplay policy waits for, so it simply toggles play.
import './styles/startGate.css';
import { el, icon, setVisible, unmounter, watch } from './dom.ts';
import type { Mount } from './types.ts';

export const mountStartGate: Mount = (root, store, actions) => {
  const title = el('span', { class: 'start-gate-title' });
  const gate = el(
    'button',
    {
      class: 'start-gate fade',
      attrs: { type: 'button' },
      on: { click: () => actions.togglePlay() },
    },
    [
      el('span', { class: 'start-gate-glyph' }, [icon('play')]),
      el('span', { class: 'start-gate-label', text: 'Click to start' }),
      title,
    ],
  );

  const show = (blocked: boolean): void => {
    setVisible(gate, blocked);
    // Focused, Enter or Space starts too (a key press is a user gesture as well).
    if (blocked) gate.focus({ preventScroll: true });
  };

  root.append(gate);
  return unmounter(
    [
      watch(
        store,
        (state) => state.track?.title ?? '',
        (text) => {
          title.textContent = text;
        },
      ),
      watch(store, (state) => state.autoplayBlocked, show),
    ],
    gate,
  );
};
