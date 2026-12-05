// Track info (top left, status 'ready' unless the UI is hidden): thumbnail or placeholder glyph,
// title, artist and the BPM chip.
import './styles/trackInfo.css';
import type { AppState } from '../app/types.ts';
import { el, icon, showsPlayerChrome, showWhen, unmounter, watch } from './dom.ts';
import type { Mount } from './types.ts';

/** Below this beat confidence the tempo is a guess: the chip reads '~' and dims. */
export const CONFIDENT_BEAT = 0.4;

export interface BpmLabel {
  text: string;
  uncertain: boolean;
}

/** '128 BPM', or '~128 BPM' when the beat is uncertain; null when no tempo was found. */
export function bpmLabel(bpm: number, confidence: number): BpmLabel | null {
  if (!(bpm > 0)) return null;
  const uncertain = confidence < CONFIDENT_BEAT;
  return { text: `${uncertain ? '~' : ''}${Math.round(bpm)} BPM`, uncertain };
}

export const mountTrackInfo: Mount = (root, store) => {
  const thumb = el('div', { class: 'track-thumb' });
  const title = el('p', { class: 'track-title' });
  const artist = el('p', { class: 'track-artist' });
  const bpm = el('span', { class: 'chip' });
  const box = el(
    'section',
    { class: 'track-info glass fade player-chrome', attrs: { 'aria-label': 'Now playing' } },
    [
      thumb,
      el('div', { class: 'track-text' }, [
        title,
        artist,
        el('div', { class: 'track-meta' }, [bpm]),
      ]),
    ],
  );

  const placeholder = (): void => thumb.replaceChildren(icon('music'));

  const renderTrack = (track: AppState['track']): void => {
    // Cleared (null) as a new load starts: keep the old content while the box fades out.
    if (!track) return;
    title.textContent = track.title;
    title.title = track.title;
    artist.textContent = track.artist ?? '';
    if (track.thumbnailUrl) {
      const img = el('img', { attrs: { src: track.thumbnailUrl, alt: '', decoding: 'async' } });
      img.addEventListener('error', placeholder, { once: true });
      thumb.replaceChildren(img);
    } else {
      placeholder();
    }
  };

  const renderAnalysis = (analysis: AppState['analysis']): void => {
    if (!analysis) return;
    const label = bpmLabel(analysis.bpm, analysis.beatConfidence);
    bpm.hidden = label === null;
    bpm.textContent = label?.text ?? '';
    bpm.classList.toggle('is-uncertain', label?.uncertain ?? false);
    bpm.title = label?.uncertain ? 'Tempo uncertain' : '';
  };

  root.append(box);
  return unmounter(
    [
      showWhen(store, box, showsPlayerChrome),
      watch(store, (state) => state.track, renderTrack),
      watch(store, (state) => state.analysis, renderAnalysis),
    ],
    box,
  );
};
