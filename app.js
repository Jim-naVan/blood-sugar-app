const $ = id => document.getElementById(id);
const KEY = 'blood-sugar.readings', BACKUP_KEY = 'blood-sugar.lastExport';
const SHORT = { all: 'All', fasting: 'Fasting', after: 'Right after', later: '1–2 hours' };
let readings = [], editing = null, chosen = null, days = 14, filter = 'all', shown = 30, locked = false;

function el(tag, props = {}, ...kids) {
  const n = Object.assign(document.createElement(tag), props);
  n.append(...kids);
  return n;
}
function problem(msg) { $('problem').textContent = msg; $('problem').hidden = !msg; }

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    const data = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(data)) throw 0;
    readings = data; locked = false;
  } catch {
    locked = true; // never overwrite data we could not read
    problem('Your saved readings could not be opened. Saving is turned off so nothing gets overwritten.');
  }
}
function store(next) {
  if (locked) return false;
  try { localStorage.setItem(KEY, JSON.stringify(next)); }
  catch { problem('This reading could not be saved on this device. Export a backup, then try again.'); return false; }
  readings = next; problem(''); return true;
}

function segments(box, options, current, pick) {
  box.replaceChildren(...options.map(([k, label]) => {
    const b = el('button', { type: 'button', textContent: label, onclick: () => pick(k) });
    b.setAttribute('aria-pressed', String(k === current));
    return b;
  }));
}
function statusTag(r) {
  const s = status(r.type, r.value);
  return el('span', { className: 'status' }, el('i', { className: s.tone, textContent: s.icon, ariaHidden: 'true' }), s.label);
}
const fmtDay = d => d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' });
const fmtTime = d => d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
const fmtShort = d => d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

function drawTypes() {
  segments($('types'), Object.entries(TYPES).map(([k, t]) => [k, t.label]), chosen, k => { chosen = k; drawTypes(); });
}
function resetForm() {
  editing = chosen = null;
  $('form').reset(); $('at').value = localStamp(new Date());
  $('error').textContent = ''; $('form-title').textContent = 'New reading'; $('save').textContent = 'Save reading';
  $('edit-actions').hidden = true; drawTypes();
}
function edit(r) {
  editing = r.id; chosen = r.type;
  $('value').value = r.value; $('at').value = r.at; $('note').value = r.note || '';
  $('error').textContent = ''; $('form-title').textContent = 'Edit reading'; $('save').textContent = 'Save changes';
  $('edit-actions').hidden = false; $('result').replaceChildren(); drawTypes();
  $('form').scrollIntoView({ block: 'start' });
}
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2);

$('form').onsubmit = e => {
  e.preventDefault();
  const text = $('value').value.trim();
  const r = { id: editing || newId(), value: /^\d+$/.test(text) ? Number(text) : NaN, type: chosen, at: $('at').value.slice(0, 16), note: $('note').value.trim() };
  const err = check(r);
  $('error').textContent = err;
  if (err) return;
  if (!store(editing ? readings.map(x => x.id === editing ? r : x) : [...readings, r])) return;
  document.activeElement?.blur();
  resetForm(); draw(); showResult(r);
};
function showResult(r) {
  const s = status(r.type, r.value), box = el('div', { className: 'saved' }, `Saved ${r.value} mg/dL. `, statusTag(r));
  if (s.tone === 'crit') {
    box.className = 'alert';
    box.append(el('p', { textContent: 'CDC advice for low blood sugar: have 15 grams of carbs, wait 15 minutes, then check again. Repeat if you’re still below 70.' }));
    if (s.key === 'severe') box.append(el('p', { textContent: 'Below 55 is severely low and you may need help. Tell someone near you now. If you can’t safely swallow or feel you may pass out, call 911.' }));
  }
  $('result').replaceChildren(box);
}
$('cancel').onclick = resetForm;
$('delete').onclick = () => {
  if (confirm('Delete this reading?') && store(readings.filter(r => r.id !== editing))) { resetForm(); draw(); }
};

