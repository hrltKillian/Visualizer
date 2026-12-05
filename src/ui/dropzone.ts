// Window-wide file drop, in any status: a full-window "Drop to play" overlay while files are
// dragged over, and the first dropped file loads. Checking the file is the session's job.
import './styles/dropzone.css';
import { el, icon, setVisible, unmounter } from './dom.ts';
import type { Mount } from './types.ts';

/** Only file drags count: dragging text or a link around the page shows nothing. */
export function isFileDrag(types: readonly string[] | undefined): boolean {
  return types?.includes('Files') ?? false;
}

export const mountDropzone: Mount = (root, _store, actions) => {
  const overlay = el('div', { class: 'dropzone fade', attrs: { 'aria-hidden': 'true' } }, [
    el('div', { class: 'dropzone-frame' }, [
      icon('upload'),
      el('p', { class: 'dropzone-label', text: 'Drop to play' }),
    ]),
  ]);
  setVisible(overlay, false);

  // dragenter/dragleave fire for every element crossed: a depth counter, not the latest event,
  // tells whether the pointer is still over the window (no flicker between children).
  let depth = 0;
  const listeners: Record<
    'dragenter' | 'dragover' | 'dragleave' | 'drop',
    (event: DragEvent) => void
  > = {
    dragenter() {
      depth += 1;
      setVisible(overlay, true);
    },
    dragover(event) {
      // Accepting the drop here is what keeps the browser from opening the file itself.
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
    },
    dragleave() {
      depth = Math.max(0, depth - 1);
      if (depth === 0) setVisible(overlay, false);
    },
    drop(event) {
      event.preventDefault();
      depth = 0;
      setVisible(overlay, false);
      const file = event.dataTransfer?.files[0];
      if (file) actions.load({ kind: 'file', file });
    },
  };
  const onDrag = (event: Event): void => {
    const drag = event as DragEvent;
    if (isFileDrag(drag.dataTransfer?.types)) listeners[drag.type as keyof typeof listeners](drag);
  };

  for (const type of Object.keys(listeners)) window.addEventListener(type, onDrag);
  root.append(overlay);
  const stop = (): void => {
    for (const type of Object.keys(listeners)) window.removeEventListener(type, onDrag);
  };
  return unmounter([stop], overlay);
};
