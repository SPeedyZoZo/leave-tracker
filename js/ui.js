// Small UI toolkit: escaping, icons, spring motion, rolling numbers, sheets, toasts, haptics.

export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------- springs ----------
// A damped spring sampled into a CSS linear() easing, so motion has real momentum.
const linearOK = typeof CSS !== 'undefined' && CSS.supports('transition-timing-function', 'linear(0, 1)');
export function spring(stiffness, damping, mass = 1) {
  let x = 0, v = 0, t = 0;
  const dt = 1 / 240, pts = [0];
  while (t < 2.5) {
    const a = (-stiffness * (x - 1) - damping * v) / mass;
    v += a * dt; x += v * dt; t += dt;
    pts.push(x);
    if (Math.abs(x - 1) < 0.0005 && Math.abs(v) < 0.005) break;
  }
  const n = 48, out = [];
  for (let i = 0; i <= n; i++) out.push(+pts[Math.round((i / n) * (pts.length - 1))].toFixed(4));
  out[n] = 1;
  return { easing: linearOK ? `linear(${out.join(', ')})` : 'cubic-bezier(.2,.9,.25,1.05)', duration: Math.round(t * 1000) };
}
export const SPRING = {
  sheet: spring(260, 30),   // calm, barely overshoots
  snap: spring(420, 34),    // quick UI changes
  pop: spring(520, 20),     // small elements that land
  roll: spring(180, 22),    // rolling digits
};
export function setSpringVars() {
  const r = document.documentElement.style;
  r.setProperty('--ease-sheet', SPRING.sheet.easing); r.setProperty('--dur-sheet', SPRING.sheet.duration + 'ms');
  r.setProperty('--ease-snap', SPRING.snap.easing); r.setProperty('--dur-snap', SPRING.snap.duration + 'ms');
  r.setProperty('--ease-pop', SPRING.pop.easing); r.setProperty('--dur-pop', SPRING.pop.duration + 'ms');
}
export function anim(el, frames, s = SPRING.snap, extra = {}) {
  if (!el?.animate) return null;
  if (reduced()) { frames = frames.map(f => ({ opacity: f.opacity ?? 1 })); }
  return el.animate(frames, { duration: s.duration, easing: s.easing, fill: 'none', ...extra });
}

// ---------- haptics ----------
let hapticLabel;
export function haptic(kind = 'light') {
  try {
    if (navigator.vibrate) { navigator.vibrate(kind === 'error' ? [12, 60, 12] : kind === 'success' ? [8, 40, 8] : 6); return; }
    // iOS Safari: toggling a native switch fires the Taptic Engine.
    if (!hapticLabel) {
      const i = document.createElement('input'); i.type = 'checkbox'; i.setAttribute('switch', ''); i.id = 'haptic-sw';
      const l = document.createElement('label'); l.htmlFor = 'haptic-sw';
      const box = document.createElement('div'); box.className = 'haptic-box'; box.append(i, l);
      document.body.append(box); hapticLabel = l;
    }
    hapticLabel.click();
  } catch { /* no haptics here */ }
}

// ---------- rolling numbers ----------
const prevNums = new Map();
export function odometer(el, value, key, { instant = false } = {}) {
  const str = String(value);
  const before = prevNums.get(key);
  prevNums.set(key, str);
  el.setAttribute('aria-label', str); el.setAttribute('role', 'text');
  el.innerHTML = [...str].map(ch => /\d/.test(ch)
    ? `<span class="odo-col" aria-hidden="true"><span class="odo-size">${ch}</span><span class="odo-strip">${'0123456789'.split('').map(d => `<span>${d}</span>`).join('')}</span></span>`
    : `<span class="odo-sym" aria-hidden="true">${esc(ch)}</span>`).join('');
  const cols = $$('.odo-col', el);
  const digits = [...str].filter(c => /\d/.test(c)).map(Number);
  const prevDigits = before ? [...before].filter(c => /\d/.test(c)).map(Number) : null;
  cols.forEach((c, i) => {
    const strip = c.lastElementChild, d = digits[i];
    strip.style.transform = `translateY(${-d}em)`;
    if (instant || before == null || before === str || reduced()) return;
    const fromIdx = prevDigits ? prevDigits[prevDigits.length - (digits.length - i)] : undefined;
    const from = fromIdx ?? (d > 4 ? 0 : 9);
    if (from === d) return;
    strip.animate([{ transform: `translateY(${-from}em)` }, { transform: `translateY(${-d}em)` }],
      { duration: SPRING.roll.duration + (cols.length - i) * 40, easing: SPRING.roll.easing, delay: (cols.length - 1 - i) * 30, fill: 'backwards' });
  });
}

// ---------- FLIP for re-ordered lists ----------
export function flipCapture(root) {
  const m = new Map();
  $$('[data-key]', root).forEach(e => m.set(e.dataset.key, e.getBoundingClientRect()));
  return m;
}
export function flipPlay(root, before) {
  if (reduced() || !before?.size) return;
  $$('[data-key]', root).forEach(e => {
    const was = before.get(e.dataset.key);
    const now = e.getBoundingClientRect();
    if (!was) { anim(e, [{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }], SPRING.pop); return; }
    const dy = was.top - now.top;
    if (Math.abs(dy) > 1) anim(e, [{ transform: `translateY(${dy}px)` }, { transform: 'none' }], SPRING.snap);
  });
}

