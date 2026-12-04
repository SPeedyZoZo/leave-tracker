// Screens, sheets and interactions.
import { store, saveTrip, deleteTrip, restoreTrip, saveSettings, getTrip, sync, connectSync, isRemembered, setRemember } from './store.js';
import * as L from './leave.js';
import { esc, icon, openSheet, toast, haptic, odometer, anim, SPRING, $, $$, flipCapture, flipPlay, reduced } from './ui.js';

export const ui = { tab: 'home', filter: 'All', month: null, scroll: {}, installHidden: localStorage.getItem('do.installHidden') === '1' };

const KEY = { Taken: 'taken', Approved: 'approved', Planned: 'planned', Maybe: 'maybe', Cancelled: 'cancelled' };
const sv = s => `--c:var(--${KEY[s]});--on-c:var(--on-${KEY[s]})`;
const dot = s => `<i class="dot${s === 'Maybe' ? ' dot-maybe' : ''}" style="${sv(s)}"></i>`;
const pill = s => `<span class="pill" style="${sv(s)}">${dot(s)}${s}</span>`;
const days = n => (Math.abs(n) === 1 ? 'day' : 'days');

function ctx() {
  const bhSet = new Set(store.bh.map(b => b.date));
  return { bhSet, S: L.summary(store.state, bhSet), now: L.today() };
}

// ======================================================================
// Shell
// ======================================================================
const TABS = [
  ['home', 'Overview', 'sun'], ['trips', 'Trips', 'case'], ['calendar', 'Calendar', 'cal'], ['places', 'Places', 'pin'],
];

export function renderShell() {
  const app = $('#app');
  app.innerHTML = `
    <header class="topbar" id="topbar"></header>
    <main class="scroller" id="scroller"><div id="view"></div></main>
    <button class="fab press" data-act="add" aria-label="Add a trip">${icon('plus')}</button>
    <nav class="tabbar" role="tablist">
      ${TABS.map(([id, label, ic]) => `<button class="tab" role="tab" data-act="tab" data-tab="${id}" aria-selected="${ui.tab === id}">${icon(ic)}<span>${label}</span></button>`).join('')}
    </nav>`;
  const sc = $('#scroller');
  sc.addEventListener('scroll', () => $('#topbar').classList.toggle('scrolled', sc.scrollTop > 30), { passive: true });
  app.addEventListener('click', onClick);
  render();
}

const VIEWS = { home: homeView, trips: tripsView, calendar: calendarView, places: placesView };

export function render({ animateIn = false } = {}) {
  const sc = $('#scroller');
  if (!sc || !store.state) return;
  const view = $('#view');
  const before = flipCapture(view);
  const top = sc.scrollTop;
  const v = VIEWS[ui.tab]();
  $('#topbar').innerHTML = `<div class="tb-side">${v.left || ''}</div><div class="topbar-title">${esc(v.title)}</div><div class="tb-side tb-right">${v.right || ''}</div>`;
  view.innerHTML = v.body;
  sc.scrollTop = top;
  $$('.odo', view).forEach(el => odometer(el, el.dataset.val, ui.tab + ':' + el.dataset.odo));
  $$('.tab', $('#app')).forEach(t => t.setAttribute('aria-selected', t.dataset.tab === ui.tab));
  $('.fab').classList.toggle('fab-hidden', ui.tab === 'places');
  v.after?.();
  if (animateIn) {
    anim(view, [{ opacity: 0, transform: 'translateY(10px)' }, { opacity: 1, transform: 'none' }], SPRING.snap);
  } else flipPlay(view, before);
  $('#topbar').classList.toggle('scrolled', sc.scrollTop > 30);
}

export function updateSync() {
  const p = $('.sync-pill');
  if (p) p.outerHTML = syncPill();
}

function switchTab(id) {
  if (id === ui.tab) { $('#scroller').scrollTo({ top: 0, behavior: reduced() ? 'auto' : 'smooth' }); return; }
  ui.scroll[ui.tab] = $('#scroller').scrollTop;
  ui.tab = id;
  $('#scroller').scrollTop = ui.scroll[id] || 0;
  render({ animateIn: true });
  const icn = $(`.tab[data-tab="${id}"] .ic`);
  anim(icn, [{ transform: 'scale(.82)' }, { transform: 'scale(1)' }], SPRING.pop);
  haptic();
}

function onClick(e) {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const { act, id } = b.dataset;
  switch (act) {
    case 'tab': return switchTab(b.dataset.tab);
    case 'add': haptic(); return openTrip(null);
    case 'today-scroll': return scrollToMonth(L.today(), true);
    case 'open': return openTrip(id);
    case 'filter': ui.filter = b.dataset.status; if (ui.tab !== 'trips') { ui.scroll.trips = 0; switchTab('trips'); } else render(); return;
    case 'settings': return openSettings();
    case 'sync': return syncTap();
    case 'bh': return openBankHolidays();
    case 'month': ui.month = +b.dataset.i === ui.month ? null : +b.dataset.i; haptic(); return render();
    case 'day': return dayTap(b.dataset.date);
    case 'fix-dates': { const t = getTrip(id); return t && openTrip(id, {}, { pickDates: true }); }
    case 'mark': { const t = getTrip(id); if (!t) return; const prev = t.status; saveTrip({ ...t, status: b.dataset.status }); haptic('success');
      return toast(`${t.name} marked ${b.dataset.status.toLowerCase()}`, { action: 'Undo', onAction: () => saveTrip({ ...getTrip(id), status: prev }) }); }
    case 'install': return install();
    case 'install-hide': ui.installHidden = true; localStorage.setItem('do.installHidden', '1'); return render();
    case 'no-place': return openNoPlace();
  }
}

function syncTap() {
  haptic();
  if (!store.syncCfg) return toast('Changes are saved on this phone. Sync isn’t set up yet.');
  if (store.status === 'auth') return toast('The sync key has stopped working. Ask for a new one.');
  sync();
}

