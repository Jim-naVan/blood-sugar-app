const $ = id => document.getElementById(id);
const KEY = 'blood-sugar.readings', BACKUP_KEY = 'blood-sugar.lastExport', FULL_KEY = 'blood-sugar.lastBackup';
const SHORT = { all: 'All', fasting: 'Fasting', after: 'Right after', later: '1–2 hours' };
let readings = [], editing = null, chosen = null, days = 14, filter = 'all', shown = 30, histFilter = 'all', locked = false;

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
  readings = next; ready = null; $('backup').textContent = 'Full backup'; // an older prepared backup is now out of date
  problem(''); return true;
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
  $('edit-actions').hidden = true; setPhoto(null); drawTypes();
}
function edit(r) {
  editing = r.id; chosen = r.type;
  $('value').value = r.value; $('at').value = r.at; $('note').value = r.note || '';
  $('error').textContent = ''; $('form-title').textContent = 'Edit reading'; $('save').textContent = 'Save changes';
  $('edit-actions').hidden = false; $('result').replaceChildren(); setPhoto(r.photo); drawTypes();
  $('form').scrollIntoView({ block: 'start' });
}
const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2);

// Picture for the entry being filled in: newPhoto is unsaved, keptPhoto is already stored.
let newPhoto = null, keptPhoto = null, photoTurn = 0, previewURL = null;
function showPreview(url) {
  if (previewURL) URL.revokeObjectURL(previewURL);
  previewURL = newPhoto ? url : null; // stored thumbnails are shared, so leave those alone
  $('photo-preview').hidden = !url;
  if (url) $('photo-preview').src = url; else $('photo-preview').removeAttribute('src');
  const has = !!(newPhoto || keptPhoto);
  $('photo-pick').textContent = 'Choose picture';
  $('photo-remove').hidden = !has;
}
function setPhoto(id) {
  const turn = ++photoTurn;
  newPhoto = null; keptPhoto = id || null; $('save').disabled = false; showPreview(null);
  if (id) thumbURL(id).then(u => { if (turn === photoTurn) showPreview(u); });
}
// Two buttons, because newer Android phones offer only the gallery for a plain picture input.
$('photo-snap').onclick = () => $('photo-camera').click();
$('photo-pick').onclick = () => $('photo-file').click();
$('photo-remove').onclick = () => setPhoto(null);
$('photo-file').onchange = $('photo-camera').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  const turn = ++photoTurn;
  $('error').textContent = ''; $('save').disabled = true; $('photo-pick').textContent = 'Preparing…';
  try {
    const p = await shrinkPhoto(f);
    if (turn !== photoTurn) return;
    newPhoto = p; showPreview(jpegURL(p.thumb));
  } catch {
    if (turn !== photoTurn) return;
    $('photo-pick').textContent = 'Choose picture';
    $('error').textContent = 'That picture couldn’t be opened. Try another one.';
  }
  $('save').disabled = false;
};
async function viewPhoto(r) {
  const p = await photoGet(r.photo).catch(() => null);
  if (!p) return alert('That picture couldn’t be found on this device.');
  const url = jpegURL(p.full), d = new Date(r.at);
  $('viewer-img').src = url;
  $('viewer-text').textContent = `${r.value} mg/dL · ${TYPES[r.type].label}\n${fmtDay(d)}, ${fmtTime(d)}${r.note ? '\n' + r.note : ''}`;
  $('viewer').onclose = () => { $('viewer-img').removeAttribute('src'); URL.revokeObjectURL(url); };
  $('viewer').showModal();
}
$('viewer-close').onclick = () => $('viewer').close();
$('viewer').onclick = e => { if (e.target === $('viewer')) $('viewer').close(); };

