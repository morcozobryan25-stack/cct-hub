/* CCT Hub, Part 9: google_sync.js (load last). Uses SheetJS. Exposes window.CCT.Sync */
(() => {
'use strict';
const STORES = ['users','instructors','students','classes','syllabus','modules','slides','questions','assessments','submissions','attendance','grades','tos','archives','settings'];
const SEND = STORES.filter(s => s !== 'users'); // credentials never leave the device
const EXCEL = ['students','attendance','grades','submissions'];
let db, me, root, busy = false;
const esc = v => CCT.core.esc(v);
const cfg = () => { try { return JSON.parse(localStorage.getItem('cct_sync')) || {}; } catch { return {}; } };
const setCfg = o => localStorage.setItem('cct_sync', JSON.stringify({ ...cfg(), ...o })); // per device; never synced
const req = r => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
const getAll = store => req(db.transaction(store).objectStore(store).getAll());
/* Write pulled or restored records directly, so they are not queued again */
function putRaw(store, records) {
  return new Promise((ok, no) => {
    const tx = db.transaction(store, 'readwrite');
    records.forEach(r => tx.objectStore(store).put(r));
    tx.oncomplete = ok; tx.onabort = () => no(tx.error);
  });
}
const slim = p => { const { fileBlob, logos, ...rest } = p; // files and pictures stay on the device
  if (rest.deck) rest.deck = rest.deck.map(({ image, ...s }) => s);
  return rest; };

async function call(body) {
  const { url } = cfg();
  if (!/^(https:\/\/script\.google\.com\/|http:\/\/localhost)/.test(url || '')) throw new Error('Enter your Apps Script Web App URL (it ends in /exec).');
  if (!navigator.onLine) throw new Error('You are offline. Changes stay queued.');
  // text/plain avoids a CORS preflight, which Apps Script cannot answer
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(body) });
  const out = await res.json();
  if (!out.ok) throw new Error(out.error || 'Sync failed');
  return out;
}
async function apply(records, serverWins) {
  const local = {};
  for (const { entity, payload } of records) {
    if (!STORES.includes(entity)) continue;
    local[entity] ||= new Map((await getAll(entity)).map(r => [r.id, r]));
    const old = local[entity].get(payload.id);
    if (!old || serverWins || String(payload.updatedAt) > String(old.updatedAt)) await putRaw(entity, [{ ...old, ...payload }]);
  }
}
const pending = async () => (await getAll('syncQueue')).filter(q => q.status === 'pending');
const clear = rows => new Promise((ok, no) => { const tx = db.transaction('syncQueue', 'readwrite');
  rows.forEach(q => tx.objectStore('syncQueue').delete(q.seq)); tx.oncomplete = ok; tx.onabort = () => no(tx.error); });

async function syncInstructor() {
  const { key } = cfg(), queue = await pending();
  if (!key) throw new Error('Enter your instructor key.');
  const latest = new Map(); // send only the newest version of each record
  queue.forEach(q => { if (SEND.includes(q.entity) && q.payload.id) latest.set(q.entity + q.payload.id, { entity: q.entity, payload: slim(q.payload) }); });
  const records = [...latest.values()];
  const grades = [];
  for (const c of await getAll('classes')) if (!c.archived && c.instructorId === me.profileId) grades.push(...await CCT.Grade.snapshot(c.id));
  for (let i = 0; i < Math.max(1, records.length); i += 40)
    await call({ action: 'push', key, records: records.slice(i, i + 40), grades });
  await clear(queue); // only after every batch is accepted; resending is harmless
  const started = new Date(Date.now() - 300000).toISOString(); // overlap for clock differences
  await apply((await call({ action: 'pull', key, since: cfg().since })).records);
  setCfg({ since: started, last: new Date().toLocaleString() });
  return `Sent ${records.length} records.`;
}
async function syncStudent() {
  const { studentNo, code } = cfg();
  if (!studentNo || !code) throw new Error('Enter your student number and access code.');
  const queue = await pending(), mine = queue.filter(q => q.entity === 'submissions');
  if (mine.length) {
    const { accepted } = await call({ action: 'submit', studentNo, code, submissions: mine.map(q => q.payload) });
    if (accepted < mine.length) throw new Error('A quiz was not accepted. It stays queued; tell your instructor.');
  }
  await clear(queue);
  await apply((await call({ action: 'join', studentNo, code })).records, true);
  setCfg({ last: new Date().toLocaleString() });
  return mine.length ? `Submitted ${mine.length} quiz(zes) and updated.` : 'Updated.';
}
/* First use on a student's own device: download records, then create a local sign-in */
async function join(studentNo, code, pin) {
  if (!/^\d{6}$/.test(pin) || pin === '000000') throw new Error('Choose a 6-digit PIN other than 000000.');
  setCfg({ studentNo, code: code.toUpperCase() });
  await syncStudent();
  const s = (await getAll('students')).find(x => x.studentNo === studentNo);
  await putRaw('users', [{ id: s.userId, role: 'student', username: studentNo, profileId: s.id, active: true, salt: '', pinHash: '' }]);
  await CCT.Roster.changePin(s.userId, pin);
  return 'Ready. Sign in below with your new PIN.';
}
async function sync() {
  if (busy) return; busy = true;
  try { return await (me.role === 'student' ? syncStudent() : syncInstructor()); }
  finally { busy = false; }
}