function syncPill() {
  const map = {
    local: ['phone', 'On this phone'], idle: ['cloud', 'Sync on'], synced: ['cloud', 'Synced'], syncing: ['refresh', 'Syncing'],
    offline: ['cloudOff', 'Offline'], error: ['cloudOff', 'Retry sync'], auth: ['cloudOff', 'Sync key expired'],
  };
  const [ic, label] = map[store.status] || map.local;
  return `<button class="sync-pill s-${store.status}" data-act="sync" aria-label="Sync status: ${label}">${icon(ic)}<span>${label}</span>${store.dirty && store.syncCfg && store.status !== 'syncing' ? '<i class="pending"></i>' : ''}</button>`;
}

// ======================================================================
// Overview
// ======================================================================
function homeView() {
  const { S, now } = ctx();
  const next = L.nextTrip(store.state, now);
  const todo = todoItems(S, now);
  return {
    title: 'Days Off',
    left: syncPill(),
    right: `<button class="icon-btn press" data-act="settings" aria-label="Settings">${icon('gear')}</button>`,
    body: `
      <div class="large-title"><h1>Days Off</h1><p>Leave year ${S.year.label} · ${L.fmt.dm(S.year.start)} to ${L.fmt.dmy(S.year.end)}</p></div>
      ${installCard()}
      ${heroCard(S)}
      ${next ? nextCard(next, S, now) : `<div class="card empty-next"><p>No trips coming up.</p><button class="btn small press" data-act="add">Plan a trip</button></div>`}
      ${todo.length ? todoCard(todo) : ''}
      ${chartCard(S, now)}
      ${bhCard(now)}`,
  };
}

function heroCard(S) {
  const r = S.remaining, over = r < 0, free = Math.max(0, r);
  const parts = L.COUNTED.map(s => [s, S.by[s]]);
  let sub;
  if (over) sub = `You’ve planned ${L.plural(-r, 'day')} more than you have.${S.by.Maybe ? ` Dropping the maybes would leave ${L.num(S.withoutMaybes)}.` : ''}`;
  else if (r === 0 && S.by.Maybe) sub = `Every day is spoken for. Drop the maybes and you’d have ${L.num(S.withoutMaybes)} spare.`;
  else sub = `${S.by.Maybe ? `${L.num(S.withoutMaybes)} if you drop the maybes · ` : ''}${L.num(S.toRequest)} not approved yet`;
  const segs = [...parts, ['Free', free]];
  const firstSeg = segs.findIndex(([, v]) => v > 0), lastSeg = segs.length - 1 - [...segs].reverse().findIndex(([, v]) => v > 0);
  const aria = parts.map(([s, v]) => `${s} ${L.num(v)}`).join(', ') + `, free ${L.num(free)}`;
  return `<section class="card hero">
    <div class="hero-label">${over ? 'Over your allowance by' : 'Days left to plan'}</div>
    <div class="hero-num"><span class="odo" data-odo="remaining" data-val="${L.num(Math.abs(r))}"></span><span class="hero-unit">of ${L.num(S.entitlement)}</span></div>
    <p class="hero-sub">${sub}</p>
    <div class="segbar" role="img" aria-label="${aria}">
      ${segs.map(([s, v], i) => `<i class="seg${s === 'Maybe' ? ' seg-maybe' : ''}${s === 'Free' ? ' seg-free' : ''}${v ? '' : ' z'}${i === firstSeg ? ' first' : ''}${i === lastSeg ? ' last' : ''}" style="${s === 'Free' ? '' : sv(s) + ';'}--v:${v}"></i>`).join('')}
    </div>
    <div class="stats">
      ${parts.map(([s, v]) => `<button class="stat press" data-act="filter" data-status="${s}"><b>${dot(s)}${L.num(v)}</b><span>${s}</span></button>`).join('')}
      <div class="stat"><b><i class="dot dot-free"></i>${L.num(free)}</b><span>Free</span></div>
    </div>
  </section>`;
}

function nextCard(t, S, now) {
  const c = S.calc[t.id] || L.tripLeave(t, new Set(), null);
  const inTrip = t.start <= now;
  const n = inTrip ? L.diffDays(now, t.end) + 1 : L.diffDays(now, t.start);
  const wd = s => L.fmt.dayMon(s).split(' ')[0];
  const label = inTrip ? (n === 1 ? 'Last day off' : 'days left off') : (n === 1 ? 'day to go' : 'days to go');
  return `<button class="card next press" data-act="open" data-id="${t.id}">
    <div class="next-main">
      <div class="next-top"><span class="eyebrow">${inTrip ? 'You’re off' : 'Next up'}</span>${pill(t.status)}</div>
      <h2>${esc(t.name)}</h2>
      <div class="leg">
        <div class="leg-end"><b>${L.fmt.dm(t.start)}</b><small>${wd(t.start)}</small></div>
        <div class="leg-line"><span>${c.away} ${c.away === 1 ? 'day' : 'days'}${t.place ? ' · ' + esc(L.places(t)[0] || t.place) : ''}</span></div>
        <div class="leg-end leg-r"><b>${L.fmt.dm(t.end)}</b><small>${wd(t.end)}</small></div>
      </div>
    </div>
    <div class="next-stub">
      <div class="count">${inTrip && n === 1 ? '<span class="count-word">Last day</span>' : `<span class="odo" data-odo="countdown" data-val="${n}"></span><span class="count-label">${label}</span>`}</div>
      <div class="stub-meta">${L.plural(c.leave, 'leave day')}</div>
    </div>
  </button>`;
}

function todoItems(S, now) {
  const out = [];
  for (const t of L.sortTrips(L.live(store.state))) {
    if (t.status === 'Cancelled') continue;
    if (!t.start) out.push({ t, kind: 'dates' });
    else if (t.end < now && (t.status === 'Approved' || t.status === 'Planned' || t.status === 'Maybe')) out.push({ t, kind: 'past' });
  }
  return out;
}

