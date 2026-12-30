/* CCT Hub, Part 5: tos_and_exam_export.js (load after Parts 2 to 4)
   Uses: ExcelJS, docx, jsPDF, PptxGenJS. Exposes window.CCT.Exam */
(() => {
'use strict';
const BLOOM = ['Remember', 'Understand', 'Apply', 'Analyze', 'Evaluate', 'Create'];
const SHORT = ['R', 'U', 'Ap', 'An', 'Ev', 'Cr'];
const PARTS = { mc: 'Multiple Choice', tf: 'True or False', id: 'Identification', sa: 'Short Answer', wp: 'Problem Solving' };
const PAPER = { A4: [210, 297], Letter: [215.9, 279.4], Legal: [215.9, 355.6] }; // mm, portrait
const sum = a => a.reduce((n, v) => n + (Number(v) || 0), 0);
const fileName = s => s.replace(/[^\w-]+/g, '_');
function download(blob, name) {
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(blob), download: name });
  a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
const defaults = cls => ({
  header: { lines: 'Republic of the Philippines\nCity of Tagaytay\nCITY COLLEGE OF TAGAYTAY\nAkle St., Kaybagal South, Tagaytay City, 4120',
    school: (cls.department || 'School of Arts and Sciences').toUpperCase(), course: `${cls.courseCode} – ${cls.title}`,
    term: `${cls.semester}, A.Y. ${cls.ay}`, instructor: cls.instructorName || '', exam: 'FINAL TERM EXAMINATION', rightLogo: 'sas' },
  directions: 'Read each item carefully. NO ERASURES.',
  paper: { size: 'A4', orientation: 'portrait', margin: 15, font: 11, columns: 1 },
  // one set per document: "label | name | position"
  signExam: 'Prepared by | Bryan Artuz | Instructor\n | Jhomer M. Pereyra, LPT | Chairperson, General Education\nChecked by | Harry D. Ednacot Jr., CIE., LPT. | Coordinator, Hard Sciences\nApproved by | Jeff Jeremiah C. Perea, LPT, MA | Dean, School of Arts and Sciences',
  signTos: 'Prepared by | BRYAN ARTUZ | Instructor\nChecked by | JHOMER M. PEREYRA, LPT | Department Head\nNoted by | JEFF JEREMIAH C. PEREA, LPT., MA. | Dean\nApproved by | DR. IVY FE M. HONG | Vice President for Academic Affairs'
});
const signers = text => text.split('\n').filter(Boolean).map(l => { const [label = '', name = '', position = ''] = l.split('|').map(s => s.trim()); return { label, name, position }; });
const headLines = s => [...s.header.lines.split('\n'), s.header.school];
const logoList = (s, logos = {}) => [logos.cct, logos[s.header.rightLogo]];

/* ---------- TOS data ---------- */
const blankRow = topic => ({ topic, outcome: '', hours: 0, items: 0, bloom: [0,0,0,0,0,0], bands: [0,0,0], points: 0, placement: '' });
function buildTos(questions, old = []) {
  const rows = new Map();
  questions.forEach((q, i) => {
    const key = (q.topic || 'Untagged').trim().toLowerCase();
    const prev = old.find(r => r.topic.toLowerCase() === key);
    const r = rows.get(key) || { ...blankRow(q.topic || 'Untagged'), outcome: prev?.outcome || '', hours: prev?.hours || 0 };
    const level = Math.max(0, BLOOM.indexOf(q.bloom));
    r.items++; r.bloom[level]++; r.bands[q.difficulty <= 3 ? 0 : q.difficulty <= 6 ? 1 : 2]++;
    r.points += Number(q.points) || 0;
    r.placement += `${r.placement ? ', ' : ''}${i + 1}-${SHORT[level]}`;
    rows.set(key, r);
  });
  return [...rows.values()];
}
/* items = hours share x desired total; largest remainders keep the sum exact */
function distribute(rows, desired) {
  const hours = sum(rows.map(r => r.hours));
  if (!hours) throw new Error('Enter the class hours per topic first.');
  const raw = rows.map(r => r.hours / hours * desired);
  rows.forEach((r, i) => r.items = Math.floor(raw[i]));
  raw.map((v, i) => [v % 1, i]).sort((a, b) => b[0] - a[0]).slice(0, desired - sum(rows.map(r => r.items))).forEach(([, i]) => rows[i].items++);
}
function tosTable(rows) {
  const total = sum(rows.map(r => r.items));
  const head = ['Topic', 'Learning outcome', 'Hours', 'Items', ...SHORT, 'Easy 1-3', 'Mod 4-6', 'Hard 7-10', 'Weight %', 'Points', 'Item placement'];
  const body = rows.map(r => [r.topic, r.outcome, r.hours, r.items, ...r.bloom, ...r.bands, total ? (100 * r.items / total).toFixed(1) : '0', r.points, r.placement]);
  const col = i => sum(body.map(r => r[i]));
  body.push(['TOTAL', '', col(2), col(3), ...[4,5,6,7,8,9,10,11,12].map(col), total ? '100' : '0', col(14), '']);
  return [head, ...body];
}
const WIDTHS = [22, 30, 7, 7, 5, 5, 5, 5, 5, 5, 8, 8, 8, 9, 8, 30];

async function tosExcel(s, rows, logos) {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet('TOS', { pageSetup: { orientation: 'landscape', paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0,
    margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } } });
  WIDTHS.forEach((w, i) => ws.getColumn(i + 1).width = w);
  const center = text => { const r = ws.addRow([text]); ws.mergeCells(r.number, 1, r.number, 16); r.alignment = { horizontal: 'center' }; r.font = { bold: true }; };
  [...headLines(s), 'TWO-WAY TABLE OF SPECIFICATION', `${s.header.course}  |  ${s.header.exam}  |  ${s.header.term}`, `Instructor: ${s.header.instructor}`].forEach(center);
  logoList(s, logos).forEach((img, i) => img && ws.addImage(wb.addImage({ base64: img, extension: 'png' }), { tl: { col: i ? 14 : 1, row: 0 }, ext: { width: 80, height: 80 } }));
  ws.addRow([]);
  tosTable(rows).forEach((values, n) => {
    const r = ws.addRow(values);
    r.eachCell({ includeEmpty: true }, c => { c.border = { top: { style: 'thin' }, left: { style: 'thin' }, bottom: { style: 'thin' }, right: { style: 'thin' } };
      c.alignment = { wrapText: true, vertical: 'top' }; c.font = { bold: !n || values[0] === 'TOTAL', size: 9 }; });
  });
  signers(s.signTos).forEach(p => { ws.addRow([]); ws.addRow([p.label && p.label + ':']); ws.addRow([p.name]).font = { bold: true }; ws.addRow([p.position]); });
  download(new Blob([await wb.xlsx.writeBuffer()]), fileName(s.header.course) + '_TOS.xlsx');
}

