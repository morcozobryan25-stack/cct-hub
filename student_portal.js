/* CCT Hub, Part 6: student_portal.js (load after Parts 2 to 4)
   Uses: Chart.js, jsPDF. Exposes window.CCT.Portal */
(() => {
'use strict';
let root, me = null, subject = null, data = {}, quiz = null, timer, pending = null, tries = 0;
const C = () => CCT.core, esc = v => CCT.core.esc(v);
const btn = (a, t, id = '') => `<button type="button" data-a="${a}" data-id="${esc(id)}" class="px-3 py-1.5 rounded text-sm bg-[#6B0F1A] text-white">${t}</button>`;
const box = 'border rounded p-2 text-sm w-full';
const card = (title, html) => `<section class="bg-white border rounded p-4 mb-3"><h2 class="font-bold text-[#6B0F1A] mb-1">${title}</h2>${html || '<p class="text-sm">Nothing here yet.</p>'}</section>`;
const $ = s => root.querySelector(s);
const store = {
  get: (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } }
};

/* ---------- Data: everything is filtered to one student, then one subject ---------- */
async function load() {
  const [classes, assessments, subs, modules, att] = await Promise.all(['classes','assessments','submissions','modules','attendance'].map(C().all));
  const enrolled = classes.filter(c => c.studentIds.includes(me.profileId));
  data.archived = enrolled.filter(c => c.archived || c.archivedStudentIds?.includes(me.profileId));
  data.active = enrolled.filter(c => !data.archived.includes(c));
  data.cls = enrolled.find(c => c.id === subject);
  if (!data.cls) return;
  data.exams = assessments.filter(a => a.classId === subject && a.status === 'open' && !a.deleted);
  data.modules = modules.filter(m => m.classId === subject && m.published && !m.deleted).sort((a, b) => a.week - b.week);
  data.subs = subs.filter(s => s.studentId === me.profileId && data.exams.some(a => a.id === s.assessmentId));
  data.att = att.filter(a => a.classId === subject && a.studentId === me.profileId);
  data.ud = CCT.Roster.udStatus(data.cls, me.profileId, data.att);
}
function stateOf(a, now = new Date()) {
  if (data.subs.some(s => s.assessmentId === a.id)) return 'done';
  if (a.closesAt && new Date(a.closesAt) <= now) return 'missed';
  if (a.availableNow || (a.opensAt && new Date(a.opensAt) <= now)) return 'open';
  return 'locked';
}

/* ---------- Screens ---------- */
function loginView(msg = '') {
  root.innerHTML = card(pending ? 'Choose a new 6-digit PIN' : 'Student sign in', `${pending
    ? `<input id="pin1" type="password" inputmode="numeric" maxlength="6" placeholder="New PIN" class="${box} mb-2"><input id="pin2" type="password" inputmode="numeric" maxlength="6" placeholder="Repeat new PIN" class="${box} mb-2">${btn('newpin', 'Save PIN')}`
    : `<input id="no" placeholder="Student number or temporary ID" class="${box} mb-2"><input id="pin" type="password" inputmode="numeric" maxlength="6" placeholder="PIN" class="${box} mb-2">${btn('login', 'Sign in')}`}
    <p class="text-sm text-red-700" role="alert">${esc(msg)}</p>`);
}
function homeView() {
  root.innerHTML = `<div class="flex justify-between mb-3"><h1 class="text-2xl font-bold text-[#6B0F1A]">My subjects</h1>${btn('logout', 'Sign out')}</div>
  <div class="grid gap-3 md:grid-cols-2">${data.active.map(c => `<article class="bg-white border-t-4 border-[#6B0F1A] rounded p-4">
    <h2 class="font-bold">${esc(`${c.courseCode} – ${c.title}`)}</h2><p class="text-sm mb-2">${esc(c.instructorName)}, ${esc(c.program)}-${esc(c.year)}-${esc(c.section)}</p>${btn('subject', 'Open', c.id)}</article>`).join('') || '<p>You are not enrolled in a subject yet.</p>'}</div>
  ${data.archived.length ? card('Archived subjects', data.archived.map(c => `<p class="text-sm">${esc(`${c.courseCode} – ${c.title}, ${c.term}`)}</p>`).join('')) : ''}`;
}
function subjectView() {
  const row = a => { const st = stateOf(a), s = data.subs.find(x => x.assessmentId === a.id);
    return `<p class="text-sm my-1">${esc(a.title)} (${a.type}): <b>${st}</b>${st === 'locked' && a.opensAt ? ' until ' + esc(new Date(a.opensAt).toLocaleString()) : ''}
      ${st === 'open' ? btn('take', 'Start', a.id) : ''} ${s ? btn('result', `Score ${s.total}/${a.totalScore}`, a.id) : ''} ${a.downloadLocked === false ? btn('paper', 'PDF', a.id) : ''}</p>`; };
  const count = k => data.att.filter(a => a.status === k).length;
  const missing = data.exams.filter(a => a.type === 'activity' && !data.subs.some(s => s.assessmentId === a.id));
  root.innerHTML = `${btn('home', 'All subjects')}<h1 class="text-2xl font-bold text-[#6B0F1A] my-2">${esc(`${data.cls.courseCode} – ${data.cls.title}`)}</h1>
  ${card('Quizzes and exams', data.exams.filter(a => a.type !== 'activity').map(row).join(''))}
  ${card(`Activities (${missing.length} not submitted)`, data.exams.filter(a => a.type === 'activity').map(row).join(''))}
  ${card('Attendance', `<p class="text-sm">Present ${count('present')}, late ${count('late')}, absent ${count('absent')}, excused ${count('excused')}. <b>${esc(data.ud.note)}</b></p>`)}
  <div id="analytics"></div>
  ${card('Reviewer', data.modules.map(x => `<p class="text-sm my-1">${esc(x.title)} ${btn('full', 'Full lesson', x.id)} ${x.fileBlob ? btn('file', 'Original file', x.id) : ''} ${btn('lesson', 'Summary', x.id)} ${btn('notes', 'PDF', x.id)}</p>`).join('') + '<div id="lesson"></div>')}
  ${card('Practice quiz (does not affect grades)', `<label class="text-sm">Format <select id="fmt" class="border rounded p-1"><option value="mc">Multiple choice</option><option value="tf">True or false</option><option value="id">Identification</option><option value="wp">Word problem</option></select></label>
    <label class="text-sm">Difficulty from <input id="dmin" type="number" min="1" max="10" value="1" class="border rounded w-14"> to <input id="dmax" type="number" min="1" max="10" value="10" class="border rounded w-14"></label>
    <label class="text-sm">Items <input id="n" type="number" min="1" max="20" value="5" class="border rounded w-14"></label> ${btn('practice', 'Start practice')}`)}`;
  CCT.Analytics.studentPanel($('#analytics'), subject, me.profileId).catch(err => alert(err.message));
}
function lessonHtml(mod, mark = '') {
  return `<article class="border-l-4 border-[#F4C430] pl-3 my-2 text-sm"><h3 class="font-bold">${esc(mod.title)}</h3>${(mod.reviewerNotes || '').split('\n').map(l =>
    `<p class="${mark && l.toLowerCase().includes(mark.toLowerCase()) ? 'bg-[#F4C430]/40' : ''}">${esc(l)}</p>`).join('')}</article>`;
}

/* ---------- Taking a quiz ---------- */
function quizView() {
  const { a, draft } = quiz;
  root.innerHTML = `<div class="sticky top-0 bg-[#F8FAFC] py-2 border-b"><h1 class="font-bold">${esc(a.title)}${a.practice ? ' (practice)' : ''}</h1>
    <progress id="bar" max="${a.items.length}" class="w-full"></progress><p class="text-sm"><span id="done"></span> of ${a.items.length} answered <b id="clock"></b></p></div>
  ${a.items.map((q, i) => { const v = draft.answers[i] ?? '';
    const input = q.choices || q.type === 'tf' ? (q.choices || ['True', 'False']).map(c => `<label class="block"><input type="radio" name="q${i}" data-q="${i}" value="${esc(c)}" ${v === c ? 'checked' : ''}> ${esc(c)}</label>`).join('')
      : q.type === 'wp' ? `<textarea data-scratch="${i}" rows="4" class="${box} font-mono" placeholder="Scratchpad: show your solution">${esc(draft.scratch[i])}</textarea>
        ${(q.steps?.length ? q.steps : [{ label: 'Final answer' }]).map((s, j) => `<label class="block">${esc(s.label)}<input data-q="${i}" data-step="${j}" value="${esc(v[j])}" class="${box}"></label>`).join('')}`
      : `<input data-q="${i}" value="${esc(v)}" class="${box}" aria-label="Your answer">`;
    return `<fieldset class="bg-white border rounded p-3 my-2 text-sm"><legend class="font-bold">${i + 1} (${q.points} pt)</legend><p class="mb-2">${esc(q.stem)}</p>${input}</fieldset>`; }).join('')}
  ${btn('submit', 'Submit answers')} ${btn('leave', 'Save and leave')}`;
  progress(); clearInterval(timer); tick(); timer = setInterval(tick, 1000);
}
function progress() {
  const n = quiz.a.items.filter((_, i) => [].concat(quiz.draft.answers[i] ?? []).some(v => String(v ?? '').trim())).length;
  $('#bar').value = n; $('#done').textContent = n;
}
function tick() {
  if (!quiz?.deadline) return;
  const left = Math.max(0, Math.round((quiz.deadline - Date.now()) / 1000));
  if ($('#clock')) $('#clock').textContent = `| ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')} left`;
  if (!left) submit();
}
function start(a) {
  const key = `cct_draft_${a.id}_${me.profileId}`;
  const draft = store.get(key, { answers: {}, scratch: {}, startedAt: Date.now() });
  store.set(key, draft); // the clock keeps running if the page is closed
  const ends = [a.timeLimit ? draft.startedAt + a.timeLimit * 60000 : 0, a.closesAt ? +new Date(a.closesAt) : 0].filter(Boolean);
  quiz = { a, key, draft, deadline: ends.length ? Math.min(...ends) : 0 };
  quizView();
}
async function submit() {
  if (!quiz || quiz.busy) return;
  quiz.busy = true; clearInterval(timer);
  const { a, draft, key } = quiz;
  const answers = a.items.map((_, i) => draft.answers[i] ?? '');
  const remote = !a.practice && a.items.some(q => q.answer === undefined); // the sync server scores these
  const itemScores = remote ? a.items.map(() => ({ points: 0, review: true })) : a.items.map((q, i) => CCT.Assess.scoreItem(q, q.type === 'wp' && !q.steps?.length ? answers[i][0] : answers[i]));
  const total = itemScores.reduce((n, s) => n + s.points, 0);
  const result = { id: `${a.id}_${me.profileId}`, assessmentId: a.id, studentId: me.profileId, attempt: 1, answers, scratch: draft.scratch,
    itemScores, total, submittedAt: new Date().toISOString(), syncStatus: 'pending' };
  try {
    if (a.practice) {
      const log = store.get('cct_practice_' + me.profileId, []);
      a.items.forEach((q, i) => { if (!itemScores[i].review) log.push({ classId: subject, topic: q.topic, got: itemScores[i].points, max: q.points }); });
      store.set('cct_practice_' + me.profileId, log.slice(-300));
    } else await C().save([['submissions', result]]);
  } catch (err) { quiz.busy = false; alert('Could not save. Your answers are still on this device. ' + err.message); return; }
  try { localStorage.removeItem(key); } catch { /* ignore */ }
  quiz = null; await load(); resultView(a, result);
}
function resultView(a, s) {
  const waiting = s.itemScores.filter(x => x.review).length;
  root.innerHTML = `${btn('back', 'Back to subject')}<h1 class="text-2xl font-bold my-2">${s.total} / ${a.items.reduce((n, q) => n + q.points, 0)}</h1>
  ${waiting ? `<p class="text-sm mb-2">${waiting} item(s) still need scoring. Press Sync Now; some may also need your instructor.</p>` : ''}
  ${a.items.map((q, i) => { const r = s.itemScores[i];
    const mark = r.review ? 'For checking' : r.points === q.points ? 'Correct' : r.points > 0 ? 'Partly correct' : 'Incorrect';
    return `<div class="bg-white border rounded p-3 my-2 text-sm"><p><b>${i + 1}. ${mark} (${r.points}/${q.points})</b> ${esc(q.stem)}</p>
      <p>Your answer: ${esc([].concat(s.answers[i]).join(', ') || 'none')}</p>
      <details><summary>Why am I ${r.points === q.points ? 'right' : 'wrong'}?</summary><p>Correct answer: ${q.answer === undefined ? 'shown after the quiz closes. Sync again then.' : esc(String(q.answer).split('|')[0])}</p>
      ${q.steps?.length ? '<p>Scored steps: ' + q.steps.map(x => `${esc(x.label)} (${x.points})`).join(', ') + '</p>' : ''}<p>${esc(q.explanation)}</p>${btn('why', 'Show in reviewer', i)}<div id="why${i}"></div></details></div>`; }).join('')}`;
  data.shown = a;
}

/* ---------- Actions ---------- */
const open = async () => { await load(); subject ? subjectView() : homeView(); };
const find = id => data.exams.find(a => a.id === id);
const actions = {
  async login() {
    if (tries >= 5) return loginView('Too many tries. Reload the page or ask your instructor.');
    const u = await CCT.Roster.verifyPin($('#no').value.trim(), $('#pin').value);
    if (!u || u.role !== 'student') { tries++; return loginView('Wrong student number or PIN.'); }
    tries = 0;
    if (u.mustChangePin) { pending = u; return loginView(); }
    await enter(u);
  },
  async newpin() {
    const p = $('#pin1').value;
    if (!/^\d{6}$/.test(p) || p === '000000' || p !== $('#pin2').value) return loginView('Enter the same 6 digits twice. 000000 is not allowed.');
    await CCT.Roster.changePin(pending.id, p);
    const u = pending; pending = null; await enter(u);
  },
  logout() { me = subject = null; data = {}; loginView(); },
  home: () => { subject = null; return open(); },
  back: () => open(),
  subject: id => { subject = id; return open(); },
  take: async id => { await load(); const a = find(id); if (stateOf(a) !== 'open') subjectView(); else if (!a.items.length) alert('Press Sync Now to download the questions.'); else start(a); },
  result: id => resultView(find(id), data.subs.find(s => s.assessmentId === id)),
  paper: id => CCT.Assess.downloadPaper(find(id)),
  lesson: id => { $('#lesson').innerHTML = lessonHtml(data.modules.find(m => m.id === id)); },
  full: id => { const m = data.modules.find(x => x.id === id);
    $('#lesson').innerHTML = `<h3 class="font-bold mt-2">${esc(m.title)}</h3><div class="whitespace-pre-wrap text-sm">${esc(m.content)}</div>`; },
  file(id) { // the uploaded file itself; PDFs preview here, other types download
    const f = data.modules.find(x => x.id === id).fileBlob, url = URL.createObjectURL(f), name = f.name || 'module';
    $('#lesson').innerHTML = `<p class="my-2 text-sm"><a class="underline" href="${url}" download="${esc(name)}">Download ${esc(name)}</a></p>
      ${/\.pdf$/i.test(name) ? `<iframe src="${url}" title="${esc(name)}" class="w-full border" style="height:80vh"></iframe>` : ''}`;
  },
  notes(id) {
    const m = data.modules.find(x => x.id === id), d = new jspdf.jsPDF(); let y = 20;
    for (const line of d.splitTextToSize(`${m.title}\n\n${m.reviewerNotes}`.replace(/₱/g, 'PHP '), 175)) { if (y > 280) { d.addPage(); y = 20; } d.text(line, 18, y); y += 7; }
    d.save(m.title.replace(/[^\w-]+/g, '_') + '_reviewer.pdf');
  },
  why(i) {
    const q = data.shown.items[i];
    const mod = data.modules.find(m => m.id === q.moduleId) || data.modules.find(m => q.topic && (m.title + ' ' + m.content).toLowerCase().includes(q.topic.toLowerCase()));
    $('#why' + i).innerHTML = mod ? lessonHtml(mod, q.type === 'tf' ? q.topic : String(q.answer).split('|')[0]) : '<p>No published lesson is linked to this item.</p>';
  },
  practice() {
    const type = $('#fmt').value, range = [+$('#dmin').value, +$('#dmax').value].sort((a, b) => a - b);
    const { items } = CCT.Assess.generate({ counts: { [type]: Math.min(20, +$('#n').value) }, points: { mc: 1, tf: 1, id: 1, wp: 5 }, min: range[0], max: range[1],
      topics: [], modules: data.modules,
      // practice sets, plus quizzes already taken and closed
      bank: data.exams.filter(a => a.type === 'remediation' || (a.closesAt && new Date(a.closesAt) < new Date() && data.subs.some(s => s.assessmentId === a.id)))
        .flatMap(a => a.items).filter(q => q.answer), builtin: /math\s*1a/i.test(data.cls.courseCode) });
    if (!items.length) return alert('No practice items for that format and difficulty yet. Try another range.');
    start({ id: 'practice_' + subject + '_' + Date.now(), title: 'Practice quiz', practice: true, items });
  },
  submit() { if (confirm('Submit now? You cannot change your answers afterwards.')) return submit(); },
  leave() { clearInterval(timer); quiz = null; return open(); }
};
async function enter(u) {
  me = u;
  await CCT.Assess.init({ el: document.createElement('div'), user: me }); // tells Part 4 a student is signed in
  await open();
}
async function init({ el }) {
  root = el;
  await CCT.Roster.connect({ role: 'student' });
  root.onclick = async e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    try { await actions[b.dataset.a](b.dataset.id); } catch (err) { alert(err.message); }
  };
  root.oninput = e => { // autosave on every keystroke
    const t = e.target; if (!quiz) return;
    if (t.dataset.scratch !== undefined) quiz.draft.scratch[t.dataset.scratch] = t.value;
    else if (t.dataset.step !== undefined) (quiz.draft.answers[t.dataset.q] ||= [])[t.dataset.step] = t.value;
    else if (t.dataset.q !== undefined) quiz.draft.answers[t.dataset.q] = t.value;
    store.set(quiz.key, quiz.draft); progress();
  };
  loginView();
}
window.CCT.Portal = { init };
})();