function todoCard(items) {
  return `<section class="card todo">
    <div class="card-h"><span class="card-t">To sort out</span><span class="count-badge">${items.length}</span></div>
    ${items.map(({ t, kind }) => kind === 'dates'
      ? `<div class="todo-row"><div class="todo-main"><b>${esc(t.name)}</b><span>No dates yet</span></div><button class="btn tiny press" data-act="fix-dates" data-id="${t.id}">${icon('cal')}Add dates</button></div>`
      : `<div class="todo-row"><div class="todo-main"><b>${esc(t.name)}</b><span>Ended ${L.fmt.dm(t.end)}. Did it happen?</span></div>
          <div class="todo-btns"><button class="btn tiny ghost press" data-act="mark" data-status="Cancelled" data-id="${t.id}">No</button><button class="btn tiny press" data-act="mark" data-status="Taken" data-id="${t.id}">Taken</button></div></div>`).join('')}
  </section>`;
}

function chartCard(S, now) {
  const totals = S.months.map(m => L.COUNTED.reduce((a, s) => a + m[s], 0));
  const max = Math.max(...totals, 1);
  const top = max <= 4 ? 4 : max <= 6 ? 6 : max <= 8 ? 8 : Math.ceil(max / 5) * 5;
  const H = 112;
  const curKey = L.monthKey(now);
  const sel = ui.month;
  const cols = S.months.map((m, i) => {
    const segs = L.COUNTED.filter(s => m[s] > 0).map(s => `<i class="mseg${s === 'Maybe' ? ' seg-maybe' : ''}" style="${sv(s)};height:${Math.max(3, (m[s] / top) * H - 2)}px"></i>`).join('');
    return `<button class="mcol${sel === i ? ' on' : ''}${m.key === curKey ? ' now' : ''}" data-act="month" data-i="${i}" aria-label="${L.fmt.month(m.key + '-01')}: ${L.num(totals[i])} leave days">
      <span class="mval">${totals[i] ? L.num(totals[i]) : ''}</span><span class="mstack">${segs}</span></button>`;
  }).join('');
  const labels = S.months.map(m => `<span class="${m.key === curKey ? 'now' : ''}">${L.fmt.mon(m.key + '-01').slice(0, 1)}</span>`).join('');
  let read;
  if (sel != null) {
    const m = S.months[sel];
    const bits = L.COUNTED.filter(s => m[s]).map(s => `${dot(s)}${s} ${L.num(m[s])}`).join('<span class="sep"></span>');
    read = `<b>${L.fmt.month(m.key + '-01')} ${m.key.slice(0, 4)}</b> · ${totals[sel] ? `${L.plural(totals[sel], 'day')}<span class="read-bits">${bits}</span>` : 'nothing booked'}`;
  } else {
    const busiest = totals.indexOf(max);
    read = totals[busiest] ? `Busiest month: <b>${L.fmt.month(S.months[busiest].key + '-01')}</b>, ${L.plural(max, 'day')}. Tap a month for detail.` : 'Tap a month for detail.';
  }
  return `<section class="card chart">
    <div class="card-h"><span class="card-t">Leave by month</span></div>
    <div class="legend">${L.COUNTED.map(s => `<span>${dot(s)}${s}</span>`).join('')}</div>
    <div class="mchart" style="--h:${H}px"><div class="mgrid"><i></i><i></i></div>${cols}</div>
    <div class="mlabels">${labels}</div>
    <p class="readout">${read}</p>
  </section>`;
}

function bhCard(now) {
  const ideas = L.bridgeIdeas(store.state, store.bh, now).filter(i => !i.past);
  const open = ideas.filter(i => !i.coveredBy && i.best);
  const nb = store.bh.find(b => b.date >= now);
  const tip = open[0];
  return `<button class="card bh-card press" data-act="bh">
    <div class="card-h"><span class="card-t">Bank holidays</span>${icon('chev', 'chev')}</div>
    ${nb ? `<p class="card-p">Next is <b>${esc(nb.name)}</b>, ${L.fmt.long(nb.date)}${L.diffDays(now, nb.date) <= 60 ? ` (in ${L.plural(L.diffDays(now, nb.date), 'day')})` : ''}.</p>` : ''}
    ${tip ? `<p class="tip">${icon('bridge')}<span>Take ${L.plural(tip.best.cost, 'day')} around ${esc(tip.names[0])} and get <b>${tip.best.total} days off</b> in a row.</span></p>`
      : ideas.length ? `<p class="tip done">${icon('check')}<span>Every bank holiday left this year is already part of a trip.</span></p>` : ''}
  </button>`;
}

function installCard() {
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  if (standalone || ui.installHidden) return '';
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (!ios && !window.__installPrompt) return '';
  return `<section class="card install">
    <img src="icons/icon-192.png" alt="" width="44" height="44">
    <div class="install-txt"><b>Put Days Off on your home screen</b>
      <span>${ios ? `Tap ${icon('share', 'inline')} Share, then <b>Add to Home Screen</b>.` : 'It opens full screen, like any other app.'}</span></div>
    ${ios ? '' : '<button class="btn tiny press" data-act="install">Install</button>'}
    <button class="icon-btn small" data-act="install-hide" aria-label="Hide">${icon('x')}</button>
  </section>`;
}
async function install() {
  const p = window.__installPrompt; if (!p) return;
  p.prompt(); await p.userChoice.catch(() => {}); window.__installPrompt = null; render();
}

// ======================================================================
// Trips
// ======================================================================
function tripsView() {
  const { S, now } = ctx();
  const all = L.sortTrips(L.live(store.state));
  const f = ui.filter;
  const list = f === 'All' ? all : all.filter(t => t.status === f);
  const needs = list.filter(t => !t.start && t.status !== 'Cancelled');
  const upcoming = list.filter(t => t.start && t.end >= now && t.status !== 'Cancelled');
  const past = list.filter(t => t.start && t.end < now && t.status !== 'Cancelled').reverse();
  const cancelled = list.filter(t => t.status === 'Cancelled');
  const count = (s) => s === 'All' ? all.length : all.filter(t => t.status === s).length;
  const section = (title, arr, extra = '') => arr.length ? `<h3 class="section-h"><span>${title}</span>${extra}</h3><div class="list">${arr.map(t => tripRow(t, S)).join('')}</div>` : '';
  const sumUp = arr => L.num(arr.reduce((a, t) => a + (S.calc[t.id]?.inYear || 0), 0));
  return {
    title: 'Trips',
    body: `
      <div class="large-title"><h1>Trips</h1><p>${L.plural(all.length, 'trip')} · ${L.plural(S.used, 'leave day')} booked or planned</p></div>
      <div class="chips" role="toolbar" aria-label="Filter by status">
        ${['All', ...L.STATUSES].map(s => `<button class="chip press" data-act="filter" data-status="${s}" aria-pressed="${f === s}">${s === 'All' ? '' : dot(s)}${s}<span class="chip-n">${count(s)}</span></button>`).join('')}
      </div>
      ${section('Needs dates', needs)}
      ${section('Coming up', upcoming, upcoming.length ? `<span class="section-n">${sumUp(upcoming)} days</span>` : '')}
      ${section('Done', past, past.length ? `<span class="section-n">${sumUp(past)} days</span>` : '')}
      ${section('Cancelled', cancelled)}
      ${!list.length ? `<div class="empty"><p>${f === 'All' ? 'No trips yet.' : `No ${f.toLowerCase()} trips.`}</p><button class="btn small press" data-act="add">Add a trip</button></div>` : ''}`,
  };
}

