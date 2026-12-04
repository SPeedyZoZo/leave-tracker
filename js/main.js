import { store, on, loadVault, unlock, resume, sync, flush, isRemembered } from './store.js';
import { setSpringVars, $, $$, anim, SPRING, haptic, icon, reduced, toast } from './ui.js';
import { renderShell, render, updateSync } from './views.js';

// Replaced with the commit id by the deploy workflow; left as-is when run locally.
const BUILD = '__BUILD__';
const STAMPED = !BUILD.startsWith('__');

setSpringVars();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
addEventListener('beforeinstallprompt', e => { e.preventDefault(); window.__installPrompt = e; if (store.state) render(); });

boot();

async function boot() {
  try { await loadVault(); }
  catch { return showProblem('Days Off needs an internet connection the first time it opens.'); }
  const locked = sessionStorage.getItem('do.locked');
  if (!locked && await resume()) return startApp(false);
  showLock();
}

function showProblem(msg) {
  const el = $('#lock');
  el.hidden = false;
  el.innerHTML = `<div class="lock-top"><img class="lock-mark" src="icons/icon-192.png" alt=""><h1>Days Off</h1><p class="lock-hint">${msg}</p></div>
    <div class="lock-bottom"><button class="btn press" id="retry">Try again</button></div>`;
  $('#retry', el).addEventListener('click', () => location.reload());
}

