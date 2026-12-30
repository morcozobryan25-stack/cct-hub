/* CCT Hub, Part 7: grading_and_attendance.js (load after Parts 2 to 6)
   Uses: SheetJS (import), ExcelJS (export). Exposes window.CCT.Grade */
(() => {
'use strict';
const comp = (key, label, weight, source) => ({ key, label, weight, source });
const PRESETS = [
  { id: 'cct-standard', name: 'Preset A: CCT Standard', components: [comp('attendance','Attendance',25,'attendance'), comp('qa','Quizzes/Activities',35,'quizact'), comp('written','Written Exam',40,'written')] },
  { id: 'cct-alt', name: 'Preset B: Alternative', components: [comp('attendance','Attendance',10,'attendance'), comp('participation','Participation',20,'manual'), comp('qa','Quizzes/Activities',30,'quizact'), comp('written','Written Exam',40,'written')] }
];
const SOURCES = { attendance: 'Attendance records', quizact: 'Quizzes and activities', quiz: 'Quizzes', activity: 'Activities', written: 'Long exams', manual: 'Typed scores' };
const TYPES = { quizact: ['quiz','activity','posttest'], quiz: ['quiz','posttest'], activity: ['activity'], written: ['longexam'] };
const CUTS = { based15: [98.5,96.5,93.5,90.5,87.5,84.5,81.5,78.5,74.5], based50: [97.5,94.5,91.5,88.5,85.5,82.5,79.5,76.5,74.5] };
const SPECIAL = { INC: 3.5, OD: 0, UD: 5 };
const CREDIT = { present: 1, late: 0.5, excused: 1, absent: 0 };
const TERMS = { midterm: 'MIDTERM', final: 'FINALTERM' };

/* ---------- Pure grade engine ---------- */
const transmute = (raw, total, mode) => (raw / total) * (mode === 'based50' ? 50 : 85) + (mode === 'based50' ? 50 : 15);
const round2 = n => Math.round((n + 1e-9) * 100) / 100;
const rating = (pct, mode) => { const i = CUTS[mode].findIndex(c => pct >= c); return (i < 0 ? 5 : 1 + i * 0.25).toFixed(2); };
const equivalent = (c, pair, mode, attendanceRaw) => c.source === 'attendance' && attendanceRaw ? 100 * pair[0] / pair[1] : transmute(pair[0], pair[1], mode);
/* pairs = {componentKey: [[raw,total],...]}; null until every weighted component has a score */
function termGrade(components, pairs, mode, attendanceRaw) {
  let total = 0;
  for (const c of components) {
    const list = (pairs[c.key] || []).filter(p => p[1] > 0);
    if (!list.length) { if (c.weight) return null; continue; }
    total += list.reduce((n, p) => n + equivalent(c, p, mode, attendanceRaw), 0) / list.length * c.weight / 100;
  }
  return round2(total);
}
function semestral(mid, fin) { // each: number, 'INC' | 'OD' | 'UD', or null
  for (const m of ['UD', 'OD', 'INC']) if (mid === m || fin === m) return m;
  return mid === null || fin === null ? null : round2((mid + fin) / 2);
}
const show = (g, mode) => g === null ? { pct: '-', num: '-', remark: '-' } : typeof g === 'string'
  ? { pct: g, num: SPECIAL[g].toFixed(2), remark: { INC: 'Lacking requirements', OD: 'Officially Dropped', UD: 'Unofficially Dropped' }[g] }
  : { pct: g.toFixed(2), num: rating(g, mode), remark: g >= 74.5 ? 'Passed' : 'Failed' };

/* ---------- Class record parser (CCT layout: labels row 13, highest scores row 17, students from row 18) ---------- */
function parseRecord(rows, components) {
  const heads = (rows[12] || []).map((v, i) => [String(v || '').replace(/\s+/g, ' ').trim().toLowerCase(), i]).filter(h => h[0] && h[1] >= 5);
  const blocks = heads.map(([text, from], n) => ({ from, to: heads[n + 1]?.[1] ?? rows[16]?.length ?? from,
    c: components.find(c => c.label.toLowerCase().includes(text) || text.includes(c.label.toLowerCase())) }));
  return rows.slice(17).map(r => {
    const no = String(r[4] ?? '').trim(), pairs = {};
    for (const b of blocks.filter(b => b.c)) for (let i = b.from; i < b.to; i++) {
      const hps = rows[16]?.[i];
      if (typeof hps === 'number' && hps > 0) (pairs[b.c.key] ||= []).push([Number(r[i]) || 0, hps]);
    }
    return { no, pairs };
  }).filter(r => r.no && r.no !== '-' && Object.keys(r.pairs).length);
}

/* ---------- State ---------- */
let root, me, classes = [], cls, classId, period = 'midterm', tab = 'attendance', date = new Date().toLocaleDateString('en-CA');
let students = [], att = [], grades = [], exams = [], subs = [], schemes = [], marks = {};
const C = () => CCT.core, esc = v => CCT.core.esc(v);
const fullName = s => `${s.lastName}, ${s.firstName} ${s.middleName || ''}`.trim();
const scheme = () => cls.gradingComponents || PRESETS[0].components;
const mode = () => cls.numericalScaleMode || 'based15';
const termOf = day => cls.midtermEnd && day > cls.midtermEnd ? 'final' : 'midterm';
const record = (studentId, p) => grades.find(g => g.studentId === studentId && g.period === p) || { id: `${classId}_${studentId}_${p}`, classId, studentId, period: p, entries: {} };

async function load() {
  classes = (await C().all('classes')).filter(c => !c.archived && (me.role === 'admin' || c.instructorId === me.profileId));
  cls = classes.find(c => c.id === classId) || classes[0]; classId = cls?.id;
  if (!cls) return;
  const order = cls.seating || [], seat = s => { const i = order.indexOf(s.id); return i < 0 ? 1e6 : i; };
  students = (await C().all('students')).filter(s => cls.studentIds.includes(s.id) && !cls.archivedStudentIds?.includes(s.id))
    .sort((a, b) => seat(a) - seat(b) || a.lastName.localeCompare(b.lastName));
  const mine = async name => (await C().all(name)).filter(r => r.classId === classId && !r.deleted);
  [att, grades, exams] = await Promise.all(['attendance', 'grades', 'assessments'].map(mine));
  subs = (await C().all('submissions')).filter(s => exams.some(a => a.id === s.assessmentId));
  schemes = [...PRESETS, ...(await C().all('settings')).filter(s => s.kind === 'gradingScheme' && !s.deleted)];
  marks = Object.fromEntries(att.filter(a => a.date === date).map(a => [a.studentId, a.status]));
}
/* Scores per component: typed or imported entries win; otherwise pulled from app records */
function pairsFor(studentId, p) {
  const typed = record(studentId, p).entries || {}, out = {};
  for (const c of scheme()) {
    if (typed[c.key]?.length) { out[c.key] = typed[c.key]; continue; }
    if (c.source === 'attendance') {
      const list = att.filter(a => a.studentId === studentId && termOf(a.date) === p);
      if (list.length) out[c.key] = [[list.reduce((n, a) => n + CREDIT[a.status], 0), list.length]];
    } else out[c.key] = exams.filter(a => TYPES[c.source]?.includes(a.type) && (a.term || 'midterm') === p).flatMap(a => {
      const s = subs.find(x => x.assessmentId === a.id && x.studentId === studentId);
      if (s) return [[s.total, a.totalScore]];
      return a.closesAt && new Date(a.closesAt) < new Date() ? [[0, a.totalScore]] : []; // closed and missed = 0
    });
  }
  return out;
}
function gradeFor(studentId, p) {
  if (p === 'semestral') return record(studentId, p).mark || (cls.manualUD?.[studentId]?.ud ? 'UD' : semestral(gradeFor(studentId, 'midterm'), gradeFor(studentId, 'final')));
  return record(studentId, p).mark || termGrade(scheme(), pairsFor(studentId, p), mode(), cls.attendanceRaw);
}

/* ---------- Attendance ---------- */
async function saveAttendance(entries) { // entries: [studentId, date, status]
  if (!entries.length) throw new Error('Nothing to save yet.');
  const ops = entries.map(([studentId, day, status]) => ['attendance', { id: `${classId}_${day}_${studentId}`, classId, studentId, date: day, status,
    hours: Number(cls.hoursPerMeeting) || 1, method: 'scan' }]);
  const merged = [...att.filter(a => !ops.some(o => o[1].id === `${classId}_${a.date}_${a.studentId}`)), ...ops.map(o => o[1])];
  cls.absenceFlags = {}; // warning only; UD is never set here
  students.forEach(s => { const u = CCT.Roster.udStatus(cls, s.id, merged); if (u.flagged) cls.absenceFlags[s.id] = { ratio: u.ratio }; });
  await C().save([...ops, ['classes', cls]]);
}
const toStatus = v => ({ p: 'present', present: 'present', '1': 'present', '✓': 'present', '/': 'present', a: 'absent', absent: 'absent', x: 'absent', '0': 'absent', l: 'late', late: 'late', e: 'excused', excused: 'excused' })[String(v ?? '').trim().toLowerCase()];
function toDate(v) {
  if (v instanceof Date) return v.toLocaleDateString('en-CA');
  if (!/[a-z]{3,}\.? *\d|^\d{4}-\d\d-\d\d$|\d+\/\d+\/\d+/i.test(String(v))) return null;
  const d = new Date(String(v).replace(/sept/i, 'Sep').replace(/\./g, ''));
  return isNaN(d) ? null : /^\d{4}-/.test(v) ? String(v) : d.toLocaleDateString('en-CA');
}
async function importAttendance(file) {
  const wb = XLSX.read(await file.arrayBuffer(), { cellDates: true });
  const entries = [];
  for (const name of wb.SheetNames) {
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, defval: '' });
    const h = rows.findIndex(r => r.some(v => /^student\s*(number|no\.?)$/i.test(String(v).trim())));
    if (h < 0) continue;
    const noCol = rows[h].findIndex(v => /^student\s*(number|no\.?)$/i.test(String(v).trim()));
    const cols = [];
    [h, h + 1].forEach(n => (rows[n] || []).forEach((v, i) => { const d = toDate(v); if (d) cols.push([i, d]); }));
    for (const r of rows.slice(h + 1)) {
      const s = students.find(x => x.studentNo === String(r[noCol]).trim());
      if (s) cols.forEach(([i, d]) => { const st = toStatus(r[i]); if (st) entries.push([s.id, d, st]); });
    }
  }
  await saveAttendance(entries);
  return entries.length;
}