function tripRow(t, S) {
  const c = S.calc[t.id] || { leave: 0 };
  const meta = t.start ? L.range(t.start, t.end) : 'No dates yet';
  return `<button class="row${t.status === 'Cancelled' ? ' row-x' : ''}" data-act="open" data-id="${t.id}" data-key="${t.id}">
    ${dot(t.status)}
    <span class="row-main"><span class="row-title">${esc(t.name || 'Untitled trip')}</span>
      <span class="row-meta">${t.status} · ${meta}${t.place ? ` · ${esc(t.place)}` : ''}</span></span>
    ${t.start ? `<span class="row-days"><b>${L.num(c.leave)}</b><small>${days(c.leave)}</small></span>` : `<span class="row-add">${icon('cal')}Add</span>`}
  </button>`;
}

// ======================================================================
// Calendar
// ======================================================================
function dayMap() {
  const order = { Taken: 0, Approved: 1, Planned: 2, Maybe: 3 };
  const m = new Map();
  for (const t of L.live(store.state)) {
    if (!t.start || t.status === 'Cancelled') continue;
    L.eachDay(t.start, t.end, d => { const x = m.get(d); if (!x || order[t.status] < order[x.status]) m.set(d, t); });
  }
  return m;
}

function monthGrid(first, { dm, bhSet, now, pick }) {
  const pad = (L.dow(first) + 6) % 7;
  const last = L.addDays(L.addMonths(first, 1), -1);
  const cells = [];
  for (let i = 0; i < pad; i++) cells.push('<span class="day blank"></span>');
  L.eachDay(first, last, d => {
    const t = dm.get(d), wd = L.dow(d);
    const cls = ['day'];
    if (wd === 0 || wd === 6) cls.push('we');
    if (bhSet.has(d)) cls.push('bh');
    if (d === now) cls.push('today');
    if (d < now) cls.push('past');
    let style = '';
    if (t && !pick) {
      cls.push('r', KEY[t.status]);
      const prev = dm.get(L.addDays(d, -1)), next = dm.get(L.addDays(d, 1));
      if (prev !== t || wd === 1 || d === first) cls.push('rs');
      if (next !== t || wd === 0 || d === last) cls.push('re');
      style = ` style="${sv(t.status)}"`;
    } else if (t && pick) { cls.push('has'); style = ` style="${sv(t.status)}"`; }
    const label = `${L.fmt.long(d)}${bhSet.has(d) ? ', bank holiday' : ''}${t ? `, ${t.name} (${t.status})` : ''}`;
    cells.push(`<button class="${cls.join(' ')}" data-act="${pick ? 'pick' : 'day'}" data-date="${d}"${t && !pick ? ` data-id="${t.id}"` : ''}${style} aria-label="${esc(label)}"><span class="n">${+d.slice(8)}</span></button>`);
  });
  return `<div class="wk" aria-hidden="true"><span>M</span><span>T</span><span>W</span><span>T</span><span>F</span><span>S</span><span>S</span></div><div class="grid">${cells.join('')}</div>`;
}

function calendarView() {
  const { S, bhSet, now } = ctx();
  const dm = dayMap();
  const months = S.months.map((m, i) => {
    const first = m.key + '-01';
    const used = L.COUNTED.reduce((a, s) => a + m[s], 0);
    return `<section class="month card" id="m-${m.key}">
      <header class="month-h"><h2>${L.fmt.month(first)}</h2><span class="yr">${m.key.slice(0, 4)}</span><span class="used">${used ? L.plural(used, 'leave day') : ''}</span></header>
      ${monthGrid(first, { dm, bhSet, now })}
    </section>`;
  }).join('');
  return {
    title: 'Calendar',
    right: `<button class="text-btn press" data-act="today-scroll">Today</button>`,
    body: `
      <div class="large-title"><h1>Calendar</h1><p>${L.fmt.dmy(S.year.start)} – ${L.fmt.dmy(S.year.end)}</p></div>
      <div class="legend cal-legend">${L.COUNTED.map(s => `<span>${dot(s)}${s}</span>`).join('')}<span><i class="dot dot-bh"></i>Bank holiday</span></div>
      ${months}
      <p class="foot-note">Tap a day to add a trip from it.</p>`,
    after() {
      if (ui.scroll.calendar == null) { ui.scroll.calendar = 0; scrollToMonth(now, false); }
    },
  };
}

function scrollToMonth(d, smooth) {
  const el = $(`#m-${L.monthKey(d)}`);
  if (!el) return;
  const sc = $('#scroller');
  const y = el.getBoundingClientRect().top - sc.getBoundingClientRect().top + sc.scrollTop - 64;
  sc.scrollTo({ top: Math.max(0, y), behavior: smooth && !reduced() ? 'smooth' : 'auto' });
}

function dayTap(d) {
  const t = dayMap().get(d);
  haptic();
  if (t) return openTrip(t.id);
  openTrip(null, { start: d, end: d });
}

