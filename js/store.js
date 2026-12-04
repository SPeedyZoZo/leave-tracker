// App state: local encrypted cache + optional sync to a private GitHub repo.
import { seal, unseal, deriveRaw, importKey, b64, unb64 } from './crypto.js';
import { DEFAULT_BH } from './leave.js';

const LS = { vault: 'do.vault', key: 'do.key', cache: 'do.cache', bh: 'do.bh', sync: 'do.sync' };
const API = 'https://api.github.com';

export const store = {
  vault: null, key: null, raw: null, state: null, syncCfg: null,
  status: 'local', lastSync: 0, dirty: false, version: 0,
  bh: DEFAULT_BH, listeners: new Set(),
};

export const on = fn => store.listeners.add(fn);
const emit = what => store.listeners.forEach(fn => fn(what));
const setStatus = s => { store.status = s; emit('sync'); };

// ---------- vault ----------
async function fetchVault() {
  const r = await fetch('vault.json', { cache: 'no-cache' });
  if (!r.ok) throw new Error('vault ' + r.status);
  const v = await r.json();
  localStorage.setItem(LS.vault, JSON.stringify(v));
  return v;
}
export async function loadVault() {
  const cached = localStorage.getItem(LS.vault);
  if (cached) { store.vault = JSON.parse(cached); refreshVault(); return store.vault; }
  store.vault = await fetchVault();
  return store.vault;
}
async function refreshVault() {
  try {
    const v = await fetchVault();
    const hadSync = JSON.stringify(store.vault?.sync || null);
    store.vault = v;
    if (store.key && JSON.stringify(v.sync || null) !== hadSync) { await loadSyncCfg(); sync(); }
  } catch { /* offline: keep cached vault */ }
}

// ---------- unlock ----------
export async function unlock(pin, remember) {
  const v = store.vault;
  const raw = await deriveRaw(pin, v.kdf.salt, v.kdf.iter);
  const key = await importKey(raw);
  let seed;
  try { seed = await unseal(key, v.seed); } catch { return false; }
  store.raw = raw;
  setRemember(remember);
  await start(key, seed);
  return true;
}

export async function resume() {
  const k = localStorage.getItem(LS.key);
  if (!k) return false;
  try {
    const raw = unb64(k);
    const key = await importKey(raw);
    await unseal(key, store.vault.seed); // still the right passcode?
    store.raw = raw;
    await start(key, null);
    return true;
  } catch { localStorage.removeItem(LS.key); return false; }
}

export function setRemember(on) {
  if (on && store.raw) localStorage.setItem(LS.key, b64(store.raw));
  else localStorage.removeItem(LS.key);
}
export const isRemembered = () => !!localStorage.getItem(LS.key);

async function start(key, seed) {
  store.key = key;
  let local = null;
  const c = localStorage.getItem(LS.cache);
  if (c) {
    try { const p = JSON.parse(c); local = await unseal(key, p.box); store.dirty = !!p.dirty; } catch { local = null; }
  }
  if (!local) local = seed || await unseal(key, store.vault.seed);
  store.state = normalize(local);
  await loadSyncCfg();
  loadBH();
  if (!c) persist();
}

// ---------- state ----------
const TRIP_DEFAULTS = { name: '', start: null, end: null, status: 'Planned', halfStart: false, halfEnd: false, place: '', notes: '', updatedAt: 0 };
function normalize(s) {
  return {
    v: 1,
    settings: { annual: 28, birthday: 0, carry: 0, yearStart: '2026-10-01', updatedAt: 0, ...(s.settings || {}) },
    trips: (s.trips || []).map(t => ({ ...TRIP_DEFAULTS, ...t })),
  };
}

const canon = s => JSON.stringify({
  s: s.settings,
  t: [...s.trips].sort((a, b) => a.id.localeCompare(b.id)).map(t => [t.id, t.name, t.start, t.end, t.status, t.halfStart, t.halfEnd, t.place, t.notes, t.updatedAt, !!t.deleted]),
});

