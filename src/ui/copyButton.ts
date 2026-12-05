// A button that copies a shell command and reads "Copied" for a moment (the error card's and the
// health banner's install commands).
import { el } from './dom.ts';

/** How long the button reads "Copied" before its label returns. */
const COPIED_MS = 1600;

export function copyButton(text: string, label: string, className = 'btn'): HTMLButtonElement {
  const button = el('button', { class: className, text: label, attrs: { type: 'button' } });
  let timer = 0;
  const flash = (message: string): void => {
    // Pinned width: the shorter label must not shift the row.
    button.style.minWidth = `${button.offsetWidth}px`;
    button.textContent = message;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      button.textContent = label;
    }, COPIED_MS);
  };
  button.addEventListener('click', () => {
    navigator.clipboard.writeText(text).then(
      () => flash('Copied'),
      () => flash('Copy failed'),
    );
  });
  return button;
}