// ======================================================================
// Places
// ======================================================================
function placesView() {
  const { now } = ctx();
  const trips = L.sortTrips(L.live(store.state)).filter(t => t.status !== 'Cancelled');
  const groups = [['Been', t => t.status === 'Taken'], ['Booked', t => t.status === 'Approved'], ['Planned', t => t.status === 'Planned'], ['Maybe', t => t.status === 'Maybe']];
  const seen = new Set();
  const sections = groups.map(([title, test]) => {
    const rows = [];
    for (const t of trips.filter(test)) for (const p of L.places(t)) rows.push({ p, t });
    if (!rows.length) return '';
    return `<h3 class="section-h"><span>${title}</span><span class="section-n">${rows.length}</span></h3><div class="list places-list">${rows.map(({ p, t }) => {
      const k = t.id + p;
      if (title === 'Been') seen.add(p.toLowerCase());
      return `<button class="row" data-act="open" data-id="${t.id}" data-key="${esc(k)}">
        <span class="place-mark" style="${sv(t.status)}">${icon('pin')}</span>
        <span class="row-main"><span class="row-title">${esc(p)}</span><span class="row-meta">${esc(t.name)}${t.start ? ` · ${L.fmt.mon(t.start)} ${t.start.slice(0, 4)}` : ' · no dates yet'}</span></span>
        ${icon('chev', 'chev')}</button>`;
    }).join('')}</div>`;
  }).join('');
  const upcomingPlaces = new Set();
  trips.filter(t => t.status !== 'Taken').forEach(t => L.places(t).forEach(p => upcomingPlaces.add(p.toLowerCase())));
  const missing = trips.filter(t => !L.places(t).length);
  return {
    title: 'Places',
    body: `
      <div class="large-title"><h1>Places</h1><p>Where this year’s leave is taking you</p></div>
      <section class="card place-stats">
        <div><b><span class="odo" data-odo="been" data-val="${seen.size}"></span></b><span>${seen.size === 1 ? 'place visited' : 'places visited'}</span></div>
        <div><b><span class="odo" data-odo="ahead" data-val="${upcomingPlaces.size}"></span></b><span>still to come</span></div>
      </section>
      ${sections || '<div class="empty"><p>Add a place to a trip and it’ll show up here.</p></div>'}
      ${missing.length ? `<button class="card missing press" data-act="no-place">${icon('pin')}<span><b>${L.plural(missing.length, 'trip')} without a place</b><small>Add where you’re going</small></span>${icon('chev', 'chev')}</button>` : ''}`,
  };
}

function openNoPlace() {
  const trips = L.sortTrips(L.live(store.state)).filter(t => t.status !== 'Cancelled' && !L.places(t).length);
  const sh = openSheet({
    html: `<div class="sheet-head"><span></span><h3>Trips without a place</h3><button class="head-btn primary" data-close>Done</button></div>
      <div class="sheet-body"><div class="list">${trips.map(t => `<button class="row" data-id="${t.id}">${dot(t.status)}<span class="row-main"><span class="row-title">${esc(t.name)}</span><span class="row-meta">${t.start ? L.range(t.start, t.end) : 'No dates yet'}</span></span>${icon('chev', 'chev')}</button>`).join('')}</div></div>`,
  });
  sh.el.addEventListener('click', e => {
    if (e.target.closest('[data-close]')) return sh.close();
    const r = e.target.closest('.row'); if (r) openTrip(r.dataset.id, {}, { focus: 'place' });
  });
}