/* ---------- PDF helpers ---------- */
const safe = t => String(t).replace(/₱/g, 'PHP ').replace(/–/g, '-'); // built-in PDF fonts are Latin-1
function pdfHeader(d, s, logos, m, extra) {
  const mid = d.internal.pageSize.getWidth() / 2; let y = m + 4;
  logoList(s, logos).forEach((img, i) => img && d.addImage(img, 'PNG', i ? mid * 2 - m - 22 : m, m, 22, 22));
  d.setFontSize(10);
  [...headLines(s), ...extra].forEach(t => { d.text(safe(t), mid, y, { align: 'center' }); y += 5; });
  return y + 3;
}
function tosPdf(s, rows, logos) {
  const d = new jspdf.jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' }), m = 8, scale = (297 - 2 * m) / sum(WIDTHS);
  let y = pdfHeader(d, s, logos, m, ['TWO-WAY TABLE OF SPECIFICATION', `${s.header.course} | ${s.header.exam} | ${s.header.term}`, `Instructor: ${s.header.instructor}`]);
  d.setFontSize(7);
  for (const row of tosTable(rows)) {
    const cells = row.map((v, i) => d.splitTextToSize(safe(v), WIDTHS[i] * scale - 2));
    const h = Math.max(...cells.map(c => c.length)) * 3 + 2;
    if (y + h > 200) { d.addPage(); y = m; }
    let x = m;
    cells.forEach((c, i) => { d.rect(x, y, WIDTHS[i] * scale, h); d.text(c, x + 1, y + 3); x += WIDTHS[i] * scale; });
    y += h;
  }
  signers(s.signTos).forEach((p, i) => {
    if (i % 2 === 0) { y += 16; if (y > 195) { d.addPage(); y = 20; } }
    const x = m + (i % 2) * 150;
    d.text(p.label && `${p.label}:`, x, y - 7); d.text(safe(p.name), x, y); d.text(p.position, x, y + 4);
  });
  d.save(fileName(s.header.course) + '_TOS.pdf');
}

