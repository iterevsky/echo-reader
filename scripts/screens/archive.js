import { getState } from '../core/storage.js';
import { soundEnabled } from '../core/artistic-engine.js';

const REQUIRED_CHAPTER = 'chapter-079';
const posterURL = new URL('../../assets/illustrations/moryatnik-poster.webp', import.meta.url).href;
const videoURL = new URL('../../assets/video/moryatnik.mp4?v=3', import.meta.url).href;
export const archiveIsUnlocked = (ids = []) => Array.isArray(ids) && ids.includes(REQUIRED_CHAPTER);

const OFFLINE_MESSAGE = 'Для просмотра нужен интернет. Читать можно и без него.';
const PLAY_MESSAGE = 'Не удалось открыть видео. Попробуйте ещё раз.';
const PLAY_ICON = 'M9 5v14l11-7z';
const PAUSE_ICON = 'M9 5v14M15 5v14';
const MUTE_ICON = 'M3 9h4l5-4v14l-5-4H3zM16 10l4 4m0-4-4 4';
const SOUND_ICON = 'M3 9h4l5-4v14l-5-4H3zM16 9a4 4 0 0 1 0 6m2-8a7 7 0 0 1 0 10';
const FULL_ICON = 'M5 9V5h4m6 0h4v4m0 6v4h-4m-6 0H5v-4';
const EXIT_ICON = 'M9 5v4H5m10-4v4h4m0 6h-4v4m-6 0v-4H5';

function formatTime(seconds) {
  const n = Math.max(0, Math.floor(seconds));
  return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
}

function label(button, text) {
  button.setAttribute('aria-label', text);
  button.title = text;
}

