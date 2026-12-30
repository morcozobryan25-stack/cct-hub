/* CCT Lesson & Assessment Hub, Part 2: roster_and_classes.js
   Needs: SheetJS (window.XLSX), Tailwind (CDN). Exposes window.CCT.Roster */
(() => {
'use strict';

/* ---------- Database (shared schema v1) ---------- */
const SCHEMA = { // name: [keyPath, ...indexes]  & unique, * multiEntry, + compound
  users:['id','&username','role'], instructors:['id','&userId','active'],
  students:['id','&studentNo','userId'], classes:['id','instructorId','*studentIds','term'],
  syllabus:['id','classId'], modules:['id','classId','classId+week'], slides:['id','moduleId'],
  questions:['id','topicId','bloom','difficulty','*tags'], assessments:['id','classId','type'],
  submissions:['id','studentId','assessmentId','assessmentId+studentId'],
  attendance:['classId+date+studentId','studentId','classId+date'],
  grades:['classId+studentId+period','classId','studentId'], tos:['id','classId'],
  syncQueue:['seq','status','entity'], archives:['id','classId','term'], settings:['id']
};
const path = s => s.includes('+') ? s.split('+') : s;
const openDB = () => new Promise((ok, no) => {
  const r = indexedDB.open('cct_hub', 2);
  r.onupgradeneeded = e => {
    for (const [name, [key, ...idx]] of Object.entries(SCHEMA)) {
      if (r.result.objectStoreNames.contains(name)) continue;
      const st = r.result.createObjectStore(name, { keyPath: path(key), autoIncrement: name === 'syncQueue' });
      idx.forEach(i => { const n = i.replace(/^[&*]/, '');
        st.createIndex(n, path(n), { unique: i[0] === '&', multiEntry: i[0] === '*' }); });
    }
    if (e.oldVersion === 1) r.transaction.objectStore('classes').openCursor().onsuccess = ev => { // v1 to v2
      const cur = ev.target.result; if (!cur) return;
      const c = cur.value;
      c.manualUD = Object.fromEntries(Object.entries(c.ud || {}).map(([id, ud]) => [id, { ud, by: 'earlier version', at: c.updatedAt, reason: 'Migrated' }]));
      c.gradingSchemeId ||= 'cct-standard'; c.numericalScaleMode ||= 'based15';
      delete c.ud; delete c.autoUD; cur.update(c); cur.continue();
    };
  };
  r.onsuccess = () => { r.result.onversionchange = () => r.result.close(); ok(r.result); };
  r.onerror = () => no(r.error); r.onblocked = () => alert('Close other CCT Hub tabs, then reload.');
});

let db, root, me, hooks = {}, view = { name: 'dash' };
const all = store => new Promise((ok, no) => {
  const r = db.transaction(store).objectStore(store).getAll();
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();

/* One atomic transaction for the records and their sync queue entries */
async function save(ops) {
  await window.CCT.guard?.(ops, me); // role check before any write
  return new Promise((ok, no) => {
    const tx = db.transaction([...new Set(ops.map(o => o[0])), 'syncQueue'], 'readwrite');
    tx.oncomplete = () => { ok(); window.dispatchEvent(new CustomEvent('cct:changed')); };
    tx.onabort = () => no(tx.error);
    for (const [store, rec] of ops) {
      rec.updatedAt = now(); rec.createdAt ||= rec.updatedAt; rec.deleted ||= false;
      tx.objectStore(store).put(rec);
      const { pinHash, salt, ...safe } = rec; // credentials never enter the queue
      tx.objectStore('syncQueue').add({ opId: uid(), entity: store, entityKey: rec.id,
        action: 'upsert', payload: safe, status: 'pending', retries: 0 });
    }
  });
}

/* ---------- Accounts ---------- */
const hex = b => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
async function hashPin(pin, salt) {
  const enc = new TextEncoder();
  const k = await crypto.subtle.importKey('raw', enc.encode(pin), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(salt), iterations: 100000 }, k, 256));
}
async function verifyPin(username, pin) {
  const u = (await all('users')).find(x => x.username === username && x.active);
  return u && u.pinHash === await hashPin(pin, u.salt) ? u : null;
}
const code6 = () => String(crypto.getRandomValues(new Uint32Array(1))[0] % 900000 + 100000);
const nextTemp = used => {
  const prefix = `TEMP-${new Date().getFullYear()}-`;
  const n = Math.max(0, ...[...used].filter(s => s.startsWith(prefix)).map(s => +s.slice(prefix.length))) + 1;
  return prefix + String(n).padStart(3, '0');
};

/* ---------- Classes ---------- */
const FIELDS = [['courseCode','Course code'],['title','Course title'],['program','Program'],
  ['year','Year level'],['section','Section'],['units','Units','number'],['schedule','Schedule'],
  ['semester','Semester'],['ay','Academic year'],['instructorName','Instructor'],
  ['department','School / Department'],['totalMeetings','Total meetings','number'],
  ['totalHours','Total class hours','number'],['hoursPerMeeting','Hours per meeting','number'],['midtermEnd','Midterm ends','date']];
const label = c => `${c.courseCode} – ${c.program}-${c.year}-${c.section}`;
const mine = c => me.role === 'admin' || c.instructorId === me.profileId;
async function getClass(id) {
  const c = (await all('classes')).find(x => x.id === id);
  if (!c || !mine(c)) throw new Error('Class not found or not assigned to you.');
  return c;
}
async function saveClass(data, id) {
  const c = id ? await getClass(id) : { id: uid(), instructorId: me.profileId, studentIds: [], archived: false };
  FIELDS.forEach(([k, , t]) => c[k] = t === 'number' ? Number(data[k]) || 0 : String(data[k] || '').trim());
  if (!c.courseCode || !c.title || !c.section) throw new Error('Course code, title and section are required.');
  c.term = `${c.ay} ${c.semester}`;
  await save([['classes', c]]);
  return c;
}

/* ---------- Excel import ---------- */
const ALIAS = { no:['studentnumber','studentno','studentid','idnumber'], last:['lastname','surname','familyname'],
  first:['firstname','givenname'], middle:['middlename','middleinitial','mi'],
  email:['institutionalemail','email','emailaddress'], full:['studentname','name','fullname','nameofstudent'] };
const norm = s => String(s ?? '').toLowerCase().replace(/[^a-z]/g, '');
const nameKey = s => norm(`${s.lastName}|${s.firstName}`);

async function parseRoster(file) {
  const wb = XLSX.read(await file.arrayBuffer());
  for (const sheet of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheet], { header: 1, defval: '' });
    // headers may span two rows (CCT class record: "Student Number" above "Last Name")
    let col, start = -1;
    for (const need of [c => c.last != null && c.first != null, c => c.full != null]) {
      start = rows.findIndex((r, n) => {
        col = {};
        [rows[n - 1] || [], r].forEach(row => row.forEach((h, i) => { for (const k in ALIAS) if (ALIAS[k].includes(norm(h))) col[k] = i; }));
        return need(col);
      });
      if (start >= 0) break;
    }
    if (start < 0) continue;
    return rows.slice(start + 1).map(r => {
      const get = k => String(r[col[k]] ?? '').trim();
      let lastName = get('last'), firstName = get('first'), middleName = get('middle'), check = false;
      if (!lastName && get('full').includes(',')) { // "LAST, FIRST MIDDLE"
        const [l, rest] = get('full').split(',');
        const parts = rest.trim().split(/\s+/);
        lastName = l.trim(); middleName = parts.length > 1 ? parts.pop() : ''; firstName = parts.join(' ');
        check = true; // middle name is a guess
      }
      return { studentNo: get('no'), lastName, firstName, middleName, email: get('email'), check };
    }).filter(s => s.lastName && s.firstName);
  }
  throw new Error('No header row found. Include Student Number, Last Name and First Name columns.');
}