/* ---------- Exam content, shared by all three formats ---------- */
function examBlocks(items, isKey) {
  const out = []; let type, part = 0;
  items.forEach((q, i) => {
    if (q.type !== type) { type = q.type; out.push({ head: true, lines: [`Part ${['I','II','III','IV','V','VI','VII','VIII'][part++] || part} (${PARTS[type]})`] }); }
    if (isKey) out.push({ lines: [`${i + 1}. ${q.choices ? 'ABCDEF'[q.choices.indexOf(q.answer)] + '. ' : ''}${q.answer}  (${q.points} pt)`,
      ...(q.steps || []).map(st => `     ${st.label}: ${st.points} pt`)] });
    else out.push({ lines: [`${['tf', 'id', 'sa'].includes(q.type) ? '________ ' : ''}${i + 1}. ${q.stem}${q.type === 'wp' ? ` (${q.points} pts)` : ''}`,
      ...(q.choices || []).map((c, j) => `     ${'ABCDEF'[j]}. ${c}`), ...(q.type === 'wp' ? [' ', ' ', ' ', ' '] : [])] });
  });
  return out;
}
const titles = (s, isKey) => [s.header.exam + (isKey ? ' – ANSWER KEY' : ''), s.header.course, `${s.header.term} | Instructor: ${s.header.instructor}`];
const info = items => `Name: ____________________   Course/Year/Section: ____________   Date: ________   Score: ______ / ${sum(items.map(q => q.points))}`;

function examPdf(s, items, logos, isKey) {
  const p = s.paper, m = +p.margin, d = new jspdf.jsPDF({ unit: 'mm', format: p.size.toLowerCase(), orientation: p.orientation });
  const W = d.internal.pageSize.getWidth(), H = d.internal.pageSize.getHeight(), lh = p.font * 0.45;
  let top = pdfHeader(d, s, logos, m, titles(s, isKey)), col = 0;
  const colW = (W - 2 * m - 8 * (p.columns - 1)) / p.columns;
  d.setFontSize(+p.font);
  if (!isKey) for (const t of [info(items), 'Directions: ' + s.directions]) { const l = d.splitTextToSize(safe(t), W - 2 * m); d.text(l, m, top); top += l.length * lh + 2; }
  let y = top;
  const next = () => { if (++col >= p.columns) { d.addPage(); col = 0; top = m + 5; } y = top; };
  const put = (lines, keep) => {
    const wrapped = lines.flatMap(t => d.splitTextToSize(safe(t), colW));
    if (y + Math.min(wrapped.length, keep) * lh > H - m) next();
    for (const line of wrapped) { if (y > H - m) next(); d.text(line, m + col * (colW + 8), y); y += lh; }
    y += 2;
  };
  examBlocks(items, isKey).forEach(b => put(b.lines, b.head ? 5 : 20));
  if (!isKey) signers(s.signExam).forEach(g => put([g.label && `${g.label}:` || ' ', ' ', g.name, g.position], 4));
  d.save(fileName(`${s.header.course}_${isKey ? 'Key' : 'Test'}`) + '.pdf');
}