// ======================================================================
// Trip sheet
// ======================================================================
export function openTrip(id, preset = {}, opts = {}) {
  const isNew = !id;
  const orig = id ? getTrip(id) : null;
  if (id && !orig) return;
  const t = isNew ? { id: null, name: '', start: null, end: null, status: 'Planned', halfStart: false, halfEnd: false, place: '', notes: '', ...preset } : { ...orig };
  const placesList = [...new Set(L.live(store.state).flatMap(L.places))].sort();
  const sh = openSheet({
    cls: 'trip-sheet',
    html: `
      <div class="sheet-head">
        ${isNew ? '<button class="head-btn" data-a="cancel">Cancel</button>' : '<span></span>'}
        <h3>${isNew ? 'New trip' : 'Trip'}</h3>
        <button class="head-btn primary" data-a="done"${isNew ? ' disabled' : ''}>${isNew ? 'Add' : 'Done'}</button>
      </div>
      <div class="sheet-body">
        <textarea class="title-input" rows="1" placeholder="Trip name" aria-label="Trip name" maxlength="80">${esc(t.name)}</textarea>
        <div class="status-pick" role="radiogroup" aria-label="Status">
          ${L.STATUSES.map(s => `<button class="sp press" role="radio" data-s="${s}" style="${sv(s)}">${dot(s)}${s}</button>`).join('')}
        </div>
        <div class="group">
          <button class="field" data-a="dates">${icon('cal')}<span class="lbl">Dates</span><span class="val" id="f-dates"></span>${icon('chev', 'chev')}</button>
          <div id="f-half"></div>
        </div>
        <div class="group">
          <label class="field">${icon('pin')}<input type="text" id="f-place" placeholder="Where? e.g. Rome, Lisbon" list="dl-places" autocomplete="off" enterkeyhint="done" value="${esc(t.place)}"></label>
          <label class="field field-notes">${icon('note')}<textarea id="f-notes" rows="1" placeholder="Notes" enterkeyhint="done">${esc(t.notes)}</textarea></label>
        </div>
        <datalist id="dl-places">${placesList.map(p => `<option value="${esc(p)}">`).join('')}</datalist>
        <div class="calc" id="f-calc" aria-live="polite"></div>
        ${isNew ? '' : `<button class="btn danger press" data-a="delete">${icon('trash')}Delete trip</button>`}
      </div>`,
    onClose: () => { if (!isNew && !t.name.trim()) { t.name = orig.name; commit(); } },
  });
  const el = sh.el;
  const title = $('.title-input', el), place = $('#f-place', el), notes = $('#f-notes', el), done = $('[data-a="done"]', el);
  const { bhSet } = ctx();
  const year = L.leaveYear(store.state.settings);

  let saveTimer;
  function commit(soon = false) {
    if (isNew) return;
    clearTimeout(saveTimer);
    if (soon) { saveTimer = setTimeout(() => commit(), 450); return; }
    const saved = saveTrip({ ...t });
    t.updatedAt = saved.updatedAt;
  }

  function paint() {
    $$('.sp', el).forEach(b => { const on = b.dataset.s === t.status; b.setAttribute('aria-checked', on); b.classList.toggle('on', on); });
    const dv = $('#f-dates', el);
    dv.textContent = t.start ? L.range(t.start, t.end) : 'Add dates';
    dv.classList.toggle('missing', !t.start);
    const half = $('#f-half', el);
    if (!t.start) half.innerHTML = '';
    else if (t.start === t.end) half.innerHTML = `<label class="field">${icon('half')}<span class="lbl">Half day</span><input type="checkbox" class="switch" data-h="halfStart"${t.halfStart ? ' checked' : ''}></label>`;
    else half.innerHTML = `<label class="field">${icon('half')}<span class="lbl">First day is a half day</span><input type="checkbox" class="switch" data-h="halfStart"${t.halfStart ? ' checked' : ''}></label>
      <label class="field">${icon('half', 'flip')}<span class="lbl">Last day is a half day</span><input type="checkbox" class="switch" data-h="halfEnd"${t.halfEnd ? ' checked' : ''}></label>`;
    const c = L.tripLeave(t, bhSet, year);
    const calc = $('#f-calc', el);
    if (!t.start) calc.innerHTML = '<span>Add dates to see how much leave this uses.</span>';
    else {
      const bits = [`<b>${L.plural(c.leave, 'leave day')}</b>`, L.plural(c.away, 'day') + ' away'];
      if (c.bh) bits.push(`${c.bh} bank ${c.bh === 1 ? 'holiday' : 'holidays'} free`);
      calc.innerHTML = `<span>${bits.join(' · ')}</span>${c.outside ? `<span class="warn">${L.plural(c.outside, 'day')} falls outside this leave year, so it isn’t counted.</span>` : ''}${t.status === 'Cancelled' ? '<span class="soft">Cancelled trips don’t use leave.</span>' : ''}`;
    }
    if (isNew) done.disabled = !t.name.trim();
  }
  paint();

  const grow = ta => { ta.style.height = 'auto'; ta.style.height = ta.scrollHeight + 'px'; };
  requestAnimationFrame(() => { grow(title); grow(notes); });

  title.addEventListener('input', () => { t.name = title.value.replace(/\n/g, ' '); if (title.value !== t.name) title.value = t.name; grow(title); paint(); commit(true); });
  title.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); title.blur(); } });
  place.addEventListener('input', () => { t.place = place.value; commit(true); });
  notes.addEventListener('input', () => { t.notes = notes.value; grow(notes); commit(true); });

  el.addEventListener('change', e => {
    const h = e.target.dataset.h;
    if (h) { t[h] = e.target.checked; haptic(); paint(); commit(); }
  });

  el.addEventListener('click', e => {
    const sp = e.target.closest('.sp');
    if (sp) {
      if (t.status === sp.dataset.s) return;
      t.status = sp.dataset.s; haptic(); paint(); commit();
      anim(sp, [{ transform: 'scale(.92)' }, { transform: 'scale(1)' }], SPRING.pop);
      return;
    }
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'dates') return pickDates();
    if (a === 'cancel') return sh.close();
    if (a === 'done') {
      if (isNew) {
        if (!t.name.trim()) return;
        clearTimeout(saveTimer);
        const saved = saveTrip({ ...t, name: t.name.trim() });
        haptic('success'); sh.close();
        toast(`${saved.name} added`);
        return;
      }
      clearTimeout(saveTimer); commit(); return sh.close();
    }
    if (a === 'delete') {
      clearTimeout(saveTimer);
      deleteTrip(t.id); haptic('error'); sh.close();
      toast(`${t.name || 'Trip'} deleted`, { action: 'Undo', onAction: () => restoreTrip(t.id) });
    }
  });

  function pickDates() {
    openRangePicker(t.start, t.end, (a, b) => {
      t.start = a; t.end = b;
      if (!a || a === b) t.halfEnd = false;
      if (!a) t.halfStart = false;
      haptic(); paint(); commit();
    });
  }

  if (opts.pickDates) setTimeout(pickDates, 320);
  else if (opts.focus === 'place') place.focus();
  else if (isNew) title.focus();
}

// ======================================================================
// Date range picker
// ======================================================================
function openRangePicker(start, end, onDone) {
  let a = start, b = start ? end : null;
  const { bhSet, now } = ctx();
  const year = L.leaveYear(store.state.settings);
  const dm = dayMap();
  const firstMonth = L.addMonths(year.start, 0);
  const startMonth = a && a < firstMonth ? L.monthKey(a) + '-01' : firstMonth;
  const months = [];
  for (let m = startMonth; m <= L.addMonths(year.end, 6); m = L.addMonths(m, 1)) months.push(m);
  const sh = openSheet({
    cls: 'picker', full: true,
    html: `
      <div class="sheet-head"><button class="head-btn" data-a="cancel">Cancel</button><h3>Dates</h3><button class="head-btn primary" data-a="ok">Done</button></div>
      <div class="sheet-body picker-body">
        ${months.map(m => `<section class="pmonth" id="p-${L.monthKey(m)}"><h4>${L.fmt.month(m)} <span>${m.slice(0, 4)}</span></h4>${monthGrid(m, { dm, bhSet, now, pick: true })}</section>`).join('')}
      </div>
      <div class="picker-foot"><div class="pf-text" id="pf" aria-live="polite"></div><button class="text-btn" data-a="clear">Clear</button></div>`,
  });
  const el = sh.el;
  function paint() {
    const lo = a, hi = b || a;
    $$('.day[data-date]', el).forEach(c => {
      const d = c.dataset.date;
      const inR = lo && d >= lo && d <= hi;
      c.classList.toggle('sel', !!inR);
      c.classList.toggle('ss', d === lo);
      c.classList.toggle('se', d === hi);
      c.classList.toggle('mid', !!inR && d !== lo && d !== hi);
    });
    const pf = $('#pf', el);
    if (!a) pf.innerHTML = '<b>Pick the first day</b>';
    else if (!b) pf.innerHTML = `<b>${L.fmt.dayMon(a)}</b> · now pick the last day, or tap Done for a single day`;
    else {
      const c = L.tripLeave({ start: a, end: b }, bhSet, year);
      pf.innerHTML = `<b>${L.range(a, b)}</b> · ${L.plural(c.leave, 'leave day')}${c.bh ? ` · ${c.bh} bank hol` : ''}`;
    }
  }
  paint();
  requestAnimationFrame(() => {
    const target = $(`#p-${L.monthKey(a || (now > year.start ? now : year.start))}`, el);
    const body = $('.picker-body', el);
    if (target) body.scrollTop = target.offsetTop - 8;
  });
  el.addEventListener('click', e => {
    const d = e.target.closest('[data-act="pick"]')?.dataset.date;
    if (d) {
      if (!a || b) { a = d; b = null; } else if (d < a) { a = d; } else { b = d; }
      haptic(); paint();
      const cell = e.target.closest('.day');
      anim(cell.querySelector('.n'), [{ transform: 'scale(.8)' }, { transform: 'scale(1)' }], SPRING.pop);
      return;
    }
    const act = e.target.closest('[data-a]')?.dataset.a;
    if (act === 'cancel') sh.close();
    if (act === 'clear') { a = b = null; paint(); }
    if (act === 'ok') { onDone(a, a ? (b || a) : null); sh.close(); }
  });
}

