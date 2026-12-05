// Landing (status 'idle'): the card (wordmark, YouTube link field, file picker, Recent row, shortcut
// hint) and the health banner above it. Drops and pastes anywhere are the dropzone's and pasteLink's.
import './styles/landing.css';
import { el, icon, showWhen, unmounter } from './dom.ts';
import { mountHealthBanner } from './healthBanner.ts';
import { mountLinkField } from './linkField.ts';
import { mountRecentRow } from './recentRow.ts';
import type { Mount } from './types.ts';

/** Audio MIME types plus extensions, for files the OS labels without a type (FLAC, Opus, AIFF). */
const AUDIO_ACCEPT = 'audio/*,.mp3,.wav,.flac,.m4a,.aac,.ogg,.oga,.opus,.webm,.aif,.aiff';

export const mountLanding: Mount = (root, store, actions) => {
  const input = el('input', {
    attrs: { type: 'file', accept: AUDIO_ACCEPT, hidden: true },
    on: {
      change: () => {
        const file = input.files?.[0];
        // Cleared so picking the same file again still fires 'change'.
        input.value = '';
        if (file) actions.load({ kind: 'file', file });
      },
    },
  });

  const card = el(
    'section',
    { class: 'landing card glass fade', attrs: { 'aria-label': 'Start' } },
    [
      el('header', { class: 'landing-head' }, [
        el('h1', { class: 'landing-wordmark', text: 'Visualizer' }),
        el('p', {
          class: 'landing-lead',
          text: 'Paste a YouTube link or drop an audio file anywhere',
        }),
      ]),
    ],
  );
  const foot = el('div', { class: 'landing-foot' });

  // Attached and visible first: the link field focuses itself as it mounts.
  root.append(card);
  const cleanups = [showWhen(store, card, (state) => state.status === 'idle')];
  cleanups.push(mountLinkField(card, store, actions));
  card.append(
    el('p', { class: 'landing-or', attrs: { 'aria-hidden': 'true' } }, [
      el('span', { text: 'or' }),
    ]),
    el(
      'button',
      { class: 'btn landing-file', attrs: { type: 'button' }, on: { click: () => input.click() } },
      [icon('upload'), 'Choose an audio file'],
    ),
    input,
    foot,
  );
  cleanups.push(mountRecentRow(foot, store, actions), mountHealthBanner(root, store, actions));
  foot.append(
    el('p', { class: 'landing-hint' }, ['Press ', el('kbd', { text: '?' }), ' for shortcuts']),
  );

  return unmounter(cleanups, card);
};
