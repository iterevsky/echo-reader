/* ЭХО · UI tap hint, no drawing or sampling of the photograph. */
const REDUCED = '(prefers-reduced-motion: reduce)';
export function createSplashEffects(splash, button) {
  const motion = window.matchMedia(REDUCED);
  let running = false;
  function sync() {
    splash.dataset.motion = running && !document.hidden && !splash.hidden && !motion.matches ? 'running' : 'paused';
  }
  function start() { running = true; sync(); }
  function stop() { running = false; sync(); }
  function depart() { /* The hint is already hidden after the first tap. */ }
  // Phase is managed by app.js; the waiting selector controls hint visibility.
  document.addEventListener('visibilitychange', sync);
  if (motion.addEventListener) motion.addEventListener('change', sync);
  else motion.addListener?.(sync);
  return { start, stop, depart, reducedMotion: () => motion.matches };
}
