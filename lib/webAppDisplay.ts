/**
 * Home Screen / installed web-app display detection.
 * iPadOS sets navigator.standalone; other browsers use display-mode media queries.
 * Element fullscreen from requestFullscreen is tracked separately and is not treated as this.
 */

export type DisplayModeWindow = {
  navigator?: { standalone?: boolean };
  matchMedia?: (query: string) => { matches: boolean };
};

export function isStandaloneOrFullscreenDisplay(
  win: DisplayModeWindow | undefined = typeof window === 'undefined' ? undefined : (window as DisplayModeWindow),
): boolean {
  if (!win) return false;
  if (win.navigator?.standalone === true) return true;
  try {
    if (win.matchMedia?.('(display-mode: standalone)').matches) return true;
    if (win.matchMedia?.('(display-mode: fullscreen)').matches) return true;
  } catch {
    // matchMedia can throw in non-browser test environments.
  }
  return false;
}

/** Kiosk should call requestFullscreen only in a normal browser window. */
export function shouldRequestKioskFullscreen(alreadyImmersiveDisplay: boolean): boolean {
  return alreadyImmersiveDisplay !== true;
}

export function applyWebAppDisplayClass(
  doc: { documentElement: { classList: { add: (name: string) => void; remove: (name: string) => void } } } | undefined =
    typeof document === 'undefined' ? undefined : document,
  win: DisplayModeWindow | undefined = typeof window === 'undefined' ? undefined : (window as DisplayModeWindow),
): boolean {
  const immersive = isStandaloneOrFullscreenDisplay(win);
  if (!doc) return immersive;
  if (immersive) doc.documentElement.classList.add('ff-web-app');
  else doc.documentElement.classList.remove('ff-web-app');
  return immersive;
}
