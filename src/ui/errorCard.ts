// Error card (status 'error'), built from ERROR_TEXT[code]: title, message, the collapsed technical
// detail, and the text's own action (copy a command, retry) beside Back.
import './styles/errorCard.css';
import { type AppError, ERROR_TEXT, type ErrorAction } from '../../shared/errors.ts';
import type { Actions, AppState } from '../app/types.ts';
import type { Store } from '../core/types.ts';
import { copyButton } from './copyButton.ts';
import { el, icon, setVisible, unmounter, watch } from './dom.ts';

const BACK: ErrorAction = { kind: 'back' };
// One error card per page, so fixed ids are unique.
const TITLE_ID = 'error-card-title';
const MESSAGE_ID = 'error-card-message';

/** The card's buttons, primary first: the text's own action, then Back, always a way out. */
export function errorActions(action: ErrorAction | undefined): readonly ErrorAction[] {
  return action === undefined || action.kind === 'back' ? [BACK] : [action, BACK];
}

export function actionLabel(action: ErrorAction): string {
  switch (action.kind) {
    case 'copy':
      return action.label;
    case 'retry':
      return 'Retry';
    case 'back':
      return 'Back';
  }
}

export interface MessagePart {
  text: string;
  /** Between backticks in ERROR_TEXT, e.g. `pnpm dev`: rendered as <code>. */
  code: boolean;
}

export function messageParts(message: string): MessagePart[] {
  return message
    .split('`')
    .map((text, index) => ({ text, code: index % 2 === 1 }))
    .filter((part) => part.text !== '');
}

/** An ERROR_TEXT message as nodes, its `code` parts as <code> (error card, health banner). */
export function messageNodes(message: string): (string | HTMLElement)[] {
  return messageParts(message).map((part) =>
    part.code ? el('code', { text: part.text }) : part.text,
  );
}

/**
 * A Mount (ui/types.ts) typed down to the two actions the card calls: the GPU_UNAVAILABLE screen
 * (main.ts) mounts it with no other action available.
 */
export const mountErrorCard = (
  root: HTMLElement,
  store: Store<AppState>,
  actions: Pick<Actions, 'retryLoad' | 'dismissError'>,
): (() => void) => {
  const card = el('section', {
    class: 'error-card card glass fade',
    attrs: { role: 'alertdialog', 'aria-labelledby': TITLE_ID, 'aria-describedby': MESSAGE_ID },
  });

  const button = (action: ErrorAction, primary: boolean): HTMLButtonElement => {
    const label = actionLabel(action);
    const className = primary ? 'btn btn-primary' : 'btn';
    if (action.kind === 'copy') return copyButton(action.text, label, className);
    return el('button', {
      class: className,
      text: label,
      attrs: { type: 'button' },
      on: { click: action.kind === 'retry' ? actions.retryLoad : actions.dismissError },
    });
  };

  const render = (error: AppError | null): void => {
    // Cleared as the card leaves: it keeps its content while it fades out.
    if (!error) return;
    const { title, message, action } = ERROR_TEXT[error.code];
    card.replaceChildren(
      el('span', { class: 'error-mark' }, [icon('alert')]),
      el('div', { class: 'error-text' }, [
        el('h2', { class: 'error-title', text: title, attrs: { id: TITLE_ID } }),
        el('p', { class: 'error-message', attrs: { id: MESSAGE_ID } }, messageNodes(message)),
      ]),
      ...(action?.kind === 'copy'
        ? [el('code', { class: 'error-command', text: action.text })]
        : []),
      ...(error.detail
        ? [
            el('details', { class: 'error-detail' }, [
              el('summary', { text: 'Details' }),
              el('pre', { text: error.detail }),
            ]),
          ]
        : []),
      el(
        'div',
        { class: 'error-actions' },
        errorActions(action).map((each, index) => button(each, index === 0)),
      ),
    );
  };

  const show = (visible: boolean): void => {
    setVisible(card, visible);
    // Keyboard users land on the way forward (the browser shows no ring after a mouse action).
    if (visible) card.querySelector('button')?.focus({ preventScroll: true });
  };

  root.append(card);
  return unmounter(
    [
      // Content first: the card focuses its first button as it shows.
      watch(store, (state) => state.error, render),
      watch(store, (state) => state.status === 'error', show),
    ],
    card,
  );
};