/* ---------- Backup, restore, Excel ---------- */
const download = (blob, name) => { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
const today = () => new Date().toLocaleDateString('en-CA');
async function backup() {
  const data = {};
  for (const s of STORES) data[s] = (await getAll(s)).map(({ fileBlob, ...r }) => r);
  download(new Blob([JSON.stringify({ app: 'cct_hub', version: 2, data })], { type: 'application/json' }), `CCT_backup_${today()}.json`);
}
async function restore(file) {
  const b = JSON.parse(await file.text());
  if (b.app !== 'cct_hub' || !b.data) throw new Error('This is not a CCT Hub backup.');
  if (!confirm('Restore will overwrite records that have the same ID. Continue?')) return 'Cancelled.';
  for (const s of STORES) await putRaw(s, b.data[s] || []);
  await CCT.core.save(SEND.flatMap(s => (b.data[s] || []).map(r => [s, r]))); // queue for the server
  return 'Backup restored.';
}
async function exportExcel() {
  const wb = XLSX.utils.book_new();
  for (const s of EXCEL) XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet((await getAll(s)).map(r =>
    Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v && typeof v === 'object' ? JSON.stringify(v) : v])))), s);
  XLSX.writeFile(wb, `CCT_records_${today()}.xlsx`);
}
async function importExcel(file) {
  const wb = XLSX.read(await file.arrayBuffer()), ops = [];
  for (const s of EXCEL) {
    if (!wb.Sheets[s]) continue;
    const old = new Map((await getAll(s)).map(r => [r.id, r]));
    for (const row of XLSX.utils.sheet_to_json(wb.Sheets[s])) {
      if (!row.id) continue;
      for (const k in row) if (typeof row[k] === 'string' && /^[[{]/.test(row[k])) row[k] = JSON.parse(row[k]);
      ops.push([s, { ...old.get(row.id), ...row }]);
    }
  }
  if (!ops.length || !confirm(`Import ${ops.length} records?`)) return 'Nothing imported.';
  await CCT.core.save(ops);
  return `Imported ${ops.length} records.`;
}

/* ---------- Settings panel ---------- */
const btn = (a, t) => `<button type="button" data-a="${a}" class="px-3 py-1.5 rounded text-sm bg-[#6B0F1A] text-white">${t}</button>`;
const field = (id, label, type = 'text') => `<label class="block text-sm my-1">${label}<input id="s_${id}" type="${type}" value="${esc(cfg()[id] || '')}" class="border rounded p-1.5 w-full"></label>`;
const file = (a, label, accept) => `<label class="block text-sm my-1">${label} <input type="file" data-f="${a}" accept="${accept}"></label>`;
async function render(message = '') {
  const n = (await pending()).filter(q => me.role !== 'student' || q.entity === 'submissions').length, student = me.role === 'student';
  root.innerHTML = `<section class="bg-white border rounded p-4"><h2 class="font-bold text-[#6B0F1A]">Sync and backup</h2>
    <p class="text-sm">${n} pending change(s). Last sync: ${esc(cfg().last || 'never')}.</p>
    ${field('url', 'Web App URL')}
    ${student ? field('studentNo', 'Student number') + field('code', 'Access code from your instructor') + field('pin', 'First time on this device: choose a 6-digit PIN', 'password') : field('key', 'Instructor key', 'password')}
    <div class="flex flex-wrap gap-2 my-2">${btn('sync', 'Sync Now')}${student ? btn('join', 'Set up this device') : btn('codes', 'Download student access codes') + btn('backup', 'Backup (JSON)') + btn('excel', 'Export Excel')}</div>
    ${student ? '' : file('restore', 'Restore JSON backup', '.json') + file('import', 'Import Excel', '.xlsx')}
    <p class="text-sm" role="status">${esc(message)}</p></section>`;
}
const val = id => root.querySelector('#s_' + id)?.value.trim() || '';
const actions = {
  sync, backup: async () => { await backup(); return 'Backup downloaded. Keep it private: it holds student data.'; },
  excel: async () => { await exportExcel(); return 'Excel downloaded.'; },
  join: () => join(val('studentNo'), val('code'), val('pin')),
  async codes() {
    const { codes } = await call({ action: 'codes', key: cfg().key });
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(codes), 'Codes');
    XLSX.writeFile(wb, 'Student_access_codes.xlsx'); return 'Codes downloaded. Give each student only their own.';
  }
};
async function init({ el, user }) {
  root = el; me = user; db = await CCT.Roster.openDB();
  const keep = () => setCfg(Object.fromEntries(['url','key','studentNo','code'].filter(k => root.querySelector('#s_' + k)).map(k => [k, val(k)])));
  root.onclick = async e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    keep(); b.disabled = true;
    try { await render(await actions[b.dataset.a]()); } catch (err) { await render(err.message); }
  };
  root.onchange = async e => {
    const f = e.target.dataset.f; if (!f) return keep();
    try { await render(await (f === 'restore' ? restore : importExcel)(e.target.files[0])); } catch (err) { await render(err.message); }
  };
  const auto = () => { const c = cfg(); if (c.url && (c.key || c.code)) sync().then(m => m && render(m)).catch(() => {}); };
  window.addEventListener('online', auto);
  await render();
}
window.CCT.Sync = { init, sync, join };
})();