/* ---------- Excel export ---------- */
const download = (buffer, name) => { const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([buffer])), download: name.replace(/[^\w.-]+/g, '_') }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); };
async function exportAttendance() {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('Attendance'), days = [...new Set(att.map(a => a.date))].sort();
  ws.addRow(['Student Number', 'Name', ...days, 'Absences', 'Absence %', 'Flag']);
  students.forEach(s => { const u = CCT.Roster.udStatus(cls, s.id, att);
    ws.addRow([s.studentNo, fullName(s), ...days.map(d => att.find(a => a.studentId === s.id && a.date === d)?.status[0].toUpperCase() || ''), u.absent, round2(u.ratio * 100), u.note]); });
  ws.getColumn(1).width = 18; ws.getColumn(2).width = 32;
  download(await wb.xlsx.writeBuffer(), `${cls.courseCode}_attendance.xlsx`);
}
const col = n => (n > 26 ? col(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + (n - 1) % 26);
function buildRecord(wb) {
  const factor = mode() === 'based50' ? '*50+50' : '*85+15', semRows = {};
  const scaleFormula = ref => `IF(ISNUMBER(${ref}),${CUTS[mode()].reduceRight((inner, cut, i) => `IF(${ref}>=${cut},"${(1 + i * 0.25).toFixed(2)}",${inner})`, '"5.00"')},${ref})`;
  const label = cls.gradingSchemeName || PRESETS[0].name;
  const title = (ws, text) => ['CITY COLLEGE OF TAGAYTAY', String(cls.department || '').toUpperCase(), `${cls.courseCode} - ${cls.title} | ${cls.program}-${cls.year}-${cls.section}`,
    `${cls.semester}, A.Y. ${cls.ay} | Instructor: ${cls.instructorName}`, `Grading scheme: ${label} (${scheme().map(c => `${c.label} ${c.weight}%`).join(', ')})`,
    `Scale: ${mode() === 'based50' ? 'Based-50' : 'Based-15'} | ${text}`].forEach((t, i) => ws.getCell(i + 1, 1).value = t);
  for (const [p, sheetName] of Object.entries(TERMS)) {
    const ws = wb.addWorksheet(sheetName, { pageSetup: { orientation: 'landscape', fitToPage: true, fitToHeight: 0 } });
    title(ws, sheetName);
    const all = students.map(s => pairsFor(s.id, p));
    ws.getRow(13).values = ['NO.', 'STUDENT NAME', '', '', 'Student Number'];
    let c = 6; const blocks = [];
    for (const k of scheme()) {
      const count = Math.max(1, ...all.map(x => x[k.key]?.length || 0)), b = { k, from: c, count };
      ws.getCell(13, c).value = k.label.toUpperCase(); ws.getCell(14, c).value = k.weight / 100;
      for (let i = 0; i < count; i++) {
        const hps = all.map(x => x[k.key]?.[i]?.[1]).find(Boolean);
        ws.getCell(16, c).value = `${k.label[0]}${i + 1}`; ws.getCell(17, c).value = hps || ''; ws.getCell(17, c + 1).value = 'EQUI'; c += 2;
      }
      b.ave = c; ws.getCell(17, c).value = 'AVE'; ws.getCell(17, c + 1).value = 'WTD'; c += 2; blocks.push(b);
    }
    const overall = c;
    ['OVERALL', 'RATING', 'REMARKS', 'MARK', 'REASON'].forEach((t, i) => ws.getCell(13, overall + i).value = t);
    students.forEach((s, n) => {
      const r = 18 + n, x = all[n], g = gradeFor(s.id, p), v = show(g, mode()), rec = record(s.id, p);
      ws.getCell(r, 1).value = n + 1; ws.getCell(r, 2).value = fullName(s); ws.getCell(r, 5).value = s.studentNo;
      blocks.forEach(b => {
        const equi = [];
        (x[b.k.key] || []).forEach((pair, i) => {
          const at = b.from + i * 2, raw = `${col(at)}${r}`, hps = pair[1];
          ws.getCell(r, at).value = pair[0];
          ws.getCell(r, at + 1).value = { formula: b.k.source === 'attendance' && cls.attendanceRaw ? `${raw}/${hps}*100` : `(${raw}/${hps})${factor}` };
          equi.push(col(at + 1) + r);
        });
        if (equi.length) { ws.getCell(r, b.ave).value = { formula: `AVERAGE(${equi})` }; ws.getCell(r, b.ave + 1).value = { formula: `${col(b.ave)}${r}*${b.k.weight / 100}` }; }
      });
      const ref = col(overall) + r, wtd = blocks.filter(b => b.k.weight).map(b => col(b.ave + 1) + r);
      ws.getCell(r, overall).value = typeof g === 'number' ? { formula: `ROUND(SUM(${wtd}),2)`, result: g } : v.pct;
      ws.getCell(r, overall + 1).value = { formula: scaleFormula(ref), result: typeof g === 'number' ? v.num : v.pct };
      ws.getCell(r, overall + 2).value = v.remark; ws.getCell(r, overall + 3).value = rec.mark || ''; ws.getCell(r, overall + 4).value = rec.audit?.reason || '';
      (semRows[s.id] ||= {})[p] = `'${sheetName}'!${ref}`;
    });
    ws.getColumn(2).width = 32; ws.getColumn(5).width = 16;
  }
  const ws = wb.addWorksheet('SEMESTRAL GRADE'); title(ws, 'SEMESTRAL GRADE (Midterm 50%, Final Term 50%)');
  ws.getRow(13).values = ['NO.', 'STUDENT NAME', 'Student Number', 'MIDTERM', 'FINALTERM', 'SEMESTRAL', 'RATING', 'REMARKS'];
  students.forEach((s, n) => {
    const r = 14 + n, g = gradeFor(s.id, 'semestral'), v = show(g, mode()), ref = semRows[s.id];
    ws.getRow(r).values = [n + 1, fullName(s), s.studentNo, { formula: ref.midterm }, { formula: ref.final },
      typeof g === 'number' ? { formula: `ROUND((D${r}+E${r})/2,2)`, result: g } : v.pct, { formula: scaleFormula(`F${r}`), result: typeof g === 'number' ? v.num : v.pct }, v.remark];
  });
  ws.getColumn(2).width = 32; ws.getColumn(3).width = 16;
}
async function exportRecord() {
  const wb = new ExcelJS.Workbook(); buildRecord(wb);
  download(await wb.xlsx.writeBuffer(), `${cls.courseCode}_class_record.xlsx`);
}
async function importRecord(file) {
  const wb = XLSX.read(await file.arrayBuffer()), ops = [], found = new Set();
  for (const [p, sheetName] of Object.entries(TERMS)) {
    if (!wb.Sheets[sheetName]) continue;
    for (const row of parseRecord(XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, defval: '', range: 0 }), scheme())) {
      const s = students.find(x => x.studentNo === row.no); if (!s) continue;
      const rec = record(s.id, p); rec.entries = { ...rec.entries, ...row.pairs }; ops.push(['grades', rec]); found.add(row.no);
    }
  }
  if (!ops.length) throw new Error('No matching students or scores. Check that the component names match this scheme.');
  await C().save(ops); return found.size;
}