/* Creates accounts and enrolls. Returns temp credentials, shown only once. */
async function importStudents(classId, rows) {
  const cls = await getClass(classId);
  const students = await all('students'), users = await all('users');
  const byNo = new Map(students.map(s => [s.studentNo, s]));
  const used = new Set([...users.map(u => u.username), ...students.flatMap(s => [s.studentNo, ...(s.previousNos || [])])]);
  const names = new Set(students.filter(s => cls.studentIds.includes(s.id)).map(nameKey));
  const ops = [], temps = [], skipped = [];
  let added = 0;
  for (const r of rows) {
    let s = r.studentNo && byNo.get(r.studentNo);
    const who = `${r.lastName}, ${r.firstName}`;
    if (s && cls.studentIds.includes(s.id)) { skipped.push(`${who}: already enrolled`); continue; }
    if (!s) {
      if (names.has(nameKey(r))) { skipped.push(`${who}: same name in class (use Set official no.)`); continue; }
      if (used.has(r.studentNo)) { skipped.push(`${who}: number already used`); continue; }
      const studentNo = r.studentNo || nextTemp(used), isTemp = !r.studentNo;
      const pin = isTemp ? code6() : '000000', salt = uid();
      const id = uid(), userId = uid();
      s = { id, userId, studentNo, isTemp, previousNos: [], lastName: r.lastName,
        firstName: r.firstName, middleName: r.middleName, email: r.email };
      ops.push(['students', s], ['users', { id: userId, role: 'student', username: studentNo,
        profileId: id, salt, pinHash: await hashPin(pin, salt), mustChangePin: true, active: true }]);
      if (isTemp) temps.push({ 'Temporary ID': studentNo, Name: who, 'Onboarding Code': pin });
      used.add(studentNo); byNo.set(studentNo, s);
    }
    names.add(nameKey(s)); cls.studentIds.push(s.id); added++;
  }
  if (added) await save([...ops, ['classes', cls]]);
  return { added, temps, skipped };
}

