import { getState, resetProgress } from './storage.js';
import { createSplashEffects } from './splash-v2.js';
import { createNavigation } from './navigation.js';
import { activatePendingContentVersion, registerServiceWorker, startOfflineManager, editionDownloadInfo, prefetchEditionChapter } from './offline.js';
import { createContentsScreen } from '../screens/contents.js';
import { createInfoScreen, isInfoRoute } from '../screens/info.js';
import { createArchive } from '../screens/archive.js';
import { createReaderScreen } from '../screens/reader.js';

(() => {
  'use strict';

  const splash = document.querySelector('[data-splash]');
  const tapButton = document.querySelector('[data-splash-action]');
  const title = document.querySelector('.splash__title');
  const contentsRoot = document.querySelector('#contents-screen');
  const readerRoot = document.querySelector('#reader-screen');
  const offlineStatus = document.querySelector('[data-offline-status]');

  if (!splash || !tapButton || !title || !contentsRoot || !readerRoot) {
    console.error('ЭХО: не удалось найти необходимые элементы приложения.');
    return;
  }

  const tapCommand = tapButton.querySelector('.splash__command');
  const splashEffects = createSplashEffects(splash, tapButton);
  let phase = 'waiting';
  let archive;
  let transitionTimer = null;
  let catalogPromise = null;
  let offlineManagerStarted = false;
  let pendingShellBuild = null;
  let shellReloading = false;
  let openingChapter = false;
  let navigationEpoch = 0;
  const navigation = createNavigation(route => { renderRoute(route).catch(showNavigationError); });
  const SHELL_BUILD = document.querySelector('meta[name="echo-build"]')?.content;
  const SHELL_RESUME_KEY = "echo-shell-resume-v1";
  const SHELL_RELOAD_KEY = "echo-shell-reload-v1";
  let shellResume = null;
  try {
    shellResume = JSON.parse(sessionStorage.getItem(SHELL_RESUME_KEY) || "null");
    sessionStorage.removeItem(SHELL_RESUME_KEY);
    if (shellResume?.build !== SHELL_BUILD || Date.now() - shellResume.time > 120000) shellResume = null;
  } catch { shellResume = null; }
  const pendingActivationPromise = activatePendingContentVersion();

  // Регистрация не блокирует заставку. Обновление UI и обновление текста независимы.
  const registrationPromise = registerServiceWorker();
  let checkInProgress = null;
  let lastUpdateCheck = 0;

  function applyShellUpdateIfSafe() {
    if (!pendingShellBuild || shellReloading || openingChapter || document.visibilityState !== 'visible') return;
    if (readerRoot.classList.contains('is-active') || archive?.isOpen()) return;
    const onSplash = !splash.hidden && (phase === 'waiting' || phase === 'title-visible');
    const onContents = splash.hidden && contentsRoot.classList.contains('is-active');
    if (!onSplash && !onContents) return;
    try {
      const guard = JSON.parse(sessionStorage.getItem(SHELL_RELOAD_KEY) || 'null');
      // Защита от циклической перезагрузки при рассинхронизации CDN.
      if (guard?.build === pendingShellBuild && Date.now() - guard.time < 120000) return;
      const time = Date.now();
      sessionStorage.setItem(SHELL_RELOAD_KEY, JSON.stringify({ build: pendingShellBuild, time }));
      sessionStorage.setItem(SHELL_RESUME_KEY, JSON.stringify({
        build: pendingShellBuild, time, screen: onContents ? 'contents' : phase
      }));
    } catch {
      // Если браузер запретил sessionStorage, не рискуем циклическим обновлением.
      return;
    }
    shellReloading = true;
    window.location.reload();
  }

  async function inspectController() {
    const controller = navigator.serviceWorker?.controller;
    if (!controller || !SHELL_BUILD) return;
    const build = await new Promise((resolve) => {
      const channel = new MessageChannel();
      const finish = (value) => {
        window.clearTimeout(timer);
        channel.port1.close();
        resolve(value);
      };
      const timer = window.setTimeout(() => finish(null), 1500);
      channel.port1.onmessage = (event) => finish(event.data?.build || null);
      try { controller.postMessage({ type: 'ECHO_GET_BUILD' }, [channel.port2]); }
      catch { finish(null); }
    });
    if (navigator.serviceWorker.controller !== controller) return;
    if (build && build !== SHELL_BUILD) pendingShellBuild = build;
    else if (build === SHELL_BUILD) pendingShellBuild = null;
    applyShellUpdateIfSafe();
  }

  function checkShellUpdate(force = false) {
    if (!('serviceWorker' in navigator) || document.visibilityState !== 'visible') return;
    // Возврат из фона проверяем сразу, частые focus-события объединяем.
    if (checkInProgress) return checkInProgress;
    if (!force && Date.now() - lastUpdateCheck < 10000) {
      return inspectController().catch(() => {});
    }
    lastUpdateCheck = Date.now();
    checkInProgress = (async () => {
      const registration = await registrationPromise;
      if (registration && navigator.onLine !== false) {
        await registration.update().catch(() => {});
      }
      await inspectController();
    })().catch(() => {}).finally(() => { checkInProgress = null; });
    return checkInProgress;
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      inspectController().catch(() => {});
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') checkShellUpdate(true);
    });
    window.addEventListener('pageshow', (event) => checkShellUpdate(event.persisted));
    window.addEventListener('focus', () => checkShellUpdate());
    window.addEventListener('online', () => checkShellUpdate(true));
    window.setInterval(() => checkShellUpdate(), 5 * 60 * 1000);
  }

  let reader;
  archive = createArchive(document.querySelector('[data-archive-dialog]'), {
    onClose: () => navigation.current()?.screen === 'archive' ? navigation.back() : archive.hide(),
    cue: readerRoot.querySelector('[data-archive-cue]')
  });
  document.querySelectorAll('[data-archive-open]').forEach(button => button.addEventListener('click', () => {
    if (openingChapter || document.querySelector('dialog[open]') || !['contents','reader'].includes(navigation.current()?.screen)) return;
    archive.setTrigger(button);
    contentsRoot.querySelector('[data-edition-menu]')?.removeAttribute('open');
    navigation.push('archive');
    renderRoute({screen:'archive'}).catch(showNavigationError);
  }));
  let resettingProgress=false;
  let infoOpen = false;
  let infoReturnScroll = null;
  let infoTrigger = null;
  let contentsSettingsReturn = false;
  const info = createInfoScreen(document.querySelector('#info-screen'), { onBack: () => navigation.back() });
  contentsRoot.querySelectorAll('[data-info-open]').forEach(button => button.addEventListener('click', () => {
    if (openingChapter || navigation.current()?.screen !== 'contents') return;
    infoReturnScroll = contentsRoot.querySelector('#contents-scroll').scrollTop;
    infoTrigger = button;
    contentsRoot.querySelector('[data-edition-menu]')?.removeAttribute('open');
    navigation.push(button.dataset.infoOpen);
    renderRoute({ screen: button.dataset.infoOpen }).catch(showNavigationError);
  }));

  const contentsSettingsButton=contentsRoot.querySelector('[data-contents-settings]');
  contentsSettingsButton.addEventListener('click',()=>{
    if(openingChapter||navigation.current()?.screen!=='contents')return;
    contents.closeMenus();navigation.push('contents-settings');
    renderRoute({screen:'contents-settings'}).catch(showNavigationError);
  });

  function showNavigationError(error) {
    console.error('ЭХО: ошибка навигации.', error);
    window.alert('Не удалось открыть книгу. ' + error.message);
  }

  const contents = createContentsScreen(contentsRoot, async chapter => {
    if (openingChapter || navigation.current()?.screen !== 'contents') return;
    const epoch = ++navigationEpoch;
    openingChapter = true;
    try {
      const { currentChapterId, readChapterIds, resetRevision } = getState();
      const firstEntry = !currentChapterId && !readChapterIds.length;
      const opened = await reader.openChapter(chapter, { restorePosition: true, resetRevision });
      if (!opened || epoch !== navigationEpoch) return;
      navigation.push('reader', chapter.id, resetRevision);
      contents.hide();
      reader.show({ firstEntry });
      phase = 'reading';
    } catch (error) {
      if (epoch === navigationEpoch) { reader.hide(); contents.show(); showNavigationError(error); }
    } finally {
      if (epoch === navigationEpoch) { openingChapter = false; applyShellUpdateIfSafe(); }
    }
  });

  reader = createReaderScreen(readerRoot, {
    onBack: () => navigation.back(),
    onSettingsOpen: () => {
      const chapter = reader.getCurrentChapter();
      if (chapter && navigation.current()?.screen === 'reader') {
        navigation.push('settings', chapter.id);
        reader.openSettings();
      }
    },
    onSettingsClose: () => {
      if (['settings','contents-settings'].includes(navigation.current()?.screen)) navigation.back();
      else reader.closeSettings();
    },
    onResetProgress: () => {
      const fromContents=reader.isContentsSettings();
      reader.discardProgress();resetProgress();contents.refreshState();archive.refreshCue(null);
      contentsRoot.querySelector('#contents-scroll').scrollTop=0;
      if(fromContents)contentsSettingsReturn=true;
      resettingProgress=true;navigation.back();
    },
    onCheckDownloads: async () => {
      const chapters=await ensureCatalog();
      await Promise.all([checkShellUpdate(true),startOfflineManager(chapters,offlineStatus)]);
    },
    onFullDownload: async () => startOfflineManager(await ensureCatalog(),offlineStatus,{full:true}),
    onDownloadInfo: editionDownloadInfo,
    onDensityChange: density=>contents.setDensity(density),
    onCurrentChapterChanged: chapter => {
      archive.refreshCue(chapter?.id || null);
      if(chapter)prefetchEditionChapter(chapter.id);
      contents.refreshState();
      if (navigation.current()?.screen === 'reader' && chapter) navigation.replace('reader', chapter.id);
    }
  });

  function hideSplashImmediately() {
    clearTimers();
    splashEffects.stop();
    splash.hidden = true;
    splash.inert = true;
  }

  function returnToSplash() {
    info.hide(); infoOpen = false;
    reader.hide();
    contents.hide();
    clearTimers();
    splash.hidden = false;
    splash.inert = false;
    splash.dataset.phase = 'waiting';
    splash.dataset.idle = '0';
    splash.querySelector('.splash__tap-hint')?.removeAttribute('hidden');
    title.setAttribute('aria-hidden', 'true');
    tapButton.disabled = false;
    tapCommand.textContent = 'Открыть книгу';
    phase = 'waiting';
    splashEffects.start();
  }

  async function renderRoute(route) {
    const epoch = ++navigationEpoch;
    openingChapter = false;
    if(resettingProgress){
      if(route.screen==='reader'){navigation.back();return;}
      resettingProgress=false;
      if(route.screen!=='contents'){navigation.replace('contents');route={screen:'contents'};}
    }
    // Восстановление истории не считается новым выбором главы.
    if (['reader', 'settings'].includes(route.screen) && route.resetRevision !== getState().resetRevision) {
      navigation.replace('contents');
      route = { screen: 'contents' };
    }
    if (route.screen === 'archive') { reader.setArchiveOpen(true);archive.show();return; }
    const returningFromArchive = archive.isOpen();
    if (returningFromArchive) {archive.hide();reader.setArchiveOpen(false);}
    const returningFromInfo = infoOpen;
    const returningFromContentsSettings = contentsSettingsReturn || reader.isContentsSettings();
    if(route.screen!=='contents-settings') contentsSettingsReturn=false;
    if (isInfoRoute(route.screen)) {
      reader.hide(); contents.hide(); hideSplashImmediately();
      infoOpen = true; info.show(route.screen); phase = 'info'; return;
    }
    info.hide(); infoOpen = false;
    if (route.screen === 'splash') { returnToSplash(); applyShellUpdateIfSafe(); return; }

    const chapter = reader.getCurrentChapter();
    if (['reader','settings'].includes(route.screen) && chapter?.id === route.chapterId &&
        readerRoot.classList.contains('is-active')) {
      if (route.screen === 'settings') reader.openSettings();
      else reader.closeSettings();
      phase = 'reading';
      return;
    }

    reader.hide();
    openingChapter = true;
    try {
      const chapters = await ensureCatalog();
      if (epoch !== navigationEpoch) return;
      hideSplashImmediately();
      if (route.screen === 'contents-settings') {
        contents.show({preserveScroll:true});
        contentsRoot.inert=true;contentsRoot.setAttribute('aria-hidden','true');
        contentsSettingsReturn=true;reader.showContentsSettings();phase='contents-settings';return;
      }
      if (route.screen === 'contents') {
        contents.show({ preserveScroll: returningFromInfo || returningFromContentsSettings || returningFromArchive });
        if(returningFromContentsSettings)contentsSettingsButton.focus({preventScroll:true});
        if (returningFromInfo) {
          if (infoReturnScroll !== null) contentsRoot.querySelector('#contents-scroll').scrollTop = infoReturnScroll;
          const target = infoTrigger?.closest('details')?.querySelector('summary') || infoTrigger;
          (target || contentsRoot.querySelector('summary'))?.focus({ preventScroll: true });
        }
        phase = 'contents';
        return;
      }
      const selected = chapters.find(item => item.id === route.chapterId);
      if (!selected) throw new Error('Глава отсутствует в каталоге.');
      const opened = await reader.openChapter(selected, {
        restorePosition: true, passive: route === navigation.initial, resetRevision: route.resetRevision
      });
      if (!opened || epoch !== navigationEpoch) return;
      contents.hide();
      reader.show();
      archive.refreshCue(selected.id);
      phase = 'reading';
      if (route.screen === 'settings') reader.openSettings();
    } catch (error) {
      if (epoch !== navigationEpoch) return;
      reader.hide();
      navigation.replace('contents');
      hideSplashImmediately();
      contents.show();
      phase = 'contents';
      showNavigationError(error);
    } finally {
      if (epoch === navigationEpoch) { openingChapter = false; applyShellUpdateIfSafe(); }
    }
  }

  async function ensureCatalog() {
    await pendingActivationPromise;

    if (!catalogPromise) {
      catalogPromise = contents.initialize()
        .then((chapters) => {
          reader.setChapters(chapters);
          if (!offlineManagerStarted) {
            offlineManagerStarted = true;
            startOfflineManager(chapters, offlineStatus).catch((error) => {
              console.warn('ЭХО: фоновая подготовка офлайн-доступа не удалась.', error);
            });
          }
          return chapters;
        })
        .catch((error) => {
          catalogPromise = null;
          throw error;
        });
    }

    return catalogPromise;
  }

  function clearTimers() {
    if (transitionTimer !== null) {
      window.clearTimeout(transitionTimer);
      transitionTimer = null;
    }
  }

  function showTitle() {
    if (phase !== 'waiting') return;

    phase = 'title-visible';
    splash.dataset.phase = 'title-visible';
    splash.dataset.idle = '0';

    title.setAttribute('aria-hidden', 'false');
    tapCommand.textContent = 'К содержанию';

    // Каталог подготавливается заранее, но не задерживает появление заставки.
    ensureCatalog().catch((error) => {
      console.error('ЭХО: не удалось подготовить каталог глав.', error);
    });

  }

  async function leaveSplash() {
    if (phase !== 'title-visible') return;
    const epoch = ++navigationEpoch;
    openingChapter = true;
    phase = 'preparing-destination';
    splashEffects.depart();
    splash.querySelector('.splash__tap-hint')?.setAttribute('hidden', '');
    clearTimers();
    tapButton.disabled = true;
    try {
      await ensureCatalog();
      if (epoch !== navigationEpoch) return;
      navigation.push('contents');
      reader.hide();
      contents.show();
      phase = 'leaving';
      splash.dataset.phase = 'leaving';
      tapCommand.textContent = '';
      transitionTimer = window.setTimeout(() => {
        if (epoch !== navigationEpoch) return;
        hideSplashImmediately();
        phase = readerRoot.classList.contains('is-active') ? 'reading' : 'contents';
        applyShellUpdateIfSafe();
      }, splashEffects.reducedMotion() ? 0 : 720);
    } catch (error) {
      if (epoch !== navigationEpoch) return;
      returnToSplash();
      showNavigationError(error);
    } finally {
      if (epoch === navigationEpoch) openingChapter = false;
    }
  }

  function handleSplashTap() {
    if (phase === 'waiting') { showTitle(); return; }
    if (phase === 'title-visible') leaveSplash();
  }

  tapButton.addEventListener('click', handleSplashTap);

  // Restore a managed history entry without creating duplicate history entries.
  const initialRoute = navigation.initial;
  if (initialRoute && initialRoute.screen !== 'splash') {
    renderRoute(initialRoute).catch(showNavigationError);
  } else if (shellResume?.screen === 'title-visible') {
    returnToSplash();
  } else if (shellResume?.screen === 'contents') {
    navigation.replace('contents');
    renderRoute({ screen: 'contents' }).catch(showNavigationError);
  } else {
    returnToSplash();
  }
  checkShellUpdate(true);

  const splashImage = document.querySelector('.splash__image');
  splashImage?.addEventListener('error', () => {
    console.error('ЭХО: не удалось загрузить splash-original.png. Проверь путь к изображению.');
  });

  console.info('ЭХО: приложение запущено.');
})();