function draw() {
  segments($('ranges'), [7, 14, 30, 90].map(d => [d, `${d} days`]), days, d => { days = d; draw(); });
  segments($('filters'), Object.entries(SHORT), filter, f => { filter = f; draw(); });
  const recent = since(readings, days);
  $('averages').replaceChildren(...Object.entries(TYPES).map(([k, t]) => {
    const list = recent.filter(r => r.type === k), dot = el('span', { className: 'dot' });
    dot.style.background = t.color;
    return el('div', {}, el('span', {}, dot, SHORT[k]), el('b', { textContent: average(list) ?? '–' }),
      el('span', { textContent: list.length ? `average of ${list.length}` : 'no readings' }));
  }));
  drawChart(recent.filter(r => filter === 'all' || r.type === filter));
  drawHistory();
  const last = localStorage.getItem(BACKUP_KEY);
  $('backup-status').textContent = last ? `Last export: ${fmtDay(new Date(last))}` : 'Not exported yet.';
}

function drawChart(list) {
  const box = $('chart');
  $('chart-caption').textContent = {
    all: 'Tap a dot for details. Choose one type to see its CDC target.', fasting: 'CDC target: 80 to 130 mg/dL.',
    later: 'CDC target: below 180 mg/dL.', after: 'The CDC has no target for right after eating.' }[filter];
  if (!list.length) { box.replaceChildren(el('p', { className: 'empty', textContent: 'No readings in this period yet.' })); return; }
  const W = Math.max(280, box.clientWidth), H = 230, L = 34, R = 12, T = 14, B = 26;
  const limits = { fasting: [80, 130], later: [180] }[filter] || [];
  const vals = [...list.map(r => r.value), ...limits];
  const lo = Math.max(0, Math.floor((Math.min(...vals) - 10) / 20) * 20), hi = Math.ceil((Math.max(...vals) + 10) / 20) * 20;
  const now = new Date(), t0 = +new Date(now.getFullYear(), now.getMonth(), now.getDate() - days + 1), t1 = +new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const x = r => L + (new Date(r.at) - t0) / (t1 - t0) * (W - L - R), y = v => T + (hi - v) / (hi - lo) * (H - T - B);
  const NS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(NS, 'svg');
  const add = (tag, attrs, text) => { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (text) n.textContent = text; svg.append(n); return n; };
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.setAttribute('role', 'img');
  svg.setAttribute('aria-label', `Blood sugar over the last ${days} days. ${list.length} readings, all listed under History.`);
  const step = [20, 40, 50, 100, 200].find(s => (hi - lo) / s <= 5);
  for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) {
    add('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: 'var(--line)' });
    add('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, String(v));
  }
  for (const [t, a] of [[t0, 'start'], [(t0 + t1) / 2, 'middle'], [t1 - 1, 'end']])
    add('text', { x: a === 'start' ? L : a === 'end' ? W - R : (L + W - R) / 2, y: H - 6, 'text-anchor': a }, fmtShort(new Date(t)));
  for (const v of limits) {
    add('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: 'var(--muted)', 'stroke-width': 1.5, 'stroke-dasharray': '6 4' });
    add('text', { x: W - R, y: v === 80 ? y(v) + 14 : y(v) - 5, 'text-anchor': 'end', stroke: 'var(--surface)', 'stroke-width': 4, 'paint-order': 'stroke' }, `CDC target ${v}`);
  }
  const pts = [...list].sort(newestFirst).reverse();
  for (const k in TYPES) {
    const p = pts.filter(r => r.type === k);
    if (p.length > 1) add('polyline', { points: p.map(r => `${x(r)},${y(r.value)}`).join(' '), fill: 'none', stroke: TYPES[k].color, 'stroke-width': 2, 'stroke-linejoin': 'round' });
  }
  for (const r of pts) add('circle', { cx: x(r), cy: y(r.value), r: 4.5, fill: TYPES[r.type].color, stroke: 'var(--surface)', 'stroke-width': 2 });
  const ring = add('circle', { r: 8, fill: 'none', stroke: 'var(--ink)', 'stroke-width': 2, visibility: 'hidden' });
  const tip = el('div', { className: 'tip', hidden: true });
  const pick = e => {
    const b = svg.getBoundingClientRect(), px = (e.clientX - b.left) * W / b.width, py = (e.clientY - b.top) * H / b.height;
    const d = r => Math.hypot(x(r) - px, y(r.value) - py);
    const r = pts.reduce((a, c) => d(c) < d(a) ? c : a);
    if (d(r) > 40) return hide();
    const when = new Date(r.at);
    ring.setAttribute('cx', x(r)); ring.setAttribute('cy', y(r.value)); ring.setAttribute('visibility', 'visible');
    tip.replaceChildren(el('b', { textContent: `${r.value} mg/dL` }), el('div', { textContent: TYPES[r.type].label }), el('div', { textContent: `${fmtShort(when)}, ${fmtTime(when)}` }));
    tip.hidden = false;
    const s = b.width / W, left = x(r) * s;
    tip.style.left = `${left > b.width / 2 ? Math.max(0, left - 164) : Math.min(b.width - 150, left + 14)}px`;
    tip.style.top = `${Math.min(Math.max(0, y(r.value) * s - 30), H - 80)}px`;
  };
  const hide = () => { tip.hidden = true; ring.setAttribute('visibility', 'hidden'); };
  svg.onpointerdown = svg.onpointermove = pick;
  svg.onpointerleave = e => { if (e.pointerType === 'mouse') hide(); };
  box.replaceChildren(svg, tip);
}

function drawHistory() {
  const sorted = [...readings].sort(newestFirst), thisYear = new Date().getFullYear();
  $('more').hidden = sorted.length <= shown;
  $('history-key').hidden = !sorted.length;
  if (!sorted.length) {
    $('history').replaceChildren(el('p', { className: 'empty', textContent: 'Your readings will appear here. Tap one to edit or delete it.' }));
    return;
  }
  const head = el('tr', {}, ...['Date', 'Time', 'mg/dL', 'Type', 'Notes'].map(t => el('th', { scope: 'col', textContent: t })));
  const rows = sorted.slice(0, shown).map(r => {
    const d = new Date(r.at), s = status(r.type, r.value);
    const value = el('button', { type: 'button', ariaLabel: `${r.value}, ${s.label}. Edit reading` },
      el('b', { textContent: r.value }), el('i', { className: s.tone, textContent: s.icon }));
    const day = el('td', { textContent: fmtShort(d) });
    if (d.getFullYear() !== thisYear) day.append(el('small', { textContent: d.getFullYear() }));
    return el('tr', { className: 'item', onclick: () => edit(r) }, day, el('td', { textContent: fmtTime(d) }),
      el('td', { className: 'status' }, value), el('td', { textContent: SHORT[r.type] }), el('td', { className: 'note', textContent: r.note || '' }));
  });
  $('history').replaceChildren(el('table', {}, el('thead', {}, head), el('tbody', {}, ...rows)));
}
$('more').onclick = () => { shown += 60; drawHistory(); };

$('export').onclick = async () => {
  if (!readings.length) return alert('There are no readings to export yet.');
  const file = new File([toCSV(readings)], `blood-sugar-${localStamp(new Date()).slice(0, 10)}.csv`, { type: 'text/csv' });
  try {
    if (navigator.canShare?.({ files: [file] })) await navigator.share({ files: [file] });
    else {
      const a = el('a', { href: URL.createObjectURL(file), download: file.name });
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }
    localStorage.setItem(BACKUP_KEY, new Date().toISOString()); draw();
  } catch (e) { if (e.name !== 'AbortError') alert('The export didn’t work. Please try again.'); }
};
$('import').onclick = () => $('file').click();
$('file').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try {
    const { readings: found, skipped } = fromCSV(await f.text());
    const have = new Set(readings.map(sameKey));
    const fresh = found.filter(r => !have.has(sameKey(r))).map(r => ({ ...r, id: newId() }));
    if (!store([...readings, ...fresh])) return;
    draw();
    alert(`Added ${fresh.length} readings. ${found.length - fresh.length} were already here.` + (skipped ? ` ${skipped} rows couldn’t be read.` : ''));
  } catch (err) { alert(err.message); }
};

load(); resetForm(); draw();
let width = innerWidth;
addEventListener('resize', () => { if (innerWidth !== width) { width = innerWidth; draw(); } });
addEventListener('storage', () => { load(); draw(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  // Reopened later: refresh the clock unless an entry is in progress.
  if (!editing && !$('value').value && !$('note').value && !chosen) $('at').value = localStamp(new Date());
  draw();
});
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
