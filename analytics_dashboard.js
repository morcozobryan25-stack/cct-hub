/* CCT Hub, Part 8: analytics_dashboard.js (load after Parts 2 to 4)
   Uses: Chart.js, jsPDF. Exposes window.CCT.Analytics */
(() => {
'use strict';
const PASS = 74.5, FLAG = 60, FAIL_SHARE = 0.4;
const RED = '#B91C1C', GOLD = '#F4C430', GREEN = '#15803D', MAROON = '#6B0F1A';
const C = () => CCT.core, esc = v => CCT.core.esc(v);
const avg = a => a.length ? a.reduce((n, v) => n + v, 0) / a.length : null;
const r1 = v => v === null ? null : Math.round(v * 10) / 10;
const fmt = v => v === null ? '-' : r1(v) + '%';
const fullName = s => `${s.lastName}, ${s.firstName}`;
const card = (title, html) => `<section class="bg-white border rounded p-4 mb-3"><h2 class="font-bold text-[#6B0F1A] mb-1">${title}</h2>${html || '<p class="text-sm">No data yet.</p>'}</section>`;
const canvas = id => `<div style="position:relative;height:260px"><canvas data-chart="${id}"></canvas></div>`;
const charts = new WeakMap();
function draw(root, id, type, labels, datasets, options = {}) {
  const el = root.querySelector(`[data-chart="${id}"]`);
  if (!el || !window.Chart) return;
  charts.get(el)?.destroy();
  charts.set(el, new Chart(el, { type, data: { labels, datasets }, options: { maintainAspectRatio: false, ...options } }));
}
const scale100 = (axis = 'y') => ({ scales: { [axis]: { min: 0, max: 100 } } });

async function loadData() {
  const names = ['classes','students','assessments','submissions','attendance','modules'];
  const list = await Promise.all(names.map(C().all));
  return Object.fromEntries(names.map((n, i) => [n, list[i].filter(r => !r.deleted)]));
}
/* Everything the charts need, for one or more classes */
function analyse(d, classIds) {
  const exams = d.assessments.filter(a => classIds.includes(a.classId) && a.status === 'open')
    .sort((a, b) => String(a.opensAt || a.createdAt).localeCompare(String(b.opensAt || b.createdAt)));
  const rows = [];
  for (const cls of d.classes.filter(c => classIds.includes(c.id))) {
    for (const s of d.students.filter(s => cls.studentIds.includes(s.id) && !cls.archivedStudentIds?.includes(s.id))) {
      const topics = {}, scores = [], missing = [];
      for (const a of exams.filter(a => a.classId === cls.id)) {
        const sub = d.submissions.find(x => x.assessmentId === a.id && x.studentId === s.id);
        if (!sub) { if (a.type !== 'remediation') missing.push({ title: a.title, type: a.type, closed: !!a.closesAt && new Date(a.closesAt) < new Date() }); continue; }
        if (!['pretest','remediation'].includes(a.type) && a.totalScore) scores.push({ a, pct: 100 * sub.total / a.totalScore });
        a.items.forEach((q, i) => { const sc = sub.itemScores[i]; if (!sc || sc.review || !q.points) return;
          const t = topics[q.topic || 'General'] ||= [0, 0]; t[0] += sc.points; t[1] += q.points; });
      }
      const att = d.attendance.filter(a => a.classId === cls.id && a.studentId === s.id);
      rows.push({ s, cls, topics, scores, missing, att, average: avg(scores.map(x => x.pct)), ud: CCT.Roster.udStatus(cls, s.id, att) });
    }
  }
  const names = [...new Set(rows.flatMap(r => Object.keys(r.topics)))];
  const topics = names.map(name => {
    const pcts = rows.filter(r => r.topics[name]).map(r => 100 * r.topics[name][0] / r.topics[name][1]);
    const got = rows.reduce((n, r) => n + (r.topics[name]?.[0] || 0), 0), max = rows.reduce((n, r) => n + (r.topics[name]?.[1] || 0), 0);
    return { name, accuracy: 100 * got / max, failShare: pcts.filter(p => p < PASS).length / pcts.length };
  }).sort((a, b) => a.accuracy - b.accuracy);
  return { exams, rows, topics };
}
function behind(r) {
  const why = [], last = r.scores.slice(-2), closed = r.missing.filter(m => m.closed).length;
  if (r.average !== null && r.average < PASS) why.push(`average ${fmt(r.average)}`);
  if (last.length === 2 && last[0].pct - last[1].pct >= 15) why.push(`dropped ${r1(last[0].pct - last[1].pct)} points on the latest assessment`);
  if (closed) why.push(`${closed} missed assessment(s)`);
  if (r.ud.note) why.push(r.ud.note);
  return why;
}

/* ---------- Student panel (used by instructors and the student portal) ---------- */
function mastery(d, r) {
  let practice = [];
  try { practice = JSON.parse(localStorage.getItem('cct_practice_' + r.s.id)) || []; } catch { /* no practice log */ }
  const extra = {};
  practice.filter(p => p.classId === r.cls.id).forEach(p => { const t = extra[p.topic] ||= [0, 0]; t[0] += p.got; t[1] += p.max; });
  const published = d.modules.filter(m => m.classId === r.cls.id && m.published).map(m => m.title);
  return [...new Set([...Object.keys(r.topics), ...Object.keys(extra), ...published])].map(name => {
    const o = r.topics[name], p = extra[name], pct = x => 100 * x[0] / x[1];
    return { name, score: o && p ? 0.7 * pct(o) + 0.3 * pct(p) : o ? pct(o) : p ? pct(p) : null };
  }).sort((a, b) => (a.score ?? -1) - (b.score ?? -1));
}
function planner(topics, exams) {
  const weak = topics.filter(t => t.score === null || t.score < 85).slice(0, 5);
  const final = exams.find(a => a.type === 'longexam' && a.opensAt && new Date(a.opensAt) > new Date());
  return weak.map((t, i) => {
    const when = final ? new Date(Date.now() + i * (new Date(final.opensAt) - Date.now()) / weak.length).toLocaleDateString() : `Session ${i + 1}`;
    const task = t.score === null ? 'read the reviewer, then take a practice quiz' : t.score < PASS ? 'restudy the lesson and redo missed items' : 'practice at difficulty 6–10';
    return `<li><b>${esc(when)}: ${esc(t.name)}</b>, ${task}.</li>`;
  }).join('');
}
async function studentPanel(el, classId, studentId) {
  const d = await loadData(), a = analyse(d, [classId]), r = a.rows.find(x => x.s.id === studentId);
  if (!r) { el.innerHTML = '<p>No record for this student.</p>'; return; }
  const m = mastery(d, r), seen = m.filter(t => t.score !== null), count = k => r.att.filter(x => x.status === k).length;
  el.innerHTML = `${r.ud.note ? `<p role="alert" class="border-l-4 border-[#F4C430] bg-white p-3 mb-3 text-sm font-bold">${esc(r.ud.note)}</p>` : ''}
  ${card('Score trend', r.scores.length ? canvas('trend') : '')}
  ${card('Strengths and weak spots', (seen.length > 2 ? canvas('radar') : '') + m.map(t => `<p class="text-sm">${esc(t.name)}: ${t.score === null ? 'not yet checked' : fmt(t.score)}</p>`).join(''))}
  ${card('Attendance', r.att.length ? canvas('donut') : '')}
  ${card('Missing work', r.missing.map(x => `<p class="text-sm">${esc(x.title)} (${x.type}): ${x.closed ? 'missed' : 'not yet submitted'}</p>`).join('') || '<p class="text-sm">Nothing missing.</p>')}
  ${card('Final Written Exam study plan', m.length ? `<ol class="list-decimal pl-5 text-sm">${planner(m, a.exams) || '<li>All topics are at 85% or higher. Review with harder practice.</li>'}</ol>` : '')}`;
  draw(el, 'trend', 'line', r.scores.map(x => x.a.title), [{ label: 'Score %', data: r.scores.map(x => r1(x.pct)), borderColor: MAROON }], scale100());
  draw(el, 'radar', 'radar', seen.map(t => t.name), [{ label: 'Mastery %', data: seen.map(t => r1(t.score)), borderColor: MAROON, backgroundColor: '#F4C43055' }], scale100('r'));
  draw(el, 'donut', 'doughnut', ['Present','Late','Absent','Excused'], [{ data: ['present','late','absent','excused'].map(count), backgroundColor: [GREEN, GOLD, RED, '#64748B'] }]);
}

/* ---------- Remediation pack ---------- */
function makeDrill(d, cls, topic) {
  const items = d.assessments.filter(a => a.classId === cls.id && a.type !== 'remediation').flatMap(a => a.items).filter(q => q.type !== 'wp' && q.topic === topic);
  const modules = d.modules.filter(m => m.classId === cls.id && (m.title === topic || m.content.toLowerCase().includes(topic.toLowerCase())));
  const pool = CCT.Assess.generate({ counts: { mc: 10, tf: 10, id: 10 }, points: { mc: 1, tf: 1, id: 1 }, min: 1, max: 10,
    topics: [topic.toLowerCase()], modules, bank: items, builtin: /math\s*1a/i.test(cls.courseCode) }).items;
  const picked = pool.filter(q => q.type === 'mc').slice(0, 6);
  picked.push(...pool.filter(q => !picked.includes(q)).slice(0, 10 - picked.length));
  const notes = modules.map(m => m.reviewerNotes).join('\n').split('\n').filter(Boolean).slice(0, 14);
  return { cls, topic, items: picked.sort((a, b) => a.difficulty - b.difficulty), notes };
}
function handout(p) {
  const doc = new jspdf.jsPDF(); let y = 18;
  const put = (t, gap = 0) => { for (const line of doc.splitTextToSize(String(t).replace(/₱/g, 'PHP ').replace(/–/g, '-'), 175)) { if (y > 282) { doc.addPage(); y = 18; } doc.text(line, 18, y); y += 5.5; } y += gap; };
  doc.setFontSize(11);
  put(`CITY COLLEGE OF TAGAYTAY\n${p.cls.courseCode} - ${p.cls.title}\nRemediation handout: ${p.topic}\nName: ____________________   Date: ________`, 3);
  if (p.notes.length) put('KEY IDEAS\n' + p.notes.map(n => '• ' + n).join('\n'), 4);
  put('PRACTICE DRILL');
  p.items.forEach((q, i) => put(`${i + 1}. ${q.stem}${q.choices ? '\n' + q.choices.map((c, j) => `     ${'ABCD'[j]}. ${c}`).join('\n') : '\n     Answer: ______________'}`, 2));
  doc.save(`Remediation_${p.topic.replace(/[^\w-]+/g, '_')}.pdf`);
}

/* ---------- Instructor dashboard ---------- */
let root, me, data, classId, scope = 'class', studentId = '', examId = '', pack = null;
const btn = (a, t, id = '') => `<button type="button" data-a="${a}" data-id="${esc(id)}" class="px-3 py-1.5 rounded text-sm bg-[#6B0F1A] text-white">${t}</button>`;
const select = (f, list, on) => `<select data-f="${f}" class="border rounded p-1.5 text-sm">${list.map(([v, t]) => `<option value="${esc(v)}" ${v === on ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`;
const classLabel = c => `${c.courseCode} ${c.program}-${c.year}-${c.section}`;

async function render() {
  data = await loadData();
  const mine = data.classes.filter(c => !c.archived && (me.role === 'admin' || c.instructorId === me.profileId));
  const cls = mine.find(c => c.id === classId) || mine[0];
  if (!cls) { root.innerHTML = '<p>Create a class first.</p>'; return; }
  classId = cls.id;
  const ids = scope === 'subject' ? mine.filter(c => c.courseCode === cls.courseCode).map(c => c.id) : [classId];
  const a = analyse(data, ids), one = analyse(data, [classId]);
  if (!one.rows.some(r => r.s.id === studentId)) studentId = '';
  const exam = a.exams.find(e => e.id === examId) || a.exams[0]; examId = exam?.id || '';
  const weak = a.topics.filter(t => t.accuracy < FLAG || t.failShare > FAIL_SHARE);
  const alerts = a.rows.map(r => ({ r, why: behind(r) })).filter(x => x.why.length);
  root.innerHTML = `<h1 class="text-2xl font-bold text-[#6B0F1A] mb-2">Analytics</h1>
  <div class="flex flex-wrap gap-2 mb-3">${select('class', mine.map(c => [c.id, classLabel(c)]), classId)}
    ${select('scope', [['class', 'This section'], ['subject', 'All sections of this subject']], scope)}
    ${select('student', [['', 'Whole class'], ...one.rows.map(r => [r.s.id, fullName(r.s)])], studentId)}</div>
  ${studentId ? '<div id="studentPanel"></div>' : `
  ${card('Where students are falling behind', alerts.map(x => `<p class="text-sm my-1"><b>${esc(fullName(x.r.s))}</b> (${esc(classLabel(x.r.cls))}): ${esc(x.why.join('; '))}</p>`).join('') || '<p class="text-sm">No alerts.</p>')}
  ${card('Score distribution (student averages)', a.rows.some(r => r.average !== null) ? canvas('dist') : '')}
  ${card('One assessment', exam ? select('exam', a.exams.map(e => [e.id, `${e.title} (${e.type})`]), examId) + canvas('hist') : '')}
  ${card('Class average over time', a.exams.length ? canvas('line') : '')}
  ${card('Topics, least mastered first', a.topics.length ? canvas('topics') + weak.map(t => `<p class="text-sm my-2"><b class="text-red-700">${esc(t.name)}</b>: ${fmt(t.accuracy)} accuracy, ${Math.round(t.failShare * 100)}% of students below passing.
    ${t.failShare > FAIL_SHARE ? btn('pack', 'Make remediation pack', t.name) : ''}</p>`).join('') : '')}
  ${pack ? card(`Remediation pack: ${esc(pack.topic)} (${pack.items.length} items)`, `${pack.items.length < 10 ? '<p class="text-sm text-red-700">Fewer than 10 items are available. Add lesson definitions or questions for this topic.</p>' : ''}
    <ol class="list-decimal pl-5 text-sm">${pack.items.map(q => `<li>${esc(q.stem)} <i>(${esc(q.answer)})</i></li>`).join('')}</ol>
    <div class="flex gap-2 mt-2">${btn('print', 'Printable handout')}${btn('publish', 'Publish drill to ' + esc(classLabel(pack.cls)))}</div>`) : ''}
  ${card('Class comparison', canvas('compare'))}`}`;
  if (studentId) return studentPanel(root.querySelector('#studentPanel'), classId, studentId);
  const bands = [['Below 74.5', 0, PASS], ['74.5–79', PASS, 80], ['80–89', 80, 90], ['90–100', 90, 101]];
  draw(root, 'dist', 'bar', bands.map(b => b[0]), [{ label: 'Students', data: bands.map(([, lo, hi]) => a.rows.filter(r => r.average !== null && r.average >= lo && r.average < hi).length), backgroundColor: MAROON }]);
  if (exam) {
    const bins = Array(10).fill(0);
    data.submissions.filter(s => s.assessmentId === exam.id).forEach(s => bins[Math.min(9, Math.floor(10 * s.total / exam.totalScore))]++);
    draw(root, 'hist', 'bar', bins.map((_, i) => `${i * 10}–${i === 9 ? 100 : i * 10 + 9}%`), [{ label: 'Students', data: bins, backgroundColor: GOLD }], { datasets: { bar: { categoryPercentage: 1, barPercentage: 1 } } });
  }
  const groups = new Map(); // the same core given to several sections is one point
  a.exams.filter(e => e.type !== 'remediation').forEach(e => { const g = groups.get(e.coreId || e.id) || { title: e.title, pcts: [] };
    data.submissions.filter(s => s.assessmentId === e.id).forEach(s => g.pcts.push(100 * s.total / e.totalScore)); groups.set(e.coreId || e.id, g); });
  draw(root, 'line', 'line', [...groups.values()].map(g => g.title), [{ label: 'Average %', data: [...groups.values()].map(g => r1(avg(g.pcts))), borderColor: MAROON }], scale100());
  draw(root, 'topics', 'bar', a.topics.map(t => t.name), [{ label: 'Accuracy %', data: a.topics.map(t => r1(t.accuracy)), backgroundColor: a.topics.map(t => t.accuracy < FLAG ? RED : t.accuracy < PASS ? GOLD : GREEN) }], { indexAxis: 'y', ...scale100('x') });
  const each = mine.map(c => { const rows = analyse(data, [c.id]).rows.filter(r => r.average !== null);
    return { c, mean: r1(avg(rows.map(r => r.average))), pass: rows.length ? r1(100 * rows.filter(r => r.average >= PASS).length / rows.length) : null }; });
  draw(root, 'compare', 'bar', each.map(x => classLabel(x.c)), [{ label: 'Average %', data: each.map(x => x.mean), backgroundColor: MAROON }, { label: 'Passing %', data: each.map(x => x.pass), backgroundColor: GOLD }], scale100());
}
const actions = {
  pack(topic) { // drill is built for the selected section
    pack = makeDrill(data, data.classes.find(c => c.id === classId), topic);
    if (!pack.items.length) { pack = null; throw new Error('No questions available for this topic.'); }
  },
  print: () => handout(pack),
  async publish() {
    await CCT.Assess.publish({ title: `Remediation: ${pack.topic}`, type: 'remediation', items: pack.items }, [pack.cls.id], { availableNow: true, downloadLocked: false });
    alert('Drill published. It does not count toward grades.'); pack = null;
  }
};
async function init({ el, user }) {
  root = el; me = user;
  if (me.role === 'student') return;
  root.onclick = async e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    try { await actions[b.dataset.a](b.dataset.id); if (b.dataset.a !== 'print') await render(); } catch (err) { alert(err.message); }
  };
  root.onchange = async e => {
    const f = e.target.dataset.f, v = e.target.value; if (!f) return;
    if (f === 'class') { classId = v; studentId = examId = ''; pack = null; }
    if (f === 'scope') scope = v;
    if (f === 'student') studentId = v;
    if (f === 'exam') examId = v;
    await render();
  };
  let wait;
  window.addEventListener('cct:changed', () => { clearTimeout(wait); wait = setTimeout(render, 400); });
  await render();
}
window.CCT = window.CCT || {};
window.CCT.Analytics = { init, studentPanel, analyse, makeDrill, handout };
})();
