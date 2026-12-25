// Cross-platform fullscreen helper for PC, Android, iPadOS, and iOS Safari.
export function isIOS() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return /iP(ad|hone|od)/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
}

export function isStandalone() {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia?.('(display-mode: fullscreen)')?.matches ||
    window.matchMedia?.('(display-mode: standalone)')?.matches ||
    navigator.standalone === true
  );
}

export function isNativeFullscreen() {
  if (typeof document === 'undefined') return false;
  return Boolean(
    document.fullscreenElement ||
      document.webkitFullscreenElement ||
      document.mozFullScreenElement ||
      document.msFullscreenElement,
  );
}

export function supportsNativeFullscreen() {
  if (typeof document === 'undefined') return false;
  const root = document.documentElement;
  if (!root) return false;
  const enabled = document.fullscreenEnabled !== false && document.webkitFullscreenEnabled !== false;
  return (
    enabled &&
    Boolean(
      root.requestFullscreen ||
        root.webkitRequestFullscreen ||
        root.mozRequestFullScreen ||
        root.msRequestFullscreen,
    )
  );
}

export function isFullscreen() {
  if (typeof document === 'undefined') return false;
  return isNativeFullscreen() || isStandalone() || document.documentElement.classList.contains('ios-immersive');
}

function lockLandscape() {
  if (!window.matchMedia?.('(pointer: coarse)')?.matches) return;
  try {
    const res = screen.orientation?.lock?.('landscape');
    if (res?.catch) res.catch(() => {});
  } catch {}
}

function unlockOrientation() {
  try {
    screen.orientation?.unlock?.();
  } catch {}
}

export async function toggleFullscreen({ onIosGuide, onToast } = {}) {
  const root = document.documentElement;
  if (isNativeFullscreen()) {
    const exit =
      document.exitFullscreen ||
      document.webkitExitFullscreen ||
      document.mozCancelFullScreen ||
      document.msExitFullscreen;
    try {
      await exit?.call(document);
    } catch {}
    unlockOrientation();
    root.classList.remove('ios-immersive');
    window.dispatchEvent(new Event('resize'));
    return false;
  }

  if (isStandalone()) {
    onToast?.('Already running in full-screen app mode.');
    return true;
  }

  if (supportsNativeFullscreen()) {
    const req =
      root.requestFullscreen ||
      root.webkitRequestFullscreen ||
      root.mozRequestFullScreen ||
      root.msRequestFullscreen;
    try {
      const result = req.call(root, { navigationUI: 'hide' });
      if (result?.then) await result;
      lockLandscape();
      root.classList.remove('ios-immersive');
      window.dispatchEvent(new Event('resize'));
      return true;
    } catch {
      try {
        const result = req.call(root);
        if (result?.then) await result;
        lockLandscape();
        root.classList.remove('ios-immersive');
        window.dispatchEvent(new Event('resize'));
        return true;
      } catch {
        if (isIOS()) {
          const active = root.classList.toggle('ios-immersive');
          if (active) {
            window.scrollTo(0, 1);
            onIosGuide?.();
          }
          window.dispatchEvent(new Event('resize'));
          return active;
        }
        onToast?.('Fullscreen was blocked by the browser.');
        return false;
      }
    }
  }

  // Fallback for iPhone iOS Safari (no element requestFullscreen API).
  const active = root.classList.toggle('ios-immersive');
  if (active) {
    window.scrollTo(0, 1);
    onIosGuide?.();
  }
  window.dispatchEvent(new Event('resize'));
  return active;
}

export function watchFullscreen(cb) {
  const sync = () => {
    const active = isFullscreen();
    document.documentElement.classList.toggle('is-fullscreen', active);
    window.dispatchEvent(new Event('resize'));
    cb?.(active);
  };
  for (const evt of ['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange', 'MSFullscreenChange']) {
    document.addEventListener(evt, sync);
  }
  for (const query of ['(display-mode: fullscreen)', '(display-mode: standalone)']) {
    const mql = window.matchMedia?.(query);
    if (mql?.addEventListener) mql.addEventListener('change', sync);
  }
  sync();
}