// ---------- passcode screen ----------
function showLock() {
  const el = $('#lock');
  el.hidden = false;
  el.innerHTML = `
    <div class="lock-top">
      <img class="lock-mark" src="icons/icon-192.png" alt="" width="64" height="64">
      <h1>Days Off</h1>
      <p class="lock-hint" id="hint">Enter passcode</p>
      <div class="dots" id="dots" aria-hidden="true">${'<i></i>'.repeat(6)}</div>
    </div>
    <div class="lock-bottom">
      <div class="keypad" role="group" aria-label="Passcode keypad">
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button class="key" data-k="${n}">${n}</button>`).join('')}
        <span></span><button class="key" data-k="0">0</button>
        <button class="key key-fn" data-k="del" aria-label="Delete">${icon('del')}</button>
      </div>
      <label class="remember"><span>Remember this device</span><input type="checkbox" class="switch" id="remember" checked></label>
    </div>`;
  const dots = $$('#dots i', el);
  const hint = $('#hint', el);
  let code = '', busy = false;

  const paint = () => dots.forEach((d, i) => {
    const on = i < code.length;
    if (on && !d.classList.contains('on')) anim(d, [{ transform: 'scale(.4)' }, { transform: 'scale(1)' }], SPRING.pop);
    d.classList.toggle('on', on);
  });

  async function press(k) {
    if (busy) return;
    if (k === 'del') { code = code.slice(0, -1); paint(); haptic(); return; }
    if (code.length >= 6) return;
    code += k; haptic(); paint();
    if (code.length < 6) return;
    busy = true;
    $('#dots', el).classList.add('busy');
    hint.textContent = 'Unlocking…';
    await new Promise(r => setTimeout(r, 60));
    const ok = await unlock(code, $('#remember', el).checked).catch(() => false);
    $('#dots', el).classList.remove('busy');
    if (ok) {
      sessionStorage.removeItem('do.locked');
      haptic('success');
      hint.textContent = 'Welcome back';
      return startApp(true);
    }
    haptic('error');
    hint.textContent = 'Wrong passcode. Try again.';
    anim($('#dots', el), [0, -14, 12, -9, 6, -3, 0].map(x => ({ transform: `translateX(${x}px)` })), { duration: 460, easing: 'ease-out' });
    setTimeout(() => { code = ''; paint(); busy = false; }, 380);
  }

  el.addEventListener('click', e => {
    const k = e.target.closest('[data-k]')?.dataset.k;
    if (k) press(k);
  });
  // a physical keyboard works too
  addEventListener('keydown', function kd(e) {
    if (el.hidden) return removeEventListener('keydown', kd);
    if (/^\d$/.test(e.key)) press(e.key);
    else if (e.key === 'Backspace') press('del');
  });
  $$('.key', el).forEach(k => k.addEventListener('pointerdown', () => k.classList.add('down')));
  $$('.key', el).forEach(k => ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => k.addEventListener(ev, () => k.classList.remove('down'))));
}

// ---------- app ----------
let started = false;
function startApp(fromLock) {
  const app = $('#app');
  app.hidden = false;
  renderShell();
  if (fromLock) {
    const lock = $('#lock');
    const a = anim(lock, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'scale(1.04)' }], { duration: 340, easing: 'cubic-bezier(.3,.7,.2,1)' }, { fill: 'forwards' });
    const hide = () => { lock.hidden = true; lock.innerHTML = ''; };
    if (a) a.onfinish = hide; else hide();
    revealCards(120);
  } else {
    $('#lock').hidden = true;
    revealCards(0);
  }
  if (started) return;
  started = true;
  on(what => (what === 'sync' ? updateSync() : render()));
  sync();
  if (STAMPED) {
    const prev = localStorage.getItem('do.build');
    if (prev && prev !== BUILD) setTimeout(() => toast('Days Off has been updated'), 900);
    localStorage.setItem('do.build', BUILD);
  }
  checkForUpdate(true);
  let lastDay = new Date().toDateString();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) return;
    if (Date.now() - store.lastSync > 15000) sync();
    checkForUpdate();
    const d = new Date().toDateString();
    if (d !== lastDay) { lastDay = d; render(); }
  });
  addEventListener('online', () => { sync(); checkForUpdate(true); });
}

// ---------- app updates ----------
// Compares this copy's build id with the newest one on the site and offers a one-tap update.
let lastCheck = 0, snoozeUntil = 0, updateShown = false;
async function checkForUpdate(force = false) {
  if (!STAMPED || updateShown || !navigator.onLine || Date.now() < snoozeUntil) return;
  if (!force && Date.now() - lastCheck < 60000) return;
  lastCheck = Date.now();
  try {
    const r = await fetch(`version.json?t=${Date.now()}`, { cache: 'no-store' });
    if (!r.ok) return;
    const { v } = await r.json();
    if (v && v !== BUILD) showUpdate();
  } catch { /* offline or mid-deploy: try again later */ }
}

function showUpdate() {
  updateShown = true;
  const app = $('#app');
  const bar = document.createElement('div');
  bar.className = 'update-bar';
  bar.setAttribute('role', 'status');
  bar.innerHTML = `<span class="update-txt"><b>New version ready</b><small>${isRemembered() ? 'Your trips stay as they are.' : 'You’ll need your passcode again.'}</small></span>
    <button class="btn tiny press" data-u="go">Update</button>
    <button class="icon-btn small" data-u="later" aria-label="Not now">${icon('x')}</button>`;
  app.append(bar);
  app.classList.add('has-update');
  anim(bar, [{ transform: 'translateY(130%)', opacity: 0 }, { transform: 'none', opacity: 1 }], SPRING.sheet);
  bar.addEventListener('click', async e => {
    const u = e.target.closest('[data-u]')?.dataset.u;
    if (u === 'go') {
      haptic();
      bar.querySelector('[data-u="go"]').textContent = 'Updating…';
      await flush();
      location.reload();
    }
    if (u === 'later') {
      haptic();
      app.classList.remove('has-update');
      const a = anim(bar, [{ opacity: 1, transform: 'none' }, { opacity: 0, transform: 'translateY(130%)' }], { duration: 220, easing: 'ease-in' }, { fill: 'forwards' });
      const gone = () => bar.remove();
      if (a) a.onfinish = gone; else gone();
      updateShown = false;
      snoozeUntil = Date.now() + 10 * 60000; // ask again in ten minutes
    }
  });
}

function revealCards(delay) {
  if (reduced()) return;
  $$('#view > *').slice(0, 6).forEach((c, i) => {
    anim(c, [{ opacity: 0, transform: 'translateY(14px)' }, { opacity: 1, transform: 'none' }], SPRING.sheet, { delay: delay + i * 45, fill: 'backwards' });
  });
}