// ======================================================================
// Bank holidays
// ======================================================================
function openBankHolidays() {
  const { now } = ctx();
  const year = L.leaveYear(store.state.settings);
  const ideas = L.bridgeIdeas(store.state, store.bh, now);
  const list = store.bh.filter(b => b.date >= year.start && b.date <= year.end);
  const ideaFor = d => ideas.find(i => d >= i.block[0] && d <= i.block[1]);
  const sh = openSheet({
    html: `<div class="sheet-head"><span></span><h3>Bank holidays</h3><button class="head-btn primary" data-close>Done</button></div>
      <div class="sheet-body">
        <p class="sheet-intro">England and Wales, ${year.label}. Bank holidays don’t use leave, so trips around them go further.</p>
        <div class="list">${list.map(b => {
          const i = ideaFor(b.date);
          const past = b.date < now;
          let line = '';
          if (i?.coveredBy) line = `${icon('check')}Part of ${esc(i.coveredBy.name)}`;
          else if (i?.best && !past) line = `${icon('bridge')}Take ${L.range(i.best.leaveFrom, i.best.leaveTo)} off (${L.plural(i.best.cost, 'day')}) for ${i.best.total} days in a row`;
          return `<div class="bh-row${past ? ' past' : ''}">
            <div class="bh-date"><b>${+b.date.slice(8)}</b><small>${L.fmt.mon(b.date)}</small></div>
            <div class="row-main"><span class="row-title">${esc(b.name)}</span><span class="row-meta">${L.fmt.dayMon(b.date).split(' ')[0]}${past ? ' · gone' : ''}</span>${line ? `<span class="bh-line">${line}</span>` : ''}</div>
            ${i?.best && !i.coveredBy && !past ? `<button class="btn tiny press" data-plan="${b.date}">Plan</button>` : ''}
          </div>`;
        }).join('')}</div>
        <p class="foot-note">Dates from gov.uk, updated automatically.</p>
      </div>`,
  });
  sh.el.addEventListener('click', e => {
    if (e.target.closest('[data-close]')) return sh.close();
    const p = e.target.closest('[data-plan]');
    if (p) {
      const i = ideaFor(p.dataset.plan);
      sh.close();
      setTimeout(() => openTrip(null, { start: i.best.start, end: i.best.end, name: `${i.names[0]} long weekend`.replace('bank holiday long weekend', 'long weekend') }), 280);
    }
  });
}