async function examWord(s, items, logos, isKey) {
  const { Document, Packer, Paragraph, TextRun, ImageRun, Table, TableRow, TableCell, WidthType, BorderStyle, PageOrientation, SectionType } = docx;
  const p = s.paper, tw = mm => Math.round(mm * 56.69), [w, h] = PAPER[p.size];
  const para = (text, o = {}) => new Paragraph({ alignment: o.align, keepNext: o.keep, children: [new TextRun({ text, bold: o.bold, size: p.font * 2 })] });
  const page = { size: { width: tw(w), height: tw(h), orientation: p.orientation === 'landscape' ? PageOrientation.LANDSCAPE : PageOrientation.PORTRAIT },
    margin: { top: tw(p.margin), bottom: tw(p.margin), left: tw(p.margin), right: tw(p.margin) } };
  const pics = logoList(s, logos).filter(Boolean).map(src => new ImageRun({ data: Uint8Array.from(atob(src.split(',')[1]), c => c.charCodeAt(0)), transformation: { width: 70, height: 70 } }));
  const head = [new Paragraph({ alignment: 'center', children: pics }), ...[...headLines(s), ...titles(s, isKey)].map(t => para(t, { align: 'center', bold: true })),
    ...(isKey ? [] : [para(info(items)), para('Directions: ' + s.directions)])];
  const body = examBlocks(items, isKey).flatMap(b => b.lines.map((t, i) => para(t, { bold: b.head, keep: b.head || i < b.lines.length - 1 })));
  const none = { style: BorderStyle.NONE, size: 0, color: 'FFFFFF' };
  const sign = signers(s.signExam), rows = [];
  for (let i = 0; i < sign.length; i += 2) rows.push(new TableRow({ cantSplit: true, children: [0, 1].map(j => { const g = sign[i + j];
    return new TableCell({ borders: { top: none, bottom: none, left: none, right: none },
      children: g ? [para(g.label && g.label + ':', { keep: true }), para('', { keep: true }), para(g.name, { bold: true, keep: true }), para(g.position, { keep: i + 2 < sign.length })] : [para('')] }); }) }));
  const columns = { count: +p.columns, space: 500 };
  const sections = [{ properties: { page }, children: head }, { properties: { page, column: columns, type: SectionType.CONTINUOUS }, children: body }];
  if (!isKey && rows.length) sections.push({ properties: { page, type: SectionType.CONTINUOUS }, children: [para(''), new Table({ rows, width: { size: 100, type: WidthType.PERCENTAGE } })] });
  download(await Packer.toBlob(new Document({ sections })), fileName(`${s.header.course}_${isKey ? 'Key' : 'Test'}`) + '.docx');
}

async function examPpt(s, items, logos, isKey) { // projection format: one item per slide
  const pptx = new PptxGenJS(); pptx.layout = 'LAYOUT_WIDE';
  const cover = pptx.addSlide();
  cover.addText([...headLines(s), '', ...titles(s, isKey)].join('\n'), { x: 0.5, y: 1.6, w: 12.3, h: 5, align: 'center', fontSize: 22, bold: true, color: '6B0F1A' });
  logoList(s, logos).forEach((img, i) => img && cover.addImage({ data: img, x: i ? 11.5 : 0.5, y: 0.4, w: 1.3, h: 1.3 }));
  examBlocks(items, isKey).filter(b => !b.head).forEach(b => pptx.addSlide().addText(b.lines.join('\n'), { x: 0.6, y: 0.6, w: 12.1, h: 6.3, fontSize: 28, valign: 'top', fit: 'shrink', color: '1E293B' }));
  await pptx.writeFile({ fileName: fileName(`${s.header.course}_${isKey ? 'Key' : 'Test'}`) + '.pptx' });
}