export function merge(a, b) {
  const settings = (b.settings.updatedAt || 0) > (a.settings.updatedAt || 0) ? b.settings : a.settings;
  const map = new Map(a.trips.map(t => [t.id, t]));
  for (const t of b.trips) {
    const x = map.get(t.id);
    if (!x || (t.updatedAt || 0) > (x.updatedAt || 0)) map.set(t.id, t);
  }
  return { v: 1, settings, trips: [...map.values()] };
}

let persistTimer;
export function persist() { clearTimeout(persistTimer); persistTimer = setTimeout(writeCache, 120); }
export async function flush() { clearTimeout(persistTimer); await writeCache(); }
async function writeCache() {
  if (!store.key) return;
  const box = await seal(store.key, store.state);
  localStorage.setItem(LS.cache, JSON.stringify({ box, dirty: store.dirty }));
}

function changed() {
  store.version++; store.dirty = true;
  persist(); emit('state'); scheduleSync();
}

export const newId = () => b64(crypto.getRandomValues(new Uint8Array(6))).replace(/[+/=]/g, '').slice(0, 10) || String(Date.now());

// An edit always beats the version it replaced, even if this phone's clock is behind.
const stamp = prev => Math.max(Date.now(), (prev || 0) + 1);

export function saveTrip(trip) {
  const prev = trip.id ? store.state.trips.find(x => x.id === trip.id) : null;
  const t = { ...TRIP_DEFAULTS, ...trip, updatedAt: stamp(prev?.updatedAt) };
  if (!t.id) t.id = newId();
  if (t.start && t.end && t.end < t.start) [t.start, t.end] = [t.end, t.start];
  if (t.start && !t.end) t.end = t.start;
  if (!t.start) { t.end = null; t.halfStart = t.halfEnd = false; }
  const i = store.state.trips.findIndex(x => x.id === t.id);
  if (i >= 0) store.state.trips[i] = t; else store.state.trips.push(t);
  changed();
  return t;
}
export function deleteTrip(id) {
  const t = store.state.trips.find(x => x.id === id);
  if (!t) return;
  Object.assign(t, { deleted: true, updatedAt: stamp(t.updatedAt) });
  changed();
}
export function restoreTrip(id) {
  const t = store.state.trips.find(x => x.id === id);
  if (!t) return;
  delete t.deleted; t.updatedAt = stamp(t.updatedAt);
  changed();
}
export function saveSettings(patch) {
  store.state.settings = { ...store.state.settings, ...patch, updatedAt: stamp(store.state.settings.updatedAt) };
  changed();
}
export const getTrip = id => store.state.trips.find(t => t.id === id && !t.deleted);

