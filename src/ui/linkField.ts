// The landing's YouTube link field: submit on Enter, the arrow button or a paste into the field;
// an invalid link gets an inline note, and the field is disabled while YouTube cannot load.
import './styles/linkField.css';
import { ERROR_TEXT, type ErrorCode } from '../../shared/errors.ts';
import { parseYouTubeInput } from '../../shared/youtube.ts';
import type { TrackSource } from '../audio/types.ts';
import { youtubeBlocker } from './backendHealth.ts';
import { el, svgPath, unmounter, watch } from './dom.ts';
import type { Mount } from './types.ts';

/** Why a submitted text loads nothing (its ERROR_TEXT message becomes the inline note). */
export type LinkRejection = 'INVALID_URL' | 'PLAYLIST_ONLY';

export type LinkSubmission =
  | { kind: 'load'; source: Extract<TrackSource, { kind: 'youtube' }> }
  | { kind: 'reject'; code: LinkRejection }
  | { kind: 'empty' };

/** What submitting `text` does: load the video (keeping its start time), explain, or nothing. */
export function linkSubmission(text: string): LinkSubmission {
  const parsed = parseYouTubeInput(text);
  if (parsed.ok) {
    const { id, start } = parsed;
    return {
      kind: 'load',
      source: start === undefined ? { kind: 'youtube', id } : { kind: 'youtube', id, start },
    };
  }
  if (parsed.reason === 'empty') return { kind: 'empty' };
  return {
    kind: 'reject',
    code: parsed.reason === 'playlist-only' ? 'PLAYLIST_ONLY' : 'INVALID_URL',
  };
}

export interface LinkNote {
  text: string;
  /** 'error' for a rejected link, 'muted' for why the field is disabled. */
  tone: 'error' | 'muted';
}

/** The line under the field: why it is disabled first, else why the last link was rejected. */
export function linkNote(
  blocker: ErrorCode | null,
  rejection: LinkRejection | null,
): LinkNote | null {
  if (blocker) return { text: ERROR_TEXT[blocker].title, tone: 'muted' };
  if (rejection) return { text: ERROR_TEXT[rejection].message, tone: 'error' };
  return null;
}

// One landing per page, so a fixed id is unique.
const NOTE_ID = 'link-field-note';
const ARROW = 'M5 12h14M13 6l6 6-6 6';

export const mountLinkField: Mount = (root, store, actions) => {
  const input = el('input', {
    class: 'link-input',
    attrs: {
      type: 'text',
      inputmode: 'url',
      placeholder: 'Paste a YouTube link…',
      'aria-label': 'YouTube link',
      autocomplete: 'off',
      autocapitalize: 'off',
      spellcheck: 'false',
      enterkeyhint: 'go',
    },
  });
  const submit = el(
    'button',
    {
      class: 'link-submit',
      attrs: { type: 'submit', 'aria-label': 'Load link', title: 'Load link' },
    },
    [svgPath('0 0 24 24', ARROW, { class: 'icon', 'aria-hidden': 'true' })],
  );
  const note = el('p', { class: 'link-note', attrs: { id: NOTE_ID, 'aria-live': 'polite' } });
  const noteBox = el('div', { class: 'collapse' }, [el('div', {}, [note])]);

  let rejection: LinkRejection | null = null;

  const render = (): void => {
    const blocker = youtubeBlocker(store.get().backend);
    input.disabled = blocker !== null;
    submit.disabled = blocker !== null;
    const shown = linkNote(blocker, rejection);
    input.setAttribute('aria-invalid', String(shown?.tone === 'error'));
    noteBox.classList.toggle('is-open', shown !== null);
    // The text stays while the box collapses, but no longer describes the field.
    if (shown) input.setAttribute('aria-describedby', NOTE_ID);
    else input.removeAttribute('aria-describedby');
    // Kept while the box collapses, so the text does not vanish before the box closes.
    if (!shown) return;
    note.textContent = shown.text;
    note.dataset.tone = shown.tone;
  };

  const submitText = (): void => {
    const result = linkSubmission(input.value);
    rejection = result.kind === 'reject' ? result.code : null;
    render();
    if (result.kind === 'load') actions.load(result.source);
  };

  /** Autofocus while the landing shows: a link can be pasted at once (and replaces the old one). */
  const focus = (): void => {
    if (store.get().status !== 'idle' || input.disabled) return;
    input.focus({ preventScroll: true });
    input.select();
  };

  input.addEventListener('input', (event) => {
    rejection = null;
    // A paste is a submission: a valid link loads at once.
    if ((event as InputEvent).inputType === 'insertFromPaste') submitText();
    else render();
  });
  input.addEventListener('keydown', (event) => {
    // The field keeps every key (shortcut focus rule), so it gives back the two the landing needs:
    // Esc empties it, then leaves it; '?' on an empty field opens the help, as the hint promises.
    if (event.key === 'Escape') {
      event.preventDefault();
      if (input.value === '') input.blur();
      else {
        input.value = '';
        rejection = null;
        render();
      }
    } else if (event.key === '?' && input.value === '') {
      event.preventDefault();
      actions.toggleHelp();
    }
  });

  const form = el(
    'form',
    {
      class: 'link-field',
      attrs: { novalidate: true },
      on: {
        submit: (event) => {
          event.preventDefault();
          submitText();
        },
      },
    },
    [el('div', { class: 'link-box' }, [input, submit]), noteBox],
  );

  root.append(form);
  return unmounter(
    [
      watch(
        store,
        (state) => state.backend,
        () => {
          render();
          // The field turns usable once a health answer arrives (at boot, or the banner's Retry):
          // focus it unless the user went elsewhere. Next frame, once the banner has turned inert.
          requestAnimationFrame(() => {
            const active = document.activeElement;
            if (!active || active === document.body || active.closest('[inert]')) focus();
          });
        },
      ),
      watch(store, (state) => state.status === 'idle', focus),
    ],
    form,
  );
};
