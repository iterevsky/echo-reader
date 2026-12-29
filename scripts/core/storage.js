const STORAGE_KEY = 'echo-reader-state-v1';
const BACKUP_KEY = 'echo-reader-state-v1-backup';
// Старые выпуски при записи теряют незнакомые поля. После первого сброса
// сохраняем также снимок, который уже открытая версия 19/19.1 не перезапишет.
const RESET_STATE_KEY = 'echo-reader-state-after-reset-v1';
// Current session remains usable if persistent storage is denied or full.
let volatileState = null;

export const DEFAULT_READER_SETTINGS = Object.freeze({
  // Pick the initial size once. Never override a saved size on rotation or resize.
  fontSize: globalThis.matchMedia?.('(min-width: 900px)').matches ? 20 : 19,
  lineHeight: 1.60,
  paragraphSpacing: 0.70,
  pageMargin: 20,
  textWidth: 620,
  alignment: 'left',
  readingMode: 'scroll',
  pageAnimation: 'slide',
  theme: 'dark',
  reopen: 'position',
  edition: 'author',
  illustrations: true,
  artMotion: true,
  artSound: true,
  audioConsent: null,
  audioAuto: true,
  audioVolume: 65,
});

const DEFAULT_STATE = {
  density: 'normal',
  contentsScrollTop: 0,
  positionRevision: 0,
  resetRevision: 0,
  currentChapterId: null,
  currentChapterNumber: null,
  lastScrollTop: 0,
  readingAnchor: null,
  readerSettings: { ...DEFAULT_READER_SETTINGS },
  readChapterIds: []
};

const VALID_DENSITIES = new Set(['compact', 'normal', 'spacious']);
const VALID_ALIGNMENTS = new Set(['left', 'justify']);

function clamp(value, min, max, fallback) {
  return Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function normalizeReaderSettings(value) {
  const source = value && typeof value === 'object' ? value : {};

  return {
    fontSize: clamp(source.fontSize, 16, 30, DEFAULT_READER_SETTINGS.fontSize),
    lineHeight: clamp(source.lineHeight, 1.4, 2.2, DEFAULT_READER_SETTINGS.lineHeight),
    paragraphSpacing: clamp(source.paragraphSpacing, 0.5, 1.8, DEFAULT_READER_SETTINGS.paragraphSpacing),
    pageMargin: clamp(source.pageMargin, 14, 56, DEFAULT_READER_SETTINGS.pageMargin),
    textWidth: clamp(source.textWidth, 520, 900, DEFAULT_READER_SETTINGS.textWidth),
    readingMode: source.readingMode === 'pages' ? 'pages' : 'scroll',
    pageAnimation: ['slide', 'fade', 'none'].includes(source.pageAnimation) ? source.pageAnimation : 'slide',
    theme: source.theme === 'light' ? 'light' : 'dark',
    reopen: source.reopen === 'cover' ? 'cover' : 'position',
    edition: ['author','classic','custom'].includes(source.edition) ? source.edition : 'author',
    illustrations: source.illustrations !== false,
    artMotion: source.artMotion !== false,
    artSound: source.artSound !== false,
    audioConsent: typeof source.audioConsent === 'boolean' ? source.audioConsent : null,
    audioAuto: source.audioAuto !== false,
    audioVolume: clamp(source.audioVolume, 0, 100, 65),
    alignment: VALID_ALIGNMENTS.has(source.alignment)
      ? source.alignment
      : DEFAULT_READER_SETTINGS.alignment
  };
}

function normalizeAnchor(value) {
  if (!value || typeof value !== 'object') return null;

  const paragraphIndex = Number.isInteger(value.paragraphIndex) && value.paragraphIndex >= 0
    ? value.paragraphIndex
    : null;
  const textOffset = Number.isInteger(value.textOffset) && value.textOffset >= 0
    ? value.textOffset
    : null;

  if (paragraphIndex === null) return null;

  return {
    version: value.version === 2 ? 2 : 1,
    paragraphId: typeof value.paragraphId === 'string' ? value.paragraphId.slice(0, 200) : null,
    quote: typeof value.quote === 'string' ? value.quote.slice(0, 160) : null,
    quoteOffset: Number.isInteger(value.quoteOffset) && value.quoteOffset >= 0 ? Math.min(value.quoteOffset, 160) : null,
    artworkId: typeof value.artworkId === 'string' ? value.artworkId.slice(0,100) : null,
    atStart: value.atStart === true,
    paragraphIndex,
    textOffset,
    paragraphRatio: clamp(value.paragraphRatio, 0, 1, 0),
    viewportOffset: clamp(value.viewportOffset, -200, 2000, 24)
  };
}

function normalizeState(value) {
  const source = value && typeof value === 'object' ? value : {};
  const readIds = Array.isArray(source.readChapterIds)
    ? [...new Set(source.readChapterIds.filter((id) => typeof id === 'string'))]
    : [];

  return {
    density: VALID_DENSITIES.has(source.density) ? source.density : DEFAULT_STATE.density,
    contentsScrollTop: Number.isFinite(source.contentsScrollTop)
      ? Math.max(0, source.contentsScrollTop)
      : 0,
    resetRevision: Number.isSafeInteger(source.resetRevision) && source.resetRevision > 0
      ? source.resetRevision : 0,
    positionRevision: Number.isSafeInteger(source.positionRevision) && source.positionRevision > 0
      ? source.positionRevision : 0,
    currentChapterId: typeof source.currentChapterId === 'string'
      ? source.currentChapterId
      : null,
    currentChapterNumber: Number.isInteger(source.currentChapterNumber)
      ? source.currentChapterNumber
      : null,
    lastScrollTop: Number.isFinite(source.lastScrollTop)
      ? Math.max(0, source.lastScrollTop)
      : 0,
    readingAnchor: normalizeAnchor(source.readingAnchor),
    readerSettings: normalizeReaderSettings(source.readerSettings),
    readChapterIds: readIds
  };
}

function parseStoredValue(raw) {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return normalizeState(parsed);
  } catch {
    return null;
  }
}