export function createArchive(dialog, { onClose, cue }) {
  if (!dialog) throw new Error('Не найден экран архива');
  const find = name => dialog.querySelector('[data-archive-' + name + ']');
  const card = find('card');
  const empty = find('empty');
  const stage = find('stage');
  const poster = find('poster');
  const video = find('video');
  const play = find('play');
  const transport = find('transport');
  const toggle = find('toggle');
  const toggleIcon = find('toggle-icon');
  const seek = find('seek');
  const time = find('time');
  const mute = find('mute');
  const muteIcon = find('mute-icon');
  const volume = find('volume');
  const fullscreen = find('fullscreen');
  const fullscreenIcon = find('fullscreen-icon');
  const end = find('end');
  const replay = find('replay');
  const notice = find('message');
  const close = find('close');
  let trigger = null;
  let hideTimer;
  let playbackEpoch = 0;
  let lastVolume = 65;
  let nativeControls = false;

  const unlocked = () => archiveIsUnlocked(getState().readChapterIds);
  const active = () => dialog.open && video.hasAttribute('src');
  const documentFullscreen = () => document.fullscreenElement === stage;

  function refreshCue(chapterId) {
    if (!cue) return;
    cue.hidden = chapterId !== REQUIRED_CHAPTER || !unlocked();
    cue.closest('.reader-footer')?.classList.toggle('reader-footer--archive', !cue.hidden);
  }

  function revealControls() {
    window.clearTimeout(hideTimer);
    stage.dataset.controls = 'visible';
    if (stage.dataset.state === 'playing') {
      hideTimer = window.setTimeout(() => { stage.dataset.controls = 'hidden'; }, 2600);
    }
  }

  function renderPlayback(state) {
    stage.dataset.state = state;
    play.hidden = state !== 'poster' && state !== 'loading';
    play.disabled = state === 'loading';
    poster.hidden = !['poster', 'loading'].includes(state);
    video.hidden = state === 'poster';
    transport.hidden = nativeControls || !['playing', 'paused'].includes(state);
    end.hidden = state !== 'ended';
    const playing = state === 'playing';
    label(toggle, playing ? 'Пауза' : 'Продолжить');
    toggleIcon.setAttribute('d', playing ? PAUSE_ICON : PLAY_ICON);
    revealControls();
  }

  function setVolume(percent) {
    const next = Math.min(100, Math.max(0, Math.round(percent))) / 100;
    try { video.volume = next; } catch {}
    // На iPhone громкостью управляют кнопки устройства, а mute остаётся программным.
    if (Math.abs(video.volume - next) > 0.01) volume.hidden = true;
  }

  function syncAudio() {
    const muted = video.muted || video.volume === 0;
    label(mute, muted ? 'Включить звук' : 'Выключить звук');
    muteIcon.setAttribute('d', muted ? MUTE_ICON : SOUND_ICON);
    volume.value = String(Math.round(video.volume * 100));
    volume.setAttribute('aria-valuetext', volume.value + '%');
  }

  function syncTime() {
    const ready = Number.isFinite(video.duration) && video.duration > 0;
    const current = Number.isFinite(video.currentTime) ? video.currentTime : 0;
    seek.disabled = !ready;
    seek.max = ready ? String(video.duration) : '40';
    seek.value = String(current);
    time.textContent = formatTime(current);
    seek.setAttribute('aria-valuetext', formatTime(current) + ' из ' + formatTime(ready ? video.duration : 40));
  }

  function syncFullscreen() {
    const expanded = documentFullscreen() || !!video.webkitDisplayingFullscreen || dialog.classList.contains('echo-archive--expanded');
    label(fullscreen, expanded ? 'Свернуть экран' : 'На весь экран');
    fullscreenIcon.setAttribute('d', expanded ? EXIT_ICON : FULL_ICON);
    revealControls();
  }

  function leaveFullscreen() {
    if (documentFullscreen()) {
      try { document.exitFullscreen()?.catch(() => {}); } catch {}
    } else if (video.webkitDisplayingFullscreen) {
      try { video.webkitExitFullscreen(); } catch {}
    }
    dialog.classList.remove('echo-archive--expanded');
    syncFullscreen();
  }

  function resetPlayback() {
    playbackEpoch += 1;
    const wasLoaded = video.hasAttribute('src');
    video.pause();
    leaveFullscreen();
    video.removeAttribute('src');
    video.removeAttribute('poster');
    video.controls = false;
    nativeControls = false;
    if (wasLoaded) video.load();
    notice.textContent = '';
    renderPlayback('poster');
    syncTime();
  }

  function failPlayback() {
    if (!active()) return;
    resetPlayback();
    notice.textContent = navigator.onLine === false ? OFFLINE_MESSAGE : PLAY_MESSAGE;
    play.focus({ preventScroll: true });
  }

  function requestPlayback() {
    const epoch = ++playbackEpoch;
    const fallback = error => {
      if (!active() || epoch !== playbackEpoch) return;
      if (error?.name === 'NotAllowedError') {
        nativeControls = true;
        video.poster = posterURL;
        video.controls = true;
        notice.textContent = '';
        renderPlayback('paused');
        video.focus({ preventScroll: true });
      } else {
        failPlayback();
      }
    };
    try { video.play()?.catch(fallback); }
    catch (error) { fallback(error); }
  }

  play.addEventListener('click', () => {
    if (!dialog.open || !unlocked() || stage.dataset.state !== 'poster') return;
    if (navigator.onLine === false) { notice.textContent = OFFLINE_MESSAGE; return; }
    const settings = getState().readerSettings;
    lastVolume = settings.audioVolume || 65;
    volume.hidden = false;
    setVolume(settings.audioVolume);
    video.muted = !soundEnabled(settings) || settings.audioVolume === 0;
    syncAudio();
    video.src = videoURL;
    notice.textContent = 'Загрузка…';
    renderPlayback('loading');
    requestPlayback();
  });

  video.addEventListener('playing', () => {
    if (!active()) return;
    const initial = stage.dataset.state === 'loading';
    const replaying = stage.dataset.state === 'ended';
    const shouldFocus = initial ? !stage.contains(document.activeElement) && document.activeElement !== close
      : replaying && end.contains(document.activeElement);
    notice.textContent = '';
    renderPlayback('playing');
    if (!nativeControls && (shouldFocus || document.activeElement === play)) toggle.focus({ preventScroll: true });
  });
  video.addEventListener('pause', () => {
    if (active() && !video.ended && stage.dataset.state === 'playing') renderPlayback('paused');
  });
  video.addEventListener('ended', () => {
    if (!active()) return;
    const shouldFocus = stage.contains(document.activeElement);
    renderPlayback('ended');
    syncTime();
    if (shouldFocus) replay.focus({ preventScroll: true });
  });
  video.addEventListener('error', () => { if (video.error) failPlayback(); });
  video.addEventListener('loadedmetadata', syncTime);
  video.addEventListener('durationchange', syncTime);
  video.addEventListener('timeupdate', syncTime);
  video.addEventListener('volumechange', syncAudio);
  video.addEventListener('click', () => { if (!nativeControls) revealControls(); });
  video.addEventListener('webkitbeginfullscreen', syncFullscreen);
  video.addEventListener('webkitendfullscreen', syncFullscreen);
  document.addEventListener('fullscreenchange', syncFullscreen);
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && active()) video.pause();
  });
  stage.addEventListener('pointermove', revealControls);
  stage.addEventListener('focusin', revealControls);

  toggle.addEventListener('click', () => {
    if (!active()) return;
    if (video.paused) requestPlayback();
    else video.pause();
  });
  seek.addEventListener('input', () => {
    if (!active() || seek.disabled) return;
    video.currentTime = Number(seek.value);
    syncTime();
    revealControls();
  });
  volume.addEventListener('input', () => {
    if (!active()) return;
    const percent = Number(volume.value);
    if (percent > 0) lastVolume = percent;
    setVolume(percent);
    syncAudio();
    revealControls();
  });
  mute.addEventListener('click', () => {
    if (!active()) return;
    if (video.muted || video.volume === 0) {
      if (video.volume === 0) setVolume(lastVolume);
      video.muted = false;
    } else {
      video.muted = true;
    }
    syncAudio();
    revealControls();
  });
  fullscreen.addEventListener('click', () => {
    if (!active()) return;
    if (documentFullscreen() || video.webkitDisplayingFullscreen || dialog.classList.contains('echo-archive--expanded')) {
      leaveFullscreen();
      return;
    }
    const expandInline = () => {
      if (!active()) return;
      dialog.classList.add('echo-archive--expanded');
      syncFullscreen();
    };
    if (stage.requestFullscreen && document.fullscreenEnabled) {
      try { stage.requestFullscreen()?.catch(expandInline); }
      catch { expandInline(); }
    } else if (video.webkitEnterFullscreen && video.webkitSupportsFullscreen) {
      try { video.webkitEnterFullscreen(); }
      catch { expandInline(); }
    } else expandInline();
  });
  replay.addEventListener('click', () => {
    if (!active()) return;
    video.currentTime = 0;
    requestPlayback();
  });
  find('return').addEventListener('click', onClose);
  close.addEventListener('click', onClose);
  dialog.addEventListener('cancel', event => {
    event.preventDefault();
    if (documentFullscreen() || video.webkitDisplayingFullscreen || dialog.classList.contains('echo-archive--expanded')) leaveFullscreen();
    else onClose();
  });

  return {
    setTrigger(button) { trigger = button.closest('details')?.querySelector('summary') || button; },
    refreshCue,
    isOpen: () => dialog.open,
    show() {
      const visible = unlocked();
      card.hidden = !visible;
      empty.hidden = visible;
      if (visible) poster.src = posterURL;
      else poster.removeAttribute('src');
      if (!dialog.open) dialog.showModal();
      dialog.querySelector('#echo-archive-title').focus({ preventScroll: true });
    },
    hide() {
      const restore = trigger;
      trigger = null;
      if (!dialog.open) return;
      resetPlayback();
      dialog.close();
      if (restore?.isConnected) restore.focus({ preventScroll: true });
    }
  };
}
