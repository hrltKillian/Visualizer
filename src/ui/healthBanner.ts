// Health banner (top centre, landing only): why YouTube links cannot load (server down, yt-dlp
// missing → its install command), with Retry once it is fixed; or a quieter note when yt-dlp has
// no Deno.
import './styles/healthBanner.css';
import { ERROR_TEXT } from '../../shared/errors.ts';
import { bannerState } from './backendHealth.ts';
import { copyButton } from './copyButton.ts';
import { el, icon, showWhen, unmounter, watch } from './dom.ts';
import { messageNodes } from './errorCard.ts';
import type { Mount } from './types.ts';

export const mountHealthBanner: Mount = (root, store, actions) => {
  // Outside the landing card: appearing late (after the first health answer) moves nothing.
  const banner = el('aside', {
    class: 'health-banner glass fade',
    attrs: { role: 'status', 'aria-label': 'Local server' },
  });

  const retry = el('button', {
    class: 'btn health-btn',
    text: 'Retry',
    attrs: { type: 'button' },
    on: { click: () => actions.refreshBackend() },
  });

  const render = (): void => {
    const state = bannerState(store.get().backend);
    // Cleared as the banner leaves: it keeps its content while it fades out.
    if (!state) return;
    const { title, message, action } = ERROR_TEXT[state.code];
    banner.classList.toggle('is-quiet', state.quiet);
    banner.replaceChildren(
      el('span', { class: 'health-mark' }, [icon(state.quiet ? 'help' : 'alert')]),
      el('div', { class: 'health-text' }, [
        el('p', { class: 'health-title', text: title }),
        el('p', { class: 'health-message' }, messageNodes(message)),
      ]),
      ...(action?.kind === 'copy'
        ? [
            el('div', { class: 'health-command' }, [
              el('code', { text: action.text }),
              copyButton(action.text, 'Copy', 'btn health-btn'),
            ]),
          ]
        : []),
      // Every blocker can be re-checked: a server started, yt-dlp installed ("then retry").
      ...(state.quiet ? [] : [retry]),
    );
  };

  // First in #ui: the banner sits above the card, so it comes first in the tab order too.
  root.prepend(banner);
  return unmounter(
    [
      // Keyed on what the banner shows: a refresh with the same answer keeps the focused Retry.
      watch(
        store,
        (state) => {
          const shown = bannerState(state.backend);
          return shown ? `${shown.code}:${shown.quiet}` : null;
        },
        render,
      ),
      showWhen(
        store,
        banner,
        (state) => state.status === 'idle' && bannerState(state.backend) !== null,
      ),
    ],
    banner,
  );
};