// Вкладка со старым кодом может одновременно затереть обе записи v1.
// Восстанавливаем их из последнего снимка после сброса и при холодном старте.
function readPrimary() {
  const raw = localStorage.getItem(STORAGE_KEY);
  const primary = parseStoredValue(raw);
  const saved = localStorage.getItem(RESET_STATE_KEY);
  if (!saved || saved === raw) return primary;
  const snapshot = parseStoredValue(saved);
  if (!snapshot?.resetRevision || (primary && primary.resetRevision >= snapshot.resetRevision)) return primary;
  try {
    localStorage.setItem(STORAGE_KEY, saved);
    localStorage.setItem(BACKUP_KEY, saved);
  } catch (error) {
    console.warn('ЭХО: не удалось восстановить копии после сброса.', error);
  }
  return snapshot;
}

globalThis.addEventListener?.('storage', event => {
  if (event.key === STORAGE_KEY && event.newValue && !parseStoredValue(event.newValue)?.resetRevision) {
    getState();
  }
});

export function getState() {
  try {
    const primary = readPrimary();
    // After a failed write, another tab may still have advanced or reset the book.
    if (volatileState) {
      if (!primary || primary.resetRevision < volatileState.resetRevision ||
          (primary.resetRevision === volatileState.resetRevision &&
           primary.positionRevision <= volatileState.positionRevision)) return normalizeState(volatileState);
      volatileState = null;
    }
    if (primary) return primary;

    const rawBackup = localStorage.getItem(BACKUP_KEY);
    const backup = parseStoredValue(rawBackup);
    if (backup) {
      // Restore the last confirmed good snapshot after a damaged or interrupted write.
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(backup));
      } catch (error) {
        console.warn('ЭХО: резервная копия прочитана, но основную запись восстановить не удалось.', error);
      }
      return backup;
    }

    return {
      ...DEFAULT_STATE,
      readerSettings: { ...DEFAULT_READER_SETTINGS },
      readChapterIds: []
    };
  } catch {
    if (volatileState) return normalizeState(volatileState);
    return {
      ...DEFAULT_STATE,
      readerSettings: { ...DEFAULT_READER_SETTINGS },
      readChapterIds: []
    };
  }
}

// Stamp the action itself, before a debounce or an asynchronous chapter load.
// The fallback handles old v1 states, equal timestamps and a clock moved back.
export function nextPositionRevision() {
  return Math.max(Date.now(), getState().positionRevision + 1);
}

export function updateState(patch, expectedReset) {
  const current = getState();
  // Новое событие прокрутки может иметь более свежую дату, чем сам сброс.
  if (expectedReset !== undefined && expectedReset !== current.resetRevision) return current;
  const revision = patch.positionRevision;
  if (revision !== undefined) {
    if (revision === null || revision < current.positionRevision) return current;
    // Equal stamps can refine the same chapter after layout, never undo a reset.
    if (revision === current.positionRevision && patch.currentChapterId &&
        patch.currentChapterId !== current.currentChapterId) return current;
  }
  const next = normalizeState({ ...current, ...patch });

  try {
    const serialized = JSON.stringify(next);
    localStorage.setItem(STORAGE_KEY, serialized);
    volatileState = null;
    if (next.resetRevision) {
      try { localStorage.setItem(RESET_STATE_KEY, serialized); }
      catch (error) { console.warn('ЭХО: снимок после сброса не сохранён.', error); }
    }
    // Mirror the latest confirmed state, not the state before a deliberate reset.
    try { localStorage.setItem(BACKUP_KEY, serialized); }
    catch (error) { console.warn('ЭХО: резервная копия не сохранена.', error); }
  } catch (error) {
    volatileState = next;
    console.warn('ЭХО: состояние сохранено только до закрытия приложения.', error);
  }

  return next;
}

export function updateReaderSettings(patch) {
  const current = getState();
  return updateState({
    readerSettings: normalizeReaderSettings({
      ...current.readerSettings,
      ...patch
    })
  });
}

export function resetReaderSettings() {
  return updateState({ readerSettings: { ...DEFAULT_READER_SETTINGS, audioConsent: getState().readerSettings.audioConsent === null ? null : false } });
}

export function markChapterRead(chapterId, revision, expectedReset) {
  if (typeof chapterId !== 'string' || !chapterId) return getState();
  const state = getState();
  if (revision !== undefined && (revision !== state.positionRevision || chapterId !== state.currentChapterId)) return state;
  if (state.readChapterIds.includes(chapterId)) return state;

  return updateState({
    readChapterIds: [...state.readChapterIds, chapterId]
  }, expectedReset);
}

// Separate from resetReaderSettings: never remove reader preferences.
export function resetProgress() {
  const revision = nextPositionRevision();
  return updateState({ positionRevision: revision, resetRevision: revision, currentChapterId: null, currentChapterNumber: null,
    lastScrollTop: 0, readingAnchor: null, readChapterIds: [], contentsScrollTop: 0 });
}
