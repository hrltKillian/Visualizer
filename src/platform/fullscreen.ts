// Fullscreen on #app with the Fullscreen API. Where it is missing (or refused), a body class marks
// a pseudo-fullscreen state instead, so the styles can still go immersive.

/** Set on <body> while the CSS fallback stands in for real fullscreen. */
export const FULLSCREEN_FALLBACK_CLASS = 'is-pseudo-fullscreen';

function toggleFallback(): void {
  document.body.classList.toggle(FULLSCREEN_FALLBACK_CLASS);
}

export function toggleFullscreen(
  target: HTMLElement = document.getElementById('app') ?? document.documentElement,
): void {
  if (!document.fullscreenEnabled) {
    toggleFallback();
  } else if (document.fullscreenElement) {
    void document.exitFullscreen();
  } else {
    target.requestFullscreen().catch(toggleFallback);
  }
}
