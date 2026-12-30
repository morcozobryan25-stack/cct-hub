/* CCT Hub, Part 3: lessons_and_slides.js (load after roster_and_classes.js)
   Uses: PptxGenJS, jsPDF, mammoth (.docx), pdf.js (.pdf) */
(() => {
'use strict';
let root, me, classId, lessonId;
const C = () => CCT.core, esc = v => CCT.core.esc(v);
const staff = () => me.role !== 'student';
const $ = s => root.querySelector(s);

/* Visibility: own classes for instructors, enrolled classes for students */
async function visibleClasses() {
  return (await C().all('classes')).filter(c => !c.archived && (me.role === 'admin' ||
    (me.role === 'instructor' ? c.instructorId === me.profileId
      : c.studentIds.includes(me.profileId) && !c.archivedStudentIds?.includes(me.profileId))));
}

/* ---------- Text and extraction ---------- */
async function readText(file) {
  if (/\.(txt|md)$/i.test(file.name)) return file.text();
  const data = await file.arrayBuffer();
  if (/\.docx$/i.test(file.name)) return (await mammoth.extractRawText({ arrayBuffer: data })).value;
  if (/\.pdf$/i.test(file.name)) {
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
    const pdf = await pdfjsLib.getDocument({ data, isEvalSupported: false }).promise;
    let out = '';
    for (let p = 1; p <= pdf.numPages; p++) {
      const { items } = await (await pdf.getPage(p)).getTextContent();
      out += items.map(i => i.str + (i.hasEOL ? '\n' : '')).join('') + '\n';
    }
    return out;
  }
  throw new Error('Use a .txt, .md, .docx or .pdf file.');
}
function extract(text) {
  const x = { topics: [], subtopics: [], definitions: [], formulas: [], examples: [], points: [] };
  let inExample = false;
  for (const raw of text.split(/\n+/)) {
    const line = raw.trim().replace(/^[•\-*]\s*/, '');
    if (!line) continue;
    const def = line.match(/^(?:An? |The )?([A-Z][\w\s()-]{2,40}?)\s*(?::| is | are | refers to )\s*(.{15,})$/);
    if (/^example\b/i.test(line)) { x.examples.push(line); inExample = true; }
    else if (/^#{1}\s|^(lesson|topic)\b/i.test(line)) { x.topics.push(line.replace(/^#+\s*/, '')); inExample = false; }
    else if (/^#{2,}\s|^\d+\.\d+\s/.test(line) || (line.length < 45 && !/[.=:?]/.test(line))) {
      x.subtopics.push(line.replace(/^#+\s*|^[\d.]+\s*/g, '')); inExample = false; }
    else if (/[=≈^√]/.test(line)) x.formulas.push(line);
    else if (inExample) x.examples.push(line);
    else if (def) x.definitions.push({ term: def[1].trim(), meaning: def[2].trim() });
    else x.points.push(line.split(/(?<=[.!?])\s/)[0]); // first sentence only
  }
  return x;
}

/* ---------- Alignment ---------- */
const words = s => [...new Set(s.toLowerCase().match(/[a-z]{4,}/g) || [])];
const matches = (topic, text) => { const w = words(topic), t = text.toLowerCase();
  return w.length > 0 && w.filter(k => t.includes(k.replace(/s$/, ''))).length / w.length >= 0.6; };
function coverage(topics, modules) {
  const done = new Set(modules.flatMap(m => m.topicIds || []));
  return { percent: topics.length ? Math.round(100 * topics.filter(t => done.has(t.id)).length / topics.length) : 0,
    uncovered: topics.filter(t => !done.has(t.id)) };
}

/* ---------- Deck, reviewer, flashcards (rule-based, works offline) ---------- */
const short = (s, n = 16) => { const w = s.split(/\s+/); return w.length > n ? w.slice(0, n).join(' ') + '…' : s; };
/* Sections in the module's own order; lines broken mid-sentence (common in PDFs) are rejoined */
function sections(text) {
  const out = [{ title: 'Lesson', lines: [] }];
  let open = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim().replace(/^[•\-*]\s*/, '');
    if (!line) { open = false; continue; }
    const heading = /^#+\s/.test(line) || (line.length < 60 && !/[.:;,=?!]/.test(line) && !open);
    if (heading) out.push({ title: line.replace(/^#+\s*/, ''), lines: [] });
    else {
      const list = out[out.length - 1].lines;
      if (open && list.length) list[list.length - 1] += ' ' + line; else list.push(line);
    }
    open = !heading && !/[.!?:;]$/.test(line) && line.length > 60;
  }
  return out.filter(s => s.lines.length);
}
/* Every section, five points per slide; the full wording goes to the speaker notes */
function detailSlides(m, add) {
  for (const sec of sections(m.content)) {
    const points = sec.lines.flatMap(l => l.split(/(?<=[.!?])\s+(?=[A-Z])/));
    for (let i = 0; i < points.length; i += 5) {
      const part = points.slice(i, i + 5);
      add(sec.title + (i ? ' (continued)' : ''), part.map(s => short(s, 30)), part.join('\n'), 4);
    }
  }
}
function buildDeck(cls, m, detailed = true) {
  const x = extract(m.content), slides = [];
  const add = (title, bullets, notes, minutes) => slides.push({ title, bullets, notes, minutes, image: '' });
  add(m.title, ['City College of Tagaytay', 'School of Arts and Sciences', `${cls.courseCode} – ${cls.title}`, cls.instructorName],
    `Greet the class and introduce "${m.title}". Ask what students already know about it.`, 2);
  const concepts = [...x.definitions.map(d => `${d.term}: ${d.meaning}`), ...x.points].slice(0, 12);
  if (detailed) detailSlides(m, add);
  else for (let i = 0; i < concepts.length; i += 4)
    add(x.subtopics[i / 4] || 'Key concepts', concepts.slice(i, i + 4).map(s => short(s)),
      'Explain each point in your own words:\n' + concepts.slice(i, i + 4).join('\n'), 5);
  const fe = [...x.formulas.slice(0, 2), ...x.examples.slice(0, 3)];
  if (!detailed && fe.length) add('Formulas and examples', fe.map(s => short(s, 24)), 'Work one example on the board, then let students try one.\n' + fe.join('\n'), 8);
  const quiz = x.definitions.slice(0, 3);
  add('Quick check', quiz.length ? quiz.map(d => `Which term means: ${short(d.meaning, 14)}`)
    : ['State one key idea from today.', 'Give one real-life example.'],
    quiz.length ? 'Answers: ' + quiz.map(d => d.term).join(', ') : 'Accept answers tied to the lesson.', 5);
  return slides;
}
function reviewer(m) {
  const x = extract(m.content);
  return [...x.definitions.slice(0, 8).map(d => `${d.term}: ${short(d.meaning, 20)}`),
    ...x.formulas.slice(0, 5), ...x.points.slice(0, 5).map(p => short(p, 20))].join('\n');
}
const cards = m => { const x = extract(m.content);
  return [...x.definitions.map(d => [d.term, d.meaning]),
    ...x.formulas.map(f => ['Recall this formula: ' + f.split('=')[0], f])].slice(0, 20); };

/* ---------- Diagrams (canvas to PNG, so both exports accept them) ---------- */
function diagram(kind) {
  const c = document.createElement('canvas'); c.width = c.height = 600;
  const g = c.getContext('2d'); g.strokeStyle = g.fillStyle = '#6B0F1A'; g.lineWidth = 3;
  if (kind === 'symmetry') for (let i = 0; i < 6; i++) {
    g.save(); g.translate(300, 300); g.rotate(i * Math.PI / 3);
    g.beginPath(); g.ellipse(0, -130, 55, 125, 0, 0, 7); g.stroke(); g.restore();
  } else if (kind === 'fractal') (function branch(x, y, len, a, d) {
    const x2 = x + len * Math.sin(a), y2 = y - len * Math.cos(a);
    g.beginPath(); g.moveTo(x, y); g.lineTo(x2, y2); g.stroke();
    if (d) [-0.5, 0.5].forEach(t => branch(x2, y2, len * 0.72, a + t, d - 1));
  })(300, 580, 160, 0, 8);
  else for (let i = 1; i < 450; i++) { // sunflower spiral, golden angle
    const r = 13 * Math.sqrt(i), a = i * 2.39996;
    g.beginPath(); g.arc(300 + r * Math.cos(a), 300 + r * Math.sin(a), 6, 0, 7); g.fill();
  }
  return c.toDataURL('image/png');
}
const readImage = file => new Promise((ok, no) => { // any image, normalised to PNG
  const img = new Image(), url = URL.createObjectURL(file);
  img.onload = () => { const k = Math.min(1, 900 / Math.max(img.width, img.height)), c = document.createElement('canvas');
    c.width = img.width * k; c.height = img.height * k; c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    URL.revokeObjectURL(url); ok(c.toDataURL('image/png')); };
  img.onerror = () => no(new Error('That image could not be read.')); img.src = url;
});
const fit = (src, maxW, maxH) => new Promise(ok => { const i = new Image();
  i.onload = () => { const k = Math.min(maxW / i.width, maxH / i.height); ok({ w: i.width * k, h: i.height * k }); }; i.src = src; });

/* ---------- Export (13.333 x 7.5 in) ---------- */
async function exportPptx(cls, title, deck) {
  const p = new PptxGenJS(); p.layout = 'LAYOUT_WIDE';
  for (const [n, s] of deck.entries()) {
    const sl = p.addSlide(), cover = n === 0;
    sl.background = { color: cover ? '6B0F1A' : 'F8FAFC' };
    sl.addShape('rect', { x: 0, y: 7.2, w: 13.333, h: 0.3, fill: { color: 'F4C430' } });
    sl.addText(s.title, { x: 0.6, y: cover ? 1.9 : 0.4, w: 12, h: 1.1, fontSize: cover ? 40 : 30, bold: true, color: cover ? 'F4C430' : '6B0F1A' });
    sl.addText(s.bullets.map(t => ({ text: t, options: { bullet: !cover, breakLine: true } })),
      { x: 0.6, y: cover ? 3.3 : 1.7, w: s.image ? 7.2 : 12, h: cover ? 3 : 5.2, fontSize: 20, fit: 'shrink', valign: 'top', color: cover ? 'FFFFFF' : '1E293B' });
    if (s.image) sl.addImage({ data: s.image, x: 8.2, y: 1.8, ...await fit(s.image, 4.5, 4.8) });
    if (cover) for (const [k, x] of [['cct', 0.6], ['sas', 2.2]])
      if (cls.logos?.[k]) sl.addImage({ data: cls.logos[k], x, y: 0.4, ...await fit(cls.logos[k], 1.3, 1.3) });
    sl.addNotes(`${s.notes}\n\nTime: ${s.minutes} min`);
  }
  await p.writeFile({ fileName: title.replace(/[^\w-]+/g, '_') + '.pptx' });
}
async function exportPdf(cls, title, deck) {
  const d = new jspdf.jsPDF({ orientation: 'landscape', unit: 'in', format: [13.333, 7.5] });
  for (const [n, s] of deck.entries()) {
    if (n) d.addPage();
    d.setFillColor('#F4C430'); d.rect(0, 7.2, 13.333, 0.3, 'F');
    d.setTextColor('#6B0F1A'); d.setFontSize(30); d.text(d.splitTextToSize(s.title, 12), 0.6, n ? 1 : 2.3);
    d.setTextColor('#1E293B'); d.setFontSize(18);
    let y = n ? 2.1 : 3.6;
    for (const t of s.bullets) { const lines = d.splitTextToSize((n ? '• ' : '') + t, s.image ? 7 : 11.8); d.text(lines, 0.6, y); y += lines.length * 0.35 + 0.15; }
    if (s.image) { const z = await fit(s.image, 4.5, 4.8); d.addImage(s.image, 'PNG', 8.2, 1.8, z.w, z.h); }
    if (!n) for (const [k, x] of [['cct', 0.6], ['sas', 2.2]])
      if (cls.logos?.[k]) { const z = await fit(cls.logos[k], 1.3, 1.3); d.addImage(cls.logos[k], 'PNG', x, 0.4, z.w, z.h); }
  }
  d.save(title.replace(/[^\w-]+/g, '_') + '.pdf');
}

/* ---------- UI ---------- */
const btn = (a, t, id = '') => `<button data-a="${a}" data-id="${esc(id)}" class="px-3 py-1.5 rounded text-sm bg-[#6B0F1A] text-white">${t}</button>`;
const box = 'w-full border rounded p-2 text-sm';
const file = (name, text, accept) => `<label class="block text-sm">${text} <input type="file" data-f="${name}" accept="${accept}"></label>`;
let data = {};

async function load() {
  const classes = await visibleClasses();
  const cls = classes.find(c => c.id === classId) || classes[0];
  classId = cls?.id;
  const syllabus = (await C().all('syllabus')).find(s => s.classId === classId && !s.deleted);
  const modules = (await C().all('modules')).filter(m => m.classId === classId && !m.deleted && (staff() || m.published))
    .sort((a, b) => a.week - b.week);
  const lesson = modules.find(m => m.id === lessonId);
  const deck = lesson && (await C().all('slides')).find(s => s.id === lesson.id)?.deck;
  data = { classes, cls, syllabus, modules, lesson, deck };
}
async function render() {
  await load();
  const { classes, cls, syllabus, modules, lesson, deck } = data;
  if (!cls) { root.innerHTML = '<p>No classes available yet.</p>'; return; }
  const topics = syllabus?.topics || [], cov = coverage(topics, modules);
  let h = `<h1 class="text-2xl font-bold text-[#6B0F1A] mb-2">Lessons</h1>
  <select data-f="class" class="${box} mb-3">${classes.map(c => `<option value="${esc(c.id)}" ${c.id === classId ? 'selected' : ''}>${esc(`${c.courseCode} – ${c.program}-${c.year}-${c.section}`)}</option>`).join('')}</select>
  <section class="bg-white border rounded p-4 mb-3"><h2 class="font-bold mb-2">Syllabus</h2>
  ${syllabus?.fileBlob ? `<div class="mb-2">${btn('download', 'Download syllabus')} <span class="text-sm">${esc(syllabus.fileName)}</span></div>` : ''}
  ${staff() ? `<p class="text-sm">${topics.length ? `<b>Coverage: ${cov.percent}%</b> (${topics.length - cov.uncovered.length} of ${topics.length} topics)` : 'No topics yet.'}</p>
    ${cov.uncovered.length ? `<details class="text-sm my-1"><summary>Not yet covered (${cov.uncovered.length})</summary><ul class="list-disc pl-5 max-h-48 overflow-auto">${cov.uncovered.map(t => `<li>${esc(t.title)}</li>`).join('')}</ul></details>` : ''}
    <details class="text-sm my-1" ${topics.length ? '' : 'open'}><summary>Edit topics and file</summary>
      <textarea id="topics" rows="8" class="${box} my-1" placeholder="Type the course topics, one per line">${esc(topics.map(t => t.title).join('\n'))}</textarea>
      ${file('syllabus', 'Attach syllabus file', '.pdf,.docx,.txt')} ${btn('syllabus', 'Save syllabus')}</details>`
    : `<details class="text-sm"><summary>Course topics (${topics.length})</summary><ul class="list-disc pl-5">${topics.map(t => `<li>${esc(t.title)}</li>`).join('')}</ul></details>`}</section>
  <section class="bg-white border rounded p-4 mb-3"><h2 class="font-bold mb-2">Modules</h2>
  <div class="flex flex-wrap gap-2 mb-2">${modules.map(m => btn('open', esc(m.title), m.id)).join('') || 'No modules yet.'}</div>
  ${staff() ? `<input id="title" class="${box}" placeholder="Lesson title, e.g. Lesson 1: Patterns in Nature">
    <input id="week" type="number" min="1" value="${modules.length + 1}" class="${box}" aria-label="Week">
    <textarea id="content" rows="5" class="${box}" placeholder="Paste the module text, or choose a file"></textarea>
    ${file('module', 'Module file', '.txt,.md,.docx,.pdf')} ${btn('module', 'Add module')}` : ''}</section>`;
  if (lesson) {
    const x = extract(lesson.content);
    h += `<section class="bg-white border rounded p-4"><h2 class="font-bold">${esc(lesson.title)}</h2>`;
    if (staff()) h += `<p class="text-sm">Found ${x.topics.length} topics, ${x.subtopics.length} subtopics, ${x.definitions.length} definitions, ${x.formulas.length} formulas, ${x.examples.length} example lines.</p>
      <fieldset class="text-sm my-2"><legend>Syllabus topics covered</legend>${topics.map(t => `<label class="mr-3"><input type="checkbox" data-topic="${t.id}" ${lesson.topicIds.includes(t.id) ? 'checked' : ''}> ${esc(t.title)}</label>`).join('')}</fieldset>
      <textarea id="notes" rows="6" class="${box}" aria-label="Reviewer notes">${esc(lesson.reviewerNotes)}</textarea>
      <div class="flex flex-wrap gap-2 my-2">${btn('keep', lesson.published ? 'Save changes' : 'Save draft')}${btn('publish', lesson.published ? 'Unpublish' : 'Publish to students')}<select id="detail" class="border rounded text-sm" aria-label="Slide detail"><option value="full">Detailed (whole module)</option><option value="summary">Summary</option></select>${btn('generate', deck ? 'Regenerate slides' : 'Generate slides')}</div>
      ${file('cct', 'CCT logo', 'image/*')}${file('sas', 'School of Arts and Sciences logo', 'image/*')}`;
    else h += `<pre class="whitespace-pre-wrap text-sm font-sans">${esc(lesson.reviewerNotes)}</pre>`;
    h += `<h3 class="font-bold mt-3">Flashcards</h3>${cards(lesson).map(([q, a]) => `<details class="border rounded p-2 my-1 text-sm"><summary>${esc(q)}</summary>${esc(a)}</details>`).join('')}`;
    if (staff() && deck) h += `<h3 class="font-bold mt-3">Slides (${deck.reduce((n, s) => n + s.minutes, 0)} minutes)</h3>
      ${deck.map((s, i) => `<div class="slide border rounded p-3 my-3" data-i="${i}">
        <div class="aspect-video overflow-auto p-4 border-b-8 border-[#F4C430] ${i ? 'bg-[#F8FAFC]' : 'bg-[#6B0F1A] text-white'}">
          <input data-k="title" value="${esc(s.title)}" class="w-full bg-transparent font-bold text-xl">
          <textarea data-k="bullets" rows="5" class="w-full bg-transparent text-sm">${esc(s.bullets.join('\n'))}</textarea>
          ${s.image ? `<img src="${esc(s.image)}" alt="Slide picture" class="max-h-32">` : ''}</div>
        <label class="text-sm">Speaker notes<textarea data-k="notes" rows="3" class="${box}">${esc(s.notes)}</textarea></label>
        <label class="text-sm">Minutes <input data-k="minutes" type="number" min="1" value="${s.minutes}" class="border rounded w-16"></label>
        <select data-f="diagram" class="border rounded text-sm"><option value="">Picture…</option><option value="symmetry">Symmetry</option><option value="fractal">Fractal tree</option><option value="spiral">Sunflower spiral</option><option value="none">Remove picture</option></select>
        ${file('image', 'Upload picture', 'image/*')}</div>`).join('')}
      <div class="flex gap-2">${btn('saveDeck', 'Save slides')}${btn('pptx', 'Export .pptx')}${btn('pdf', 'Export .pdf')}</div>`;
    h += '</section>';
  }
  root.innerHTML = h;
}

/* Read the editor fields, so exports include unsaved edits */
const editedDeck = () => [...root.querySelectorAll('.slide')].map(el => {
  const v = k => el.querySelector(`[data-k=${k}]`).value;
  return { title: v('title'), bullets: v('bullets').split('\n').filter(Boolean), notes: v('notes'),
    minutes: +v('minutes') || 1, image: data.deck[el.dataset.i].image };
});
const saveDeck = deck => C().save([['slides', { id: lessonId, moduleId: lessonId, deck }]]);
async function saveLesson(toggle) {
  const m = data.lesson;
  m.reviewerNotes = $('#notes').value;
  m.topicIds = [...root.querySelectorAll('[data-topic]:checked')].map(i => i.dataset.topic);
  if (toggle) m.published = !m.published;
  await C().save([['modules', m]]);
}

const actions = {
  open: id => { lessonId = id; },
  async syllabus() {
    const old = data.syllabus, f = $('[data-f=syllabus]').files[0];
    const lines = $('#topics').value.split('\n').map(s => s.trim()).filter(Boolean);
    const topics = lines.map(title => old?.topics.find(t => t.title === title) || { id: crypto.randomUUID(), title });
    await C().save([['syllabus', { ...old, id: classId, classId, topics, fileBlob: f || old?.fileBlob, fileName: f?.name || old?.fileName }]]);
  },
  download() {
    const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(data.syllabus.fileBlob), download: data.syllabus.fileName });
    a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  },
  async module() {
    const f = $('[data-f=module]').files[0], content = f ? await readText(f) : $('#content').value;
    const title = $('#title').value.trim();
    if (!title || !content.trim()) throw new Error('Add a title and the module text or file. Scanned PDFs have no readable text.');
    const m = { id: crypto.randomUUID(), classId, week: +$('#week').value || 1, title, content, published: false, fileBlob: f || null,
      topicIds: (data.syllabus?.topics || []).filter(t => matches(t.title, title + ' ' + content)).map(t => t.id) };
    m.reviewerNotes = reviewer(m);
    await C().save([['modules', m]]); lessonId = m.id;
  },
  keep: () => saveLesson(false),
  publish: () => saveLesson(true),
  async generate() {
    if (data.deck && !confirm('Replace the current slides and your edits?')) return false;
    await saveDeck(buildDeck(data.cls, data.lesson, $('#detail').value !== 'summary'));
  },
  saveDeck: () => saveDeck(editedDeck()),
  pptx: async () => { await exportPptx(data.cls, data.lesson.title, editedDeck()); return false; },
  pdf: async () => { await exportPdf(data.cls, data.lesson.title, editedDeck()); return false; }
};

async function init({ el, user }) {
  root = el; me = user;
  root.onclick = async e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    try {
      if (!staff() && !['open', 'download'].includes(b.dataset.a)) return;
      if (b.dataset.a === 'download') return actions.download();
      // keep slide edits when another button redraws the page
      if (root.querySelector('.slide') && !['generate', 'pdf', 'pptx'].includes(b.dataset.a)) await saveDeck(editedDeck());
      if (await actions[b.dataset.a](b.dataset.id) !== false) await render();
    } catch (err) { alert(err.message); }
  };
  root.onchange = async e => {
    const t = e.target, kind = t.dataset.f;
    try {
      if (kind === 'class') { classId = t.value; lessonId = null; await render(); }
      if ((kind === 'cct' || kind === 'sas') && t.files[0]) {
        data.cls.logos = { ...data.cls.logos, [kind]: await readImage(t.files[0]) };
        await C().save([['classes', data.cls]]);
      }
      if ((kind === 'diagram' || kind === 'image') && t.value) {
        const deck = editedDeck(), i = t.closest('.slide').dataset.i;
        deck[i].image = kind === 'image' ? await readImage(t.files[0]) : t.value === 'none' ? '' : diagram(t.value);
        await saveDeck(deck); await render();
      }
    } catch (err) { alert(err.message); }
  };
  await render();
}

window.CCT.Lessons = { init, extract, coverage, buildDeck, reviewer, diagram, exportPptx, exportPdf };
})();
