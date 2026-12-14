import { getState } from '../core/storage.js';

const REQUIRED_CHAPTER = 'chapter-079';
const posterURL = new URL('../../assets/illustrations/moryatnik-poster.webp', import.meta.url).href;
const videoURL = new URL('../../assets/video/moryatnik.mp4?v=1', import.meta.url).href;
export const archiveIsUnlocked = (ids = []) => Array.isArray(ids) && ids.includes(REQUIRED_CHAPTER);
const messageOffline = 'Этюд доступен с интернетом. Книга по-прежнему доступна для офлайн-чтения.';

export function createArchive(dialog, { onClose, cue }) {
  if (!dialog) throw new Error('Не найден экран архива');
  const card = dialog.querySelector('[data-archive-card]');
  const empty = dialog.querySelector('[data-archive-empty]');
  const poster = dialog.querySelector('[data-archive-poster]');
  const video = dialog.querySelector('[data-archive-video]');
  const play = dialog.querySelector('[data-archive-play]');
  const notice = dialog.querySelector('[data-archive-message]');
  let trigger = null;
  function unlocked() { return archiveIsUnlocked(getState().readChapterIds); }
  function refreshCue(chapterId) {
    if (!cue) return;
    cue.hidden = chapterId !== REQUIRED_CHAPTER || !unlocked();
    cue.closest('.reader-footer')?.classList.toggle('reader-footer--archive', !cue.hidden);
  }
  function resetPlayback() {
    const wasLoaded = video.hasAttribute('src');
    video.pause(); video.hidden = true; video.removeAttribute('src');
    if (wasLoaded) video.load();
    poster.hidden = false;
    play.hidden = false;
    notice.textContent = '';
  }
  function failPlayback() {
    if (!dialog.open || !video.hasAttribute('src')) return;
    resetPlayback();
    notice.textContent = navigator.onLine === false ? messageOffline : 'Не удалось открыть видео. Попробуйте ещё раз.';
    play.focus({preventScroll:true});
  }
  video.addEventListener('error', failPlayback);
  play.addEventListener('click', () => {
    if (!dialog.open || !unlocked()) return;
    if (navigator.onLine === false) { notice.textContent = messageOffline; return; }
    notice.textContent = '';
    video.src = videoURL;
    video.hidden = false; poster.hidden = true; play.hidden = true;
    video.focus({preventScroll:true});
    // Controls remain usable if a browser declines programmatic playback.
    const pending = video.play();
    if (pending?.catch) pending.catch(() => {});
  });
  dialog.querySelector('[data-archive-close]').addEventListener('click',onClose);
  dialog.addEventListener('cancel', event => {event.preventDefault();onClose();});
  return {
    setTrigger(button) {trigger = button.closest('details')?.querySelector('summary') || button;},
    refreshCue,
    isOpen: () => dialog.open,
    show() {
      const visible = unlocked();
      card.hidden = !visible; empty.hidden = visible;
      if (visible) poster.src = posterURL;
      else poster.removeAttribute('src');
      if (!dialog.open) dialog.showModal();
      dialog.querySelector('#echo-archive-title').focus({preventScroll:true});
    },
    hide() {
      const restore = trigger;
      trigger = null;
      if (!dialog.open) return;
      dialog.close(); resetPlayback();
      if (restore?.isConnected) restore.focus({preventScroll:true});
    }
  };
}