/* Only the number changes. Grades and attendance point to student.id. */
async function updateStudentNo(studentId, newNo) {
  newNo = String(newNo).trim();
  if (!/^[A-Za-z0-9-]{5,20}$/.test(newNo) || newNo.startsWith('TEMP')) throw new Error('Enter a valid official student number.');
  const users = await all('users'), s = (await all('students')).find(x => x.id === studentId);
  if (!(await all('classes')).some(c => mine(c) && c.studentIds.includes(studentId))) throw new Error('Student is not in your classes.');
  if (users.some(u => u.username === newNo)) throw new Error('That student number already has an account.');
  const u = users.find(x => x.id === s.userId);
  s.previousNos = [...(s.previousNos || []), s.studentNo];
  s.studentNo = u.username = newNo; s.isTemp = false;
  await save([['students', s], ['users', u]]);
}

/* ---------- Archive ---------- */
async function archiveClass(id, flag = true) {
  const c = await getClass(id); c.archived = flag;
  await save([['classes', c]]);
}
async function archiveStudent(classId, studentId, flag = true) {
  const c = await getClass(classId);
  const set = new Set(c.archivedStudentIds || []);
  flag ? set.add(studentId) : set.delete(studentId);
  c.archivedStudentIds = [...set];
  await save([['classes', c]]);
}
/* Admin only, and only after the instructor's approval code is verified */
async function archiveInstructor(instructorId, code, flag = true) {
  if (me.role !== 'admin' || !(await hooks.verifyApproval?.(instructorId, code))) throw new Error('Instructor approval required.');
  const i = (await all('instructors')).find(x => x.id === instructorId);
  i.archived = flag; i.active = !flag;
  const u = (await all('users')).find(x => x.id === i.userId);
  u.active = !flag;
  await save([['instructors', i], ['users', u]]);
}
/* For the student view: their own archived classes */
const studentArchive = async studentId => (await all('classes')).filter(c =>
  c.studentIds.includes(studentId) && (c.archived || c.archivedStudentIds?.includes(studentId)));

/* ---------- Export ---------- */
function writeBook(sheets, name) {
  const wb = XLSX.utils.book_new();
  for (const [title, rows] of Object.entries(sheets))
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(rows), title);
  XLSX.writeFile(wb, name.replace(/[^\w-]+/g, '_') + '.xlsx');
}
async function exportRoster(classId) {
  const c = await getClass(classId);
  const students = (await all('students')).filter(s => c.studentIds.includes(s.id))
    .sort((a, b) => a.lastName.localeCompare(b.lastName));
  const att = await all('attendance');
  const noOf = Object.fromEntries(students.map(s => [s.id, s.studentNo]));
  const records = async store => (await all(store)).filter(r => r.classId === classId)
    .map(({ classId, studentId, createdAt, updatedAt, deleted, ...r }) => ({ studentNo: noOf[studentId], ...r }));
  writeBook({
    Roster: students.map(s => ({ 'Student Number': s.studentNo, 'Last Name': s.lastName, 'First Name': s.firstName,
      'Middle Name': s.middleName, 'Institutional Email': s.email,
      'UD Standing': udStatus(c, s.id, att).note, Status: c.archivedStudentIds?.includes(s.id) ? 'Archived' : 'Active' })),
    Grades: await records('grades'), Attendance: await records('attendance')
  }, label(c));
}

