/* ЭХО · оптические кольца в воде, без звука и изменения исходного PNG. */
const REDUCED = '(prefers-reduced-motion: reduce)';
const WAVE_MS = 2500;
const WATER = { x0: .79, x1: .985, y0: .606, y1: .82 };

// Координаты реального изображения при object-fit:cover и position:50% 45%.
export function photoGeometry(w, h, iw, ih) {
  if (!(w > 0 && h > 0 && iw > 0 && ih > 0)) return null;
  const scale = Math.max(w / iw, h / ih);
  const width = iw * scale, height = ih * scale;
  return { x: (w - width) * .5, y: (h - height) * .45, width, height };
}
export function waterGeometry(w, h, g) {
  if (!g) return null;
  const left = Math.max(1, g.x + WATER.x0 * g.width);
  const right = Math.min(w - 1, g.x + WATER.x1 * g.width);
  const top = Math.max(1, g.y + WATER.y0 * g.height);
  const bottom = Math.min(h - 1, g.y + WATER.y1 * g.height);
  if (right - left < 22 || bottom - top < 22) return null;
  return { left, right, top, bottom, x: (left + right) / 2,
    y: top + (bottom - top) * .43, radius: Math.min((right - left) * .46, 70) };
}
export function createSplashEffects(splash, button) {
  const image = splash.querySelector('.splash__image');
  const canvas = splash.querySelector('.splash__ripples');
  let ctx = null;
  try { ctx = canvas?.getContext('2d', { alpha: true }); } catch { /* CSS only */ }
  const motion = window.matchMedia(REDUCED);
  let running = false, departing = false, timer = 0, raf = 0;
  let w = 0, h = 0, dpr = 1, geometry = null, water = null;
  let waveStarted = null;
  const visible = () => running && !document.hidden && !splash.hidden && !motion.matches;
  function clear() { if (ctx) ctx.clearRect(0, 0, w, h); }
  function cancelWave() {
    if (timer) window.clearTimeout(timer);
    if (raf) window.cancelAnimationFrame(raf);
    timer = raf = 0; waveStarted = null; clear();
  }
  function measure() {
    if (!canvas || !ctx || !image) return;
    w = canvas.clientWidth; h = canvas.clientHeight;
    if (!w || !h) { geometry = water = null; return; }
    dpr = Math.min(window.devicePixelRatio || 1, 1.5, 1200 / Math.max(w, h));
    canvas.width = Math.max(1, Math.round(w * dpr));
    canvas.height = Math.max(1, Math.round(h * dpr));
    ctx.setTransform(canvas.width / w, 0, 0, canvas.height / h, 0, 0);
    geometry = photoGeometry(w, h, image.naturalWidth, image.naturalHeight);
    water = waterGeometry(w, h, geometry);
  }
  function schedule(ms = 10500) {
    if (!visible() || departing || !ctx) return;
    if (timer) window.clearTimeout(timer);
    timer = window.setTimeout(() => { timer = 0; ripple(); }, ms);
  }
  function ellipsePath(cx, cy, rx, ry, phase) {
    // Небольшая естественная асимметрия, без случайного цифрового шума.
    for (let i = 0; i <= 64; i++) {
      const a = i * Math.PI * 2 / 64;
      const k = 1 + .035 * Math.sin(3 * a + phase) + .022 * Math.sin(5 * a - phase);
      const x = cx + Math.cos(a) * rx * k;
      const y = cy + Math.sin(a) * ry * k;
      if (!i) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.closePath();
  }
  function frame(now) {
    raf = 0;
    if (!visible() || !water || !geometry || !ctx) { cancelWave(); return; }
    if (waveStarted === null) waveStarted = now;
    const elapsed = now - waveStarted;
    clear();
    if (elapsed >= WAVE_MS) { waveStarted = null; schedule(); return; }
    const a = water, g = geometry;
    ctx.save(); ctx.beginPath(); ctx.rect(a.left, a.top, a.right-a.left, a.bottom-a.top); ctx.clip();
    for (let i = 0; i < 3; i++) {
      const t = (elapsed - i * 270) / 1800;
      if (t <= 0 || t >= 1) continue;
      const alpha = Math.pow(Math.sin(Math.PI * t), 1.35) * (1 - i * .17);
      const rx = 3 + a.radius * t, ry = rx * .29;
      const band = 1.0 + t * 1.3;
      const phase = t * 1.3 + i;
      // Повторный сэмпл исходного изображения только внутри тонкой полосы:
      // локальное смещение отражения, без деформации персонажа или всего кадра.
      ctx.save(); ctx.beginPath();
      ellipsePath(a.x, a.y, rx + band, ry + band * .6, phase);
      ellipsePath(a.x, a.y, Math.max(1, rx-band), Math.max(.5, ry-band*.6), phase);
      ctx.clip('evenodd');
      ctx.globalAlpha = alpha * .8;
      try { ctx.drawImage(image, g.x, g.y + 1.9 * alpha, g.width, g.height); } catch { /* rings remain */ }
      ctx.restore();
      ctx.beginPath(); ellipsePath(a.x, a.y, rx, ry, phase);
      ctx.strokeStyle = `rgba(255,238,210,${alpha * .36})`;
      ctx.lineWidth = .65; ctx.stroke();
      ctx.beginPath(); ellipsePath(a.x, a.y + 1.15, rx, ry, phase);
      ctx.strokeStyle = `rgba(28,35,41,${alpha * .22})`;
      ctx.lineWidth = .65; ctx.stroke();
    }
    ctx.restore();
    raf = window.requestAnimationFrame(frame);
  }
  function ripple() {
    if (!visible() || !ctx || !water || !geometry || !image?.complete) { schedule(); return; }
    cancelWave();
    raf = window.requestAnimationFrame(frame);
  }
  function sync() {
    splash.dataset.motion = visible() ? 'running' : 'paused';
    cancelWave();
    if (visible()) { measure(); schedule(3600); }
  }
  function start() {
    running = true; departing = false; sync();
  }
  function stop() {
    running = false; departing = false; sync();
  }
  function depart() {
    departing = true;
    if (timer) window.clearTimeout(timer);
    timer = 0;
    // Последняя волна запускается при касании; общий fade её естественно гасит.
    if (!raf) ripple();
  }
  button.addEventListener('pointerdown', () => { if (!departing) ripple(); }, { passive: true });
  document.addEventListener('visibilitychange', sync);
  if (motion.addEventListener) motion.addEventListener('change', sync);
  else motion.addListener?.(sync);
  image?.addEventListener('load', () => { if (running) { measure(); if (!departing) schedule(3600); } });
  window.addEventListener('resize', () => { if (running) { cancelWave(); measure(); schedule(3600); } }, { passive: true });
  return { start, stop, depart, reducedMotion: () => motion.matches };
}