// ---------- sheets ----------
const stack = [];
let popping = false;
addEventListener('popstate', () => {
  if (popping) { popping = false; return; }
  const top = stack[stack.length - 1];
  if (top) top.close({ fromHistory: true });
});
addEventListener('keydown', e => { if (e.key === 'Escape' && stack.length) stack[stack.length - 1].close(); });

export function openSheet({ cls = '', html = '', onClose, full = false } = {}) {
  const host = $('#sheets');
  const backdrop = document.createElement('div');
  backdrop.className = 'sheet-backdrop';
  const sheet = document.createElement('div');
  sheet.className = `sheet ${cls} ${full ? 'sheet-full' : ''}`;
  sheet.setAttribute('role', 'dialog'); sheet.setAttribute('aria-modal', 'true');
  sheet.innerHTML = `<div class="sheet-grab" aria-hidden="true"><i></i></div>${html}`;
  host.append(backdrop, sheet);
  const under = stack.length ? stack[stack.length - 1].el : $('#app');
  const api = { el: sheet, closed: false, close };
  stack.push(api);
  history.pushState({ sheet: stack.length }, '');
  document.documentElement.classList.add('has-sheet');

  anim(backdrop, [{ opacity: 0 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });
  anim(sheet, [{ transform: 'translateY(100%)' }, { transform: 'translateY(0)' }], SPRING.sheet);
  pushBack(under, true);

  backdrop.addEventListener('click', () => close());
  dragToDismiss(sheet, () => close());

  function close({ fromHistory = false } = {}) {
    if (api.closed) return;
    api.closed = true;
    stack.splice(stack.indexOf(api), 1);
    if (!fromHistory) { popping = true; history.back(); }
    if (!stack.length) document.documentElement.classList.remove('has-sheet');
    pushBack(under, false);
    const cur = getComputedStyle(sheet).transform;
    anim(backdrop, [{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: 'ease-in' }, { fill: 'forwards' });
    const a = anim(sheet, [{ transform: cur === 'none' ? 'translateY(0)' : cur }, { transform: 'translateY(105%)' }], { duration: 260, easing: 'cubic-bezier(.4,0,.8,.4)' }, { fill: 'forwards' });
    const done = () => { backdrop.remove(); sheet.remove(); };
    if (a) a.onfinish = done; else done();
    onClose?.();
  }
  return api;
}

function pushBack(el, on) {
  if (!el) return;
  const isApp = el.id === 'app';
  const to = on
    ? (isApp ? 'scale(.94) translateY(8px)' : 'scale(.96) translateY(-6px)')
    : 'none';
  el.classList.toggle('pushed', on);
  el.style.transition = `transform var(--dur-sheet) var(--ease-sheet), border-radius .3s, filter .3s`;
  el.style.transform = to;
  if (isApp) el.style.borderRadius = on ? '18px' : '';
}

function dragToDismiss(sheet, close) {
  let y0 = 0, dy = 0, t0 = 0, dragging = false, scroller = null;
  const start = (y, target) => {
    scroller = target.closest('.sheet-body');
    if (scroller && scroller.scrollTop > 0) return;
    if (target.closest('input, textarea, select, .no-drag')) return;
    y0 = y; dy = 0; t0 = performance.now(); dragging = true;
  };
  const move = (y, e) => {
    if (!dragging) return;
    dy = y - y0;
    if (scroller && dy < 0) { dragging = false; return; }
    if (dy > 4 && e.cancelable) e.preventDefault();
    sheet.style.transform = `translateY(${dy > 0 ? dy : dy / 4}px)`;
  };
  const end = () => {
    if (!dragging) return;
    dragging = false;
    const v = dy / Math.max(1, performance.now() - t0);
    if (dy > 140 || (v > 0.6 && dy > 30)) { close(); return; }
    const from = sheet.style.transform; sheet.style.transform = '';
    anim(sheet, [{ transform: from || 'none' }, { transform: 'translateY(0)' }], SPRING.sheet, { fill: 'none' });
  };
  sheet.addEventListener('touchstart', e => start(e.touches[0].clientY, e.target), { passive: true });
  sheet.addEventListener('touchmove', e => move(e.touches[0].clientY, e), { passive: false });
  sheet.addEventListener('touchend', end);
  sheet.addEventListener('touchcancel', end);
  const grab = sheet.querySelector('.sheet-grab');
  grab.addEventListener('pointerdown', e => { if (e.pointerType !== 'mouse') return; start(e.clientY, e.target); grab.setPointerCapture(e.pointerId); });
  grab.addEventListener('pointermove', e => { if (e.pointerType === 'mouse') move(e.clientY, e); });
  grab.addEventListener('pointerup', e => { if (e.pointerType === 'mouse') end(); });
}

export const topSheet = () => stack[stack.length - 1] || null;
export function closeAllSheets() { [...stack].reverse().forEach(s => s.close()); }

// ---------- toast ----------
let toastTimer;
export function toast(msg, { action, onAction, ms = 3800 } = {}) {
  const host = $('#toast');
  clearTimeout(toastTimer);
  host.innerHTML = `<div class="toast-pill" role="status"><span>${esc(msg)}</span>${action ? `<button type="button">${esc(action)}</button>` : ''}</div>`;
  const pill = host.firstElementChild;
  anim(pill, [{ opacity: 0, transform: 'translateY(16px) scale(.96)' }, { opacity: 1, transform: 'none' }], SPRING.pop);
  if (action) pill.querySelector('button').addEventListener('click', () => { onAction?.(); hide(); haptic(); });
  const hide = () => {
    const a = anim(pill, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(10px)' }], { duration: 180, easing: 'ease-in' }, { fill: 'forwards' });
    if (a) a.onfinish = () => pill.remove(); else pill.remove();
  };
  toastTimer = setTimeout(hide, ms);
}

// ---------- icons (hand-drawn 24px line set) ----------
const P = {
  sun: '<path d="M4 17h16M7 17a5 5 0 0 1 10 0"/><path d="M12 6.5V8M6.2 9.2l1 1M17.8 9.2l-1 1M3.5 13.5h1.6M18.9 13.5h1.6"/><path d="M8 20.5h8"/>',
  case: '<rect x="3.5" y="7.5" width="17" height="12" rx="3"/><path d="M9 7.5V6a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v1.5M3.5 12.5h17"/>',
  cal: '<rect x="3.5" y="5" width="17" height="15" rx="3.5"/><path d="M3.5 10h17M8 3v4M16 3v4"/>',
  pin: '<path d="M12 21s-6.5-5.6-6.5-11a6.5 6.5 0 0 1 13 0c0 5.4-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.3"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  gear: '<path d="M4 7.5h9M17 7.5h3M4 16.5h3M11 16.5h9"/><circle cx="15" cy="7.5" r="2.2"/><circle cx="9" cy="16.5" r="2.2"/>',
  chev: '<path d="m9.5 6 6 6-6 6"/>',
  back: '<path d="M14.5 6l-6 6 6 6"/>',
  x: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  cloud: '<path d="M7 18.5h10a4 4 0 0 0 .6-7.95A5.5 5.5 0 0 0 7 9.5a4.5 4.5 0 0 0 0 9z"/>',
  cloudOff: '<path d="M7 18.5h10M17.6 10.55A5.5 5.5 0 0 0 9.2 6.2M7 9.5a4.5 4.5 0 0 0 0 9M4 4l16 16"/>',
  phone: '<rect x="7" y="3" width="10" height="18" rx="2.5"/><path d="M11 17.5h2"/>',
  trash: '<path d="M4.5 7h15M9.5 7V5.5a1.5 1.5 0 0 1 1.5-1.5h2a1.5 1.5 0 0 1 1.5 1.5V7M6.5 7l.8 11.2a2 2 0 0 0 2 1.8h5.4a2 2 0 0 0 2-1.8L17.5 7"/>',
  bridge: '<path d="M3 15c3-5 15-5 18 0M3 15v4M21 15v4M8 12v7M16 12v7M12 11v8M3 19h18"/>',
  note: '<path d="M5 4.5h14M5 9.5h14M5 14.5h9"/>',
  lock: '<rect x="5" y="10.5" width="14" height="10" rx="2.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5"/>',
  share: '<path d="M12 15V4M8 7.5 12 3.5l4 4M6 11.5v6.5a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2v-6.5"/>',
  download: '<path d="M12 4v11M8 11l4 4 4-4M5 19.5h14"/>',
  flag: '<path d="M6 21V4.5M6 5h10.5l-2 3.5 2 3.5H6"/>',
  half: '<circle cx="12" cy="12" r="8"/><path d="M12 4v16" /><path d="M12 4a8 8 0 0 1 0 16z" fill="currentColor" stroke="none"/>',
  dots: '<circle cx="6" cy="12" r="1.3" fill="currentColor"/><circle cx="12" cy="12" r="1.3" fill="currentColor"/><circle cx="18" cy="12" r="1.3" fill="currentColor"/>',
  del: '<path d="M9 5.5h10a1.5 1.5 0 0 1 1.5 1.5v10a1.5 1.5 0 0 1-1.5 1.5H9L3.5 12z"/><path d="m11.5 9.5 5 5M16.5 9.5l-5 5"/>',
  key: '<circle cx="8" cy="14.5" r="3.5"/><path d="M10.6 12 19 3.6M16 6.6l2.2 2.2M13.8 8.8l1.8 1.8"/>',
  refresh: '<path d="M19.5 12a7.5 7.5 0 1 1-2.2-5.3M19.5 4.5v3.7h-3.7"/>',
};
export const icon = (name, cls = '') => `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
