// Paste anywhere, in any status (like a dropped file): a pasted YouTube link loads. Text fields
// keep their pastes (the link field submits its own); any other pasted text is ignored.
import type { ErrorCode } from '../../shared/errors.ts';
import type { BackendState } from '../app/types.ts';
import type { TrackSource } from '../audio/types.ts';
import { youtubeBlocker } from './backendHealth.ts';
import { linkSubmission } from './linkField.ts';
import type { Mount } from './types.ts';

export type PasteDecision =
  | { kind: 'load'; source: TrackSource }
  | { kind: 'toast'; code: ErrorCode }
  | { kind: 'ignore' };

/**
 * What a window-wide paste of `text` does. Only YouTube links count (pasting a sentence must not
 * raise anything); one that cannot load says why in a toast.
 */
export function pasteDecision(text: string, backend: BackendState): PasteDecision {
  // A bare video id is fine in the link field, but here an ordinary word such as "performance"
  // (11 letters) would stop the track playing: only links count.
  if (!/[./]/.test(text)) return { kind: 'ignore' };
  const submission = linkSubmission(text);
  if (submission.kind === 'empty') return { kind: 'ignore' };
  if (submission.kind === 'reject' && submission.code === 'INVALID_URL') return { kind: 'ignore' };
  const blocker = youtubeBlocker(backend);
  if (blocker) return { kind: 'toast', code: blocker };
  if (submission.kind === 'reject') return { kind: 'toast', code: submission.code };
  return { kind: 'load', source: submission.source };
}

/** Pastes into editable text belong to that field (link field, panel inputs). */
function isTextTarget(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLElement && (target.isContentEditable || target.matches('input, textarea'))
  );
}

export const mountPasteLink: Mount = (_root, store, actions) => {
  const onPaste = (event: ClipboardEvent): void => {
    if (isTextTarget(event.target)) return;
    const decision = pasteDecision(event.clipboardData?.getData('text') ?? '', store.get().backend);
    if (decision.kind === 'ignore') return;
    event.preventDefault();
    if (decision.kind === 'load') actions.load(decision.source);
    else actions.notify(decision.code);
  };
  window.addEventListener('paste', onPaste);
  return () => window.removeEventListener('paste', onPaste);
};