/* ---------- UI ---------- */
let root, me, classes = [], exams = [], cls, classId, examId, s, rows = [], tosId;
const C = () => CCT.core, esc = v => CCT.core.esc(v);
const box = 'border rounded p-1.5 text-sm';
const btn = (a, t) => `<button data-a="${a}" class="px-3 py-1.5 rounded text-sm bg-[#6B0F1A] text-white">${t}</button>`;
const pick = (id, list, on) => `<select id="${id}" class="${box}">${list.map(([v, t]) => `<option value="${esc(v)}" ${String(v) === String(on) ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
const area = (id, label, v, n = 4) => `<label class="block text-sm">${label}<textarea id="${id}" rows="${n}" class="${box} w-full">${esc(v)}</textarea></label>`;
const $ = id => root.querySelector('#' + id);
const current = () => exams.find(e => e.id === examId);

async function load() {
  classes = (await C().all('classes')).filter(c => !c.archived && (me.role === 'admin' || c.instructorId === me.profileId));
  cls = classes.find(c => c.id === classId) || classes[0]; classId = cls?.id;
  if (!cls) return;
  exams = (await C().all('assessments')).filter(a => a.classId === classId && !a.deleted);
  if (!current()) examId = exams[0]?.id;
  const tos = (await C().all('tos')).find(t => t.classId === classId && !t.deleted);
  const d = defaults(cls), saved = cls.examSettings || {};
  s = { ...d, ...saved, header: { ...d.header, ...saved.header }, paper: { ...d.paper, ...saved.paper } };
  rows = tos?.rows || []; tosId = tos?.id || C().uid();
}
function render() {
  if (!cls) { root.innerHTML = '<p>Create a class first.</p>'; return; }
  const h = s.header, p = s.paper;
  const cell = (v, r, k, i = '', w = 'w-12') => `<td class="border p-0"><input data-r="${r}" data-k="${k}" data-i="${i}" value="${esc(v)}" class="${w} p-1"></td>`;
  root.innerHTML = `<h1 class="text-2xl font-bold text-[#6B0F1A] mb-2">TOS and exam export</h1>
  <div class="flex flex-wrap gap-2 mb-3">${pick('class', classes.map(c => [c.id, `${c.courseCode} ${c.program}-${c.year}-${c.section}`]), classId)}
    ${pick('exam', exams.map(e => [e.id, e.title]), examId)}</div>
  <section class="bg-white border rounded p-4 mb-3"><h2 class="font-bold">Header</h2>
    ${area('h_lines', 'Institution lines', h.lines)}
    <div class="grid md:grid-cols-2 gap-2">${[['school','School'],['course','Course code and title'],['term','Semester and A.Y.'],['instructor','Instructor'],['exam','Exam title']]
      .map(([k, t]) => `<label class="text-sm">${t}<input id="h_${k}" value="${esc(h[k])}" class="${box} w-full"></label>`).join('')}
    <label class="text-sm">Right-side logo ${pick('h_rightLogo', [['sas', 'Arts and Sciences'], ['sed', 'Education']], h.rightLogo)}</label></div>
    ${[['cct', 'CCT seal'], ['sas', 'Arts and Sciences'], ['sed', 'Education']].map(([k, t]) => `<label class="block text-sm">${t} ${cls.logos?.[k] ? '(uploaded)' : ''} <input type="file" accept="image/*" data-logo="${k}"></label>`).join('')}
    ${area('signExam', 'Exam signatories (label | name | position)', s.signExam)}${area('signTos', 'TOS signatories', s.signTos)}${btn('save', 'Save settings')}</section>
  <section class="bg-white border rounded p-4 mb-3"><h2 class="font-bold mb-2">Two-way TOS</h2>
    <div class="flex flex-wrap gap-2 mb-2">${btn('fromExam', 'Fill from selected exam')}${btn('fromBank', 'Fill from question bank')}
      <input id="desired" type="number" min="1" value="${sum(rows.map(r => r.items)) || 50}" class="${box} w-20" aria-label="Desired items">${btn('distribute', 'Distribute by hours')}${btn('addRow', 'Add topic')}</div>
    <div class="overflow-x-auto"><table class="text-xs"><tr>${tosTable(rows)[0].map(t => `<th class="border p-1">${t}</th>`).join('')}</tr>
      ${rows.map((r, n) => `<tr>${cell(r.topic, n, 'topic', '', 'w-32')}${cell(r.outcome, n, 'outcome', '', 'w-40')}${cell(r.hours, n, 'hours')}${cell(r.items, n, 'items')}
        ${r.bloom.map((v, i) => cell(v, n, 'bloom', i, 'w-9')).join('')}${r.bands.map((v, i) => cell(v, n, 'bands', i, 'w-9')).join('')}
        <td class="border p-1">${tosTable(rows)[n + 1][13]}</td>${cell(r.points, n, 'points')}${cell(r.placement, n, 'placement', '', 'w-48')}</tr>`).join('')}
    </table></div>
    <p class="text-sm my-2">${sum(rows.map(r => r.items))} items, ${sum(rows.map(r => r.points))} points.
      <b class="text-red-700">${rows.filter(r => sum(r.bloom) !== r.items || sum(r.bands) !== r.items).map(r => esc(r.topic) + ': levels do not add up to the item count').join('; ')}</b></p>
    <div class="flex gap-2">${btn('tosXlsx', 'TOS to Excel')}${btn('tosPdf', 'TOS to PDF')}</div></section>
  <section class="bg-white border rounded p-4"><h2 class="font-bold">Exam paper</h2>
    ${area('directions', 'Directions', s.directions, 2)}
    <div class="flex flex-wrap gap-2 my-2">${pick('p_size', Object.keys(PAPER).map(k => [k, k]), p.size)}${pick('p_orientation', [['portrait','Portrait'],['landscape','Landscape']], p.orientation)}
      ${pick('p_columns', [[1,'1 column'],[2,'2 columns']], p.columns)}
      <label class="text-sm">Margin (mm) <input id="p_margin" type="number" min="5" max="40" value="${p.margin}" class="${box} w-16"></label>
      <label class="text-sm">Font size <input id="p_font" type="number" min="8" max="16" value="${p.font}" class="${box} w-16"></label></div>
    <label class="text-sm block mb-2"><input id="isKey" type="checkbox"> Answer key (instead of the student paper)</label>
    <div class="flex gap-2">${btn('pdf', 'PDF')}${btn('word', 'Word')}${btn('ppt', 'PowerPoint')}</div></section>`;
}
/* Read the screen back into settings and rows */
function collect() {
  if (!cls) return;
  Object.keys(s.header).forEach(k => s.header[k] = $('h_' + k).value);
  Object.keys(s.paper).forEach(k => s.paper[k] = ['margin','font','columns'].includes(k) ? +$('p_' + k).value : $('p_' + k).value);
  ['signExam', 'signTos', 'directions'].forEach(k => s[k] = $(k).value);
  root.querySelectorAll('[data-r]').forEach(el => {
    const { r, k, i } = el.dataset, v = ['topic','outcome','placement'].includes(k) ? el.value : Number(el.value) || 0;
    if (i !== '') rows[r][k][i] = v; else rows[r][k] = v;
  });
}
const persist = async () => { cls.examSettings = s; await C().save([['classes', cls], ['tos', { id: tosId, classId, rows }]]); };
const items = () => { const e = current(); if (!e?.items?.length) throw new Error('Publish an assessment for this class first.'); return e.items; };
const actions = {
  save: () => {},
  fromExam: () => { rows = buildTos(items(), rows); },
  async fromBank() {
    const mine = (await C().all('assessments')).filter(a => a.classId === classId).flatMap(a => a.items.map(q => q.id));
    const bank = (await C().all('questions')).filter(q => !q.deleted && mine.includes(q.id));
    rows = buildTos(bank, rows); rows.forEach(r => r.placement = ''); // a bank has no item order
  },
  distribute: () => distribute(rows, +$('desired').value),
  addRow: () => { rows.push(blankRow('New topic')); },
  tosXlsx: () => tosExcel(s, rows, cls.logos),
  tosPdf: () => tosPdf(s, rows, cls.logos),
  pdf: () => examPdf(s, items(), cls.logos, $('isKey').checked),
  word: () => examWord(s, items(), cls.logos, $('isKey').checked),
  ppt: () => examPpt(s, items(), cls.logos, $('isKey').checked)
};
async function init({ el, user }) {
  root = el; me = user;
  if (me.role === 'student') return;
  root.onclick = async e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    try {
      collect(); await actions[b.dataset.a](); await persist();
      if (['save','fromExam','fromBank','distribute','addRow'].includes(b.dataset.a)) render();
    } catch (err) { alert(err.message); }
  };
  root.onchange = async e => {
    const t = e.target;
    try {
      if (t.id === 'class' || t.id === 'exam') { if (t.id === 'class') { collect(); await persist(); classId = t.value; examId = null; } else { collect(); await persist(); examId = t.value; } await load(); render(); }
      if (t.dataset.logo && t.files[0]) {
        collect();
        const bmp = await createImageBitmap(t.files[0]), k = Math.min(1, 400 / Math.max(bmp.width, bmp.height));
        const c = Object.assign(document.createElement('canvas'), { width: bmp.width * k, height: bmp.height * k });
        c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
        cls.logos = { ...cls.logos, [t.dataset.logo]: c.toDataURL('image/png') };
        await persist(); render();
      }
    } catch (err) { alert(err.message); }
  };
  await load(); render();
  window.addEventListener('cct:changed', async () => { // pick up new classes and exams
    const seen = exams.length + classes.length;
    const count = (await C().all('assessments')).filter(a => a.classId === classId && !a.deleted).length + (await C().all('classes')).filter(c => !c.archived && (me.role === 'admin' || c.instructorId === me.profileId)).length;
    if (count !== seen) { await load(); render(); }
  });
}
window.CCT = window.CCT || {};
window.CCT.Exam = { init, defaults, buildTos, distribute, tosExcel, tosPdf, examPdf, examWord, examPpt };
})();