/* ---------- Absence warning (flag only). UD is always the instructor's decision ---------- */
function udStatus(c, studentId, att) {
  const per = Number(c.hoursPerMeeting) || 1;
  const list = att.filter(a => a.classId === c.id && a.studentId === studentId && a.status === 'absent');
  const hours = list.reduce((n, a) => n + (a.hours || per), 0), total = Number(c.totalHours) || (Number(c.totalMeetings) || 0) * per;
  const ratio = total ? hours / total : 0, flagged = total > 0 && hours * 5 >= total, ud = !!c.manualUD?.[studentId]?.ud;
  const note = ud ? 'UD (instructor decision)' : flagged ? '⚠ 20% Absence Threshold Reached — Review for UD' : ratio >= 0.15 ? 'At risk of UD' : '';
  return { absent: list.length, ratio, flagged, ud, note };
}
async function setUD(classId, studentId, ud, reason) {
  if (me.role === 'student' || !reason) throw new Error('An instructor and a reason are required.');
  const c = await getClass(classId);
  const entry = { ud, by: c.instructorName || me.profileId, at: now(), reason };
  c.manualUD = { ...c.manualUD, [studentId]: entry };
  c.udAuditNote = [...(c.udAuditNote || []), { studentId, ...entry }];
  await save([['classes', c]]);
}

/* ---------- Dashboard data ---------- */
async function stats() {
  const [classes, students, att, grades, quizzes, subs] = await Promise.all(
    ['classes','students','attendance','grades','assessments','submissions'].map(all));
  const own = classes.filter(mine), active = own.filter(c => !c.archived);
  const enrolled = c => c.studentIds.filter(id => !c.archivedStudentIds?.includes(id));
  const risk = new Set(), everyone = new Set();
  let pending = 0; const flags = [];
  for (const c of active) {
    for (const id of enrolled(c)) {
      everyone.add(id);
      const low = grades.some(g => g.classId === c.id && g.studentId === id && (g.remark === 'UD' || g.finalPct < 74.5));
      const u = udStatus(c, id, att), s = students.find(x => x.id === id);
      if (u.flagged && !u.ud) flags.push(`${label(c)}: ${s.lastName}, ${s.firstName}. ${u.note}`);
      if (low || u.note) risk.add(id);
    }
    pending += quizzes.filter(q => q.classId === c.id && q.type === 'quiz' && q.status === 'open' &&
      enrolled(c).some(id => !subs.some(s => s.assessmentId === q.id && s.studentId === id))).length;
  }
  return { own, active, students, total: everyone.size, pending, atRisk: risk.size, flags };
}

/* ---------- UI ---------- */
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const btn = (act, text, id = '', kind = 'bg-white border border-slate-300') =>
  `<button data-act="${act}" data-id="${esc(id)}" class="px-3 py-1.5 rounded text-sm focus:ring-2 focus:ring-[#F4C430] ${kind}">${text}</button>`;
const primary = 'bg-[#6B0F1A] text-white';