// ======================================================================
// Settings
// ======================================================================
function openSettings() {
  const sh = openSheet({ cls: 'settings', full: true, html: `<div class="sheet-head"><span></span><h3>Settings</h3><button class="head-btn primary" data-a="close">Done</button></div><div class="sheet-body" id="set-body"></div>` });
  const el = sh.el;
  const stepper = (k, label, sub) => `<div class="field"><span class="lbl">${label}${sub ? `<small>${sub}</small>` : ''}</span>
    <div class="stepper"><button class="press" data-step="${k}" data-d="-0.5" aria-label="Less">−</button><b>${L.num(store.state.settings[k])}</b><button class="press" data-step="${k}" data-d="0.5" aria-label="More">+</button></div></div>`;
  function paint() {
    const s = store.state.settings, y = L.leaveYear(s);
    const total = (+s.annual || 0) + (+s.birthday || 0) + (+s.carry || 0);
    const st = {
      local: 'Saved on this phone only', idle: 'Connected', synced: `Synced${store.lastSync ? ' ' + ago(store.lastSync) : ''}`, syncing: 'Syncing…',
      offline: 'Offline. Changes will sync later', error: 'Couldn’t reach GitHub', auth: 'Sync key has stopped working',
    }[store.status];
    $('#set-body', el).innerHTML = `
      <h4 class="group-h">Allowance</h4>
      <div class="group">
        ${stepper('annual', 'Annual leave')}
        ${stepper('birthday', 'Birthday leave')}
        ${stepper('carry', 'Carried over', 'From last year, or bought')}
        <div class="field total"><span class="lbl">Total</span><b>${L.plural(total, 'day')}</b></div>
      </div>
      <h4 class="group-h">Leave year</h4>
      <div class="group">
        <label class="field"><span class="lbl">Starts</span><input type="date" id="ys" value="${s.yearStart}" required></label>
        <div class="field"><span class="lbl soft">Runs ${L.fmt.dmy(y.start)} – ${L.fmt.dmy(y.end)}</span></div>
        <button class="field" data-a="bh">${icon('bridge')}<span class="lbl">Bank holidays</span>${icon('chev', 'chev')}</button>
      </div>
      <h4 class="group-h">Sync</h4>
      <div class="group">
        <div class="field">${icon(store.syncCfg ? 'cloud' : 'phone')}<span class="lbl">${st}${store.syncCfg ? '<small>Changes appear on every phone using Days Off</small>' : ''}</span></div>
        ${store.syncCfg ? `<button class="field" data-a="sync">${icon('refresh')}<span class="lbl">Sync now</span></button>` : ''}
        <button class="field" data-a="setup">${icon('key')}<span class="lbl">${store.syncCfg ? 'Change sync key' : 'Set up sync'}<small>For whoever manages the app</small></span>${icon('chev', 'chev')}</button>
      </div>
      <h4 class="group-h">This phone</h4>
      <div class="group">
        <label class="field">${icon('phone')}<span class="lbl">Remember this device<small>Skip the passcode on this phone</small></span><input type="checkbox" class="switch" id="rem"${isRemembered() ? ' checked' : ''}></label>
        <button class="field" data-a="lock">${icon('lock')}<span class="lbl">Lock now</span></button>
      </div>
      <h4 class="group-h">Export</h4>
      <div class="group">
        <button class="field" data-a="csv">${icon('download')}<span class="lbl">Export as spreadsheet<small>A CSV file that opens in Excel</small></span></button>
      </div>
      <p class="foot-note">Days Off · your leave, sealed with your passcode.</p>`;
  }
  paint();
  el.addEventListener('click', e => {
    const st = e.target.closest('[data-step]');
    if (st) {
      const k = st.dataset.step, v = Math.max(0, Math.min(60, (+store.state.settings[k] || 0) + +st.dataset.d));
      saveSettings({ [k]: v }); haptic(); paint();
      anim($(`[data-step="${k}"]`, el)?.parentElement.querySelector('b'), [{ transform: 'scale(1.18)' }, { transform: 'scale(1)' }], SPRING.pop);
      return;
    }
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'close') sh.close();
    if (a === 'bh') openBankHolidays();
    if (a === 'sync') { sync().then(paint); paint(); }
    if (a === 'setup') openSyncSetup(paint);
    if (a === 'lock') { sessionStorage.setItem('do.locked', '1'); location.reload(); }
    if (a === 'csv') exportCSV();
  });
  el.addEventListener('change', e => {
    if (e.target.id === 'rem') { setRemember(e.target.checked); haptic(); toast(e.target.checked ? 'This phone will stay unlocked' : 'Passcode needed next time'); }
    if (e.target.id === 'ys' && e.target.value) { saveSettings({ yearStart: e.target.value }); ui.scroll.calendar = null; paint(); }
  });
}

const ago = t => { const s = Math.round((Date.now() - t) / 1000); return s < 50 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : `at ${new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`; };

function openSyncSetup(onDone) {
  const repo = store.syncCfg?.repo || 'SPeedyZoZo/leave-tracker-data';
  const sh = openSheet({
    html: `<div class="sheet-head"><button class="head-btn" data-a="cancel">Cancel</button><h3>Sync key</h3><span></span></div>
      <div class="sheet-body">
        <p class="sheet-intro">Paste a GitHub fine-grained token that can read and write <b>${esc(repo)}</b> (Contents: Read and write). It’s stored sealed with the passcode.</p>
        <div class="group">
          <label class="field"><input type="text" id="sk-repo" value="${esc(repo)}" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Repository"></label>
          <label class="field"><input type="password" id="sk-token" placeholder="github_pat_…" autocomplete="off" autocapitalize="off" spellcheck="false" aria-label="Token"></label>
        </div>
        <button class="btn press" data-a="go">Connect</button>
        <div id="sk-out" aria-live="polite"></div>
      </div>`,
  });
  const el = sh.el;
  el.addEventListener('click', async e => {
    const a = e.target.closest('[data-a]')?.dataset.a;
    if (a === 'cancel') return sh.close();
    if (a === 'copy') {
      const ta = $('#sk-code', el); ta.select();
      try { await navigator.clipboard.writeText(ta.value); toast('Setup code copied'); } catch { document.execCommand('copy'); toast('Setup code copied'); }
      return;
    }
    if (a !== 'go') return;
    const btn = e.target.closest('button'); btn.disabled = true; btn.textContent = 'Connecting…';
    const out = $('#sk-out', el);
    try {
      const code = await connectSync($('#sk-token', el).value, $('#sk-repo', el).value);
      haptic('success');
      out.innerHTML = `<p class="ok">${icon('check')}Connected. This phone now syncs.</p>
        <p class="sheet-intro">To switch sync on for every phone, put this setup code in <b>vault.json</b> as <b>"sync"</b> (or send it to whoever set up the app):</p>
        <textarea id="sk-code" class="code" readonly rows="4">${esc(code)}</textarea>
        <button class="btn secondary press" data-a="copy">Copy setup code</button>`;
      btn.remove(); onDone?.();
    } catch (err) {
      haptic('error');
      out.innerHTML = `<p class="warn">${esc(err.message)}</p>`;
      btn.disabled = false; btn.textContent = 'Connect';
    }
  });
}

function exportCSV() {
  const { S } = ctx();
  const rows = [['Trip', 'Start', 'End', 'Status', 'Leave days', 'Days away', 'Bank holidays', 'Place', 'Notes']];
  for (const t of L.sortTrips(L.live(store.state))) {
    const c = S.calc[t.id] || {};
    rows.push([t.name, t.start || '', t.end || '', t.status, t.start ? L.num(c.leave) : '', t.start ? c.away : '', t.start ? c.bh : '', t.place, t.notes]);
  }
  rows.push([], ['Allowance', L.num(S.entitlement)], ['Taken', L.num(S.by.Taken)], ['Approved', L.num(S.by.Approved)], ['Planned', L.num(S.by.Planned)], ['Maybe', L.num(S.by.Maybe)], ['Left to plan', L.num(S.remaining)]);
  const csv = rows.map(r => r.map(v => { v = String(v ?? ''); return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; }).join(',')).join('\r\n');
  const file = new File(['﻿' + csv], `days-off-${S.year.label}.csv`, { type: 'text/csv' });
  if (navigator.canShare?.({ files: [file] })) { navigator.share({ files: [file], title: 'Days Off' }).catch(() => {}); return; }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file); a.download = file.name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000);
}
