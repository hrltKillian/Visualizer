// Landing card (status 'idle'): the wordmark, the file picker and the shortcut hint. Drops anywhere
// on the window are the dropzone's job.
import './styles/landing.css';
import { el, icon, showWhen, unmounter } from './dom.ts';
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

  const card = el('section', { class: 'landing card glass fade' }, [
    el('header', { class: 'landing-head' }, [
      el('h1', { class: 'landing-wordmark', text: 'Visualizer' }),
      el('p', { class: 'landing-lead', text: 'Drop an audio file anywhere' }),
    ]),
    // Phase 3: the link field slots in here, above the file picker.
    el(
      'button',
      { class: 'btn btn-primary', attrs: { type: 'button' }, on: { click: () => input.click() } },
      [icon('upload'), 'Choose a file'],
    ),
    input,
    el('p', { class: 'landing-hint' }, ['Press ', el('kbd', { text: '?' }), ' for shortcuts']),
  ]);

  root.append(card);
  return unmounter([showWhen(store, card, (state) => state.status === 'idle')], card);
};