async function render() {
  const d = await stats();
  if (view.name === 'class') {
    const c = await getClass(view.id);
    const list = d.students.filter(s => c.studentIds.includes(s.id) &&
      !!c.archivedStudentIds?.includes(s.id) === !!view.archived).sort((a, b) => a.lastName.localeCompare(b.lastName));
    const att = await all('attendance');
    const standing = s => { const u = udStatus(c, s.id, att);
      return `<td class="p-1">${u.absent} (${Math.round(u.ratio * 100)}%) <b class="text-[#6B0F1A]">${u.note}</b></td>
      <td>${btn('ud', u.ud ? 'Remove UD' : 'Mark UD', s.id)}</td>`; };
    root.innerHTML = `${btn('back','Back')}
    <h1 class="text-2xl font-bold text-[#6B0F1A] mt-3">${esc(label(c))}</h1>
    <p class="text-sm mb-3">${esc(c.title)}, ${esc(c.units)} units, ${esc(c.schedule)}, ${esc(c.term)}</p>
    <div class="flex flex-wrap gap-2 mb-3">
      <label class="px-3 py-1.5 rounded text-sm cursor-pointer ${primary}">Upload class record
        <input type="file" accept=".xlsx,.xls,.csv" class="sr-only"></label>
      ${btn('add','Add without number')}${btn('export','Export to Excel', c.id)}${btn('edit','Edit class', c.id)}
      ${btn('arch', c.archived ? 'Restore class' : 'Archive class', c.id)}
      ${btn('toggle', view.archived ? 'Show active students' : 'Show archived students')}
    </div>
    <div class="overflow-x-auto bg-white rounded border"><table class="w-full text-sm text-left">
      <tr class="bg-[#6B0F1A] text-white"><th class="p-2">Student no.</th><th>Name</th><th>Email</th><th>Absences</th><th>UD</th><th></th></tr>
      ${list.map(s => `<tr class="border-t"><td class="p-2">${esc(s.studentNo)}</td>
        <td>${esc(`${s.lastName}, ${s.firstName} ${s.middleName}`)}</td><td>${esc(s.email)}</td>${standing(s)}
        <td class="text-right p-1">${s.isTemp ? btn('number','Set official no.', s.id) : ''}
        ${btn('sarch', view.archived ? 'Restore' : 'Archive', s.id)}</td></tr>`).join('')
        || '<tr><td colspan="6" class="p-4">No students here yet. Upload a class record to begin.</td></tr>'}
    </table></div>`;
  } else {
    const cards = d.own.filter(c => !!c.archived === !!view.archived);
    root.innerHTML = `<h1 class="text-2xl font-bold text-[#6B0F1A]">${view.archived ? 'Archived classes' : 'My classes'}</h1>
    <dl class="grid grid-cols-2 md:grid-cols-4 gap-px bg-[#F4C430] border border-[#F4C430] my-4">
      ${[['Active classes', d.active.length], ['Total students', d.total], ['Pending quizzes', d.pending], ['At-risk students', d.atRisk]]
        .map(([k, v]) => `<div class="bg-white p-3"><dt class="text-sm">${k}</dt><dd class="text-2xl font-bold">${v}</dd></div>`).join('')}
    </dl>
    ${d.flags.length ? `<div role="alert" class="border-l-4 border-[#F4C430] bg-white p-3 mb-4 text-sm">${d.flags.map(f => `<p>${esc(f)}</p>`).join('')}</div>` : ''}
    <div class="flex gap-2 mb-4">${btn('new','Create class','',primary)}${btn('toggle', view.archived ? 'Show active' : 'Show archive')}</div>
    <div class="grid gap-3 md:grid-cols-3">${cards.map(c => `
      <article class="bg-white border-t-4 border-[#6B0F1A] rounded shadow-sm p-4">
        <h2 class="font-bold">${esc(label(c))}</h2><p class="text-sm">${esc(c.title)}</p>
        <p class="text-sm text-slate-600 mb-3">${esc(c.schedule)}, ${c.studentIds.length - (c.archivedStudentIds?.length || 0)} students</p>
        ${btn('open','Open class', c.id, primary)} ${view.archived ? btn('export','Export', c.id) + btn('arch','Restore', c.id) : ''}
      </article>`).join('') || '<p>No classes to show.</p>'}</div>`;
  }
}

