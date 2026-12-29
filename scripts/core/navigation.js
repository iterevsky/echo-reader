// One history entry per UI level; page/chapter changes replace the reader entry.
const KEY = 'echoNavigation';
const SCREENS = new Set(['splash', 'contents', 'reader', 'settings', 'contents-settings', 'about', 'author', 'feedback', 'archive']);

export function parseRoute(value) {
  const route = value?.[KEY];
  if (!route || route.version !== 1 || !SCREENS.has(route.screen)) return null;
  if (['reader', 'settings'].includes(route.screen) &&
      (typeof route.chapterId !== 'string' || !route.chapterId)) return null;
  const resetRevision = Number.isSafeInteger(route.resetRevision) ? route.resetRevision : 0;
  return { screen: route.screen, chapterId: route.chapterId || null, resetRevision };
}

export function createNavigation(onPop, host = window) {
  const history = host.history;
  const write = (method, screen, chapterId = null, resetRevision = parseRoute(history.state)?.resetRevision ?? 0) => {
    const value = { ...history.state, [KEY]: { version: 1, screen, chapterId, resetRevision } };
    if (!parseRoute(value)) throw new Error('Invalid ECHO route');
    history[method](value, '');
  };
  const initial = parseRoute(history.state);
  if (!initial) write('replaceState', 'splash');
  const listener = event => onPop(parseRoute(event.state) || { screen: 'splash', chapterId: null });
  host.addEventListener('popstate', listener);
  return {
    initial,
    current: () => parseRoute(history.state),
    push: (screen, chapterId, resetRevision) => write('pushState', screen, chapterId, resetRevision),
    replace: (screen, chapterId) => write('replaceState', screen, chapterId),
    back: () => history.back(),
    destroy: () => host.removeEventListener('popstate', listener)
  };
}