// ---------- bank holidays ----------
function loadBH() {
  try {
    const c = JSON.parse(localStorage.getItem(LS.bh) || 'null');
    if (c && c.list?.length) store.bh = c.list;
    if (!c || Date.now() - c.at > 7 * 86400000) refreshBH();
  } catch { refreshBH(); }
}
async function refreshBH() {
  try {
    const r = await fetch('https://www.gov.uk/bank-holidays.json');
    const j = await r.json();
    const list = j['england-and-wales'].events.map(e => ({ date: e.date, name: e.title.replace('’', "'") }));
    if (list.length > 10) {
      const before = JSON.stringify(store.bh);
      // keep any older defaults gov.uk has already dropped
      const map = new Map(DEFAULT_BH.map(b => [b.date, b]));
      list.forEach(b => map.set(b.date, b));
      store.bh = [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
      localStorage.setItem(LS.bh, JSON.stringify({ at: Date.now(), list: store.bh }));
      if (JSON.stringify(store.bh) !== before) emit('state');
    }
  } catch { /* offline: defaults are fine */ }
}

// ---------- sync ----------
async function loadSyncCfg() {
  store.syncCfg = null;
  const boxes = [];
  const mine = localStorage.getItem(LS.sync);
  if (mine) try { boxes.push(JSON.parse(mine)); } catch { /* ignore */ }
  const shared = store.vault?.sync;
  if (shared) try { boxes.push(typeof shared === 'string' ? JSON.parse(atob(shared.trim())) : shared); } catch { /* bad code */ }
  for (const box of boxes) {
    try { store.syncCfg = await unseal(store.key, box); store.syncCfg.local = box === boxes[0] && !!mine; break; } catch { /* try next */ }
  }
  setStatus(store.syncCfg ? (store.lastSync ? 'synced' : 'idle') : 'local');
}

function gh(method, body) {
  const { token, repo, path } = store.syncCfg;
  return fetch(`${API}/repos/${repo}/contents/${path.split('/').map(encodeURIComponent).join('/')}`, {
    method, cache: 'no-store',
    headers: {
      Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
}
const authErr = () => Object.assign(new Error('auth'), { code: 'auth' });

async function fetchRemote() {
  const r = await gh('GET');
  if (r.status === 404) return { state: null, sha: null };
  if (r.status === 401 || r.status === 403) throw authErr();
  if (!r.ok) throw new Error('http ' + r.status);
  const j = await r.json();
  const box = JSON.parse(atob(j.content.replace(/\s/g, '')));
  return { state: normalize(await unseal(store.key, box)), sha: j.sha };
}

async function pushRemote(state, sha) {
  const box = await seal(store.key, state);
  const r = await gh('PUT', { message: 'Update from Days Off', content: btoa(JSON.stringify(box)), ...(sha ? { sha } : {}) });
  if (r.status === 409 || r.status === 422) return 'conflict';
  if (r.status === 401 || r.status === 403) throw authErr();
  if (!r.ok) throw new Error('http ' + r.status);
  return 'ok';
}

let syncing = false, again = false, syncTimer;
export function scheduleSync(ms = 1200) {
  if (!store.syncCfg) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(sync, ms);
}

export async function sync() {
  if (!store.syncCfg || !store.key) return;
  if (syncing) { again = true; return; }
  if (!navigator.onLine) { setStatus('offline'); return; }
  syncing = true; setStatus('syncing');
  try {
    let done = false;
    for (let attempt = 0; attempt < 4 && !done; attempt++) {
      const v0 = store.version;
      const remote = await fetchRemote();
      const merged = remote.state ? merge(store.state, remote.state) : store.state;
      if (canon(merged) !== canon(store.state)) { store.state = merged; persist(); emit('state'); }
      if (!remote.state || canon(merged) !== canon(remote.state)) {
        if (await pushRemote(merged, remote.sha) === 'conflict') continue;
      }
      if (store.version === v0) store.dirty = false; else again = true;
      persist();
      done = true;
    }
    if (!done) throw new Error('conflict');
    store.lastSync = Date.now();
    setStatus('synced');
  } catch (e) {
    if (e.code === 'auth' && store.syncCfg?.local && store.vault?.sync) {
      // this phone's own key stopped working: fall back to the shared one
      localStorage.removeItem(LS.sync); await loadSyncCfg(); again = true;
    } else setStatus(e.code === 'auth' ? 'auth' : navigator.onLine ? 'error' : 'offline');
  } finally {
    syncing = false;
    if (again) { again = false; scheduleSync(400); }
  }
}

// Admin: connect a fine-grained GitHub token. Returns a setup code for vault.json "sync".
export async function connectSync(token, repo, path = 'data.json') {
  token = token.trim(); repo = repo.trim().replace(/^https:\/\/github\.com\//, '').replace(/\/$/, '');
  const r = await fetch(`${API}/repos/${repo}`, { cache: 'no-store', headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json' } });
  if (r.status === 401) throw new Error('GitHub rejected that key.');
  if (r.status === 404) throw new Error("Can't see that repo with this key. Check the key's repository access.");
  if (!r.ok) throw new Error(`GitHub said ${r.status}.`);
  const cfg = { token, repo, path };
  const box = await seal(store.key, cfg);
  localStorage.setItem(LS.sync, JSON.stringify(box));
  await loadSyncCfg();
  await sync();
  if (store.status === 'auth') throw new Error("The key can read but can't save. Give it Contents: Read and write.");
  return btoa(JSON.stringify(box));
}