function dialog(html, onOk) {
  const el = document.createElement('dialog');
  el.className = 'rounded-lg p-5 w-full max-w-lg text-[#1E293B]';
  el.innerHTML = `<form method="dialog">${html}<p class="text-red-700 text-sm" role="alert"></p>
    <div class="flex justify-end gap-2 mt-4"><button value="cancel" formnovalidate class="px-3 py-1.5">Cancel</button>
    <button value="ok" class="px-3 py-1.5 rounded ${primary}">Save</button></div></form>`;
  document.body.append(el);
  el.onclose = () => el.remove();
  el.firstChild.onsubmit = async e => {
    if (e.submitter.value !== 'ok') return;
    e.preventDefault(); e.submitter.disabled = true;
    try { await onOk(Object.fromEntries(new FormData(e.target))); el.close(); await render(); }
    catch (err) { el.querySelector('[role=alert]').textContent = err.message; e.submitter.disabled = false; }
  };
  el.showModal();
}
const inputs = (fields, v = {}) => `<div class="grid grid-cols-2 gap-2">${fields.map(([k, t, type = 'text']) =>
  `<label class="text-sm">${t}<input name="${k}" type="${type}" value="${esc(v[k])}" class="w-full border rounded p-1.5"></label>`).join('')}</div>`;

async function doImport(rows) {
  const r = await importStudents(view.id, rows);
  if (r.temps.length) writeBook({ Codes: r.temps }, 'Onboarding_codes_' + Date.now());
  alert(`${r.added} enrolled.${r.temps.length ? ' Onboarding codes downloaded; keep that file private.' : ''}\n${r.skipped.join('\n')}`);
}

const actions = {
  back: () => view = { name: 'dash' },
  open: id => view = { name: 'class', id },
  toggle: () => view.archived = !view.archived,
  new: () => dialog(inputs(FIELDS, { department: 'School of Arts and Sciences' }), saveClass),
  edit: async id => dialog(inputs(FIELDS, await getClass(id)), v => saveClass(v, id)),
  add: () => dialog(inputs([['lastName','Last name'],['firstName','First name'],['middleName','Middle name'],['email','Institutional email','email']]),
    v => { if (!v.lastName.trim() || !v.firstName.trim()) throw new Error('Enter the last and first name.'); return doImport([{ ...v, studentNo: '' }]); }),
  number: id => dialog(inputs([['no','Official student number']]), v => updateStudentNo(id, v.no)),
  export: exportRoster,
  arch: async id => archiveClass(id, !(await getClass(id)).archived),
  async ud(id) {
    const c = await getClass(view.id), value = !udStatus(c, id, await all('attendance')).ud;
    const reason = prompt(`Reason for ${value ? 'marking' : 'removing'} UD (required):`);
    if (reason?.trim()) await setUD(view.id, id, value, reason.trim());
  },
  sarch: id => archiveStudent(view.id, id, !view.archived)
};

async function init(opts) {
  root = opts.el; me = opts.user; hooks = opts.hooks || {};
  db = opts.db || await openDB();
  root.onclick = async e => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const act = b.dataset.act;
    try { await actions[act](b.dataset.id); if (['back','open','toggle','arch','sarch','ud'].includes(act)) await render(); }
    catch (err) { alert(err.message); }
  };
  root.onchange = async e => {
    const input = e.target; if (input.type !== 'file' || !input.files[0]) return;
    try {
      const rows = await parseRoster(input.files[0]);
      const preview = rows.map(r => `<li>${esc(r.studentNo || 'TEMP')} ${esc(`${r.lastName}, ${r.firstName} | ${r.middleName}`)}${r.check ? ' (check middle name)' : ''}</li>`).join('');
      dialog(`<h2 class="font-bold">Import ${rows.length} students?</h2><ol class="text-sm max-h-64 overflow-auto list-decimal pl-6">${preview}</ol>`,
        () => doImport(rows));
    } catch (err) { alert(err.message); }
    input.value = '';
  };
  await render();
}

window.CCT = window.CCT || {};
async function connect(user) { me = user; db = await openDB(); } // student pages: database only, no instructor screens
async function changePin(userId, pin) {
  const u = (await all('users')).find(x => x.id === userId);
  u.salt = uid(); u.pinHash = await hashPin(pin, u.salt); u.mustChangePin = false;
  await save([['users', u]]);
}
window.CCT.core = { all, save, uid, esc, hash: hashPin };
window.CCT.Roster = { connect, changePin, udStatus, setUD, init, openDB, verifyPin, saveClass, parseRoster, importStudents, updateStudentNo,
  archiveClass, archiveStudent, archiveInstructor, studentArchive, exportRoster, stats };
})();