$('form').onsubmit = async e => {
  e.preventDefault();
  if ($('save').disabled) return;
  const text = $('value').value.trim(), id = editing, picture = newPhoto;
  const r = { id: id || newId(), value: /^\d+$/.test(text) ? Number(text) : NaN, type: chosen, at: $('at').value.slice(0, 16), note: $('note').value.trim() };
  const err = check(r);
  $('error').textContent = err;
  if (err) return;
  if (picture) r.photo = newId(); else if (keptPhoto) r.photo = keptPhoto;
  if (picture) {
    const turn = photoTurn;
    $('save').disabled = true;
    try { await photoPut(r.photo, picture); }
    catch { $('save').disabled = false; $('error').textContent = 'The picture couldn’t be saved, so this reading isn’t saved yet. Try again, or remove the picture.'; return; }
    $('save').disabled = false;
    if (turn !== photoTurn) { photoDelete(r.photo); return; } // cancelled or changed meanwhile
  }
  const old = readings.find(x => x.id === id)?.photo;
  if (!store(id ? readings.map(x => x.id === id ? r : x) : [...readings, r])) { if (picture) photoDelete(r.photo); return; }
  if (old && old !== r.photo) photoDelete(old);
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
  const old = readings.find(r => r.id === editing)?.photo;
  if (confirm('Delete this reading?') && store(readings.filter(r => r.id !== editing))) { if (old) photoDelete(old); resetForm(); draw(); }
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
  const last = k => { const t = localStorage.getItem(k); return t ? fmtDay(new Date(t)) : 'never'; };
  $('backup-status').textContent = `Last full backup: ${last(FULL_KEY)}. Last CSV: ${last(BACKUP_KEY)}.`;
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
  segments($('history-filters'), [['all', 'All'], ['in', 'In target'], ['out', 'Out of range']], histFilter, k => { histFilter = k; shown = 30; drawHistory(); });
  // Right after eating has no CDC target, so those readings count as out of range only when low.
  const group = r => ({ in: 'in', none: '' })[status(r.type, r.value).key] ?? 'out';
  const sorted = readings.filter(r => histFilter === 'all' || group(r) === histFilter).sort(newestFirst), thisYear = new Date().getFullYear();
  $('more').hidden = sorted.length <= shown;
  $('history-key').hidden = !sorted.length;
  if (!sorted.length) {
    $('history').replaceChildren(el('p', { className: 'empty', textContent: readings.length ? 'No readings in this group yet.' : 'Your readings will appear here. Tap one to edit or delete it.' }));
    return;
  }
  const head = el('tr', {}, ...['Date', 'Time', 'mg/dL', 'Type', 'Notes'].map(t => el('th', { scope: 'col', textContent: t })));
  const rows = sorted.slice(0, shown).map(r => {
    const d = new Date(r.at), s = status(r.type, r.value);
    const value = el('button', { type: 'button', ariaLabel: `${r.value}, ${s.label}. Edit reading` },
      el('b', { textContent: r.value }), el('i', { className: s.tone, textContent: s.icon }));
    const day = el('td', { textContent: fmtShort(d) });
    if (d.getFullYear() !== thisYear) day.append(el('small', { textContent: d.getFullYear() }));
    const note = el('td', { className: 'note', textContent: r.note || '' });
    if (r.photo) {
      const img = el('img', { alt: '' });
      thumbURL(r.photo).then(u => { if (u) img.src = u; });
      note.append(el('button', { type: 'button', className: 'thumb', ariaLabel: 'View picture', onclick: e => { e.stopPropagation(); viewPhoto(r); } }, img));
    }
    return el('tr', { className: 'item', onclick: () => edit(r) }, day, el('td', { textContent: fmtTime(d) }),
      el('td', { className: 'status' }, value), el('td', { textContent: SHORT[r.type] }), note);
  });
  $('history').replaceChildren(el('table', {}, el('thead', {}, head), el('tbody', {}, ...rows)));
}
$('more').onclick = () => { shown += 60; drawHistory(); };

async function shareFile(file) {
  if (navigator.canShare?.({ files: [file] })) return navigator.share({ files: [file] });
  const a = el('a', { href: URL.createObjectURL(file), download: file.name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
$('export').onclick = async () => {
  if (!readings.length) return alert('There are no readings to export yet.');
  try {
    await shareFile(new File([toCSV(readings)], `blood-sugar-${localStamp(new Date()).slice(0, 10)}.csv`, { type: 'text/csv' }));
    localStorage.setItem(BACKUP_KEY, new Date().toISOString()); draw();
  } catch (e) { if (e.name !== 'AbortError') alert('The export didn’t work. Please try again.'); }
};
// iPhone only opens the share sheet right after a tap. If preparing took too long, a second tap saves the file.
let ready = null;
$('backup').onclick = async () => {
  if (!readings.length) return alert('There are no readings to back up yet.');
  const b = $('backup');
  try {
    if (!ready) {
      b.disabled = true; b.textContent = 'Preparing…';
      ready = await makeBackup(readings);
    }
    b.disabled = false; b.textContent = 'Save backup file';
    await shareFile(ready.file);
    if (ready.missing) alert(`${ready.missing} pictures couldn’t be found and aren’t in this backup.`);
    localStorage.setItem(FULL_KEY, new Date().toISOString());
    ready = null; b.textContent = 'Full backup'; draw();
  } catch (e) {
    b.disabled = false;
    if (e.name === 'NotAllowedError' && ready) return alert('Your backup is ready. Tap “Save backup file” to save it.');
    ready = null; b.textContent = 'Full backup';
    if (e.name !== 'AbortError') alert('The backup didn’t work. Please try again.');
  }
};
async function restore(text) {
  const { readings: found, skipped } = text.startsWith(BACKUP_HEAD) ? readBackup(text) : fromCSV(text);
  const next = readings.map(r => ({ ...r })), have = new Map(next.map(r => [sameKey(r), r])), added = [];
  let fresh = 0;
  try {
    for (const { picture, ...r } of found) {
      let mine = have.get(sameKey(r));
      if (!mine) { mine = { ...r, id: newId() }; next.push(mine); have.set(sameKey(r), mine); fresh++; }
      if (picture && !mine.photo) { const id = newId(); await photoPut(id, picture); added.push(id); mine.photo = id; }
    }
  } catch { added.forEach(photoDelete); throw new Error('There wasn’t enough room to restore the pictures. Nothing was changed.'); }
  if (!store(next)) { added.forEach(photoDelete); return; }
  draw();
  return `Added ${fresh} readings and ${added.length} pictures. ${found.length - fresh} readings were already here.` + (skipped ? ` ${skipped} rows couldn’t be read.` : '');
}
$('import').onclick = () => $('file').click();
$('file').onchange = async e => {
  const f = e.target.files[0]; e.target.value = '';
  if (!f) return;
  try { const msg = await restore(await f.text()); if (msg) alert(msg); } catch (err) { alert(err.message); }
};

load(); resetForm(); draw();
let width = innerWidth;
addEventListener('resize', () => { if (innerWidth !== width) { width = innerWidth; draw(); } });
addEventListener('storage', () => { load(); draw(); });
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  // Reopened later: refresh the clock unless an entry is in progress.
  if (!editing && !$('value').value && !$('note').value && !chosen && !newPhoto) $('at').value = localStamp(new Date());
  draw();
});
navigator.storage?.persist?.();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