/* ---------- UI ---------- */
const btn = (a, t, id = '', on = true) => `<button type="button" data-a="${a}" data-id="${esc(id)}" class="px-3 py-1.5 rounded text-sm ${on ? 'bg-[#6B0F1A] text-white' : 'bg-white border'}">${t}</button>`;
const box = 'border rounded p-1.5 text-sm';
const options = (list, on) => list.map(([v, t]) => `<option value="${esc(v)}" ${v === on ? 'selected' : ''}>${esc(t)}</option>`).join('');
const $ = s => root.querySelector(s);
const table = (head, body) => `<div class="overflow-x-auto bg-white border rounded my-2"><table class="w-full text-sm text-left"><tr class="bg-[#6B0F1A] text-white">${head.map(h => `<th class="p-2">${esc(h)}</th>`).join('')}</tr>${body}</table></div>`;

let draft = null; // scheme being edited
const liveTotal = () => { const t = draft.components.reduce((n, c) => n + (Number(c.weight) || 0), 0); $('#total').textContent = `Total: ${t}%${t === 100 ? '' : ' (must equal 100%)'}`; $('#total').className = t === 100 ? 'text-sm' : 'text-sm text-red-700 font-bold'; return t; };

function attendanceView() {
  return `<div class="flex flex-wrap gap-2 items-center"><input id="date" type="date" value="${date}" class="${box}">${btn('allPresent', 'All present')}${btn('saveMarks', 'Save attendance')}${btn('attExport', 'Export Excel')}
    <label class="text-sm">Import <input type="file" data-f="att" accept=".xlsx,.xls"></label></div>
  <p class="text-sm mt-1">Keys P, A, L, E mark the focused row and move down.</p>
  ${table(['Seat', 'Student', 'Mark', 'Absences', 'Warning', 'UD decision'], students.map((s, i) => {
    const u = CCT.Roster.udStatus(cls, s.id, att), log = cls.manualUD?.[s.id];
    return `<tr class="border-t" tabindex="0" data-row="${s.id}"><td class="p-2">${i + 1}</td><td>${esc(fullName(s))}</td>
      <td>${['present','absent','late','excused'].map(k => btn('mark', k[0].toUpperCase(), `${s.id}|${k}`, marks[s.id] === k)).join(' ')}</td>
      <td>${u.absent} (${round2(u.ratio * 100)}% of hours)</td><td class="text-[#6B0F1A] font-bold">${esc(u.note)}</td>
      <td>${btn('ud', u.ud ? 'Remove UD' : 'Mark UD', s.id)}${log ? `<div class="text-xs">${esc(`${log.by}, ${log.at.slice(0, 10)}: ${log.reason}`)}</div>` : ''}</td></tr>`; }).join(''))}
  <textarea id="paste" rows="3" class="${box} w-full" placeholder="One line per student in seating order (P/A/L/E), or 'student-number status'. To set seating order, paste student numbers."></textarea>
  ${btn('paste', 'Apply statuses')} ${btn('seating', 'Set seating order')}`;
}
function sheetView() {
  const head = ['Student', ...(period === 'semestral' ? ['Midterm', 'Final term'] : scheme().map(c => `${c.label} ${c.weight}%`)), 'Grade %', 'Rating', 'Remarks', 'Override'];
  return `<p class="text-sm my-2">${esc(cls.gradingSchemeName || PRESETS[0].name)} | ${mode() === 'based50' ? 'Based-50' : 'Based-15'}${cls.midtermEnd ? '' : ' | <b class="text-red-700">Set "Midterm ends" in Edit class, or all attendance counts as midterm.</b>'}</p>
  <div class="flex flex-wrap gap-2">${['midterm','final','semestral'].map(p => btn('period', p, p, p === period)).join('')}${btn('record', 'Export class record')}
    <label class="text-sm">Import record <input type="file" data-f="record" accept=".xlsx,.xls"></label></div>
  ${table(head, students.map(s => {
    const x = period === 'semestral' ? null : pairsFor(s.id, period), v = show(gradeFor(s.id, period), mode());
    const cells = period === 'semestral' ? ['midterm','final'].map(p => `<td>${show(gradeFor(s.id, p), mode()).pct}</td>`) : scheme().map(c => {
      const list = (x[c.key] || []).filter(p => p[1] > 0);
      return `<td><button type="button" data-a="score" data-id="${s.id}|${c.key}" class="underline">${list.length ? round2(list.reduce((n, p) => n + equivalent(c, p, mode(), cls.attendanceRaw), 0) / list.length) : '-'}</button></td>`; });
    return `<tr class="border-t"><td class="p-2">${esc(fullName(s))}</td>${cells.join('')}<td>${v.pct}</td><td><b>${v.num}</b></td><td>${v.remark}</td>
      <td><select data-f="mark" data-id="${s.id}" class="${box}">${options([['','None'],['INC','INC'],['OD','OD'],['UD','UD']], record(s.id, period).mark || '')}</select></td></tr>`; }).join(''))}
  ${exams.length ? `<h3 class="font-bold text-sm mt-3">Term of each assessment</h3>${exams.map(a => `<label class="block text-sm my-1">${esc(a.title)} (${a.type}) <select data-f="term" data-id="${a.id}" class="${box}">${options([['midterm','Midterm'],['final','Final term']], a.term || 'midterm')}</select></label>`).join('')}` : ''}`;
}
function schemeView() {
  draft ||= { id: cls.gradingSchemeId || 'cct-standard', name: cls.gradingSchemeName || PRESETS[0].name, components: structuredClone(scheme()) };
  return `<label class="text-sm">Start from <select data-f="scheme" class="${box}">${options([['', 'Current draft'], ...schemes.map(s => [s.id, s.name])], '')}</select></label>
  <label class="block text-sm my-2">Scheme name <input id="sname" value="${esc(draft.name)}" class="${box} w-72"></label>
  ${draft.components.map((c, i) => `<div class="flex gap-2 my-1"><input data-c="${i}" data-k="label" value="${esc(c.label)}" list="names" class="${box}" aria-label="Component">
    <input data-c="${i}" data-k="weight" type="number" min="0" max="100" value="${c.weight}" class="${box} w-20" aria-label="Weight %">
    <select data-c="${i}" data-k="source" class="${box}">${options(Object.entries(SOURCES), c.source)}</select>${btn('drop', 'Remove', i)}</div>`).join('')}
  <datalist id="names">${['Attendance','Participation','Quizzes','Activities','Written Exam','Project','Recitation','Lab'].map(n => `<option>${n}</option>`).join('')}</datalist>
  <p id="total"></p>${btn('add', 'Add component')}
  <div class="my-3 text-sm"><label>Numerical scale <select id="mode" class="${box}">${options([['based15','Based-15'],['based50','Based-50']], mode())}</select></label>
    <label class="ml-3">Attendance score <select id="attmode" class="${box}">${options([['', 'Transmuted'], ['1', 'Raw percentage']], cls.attendanceRaw ? '1' : '')}</select></label></div>
  ${btn('apply', 'Save for this class')} ${btn('template', 'Save as reusable template')}`;
}
function render() {
  if (!cls) { root.innerHTML = '<p>Create a class first.</p>'; return; }
  root.innerHTML = `<h1 class="text-2xl font-bold text-[#6B0F1A] mb-2">Grades and attendance</h1>
  <div class="flex flex-wrap gap-2 mb-3"><select data-f="class" class="${box}">${options(classes.map(c => [c.id, `${c.courseCode} ${c.program}-${c.year}-${c.section}`]), classId)}</select>
  ${[['attendance','Attendance'],['sheet','Grading sheet'],['scheme','Grading scheme']].map(([k, t]) => btn('tab', t, k, tab === k)).join('')}</div>
  ${tab === 'attendance' ? attendanceView() : tab === 'sheet' ? sheetView() : schemeView()}`;
  if (tab === 'scheme') liveTotal();
}
const refresh = async () => { await load(); render(); };
function mark(id, status) {
  marks[id] = status;
  root.querySelectorAll(`[data-a=mark][data-id^="${id}|"]`).forEach(b => b.className = `px-3 py-1.5 rounded text-sm ${b.dataset.id.endsWith('|' + status) ? 'bg-[#6B0F1A] text-white' : 'bg-white border'}`);
}
function checkScheme() {
  draft.name = $('#sname').value.trim();
  if (!draft.name || !draft.components.length || draft.components.some(c => !c.label.trim())) throw new Error('Name the scheme and every component.');
  if (liveTotal() !== 100 || draft.components.some(c => c.weight < 0)) throw new Error('Weights must be positive and total exactly 100%.');
}
const lines = () => $('#paste').value.split('\n').map(l => l.trim()).filter(Boolean);
const actions = {
  tab: id => { tab = id; draft = null; }, period: id => { period = id; },
  mark: id => { mark(...id.split('|')); return false; },
  allPresent: () => { students.forEach(s => mark(s.id, 'present')); return false; },
  saveMarks: () => saveAttendance(Object.entries(marks).map(([id, st]) => [id, date, st])),
  paste() {
    const unread = [];
    lines().forEach((l, i) => { const parts = l.split(/[\s,]+/), st = toStatus(parts.at(-1));
      const s = parts.length > 1 ? students.find(x => x.studentNo === parts[0]) : students[i];
      s && st ? mark(s.id, st) : unread.push(l); });
    if (unread.length) alert('Not applied: ' + unread.join('; '));
    return false;
  },
  async seating() { cls.seating = lines().map(n => students.find(s => s.studentNo === n)?.id).filter(Boolean); if (!cls.seating.length) throw new Error('Paste student numbers, one per line.'); await C().save([['classes', cls]]); },
  async ud(id) {
    const now = !CCT.Roster.udStatus(cls, id, att).ud, reason = prompt(`Reason for ${now ? 'marking' : 'removing'} UD (required):`);
    if (!reason?.trim()) return false;
    await CCT.Roster.setUD(classId, id, now, reason.trim());
  },
  async score(value) {
    const [id, key] = value.split('|'), current = (pairsFor(id, period)[key] || []).map(p => p.join('/')).join(', ');
    const text = prompt('Scores as raw/highest, separated by commas. Leave empty to use app records.', current);
    if (text === null) return false;
    const pairs = text.split(',').filter(t => t.trim()).map(t => t.split('/').map(Number));
    if (pairs.some(p => p.length !== 2 || !(p[1] > 0) || !(p[0] >= 0 && p[0] <= p[1]))) throw new Error('Use raw/highest, for example 18/20.');
    const rec = record(id, period); rec.entries = { ...rec.entries, [key]: pairs };
    await C().save([['grades', rec]]);
  },
  add: () => { draft.components.push(comp('c' + Date.now(), 'Project', 0, 'manual')); }, drop: i => { draft.components.splice(i, 1); },
  async apply() {
    checkScheme();
    Object.assign(cls, { gradingSchemeId: draft.id, gradingSchemeName: draft.name, gradingComponents: draft.components, numericalScaleMode: $('#mode').value, attendanceRaw: !!$('#attmode').value });
    await C().save([['classes', cls]]); alert('Saved for this class.'); draft = null;
  },
  async template() {
    checkScheme();
    draft.id = C().uid();
    await C().save([['settings', { id: draft.id, kind: 'gradingScheme', name: draft.name, components: draft.components }]]); alert('Template saved. Select "Save for this class" to use it here.');
  },
  attExport: async () => { await exportAttendance(); return false; }, record: async () => { await exportRecord(); return false; }
};
async function init({ el, user }) {
  root = el; me = user;
  if (me.role === 'student') return;
  root.onclick = async e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    try { if (await actions[b.dataset.a](b.dataset.id) !== false) { if (['add', 'drop'].includes(b.dataset.a)) render(); else await refresh(); } }
    catch (err) { alert(err.message); }
  };
  root.oninput = e => { const t = e.target; if (t.dataset.c !== undefined) { draft.components[t.dataset.c][t.dataset.k] = t.dataset.k === 'weight' ? Number(t.value) : t.value; liveTotal(); } if (t.id === 'sname') draft.name = t.value; };
  root.onchange = async e => {
    const t = e.target, f = t.dataset.f;
    try {
      if (t.id === 'date') { date = t.value; await refresh(); }
      if (f === 'class') { classId = t.value; draft = null; await refresh(); }
      if (f === 'scheme' && t.value) { draft = structuredClone(schemes.find(s => s.id === t.value)); render(); }
      if (f === 'att' && t.files[0]) { alert(`${await importAttendance(t.files[0])} marks imported.`); await refresh(); }
      if (f === 'record' && t.files[0]) { alert(`Scores imported for ${await importRecord(t.files[0])} students.`); await refresh(); }
      if (f === 'term') { const a = exams.find(x => x.id === t.dataset.id); a.term = t.value; await C().save([['assessments', a]]); await refresh(); }
      if (f === 'mark') {
        const rec = record(t.dataset.id, period), reason = prompt('Reason for this change (required):');
        if (reason?.trim()) { rec.mark = t.value || null; rec.audit = { by: cls.instructorName || me.profileId, at: new Date().toISOString(), reason: reason.trim() }; await C().save([['grades', rec]]); }
        await refresh();
      }
    } catch (err) { alert(err.message); }
  };
  root.onkeydown = e => {
    const row = e.target.closest('[data-row]'), st = toStatus(e.key);
    if (row && st && /^[pale]$/i.test(e.key)) { e.preventDefault(); mark(row.dataset.row, st); row.nextElementSibling?.focus(); }
  };
  await refresh();
}
window.CCT = window.CCT || {};
async function snapshot(id) { // computed grades for the Google Sheet
  const keep = classId; classId = id; await load();
  const rows = students.map(s => { const g = gradeFor(s.id, 'semestral');
    return { section: `${cls.courseCode} ${cls.program}-${cls.year}-${cls.section}`, studentNo: s.studentNo, name: fullName(s),
      midterm: show(gradeFor(s.id, 'midterm'), mode()).pct, final: show(gradeFor(s.id, 'final'), mode()).pct, semestral: show(g, mode()).pct, rating: show(g, mode()).num }; });
  classId = keep; await load(); return rows;
}
window.CCT.Grade = { snapshot, init, transmute, rating, termGrade, semestral, parseRecord, PRESETS };
})();
