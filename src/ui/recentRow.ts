// The landing's Recent row: the cached YouTube tracks (state.history) as thumbnail cards. A card
// loads its track from the cache; its ✕ removes it. Collapsed while the history is empty.
import './styles/recentRow.css';
import { ROUTES, type TrackMeta } from '../../shared/api.ts';
import type { VideoId } from '../../shared/youtube.ts';
import { el, formatTime, icon, iconButton, unmounter, watch } from './dom.ts';
import type { Mount } from './types.ts';

/** More would only scroll further: older tracks stay in the cache until evicted. */
export const RECENT_MAX = 8;

export interface RecentCard {
  id: VideoId;
  title: string;
  /** m:ss */
  duration: string;
  /** Same-origin thumbnail route, null when the track has none (a glyph shows instead). */
  thumbnail: string | null;
}

/** The cards for `history` (already most recently played first), at most RECENT_MAX. */
export function recentCards(history: readonly TrackMeta[]): RecentCard[] {
  return history.slice(0, RECENT_MAX).map((track) => ({
    id: track.id,
    title: track.title,
    duration: formatTime(track.duration),
    thumbnail: track.hasThumbnail ? ROUTES.thumbnail(track.id) : null,
  }));
}

export const mountRecentRow: Mount = (root, store, actions) => {
  const list = el('ul', { class: 'recent-list' });
  const box = el('div', { class: 'collapse' }, [
    el('div', {}, [
      el('section', { class: 'recent', attrs: { 'aria-label': 'Recent tracks' } }, [
        el('p', { class: 'recent-label', text: 'Recent', attrs: { 'aria-hidden': 'true' } }),
        list,
      ]),
    ]),
  ]);

  const thumb = (card: RecentCard): HTMLElement => {
    const time = el('span', { class: 'recent-time', text: card.duration });
    if (!card.thumbnail) return el('span', { class: 'recent-thumb' }, [icon('music'), time]);
    const img = el('img', {
      attrs: {
        src: card.thumbnail,
        alt: '',
        loading: 'lazy',
        decoding: 'async',
        draggable: 'false',
      },
    });
    // A thumbnail evicted meanwhile falls back to the glyph; the duration stays.
    img.addEventListener('error', () => img.replaceWith(icon('music')), { once: true });
    return el('span', { class: 'recent-thumb' }, [img, time]);
  };

  const item = (card: RecentCard): HTMLLIElement =>
    el('li', { class: 'recent-item' }, [
      el(
        'button',
        {
          class: 'recent-card',
          attrs: { type: 'button', title: card.title },
          on: { click: () => actions.load({ kind: 'youtube', id: card.id }) },
        },
        [thumb(card), el('span', { class: 'recent-title', text: card.title })],
      ),
      iconButton(
        'close',
        `Remove ${card.title} from Recent`,
        () => actions.deleteHistory(card.id),
        'recent-delete',
      ),
    ]);

  const render = (history: readonly TrackMeta[]): void => {
    const cards = recentCards(history);
    // Deleting rebuilds the row: keep the keyboard on the card that took the deleted one's place.
    const items = [...list.children];
    const focused = items.findIndex((node) => node.contains(document.activeElement));
    if (cards.length > 0) list.replaceChildren(...cards.map(item));
    // Kept while the box collapses, so the last card does not vanish before the box closes.
    box.classList.toggle('is-open', cards.length > 0);
    box.inert = cards.length === 0;
    if (focused === -1) return;
    // The last card gone: leave the collapsing (inert) row for the landing's way forward, the link
    // field (or the file button while YouTube is blocked).
    if (cards.length === 0) {
      (document.activeElement as HTMLElement | null)?.blur();
      root
        .closest('.landing')
        ?.querySelector<HTMLElement>('.link-input:enabled, .landing-file')
        ?.focus({ preventScroll: true });
    } else {
      const next = list.children[Math.min(focused, cards.length - 1)];
      next?.querySelector<HTMLElement>('.recent-card')?.focus();
    }
  };

  root.append(box);
  return unmounter([watch(store, (state) => state.history, render)], box);
};
