// Pure logic, no page access. Targets are from cdc.gov (checked 2026-12-22).
const TYPES = {
  fasting: { label: 'Fasting', color: 'var(--fasting)' },
  after: { label: 'Right after eating', color: 'var(--right-after)' },
  later: { label: '1–2 hours after eating', color: 'var(--later)' },
};
const LOW = 70, SEVERE = 55, FASTING_MIN = 80, FASTING_MAX = 130, LATER_BELOW = 180;

function status(type, v) {
  if (v < SEVERE) return { key: 'severe', label: 'Severely low', icon: '!', tone: 'crit' };
  if (v < LOW) return { key: 'low', label: 'Low', icon: '!', tone: 'crit' };
  if (type === 'after') return { key: 'none', label: 'No CDC target', icon: '–', tone: '' };
  if (type === 'fasting' && v < FASTING_MIN) return { key: 'below', label: 'Below target', icon: '↓', tone: 'warn' };
  if (type === 'fasting' ? v > FASTING_MAX : v >= LATER_BELOW) return { key: 'above', label: 'Above target', icon: '↑', tone: 'warn' };
  return { key: 'in', label: 'In target', icon: '✓', tone: 'good' };
}

// Times are kept as local wall-clock text, "YYYY-MM-DDTHH:MM".
function localStamp(d) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}
function validStamp(s) {
  return /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(s) && !isNaN(new Date(s)) && localStamp(new Date(s)).slice(0, 10) === s.slice(0, 10);
}
function check(r, now = new Date()) {
  if (!Number.isInteger(r.value) || r.value < 10 || r.value > 700) return 'Enter a whole number between 10 and 700.';
  if (!Object.hasOwn(TYPES, r.type)) return 'Choose when you took this reading.';
  if (!validStamp(r.at)) return 'Enter a valid date and time.';
  if (new Date(r.at) - now > 60000) return 'The date and time can’t be in the future.';
  return '';
}
function average(list) {
  return list.length ? Math.round(list.reduce((s, r) => s + r.value, 0) / list.length) : null;
}
// "7 days" means today and the 6 calendar days before it.
function since(list, days, now = new Date()) {
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1);
  return list.filter(r => new Date(r.at) >= start);
}
const newestFirst = (a, b) => a.at < b.at ? 1 : a.at > b.at ? -1 : 0;

function toCSV(list) {
  const q = s => `"${String(s).replace(/"/g, '""')}"`;
  const rows = [...list].sort(newestFirst).map(r =>
    [r.at.slice(0, 10), r.at.slice(11), TYPES[r.type].label, r.value, status(r.type, r.value).label, r.note || ''].map(q).join(','));
  return '\uFEFF' + ['Date,Time,Type,mg/dL,Status,Notes', ...rows].join('\r\n') + '\r\n';
}
function parseCSV(text) {
  const rows = []; let row = [], cell = '', quoted = false;
  text = text.replace(/^\uFEFF/, '');
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}
function fromCSV(text) {
  const [head, ...rows] = parseCSV(text);
  if (!head || head.slice(0, 4).join() !== 'Date,Time,Type,mg/dL') throw new Error('That file isn’t a backup from this app.');
  const readings = []; let skipped = 0;
  for (const c of rows) {
    if (c.every(x => !x)) continue;
    const type = Object.keys(TYPES).find(k => TYPES[k].label === c[2]);
    const r = { at: `${c[0]}T${c[1]}`, type, value: Number(c[3]), note: c[5] || '' };
    if (check(r)) skipped++; else readings.push(r);
  }
  return { readings, skipped };
}
const sameKey = r => JSON.stringify([r.at, r.type, r.value, r.note || '']);

if (typeof module !== 'undefined') module.exports = { TYPES, status, localStamp, check, average, since, toCSV, fromCSV, sameKey };
