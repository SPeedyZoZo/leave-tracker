// Date maths and leave calculations. Dates are ISO strings (YYYY-MM-DD), handled in UTC.

export const DAY = 86400000;
export const STATUSES = ['Taken', 'Approved', 'Planned', 'Maybe', 'Cancelled'];
export const COUNTED = ['Taken', 'Approved', 'Planned', 'Maybe'];

const pad = n => String(n).padStart(2, '0');
export const parse = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
export const iso = t => new Date(t).toISOString().slice(0, 10);
export const addDays = (s, n) => iso(parse(s) + n * DAY);
export const diffDays = (a, b) => Math.round((parse(b) - parse(a)) / DAY);
export const dow = s => new Date(parse(s)).getUTCDay(); // 0 = Sunday
export const isWeekend = s => { const d = dow(s); return d === 0 || d === 6; };
export const today = () => { const d = new Date(); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
export const addMonths = (s, n) => {
  const [y, m] = s.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-01`;
};
export const monthKey = s => s.slice(0, 7);

const F = (o) => new Intl.DateTimeFormat('en-GB', { timeZone: 'UTC', ...o });
const fDayMon = F({ weekday: 'short', day: 'numeric', month: 'short' });
const fDM = F({ day: 'numeric', month: 'short' });
const fDMY = F({ day: 'numeric', month: 'short', year: 'numeric' });
const fMonth = F({ month: 'long' });
const fMon = F({ month: 'short' });
const fLong = F({ weekday: 'long', day: 'numeric', month: 'long' });
export const fmt = {
  dayMon: s => fDayMon.format(parse(s)),
  dm: s => fDM.format(parse(s)),
  dmy: s => fDMY.format(parse(s)),
  month: s => fMonth.format(parse(s)),
  mon: s => fMon.format(parse(s)),
  long: s => fLong.format(parse(s)),
  year: s => s.slice(0, 4),
};

// "Fri 26 – Sun 28 Feb", "Thu 29 Apr – Thu 6 May", "Mon 23 Nov"
export function range(a, b) {
  if (!a) return '';
  if (!b || a === b) return fmt.dayMon(a);
  const da = new Date(parse(a)), db = new Date(parse(b));
  const wd = F({ weekday: 'short' });
  if (da.getUTCMonth() === db.getUTCMonth() && da.getUTCFullYear() === db.getUTCFullYear())
    return `${wd.format(da)} ${da.getUTCDate()} – ${fmt.dayMon(b)}`;
  return `${fmt.dayMon(a)} – ${fmt.dayMon(b)}`;
}

export const num = n => (Math.round(n * 2) / 2).toString(); // halves only
export const plural = (n, one, many = one + 's') => `${num(n)} ${Math.abs(n) === 1 ? one : many}`;

export function leaveYear(settings) {
  const start = settings.yearStart;
  const [y, m, d] = start.split('-').map(Number);
  const end = iso(Date.UTC(y + 1, m - 1, d) - DAY);
  return { start, end, label: `${y}–${String(y + 1).slice(2)}` };
}

export function eachDay(a, b, fn) {
  for (let t = parse(a), e = parse(b); t <= e; t += DAY) fn(iso(t));
}

// Leave used by one trip. Bank holidays and weekends cost nothing.
export function tripLeave(trip, bh, year) {
  const out = { leave: 0, inYear: 0, away: 0, bh: 0, outside: 0, byMonth: {} };
  if (!trip.start || !trip.end) return out;
  const single = trip.start === trip.end;
  eachDay(trip.start, trip.end, d => {
    out.away++;
    if (isWeekend(d)) return;
    if (bh.has(d)) { out.bh++; return; }
    let v = 1;
    if (d === trip.start && trip.halfStart) v = 0.5;
    if (!single && d === trip.end && trip.halfEnd) v = 0.5;
    out.leave += v;
    if (year && (d < year.start || d > year.end)) { out.outside += v; return; }
    out.inYear += v;
    const k = monthKey(d);
    out.byMonth[k] = (out.byMonth[k] || 0) + v;
  });
  return out;
}

export function summary(state, bh) {
  const year = leaveYear(state.settings);
  const s = state.settings;
  const entitlement = (+s.annual || 0) + (+s.birthday || 0) + (+s.carry || 0);
  const by = { Taken: 0, Approved: 0, Planned: 0, Maybe: 0, Cancelled: 0 };
  const months = [];
  for (let i = 0; i < 12; i++) months.push({ key: monthKey(addMonths(year.start, i)), Taken: 0, Approved: 0, Planned: 0, Maybe: 0 });
  const mIndex = Object.fromEntries(months.map((m, i) => [m.key, i]));
  const calc = {};
  for (const t of live(state)) {
    const c = tripLeave(t, bh, year);
    calc[t.id] = c;
    if (t.status === 'Cancelled') continue;
    by[t.status] += c.inYear;
    for (const [k, v] of Object.entries(c.byMonth)) if (k in mIndex) months[mIndex[k]][t.status] += v;
  }
  const used = by.Taken + by.Approved + by.Planned + by.Maybe;
  return {
    year, entitlement, by, months, calc,
    used,
    remaining: entitlement - used,
    withoutMaybes: entitlement - used + by.Maybe,
    toRequest: entitlement - by.Taken - by.Approved,
  };
}

export const live = state => state.trips.filter(t => !t.deleted);

export function sortTrips(trips) {
  return [...trips].sort((a, b) => (a.start || '9999').localeCompare(b.start || '9999') || a.name.localeCompare(b.name));
}

export function nextTrip(state, now = today()) {
  const list = sortTrips(live(state).filter(t => t.start && t.end && t.status !== 'Cancelled' && t.end >= now));
  return list[0] || null;
}

export function places(trip) {
  return (trip.place || '').split(/\s*(?:,|&|\band\b|\+)\s*/i).map(p => p.trim()).filter(Boolean);
}

// Bank holiday "bridges": the fewest leave days that join a bank holiday to a neighbouring weekend.
export function bridgeIdeas(state, bhList, now = today()) {
  const year = leaveYear(state.settings);
  const bh = new Map(bhList.map(b => [b.date, b.name]));
  const off = d => isWeekend(d) || bh.has(d);
  const block = d => { let a = d, b = d; while (off(addDays(a, -1))) a = addDays(a, -1); while (off(addDays(b, 1))) b = addDays(b, 1); return [a, b]; };
  const reach = (edge, dir) => { // walk over workdays until the next run of days off
    let d = addDays(edge, dir), cost = 0, first = d;
    while (!off(d) && cost <= 5) { cost++; d = addDays(d, dir); }
    if (cost === 0 || cost > 4) return null;
    let far = d; while (off(addDays(far, dir))) far = addDays(far, dir);
    return { cost, far, from: dir > 0 ? first : addDays(d, 1), to: dir > 0 ? addDays(d, -1) : first };
  };
  const trips = live(state).filter(t => t.start && t.end && t.status !== 'Cancelled');
  const seen = new Set(), ideas = [];
  for (const h of bhList) {
    if (h.date < year.start || h.date > year.end) continue;
    const [a, b] = block(h.date);
    if (seen.has(a)) { ideas.find(i => i.block[0] === a).names.push(h.name); continue; }
    seen.add(a);
    const opts = [];
    const R = reach(b, 1), L = reach(a, -1);
    if (R) opts.push({ cost: R.cost, start: a, end: R.far, leaveFrom: R.from, leaveTo: R.to });
    if (L) opts.push({ cost: L.cost, start: L.far, end: b, leaveFrom: L.from, leaveTo: L.to });
    opts.forEach(o => { o.total = diffDays(o.start, o.end) + 1; o.ratio = o.total / o.cost; });
    opts.sort((x, y) => y.ratio - x.ratio || y.total - x.total);
    const best = opts[0] || null;
    const span = best ? [best.start, best.end] : [a, b];
    const covered = trips.find(t => t.start <= span[1] && t.end >= span[0]);
    const same = ideas.find(i => i.span[0] === span[0] && i.span[1] === span[1]);
    if (same) { same.names.push(h.name); same.block[1] = b; continue; }
    ideas.push({ names: [h.name], date: h.date, block: [a, b], span, best, coveredBy: covered || null, past: b < now });
  }
  return ideas;
}

// England & Wales bank holidays (gov.uk). Refreshed from gov.uk when online.
export const DEFAULT_BH = [
  ['2026-01-01', "New Year's Day"], ['2026-04-03', 'Good Friday'], ['2026-04-06', 'Easter Monday'],
  ['2026-05-04', 'Early May bank holiday'], ['2026-05-25', 'Spring bank holiday'], ['2026-08-31', 'Summer bank holiday'],
  ['2026-12-25', 'Christmas Day'], ['2026-12-28', 'Boxing Day'],
  ['2027-01-01', "New Year's Day"], ['2027-03-26', 'Good Friday'], ['2027-03-29', 'Easter Monday'],
  ['2027-05-03', 'Early May bank holiday'], ['2027-05-31', 'Spring bank holiday'], ['2027-08-30', 'Summer bank holiday'],
  ['2027-12-27', 'Christmas Day'], ['2027-12-28', 'Boxing Day'],
  ['2028-01-03', "New Year's Day"], ['2028-04-14', 'Good Friday'], ['2028-04-17', 'Easter Monday'],
  ['2028-05-01', 'Early May bank holiday'], ['2028-05-29', 'Spring bank holiday'], ['2028-08-28', 'Summer bank holiday'],
  ['2028-12-25', 'Christmas Day'], ['2028-12-26', 'Boxing Day'],
].map(([date, name]) => ({ date, name }));
