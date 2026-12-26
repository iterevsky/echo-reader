import { getState, updateState } from '../core/storage.js';

import { loadEditionCatalog } from '../core/offline.js';
const RANGE_SIZE = 25;

export function createContentsScreen(root, onOpenChapter) {
  const list = root.querySelector('#chapter-list');
  const scrollArea = root.querySelector('#contents-scroll');
  const rangeNav = root.querySelector('[data-range-nav]');
  const loadingMessage = root.querySelector('[data-contents-loading]');
  const densityButtons = [...root.querySelectorAll('[data-density]')];
  const menus = [...root.querySelectorAll('details')];
  function closeMenus(except = null) { menus.forEach(menu => { if(menu !== except) menu.open = false; }); }
  menus.forEach(menu => menu.addEventListener('toggle', () => { if(menu.open) closeMenus(menu); }));
  root.addEventListener('pointerdown', event => { if(!event.target.closest('details')) closeMenus(); });
  root.addEventListener('keydown', event => { if(event.key==='Escape') { const open=menus.find(menu=>menu.open); if(open){open.open=false;open.querySelector('summary').focus();event.preventDefault();} } });
  root.querySelector('[data-install]')?.addEventListener('click', () => closeMenus());

  let chapters = [];
  let initialized = false;
  let scrollSaveTimer = null;
  let activeRangeStart = null;
  let pinnedRow = null;

  // Просторный список переносит исходную фразу сам. В однострочных
  // режимах сокращаем её по границе слова с учётом фактического шрифта.
  let titleFitFrame = 0;
  function fitTitles() {
    const titles = list.querySelectorAll('.chapter-title');
    for (const title of titles) {
      const full = title.dataset.fullTitle;
      if (title.textContent !== full) title.textContent = full;
    }
    if (root.dataset.density === 'spacious') return;

    // Сначала меняем строки, затем замеряем все сразу. Так браузеру
    // не требуется заново рассчитывать вёрстку для каждого слова.
    const range = document.createRange();
    const fits = (title, width) => {
      range.selectNodeContents(title);
      return range.getBoundingClientRect().width <= width;
    };
    let pending = [];
    for (const title of titles) {
      const width = title.getBoundingClientRect().width;
      if (width <= 0 || fits(title, width)) continue;
      const words = title.dataset.fullTitle.trim().split(/\s+/u);
      pending.push({ title, width, words, low: 0, high: words.length - 1 });
    }
    const shorten = (item, count) => item.words.slice(0, count).join(' ') + '…';
    const clipped = pending;
    while (pending.length) {
      for (const item of pending) {
        item.mid = Math.ceil((item.low + item.high) / 2);
        item.title.textContent = shorten(item, item.mid);
      }
      pending = pending.filter(item => {
        if (fits(item.title, item.width)) item.low = item.mid;
        else item.high = item.mid - 1;
        return item.low < item.high;
      });
    }
    for (const item of clipped) item.title.textContent = shorten(item, item.low);
  }
  function scheduleTitleFit() {
    if (titleFitFrame) cancelAnimationFrame(titleFitFrame);
    titleFitFrame = requestAnimationFrame(() => { titleFitFrame = 0; fitTitles(); });
  }
  if (typeof ResizeObserver !== 'undefined') {
    new ResizeObserver(scheduleTitleFit).observe(list);
  }
  window.addEventListener('resize', scheduleTitleFit, { passive: true });
  document.fonts?.ready.then(scheduleTitleFit);

  function setDensity(density) {
    if (!['compact','normal','spacious'].includes(density)) return;
    const changed = root.dataset.density !== density;
    const anchor = changed && firstVisibleRow();
    const offset = anchor && rowOffset(anchor);
    root.dataset.density = density;

    if (anchor) {
      fitTitles();
      // У частично скрытой строки после уменьшения высоты должна
      // остаться видимой хотя бы та часть, по которой определяем диапазон.
      const minOffset = 9 - anchor.getBoundingClientRect().height;
      scrollArea.scrollTop += rowOffset(anchor) - Math.max(offset, minOffset);
      if (pinnedRow && rowIsVisible(pinnedRow.row)) pinRow(pinnedRow.row);
    }

    densityButtons.forEach((button) => {
      button.setAttribute(
        'aria-pressed',
        String(button.dataset.density === density)
      );
    });

    if(getState().density !== density) updateState({ density });
    const control=document.querySelector('[data-settings-density]');if(control)control.value=density;
    updateRangeFromScroll();
  }

  function updateCurrentAndReadStates() {
    const state = getState();

    list.querySelectorAll('[data-chapter-id]').forEach((button) => {
      const isCurrent = button.dataset.chapterId === state.currentChapterId;
      const isRead = state.readChapterIds.includes(button.dataset.chapterId);

      button.classList.toggle('is-current', isCurrent);
      button.classList.toggle('is-read', isRead);
      const chapter=chapters.find(c=>c.id===button.dataset.chapterId);
      if(chapter)button.setAttribute('aria-label', `Глава ${chapter.number}. ${chapter.title}${isRead?', прочитана':''}`);

      if (isCurrent) {
        button.setAttribute('aria-current', 'page');
      } else {
        button.removeAttribute('aria-current');
      }
    });
  }

  function setActiveRange(start) {
    if (activeRangeStart === start) return;
    activeRangeStart = start;

    rangeNav.querySelectorAll('[data-range-start]').forEach((button) => {
      const active = Number(button.dataset.rangeStart) === start;
      button.classList.toggle('is-active', active);
      button.setAttribute('aria-current', active ? 'true' : 'false');
      if(active){const b=button.getBoundingClientRect(),n=rangeNav.getBoundingClientRect();if(b.left<n.left)rangeNav.scrollLeft+=b.left-n.left;else if(b.right>n.right)rangeNav.scrollLeft+=b.right-n.right;}
    });
  }

  function rowOffset(row) {
    return row.getBoundingClientRect().top - scrollArea.getBoundingClientRect().top;
  }

  function rowIsVisible(row) {
    const viewport = scrollArea.getBoundingClientRect();
    const rect = row.getBoundingClientRect();
    return rect.top >= viewport.top - 1 && rect.bottom <= viewport.bottom + 1;
  }

  function firstVisibleRow() {
    const top = scrollArea.getBoundingClientRect().top;
    for (const row of list.children) {
      if (row.getBoundingClientRect().bottom > top + 8) return row;
    }
    return null;
  }

  function rangeStart(number) {
    return Math.floor((number - 1) / RANGE_SIZE) * RANGE_SIZE + 1;
  }

  // Событие scroll после программного перехода приходит асинхронно.
  // Пока читатель не сдвинул список, показываем диапазон выбранной главы.
  function pinRow(row) {
    pinnedRow = { row, top: scrollArea.scrollTop };
    setActiveRange(rangeStart(Number(row.dataset.chapterNumber)));
  }

  function updateRangeFromScroll() {
    if (!chapters.length || !list.children.length) return;
    if (pinnedRow?.top === scrollArea.scrollTop) return;
    pinnedRow = null;
    const remaining = scrollArea.scrollHeight - scrollArea.clientHeight - scrollArea.scrollTop;
    if (scrollArea.scrollTop > 0 && remaining < 3) {
      setActiveRange(rangeStart(chapters.at(-1).number));
      return;
    }
    const row = firstVisibleRow();
    if (row) setActiveRange(rangeStart(Number(row.dataset.chapterNumber)));
  }

  list.addEventListener('focusin', event => {
    const row = event.target.closest('.chapter-row');
    if (!row || !event.target.matches(':focus-visible')) return;
    if (!rowIsVisible(row)) row.scrollIntoView({ block: 'nearest', behavior: 'instant' });
    pinRow(row);
  });

  function buildRanges() {
    rangeNav.replaceChildren();
    activeRangeStart=null;

    for (let start = 1; start <= chapters.length; start += RANGE_SIZE) {
      const end = Math.min(start + RANGE_SIZE - 1, chapters.length);
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'range-button';
      button.dataset.rangeStart = String(start);
      button.textContent = `${start}–${end}`;
      button.setAttribute('aria-label', `Главы с ${start} по ${end}`);

      button.addEventListener('click', () => {
        const target = list.querySelector(`[data-chapter-number="${start}"]`);
        if (!target) return;
        // Глава и фокус меняются одновременно, даже если читатель
        // сразу же открывает меню плотности или нажимает Tab.
        scrollArea.scrollTop += rowOffset(target);
        target.querySelector('button').focus({ preventScroll: true });
        pinRow(target);
      });

      rangeNav.append(button);
    }
  }

  function renderChapters() {
    const fragment = document.createDocumentFragment();

    chapters.forEach((chapter) => {
      const item = document.createElement('li');
      item.className = 'chapter-row';
      item.dataset.chapterNumber = String(chapter.number);

      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'chapter-entry';
      button.dataset.chapterId = chapter.id;
      button.setAttribute('aria-label', `Глава ${chapter.number}. ${chapter.title}`);

      const number = document.createElement('span');
      number.className = 'chapter-number';
      number.textContent = String(chapter.number).padStart(2, '0');
      number.setAttribute('aria-hidden', 'true');

      const title = document.createElement('span');
      title.className = 'chapter-title';
      title.dataset.fullTitle = chapter.title;
      title.textContent = chapter.title;
      button.title = chapter.title;

      button.append(number, title);
      button.addEventListener('click', () => onOpenChapter(chapter));
      item.append(button);
      fragment.append(item);
    });

    list.replaceChildren(fragment);
    fitTitles();
    loadingMessage.hidden = true;
    buildRanges();
    updateCurrentAndReadStates();
    updateRangeFromScroll();
  }

  async function initialize() {
    if (initialized) return chapters;

    loadingMessage.hidden = false;
    loadingMessage.textContent = 'Загружаем содержание…';

    const catalog = await loadEditionCatalog();
    if (!catalog || !Array.isArray(catalog.chapters) || catalog.chapters.length === 0) {
      throw new Error('Каталог глав пуст или имеет неверный формат.');
    }

    const seenIds = new Set();
    const seenNumbers = new Set();

    chapters = catalog.chapters.map((chapter) => {
      if (
        !chapter ||
        typeof chapter.id !== 'string' ||
        !Number.isInteger(chapter.number) ||
        typeof chapter.title !== 'string' ||
        typeof chapter.file !== 'string'
      ) {
        throw new Error('В каталоге обнаружена запись главы с неверными полями.');
      }

      if (seenIds.has(chapter.id) || seenNumbers.has(chapter.number)) {
        throw new Error('В каталоге обнаружены повторяющиеся ID или номера глав.');
      }

      seenIds.add(chapter.id);
      seenNumbers.add(chapter.number);
      return chapter;
    }).sort((a, b) => a.number - b.number);

    initialized = true;

    const state = getState();
    setDensity(state.density);
    renderChapters();
    scrollArea.scrollTop = state.contentsScrollTop;
    updateRangeFromScroll();

    return chapters;
  }

  function show({ preserveScroll = false } = {}) {
    setDensity(getState().density);
    root.inert = false;
    root.setAttribute('aria-hidden', 'false');
    root.classList.add('is-active');
    fitTitles();
    updateCurrentAndReadStates();
    const id = getState().currentChapterId;
    const current = [...list.querySelectorAll('[data-chapter-id]')].find(button => button.dataset.chapterId === id);
    if (current && !preserveScroll) {
      const row = current.closest('.chapter-row');
      scrollArea.scrollTop += rowOffset(row) - (scrollArea.clientHeight - row.getBoundingClientRect().height) / 2;
      current.focus({ preventScroll: true });
      pinRow(row);
    } else if (!preserveScroll) scrollArea.focus({preventScroll:true});
    updateRangeFromScroll();
  }

  function hide() {
    closeMenus();
    root.classList.remove('is-active');
    root.setAttribute('aria-hidden', 'true');
    root.inert = true;
  }

  function refreshState() {
    updateCurrentAndReadStates();
  }

  function getChapters() {
    return chapters;
  }

  densityButtons.forEach((button) => {
    button.addEventListener('click', () => {setDensity(button.dataset.density);const menu=button.closest('details');if(menu){menu.open=false;menu.querySelector('summary').focus({preventScroll:true});}});
  });

  scrollArea.addEventListener('scroll', () => {
    if (!root.classList.contains('is-active')) return;
    updateRangeFromScroll();

    if (scrollSaveTimer !== null) {
      window.clearTimeout(scrollSaveTimer);
    }

    scrollSaveTimer = window.setTimeout(() => {
      updateState({ contentsScrollTop: scrollArea.scrollTop });
      scrollSaveTimer = null;
    }, 180);
  }, { passive: true });

  window.addEventListener('pagehide', () => {
    if (scrollSaveTimer === null) return;
    window.clearTimeout(scrollSaveTimer);
    scrollSaveTimer = null;
    updateState({ contentsScrollTop: scrollArea.scrollTop });
  });

  return {
    initialize,
    setDensity,
    closeMenus,
    show,
    hide,
    refreshState,
    getChapters
  };
}
