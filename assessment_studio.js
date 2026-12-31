/* CCT Hub, Part 4: assessment_studio.js (load after Parts 2 and 3)
   Uses: jsPDF, mammoth. Exposes window.CCT.Assess */
(() => {
'use strict';
let root, me, draft, classes = [], saved = [], form = {};
const C = () => CCT.core, esc = v => CCT.core.esc(v);
const TYPES = ['quiz', 'activity', 'pretest', 'posttest', 'longexam', 'remediation'];
const KINDS = { mc: 'Multiple choice', tf: 'True or false', id: 'Identification', sa: 'Short answer', wp: 'Word problem' };
const BLOOM = ['Remember', 'Understand', 'Apply', 'Analyze', 'Evaluate', 'Create'];
const RUBRICS = {
  '2-2-1': 'Formula | 2\nSubstitution | 2\nFinal answer | 1',
  'Method-heavy': 'Correct method | 3\nComputation | 1\nFinal answer | 1'
};

/* ---------- Offline question bank: [topic, bloom, difficulty, stem, answer, distractors] ---------- */
const BANK = [
  ['symmetry',1,1,'A starfish looks the same after turning 72°. Which pattern does this show?','Rotational symmetry','Translation|Reflection only|Tessellation'],
  ['symmetry',2,3,'A florist folds a leaf along its midrib and both halves match. What is the midrib acting as?','A line of reflection','A center of dilation|A translation vector|A fractal seed'],
  ['symmetry',4,6,'A logo must look unchanged after a 60° turn. What is the smallest number of identical petals it can have around its center?','6','3|4|12'],
  ['fibonacci',2,2,'A plant shows 3, 5, 8, then 13 branches in successive stages. If the pattern holds, how many come next?','21','18|26|16'],
  ['fibonacci',3,5,'A sunflower has 34 spirals one way. Following the Fibonacci pattern, which count is most likely the other way?','55','44|68|40'],
  ['fibonacci',4,7,'Ratios of consecutive Fibonacci terms are used to size a garden spiral. What value do they approach?','About 1.618','About 1.414|About 3.142|About 2.718'],
  ['tessellation',2,3,'A contractor wants one regular tile shape that covers a floor with no gaps. Which works?','Regular hexagon','Regular pentagon|Regular octagon|Circle'],
  ['tessellation',5,8,'Why can regular pentagons alone not tile a flat floor?','Their 108° angles cannot add to exactly 360° at a vertex','They have an odd number of sides|Their sides are unequal|They have no line of symmetry'],
  ['fractals',1,2,'A fern frond is made of smaller copies that resemble the whole. What is this property?','Self-similarity','Periodicity|Congruence|Tessellation'],
  ['fractals',3,6,'Each stage of a drawing replaces every branch with 2 smaller ones, starting from 1. How many new branches appear at stage 5?','32','10|16|64'],
  ['fractals',6,10,'You must model a coastline whose length grows as the ruler shrinks. Which approach fits best?','A rule repeated at smaller and smaller scales','A single straight segment|One circle of equal area|A linear equation']
].map(([topic, b, difficulty, stem, answer, wrong]) =>
  ({ type: 'mc', topic, bloom: BLOOM[b - 1], difficulty, stem, choices: [answer, ...wrong.split('|')], answer }));

const rand = (a, b, step = 1) => a + step * Math.floor(Math.random() * ((b - a) / step + 1));
function wordProblem(difficulty) { // parametric simple/compound interest with ECF expressions
  const p = rand(5000, 50000, 1000), r = rand(2, 9) / 100, t = rand(2, 4), compound = difficulty > 5;
  const value = compound ? p * (1 + r) ** t : p * r * t;
  return { type: 'wp', topic: 'commercial mathematics', bloom: 'Apply', difficulty, ecf: true,
    stem: `A sari-sari store owner places ₱${p.toLocaleString()} at ${Math.round(r * 100)}% ${compound ? 'compounded annually' : 'simple interest'} for ${t} years. Find the ${compound ? 'maturity value' : 'interest earned'}.`,
    answer: value.toFixed(2),
    steps: compound
      ? [{ label: 'Growth factor (1+r)^t', points: 2, expr: `(1+${r})^${t}` }, { label: 'Maturity value', points: 3, expr: `${p}*s1` }]
      : [{ label: 'Interest per year', points: 2, expr: `${p}*${r}` }, { label: 'Total interest', points: 3, expr: `s1*${t}` }] };
}
const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = rand(0, i); [a[i], a[j]] = [a[j], a[i]]; } return a; };

/* Situational items built from the instructor's module definitions */
function fromModules(modules) {
  const balanced = t => t.split('(').length === t.split(')').length; // drop terms cut off inside brackets
  const defs = modules.flatMap(m => CCT.Lessons.extract(m.content).definitions.map(d => ({ ...d, m }))).filter(d => balanced(d.term));
  return defs.map((d, i) => {
    const clue = d.meaning.replace(new RegExp(d.term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig'), 'it').replace(/\.$/, '');
    const others = shuffle(defs.filter(o => o.term !== d.term).map(o => o.term)).slice(0, 3);
    const base = { topic: d.m.title, moduleId: d.m.id, explanation: `See ${d.m.title}: ${d.term}.`, answer: d.term };
    return others.length === 3 && i % 3
      ? { ...base, type: 'mc', bloom: 'Understand', difficulty: 4, choices: [d.term, ...others], stem: `A classmate describes something that ${clue}. Which concept is the classmate describing?` }
      : { ...base, type: 'id', bloom: 'Remember', difficulty: 2, stem: `Name the concept shown here: ${clue}.` };
  });
}
/* counts = {mc, tf, id, wp}; returns items from easiest to hardest, grouped by part */
function generate({ counts, points, min, max, topics, modules = [], bank = [], builtin = true }) {
  const pool = shuffle([...bank, ...fromModules(modules), ...(builtin ? BANK : [])]).filter(q => q.difficulty >= min && q.difficulty <= max &&
    (!topics.length || topics.some(t => q.topic.toLowerCase().includes(t))));
  const items = [], short = [], seen = new Set();
  for (const type of Object.keys(KINDS)) {
    let list = pool.filter(q => q.type === type);
    if (type === 'tf') list = pool.filter(q => q.type === 'tf' || q.type === 'mc').map((q, i) => q.type === 'tf' ? q : {
      ...q, type: 'tf', stem: `${q.stem} Proposed answer: ${q.choices[i % 2]}. True or false?`, answer: i % 2 ? 'False' : 'True', choices: undefined });
    list = list.filter(q => !seen.has(q.stem.split(' Proposed')[0])).slice(0, counts[type] || 0);
    while (builtin && type === 'wp' && list.length < counts.wp && (!topics.length || topics.some(t => 'commercial mathematics'.includes(t))))
      list.push(wordProblem(rand(min, max)));
    if (list.length < (counts[type] || 0)) short.push(`${KINDS[type]}: ${list.length} of ${counts[type]}`);
    list.sort((a, b) => a.difficulty - b.difficulty).forEach(q => {
      seen.add(q.stem.split(' Proposed')[0]);
      items.push({ ...q, id: C().uid(), choices: q.choices && shuffle([...q.choices]),
        points: type === 'wp' && q.steps ? q.steps.reduce((n, s) => n + s.points, 0) : points[type] });
    });
  }
  return { items, short };
}

/* ---------- Scoring (partial credit, error carried forward) ---------- */
function calc(expr, prior) {
  const e = String(expr).replace(/s(\d+)/g, (_, n) => `(${Number(prior[n - 1])})`).replace(/\^/g, '**');
  if (!/^[\d\s+\-*/().]+$/.test(e)) return NaN; // arithmetic only
  try { return Function(`"use strict";return (${e})`)(); } catch { return NaN; }
}
const same = (a, b) => Math.abs(a - b) <= Math.max(0.01, Math.abs(b) * 0.001);
/* "3 meters", "3m" and "3 m." are the same answer. Units are not converted. */
const UNITS = { m: 'meter meters metre metres', cm: 'centimeter centimeters', mm: 'millimeter millimeters', km: 'kilometer kilometers', g: 'gram grams', kg: 'kilogram kilograms kilo kilos',
  l: 'liter liters litre litres', ml: 'milliliter milliliters', s: 'sec secs second seconds', min: 'mins minute minutes', h: 'hr hrs hour hours', '%': 'percent', deg: '° degree degrees', peso: 'pesos php ₱', year: 'years yr yrs', unit: 'units' };
function quantity(v) {
  let s = String(v ?? '').trim().toLowerCase().replace(/,(?=\d{3})/g, '').replace(/\.+$/, ''), unit = '';
  const money = s.match(/^(₱|php|p)\s*(?=-?\.?\d)/);
  if (money) { unit = 'peso'; s = s.slice(money[0].length); }
  const hit = s.match(/^(-?\d*\.?\d+)(?:\s*\/\s*(\d*\.?\d+))?\s*(.*)$/);
  if (!hit) return null;
  let rest = hit[3].replace(/\./g, '').trim(), power = '';
  if (/^(square|sq) */.test(rest)) { power = '2'; rest = rest.replace(/^(square|sq) */, ''); }
  if (/^(cubic|cu) */.test(rest)) { power = '3'; rest = rest.replace(/^(cubic|cu) */, ''); }
  const exp = rest.match(/\s*(\^?[23]|²|³)$/);
  if (exp) { power = /2|²/.test(exp[1]) ? '2' : '3'; rest = rest.slice(0, exp.index); }
  const base = Object.keys(UNITS).find(k => k === rest || UNITS[k].split(' ').includes(rest)) || rest.replace(/\s+/g, '');
  return { n: hit[2] ? hit[1] / hit[2] : Number(hit[1]), unit: base + power || unit };
}
function matches_(response, key) {
  const text = v => String(v ?? '').toLowerCase().replace(/\.+\s*$/, '').replace(/[\s₱,]+/g, '');
  if (text(response) === text(key)) return true;
  const a = quantity(response), b = quantity(key);
  return !!a && !!b && Math.abs(a.n - b.n) < 1e-9 && (!b.unit || a.unit === b.unit); // a unit in the key is required
}
/* response: string, or array of step values for word problems */
function scoreItem(q, response) {
  if (q.type !== 'wp') { // "answer A|answer B" lists accepted answers
    const hit = String(q.answer).split('|').some(x => matches_(response, x));
    return { points: hit ? q.points : 0, review: !hit && q.type === 'sa' && String(response ?? '').trim() !== '' };
  }
  if (!q.steps?.length) { // your own word problem with only a final answer
    const hit = !!q.answer && String(q.answer).split('|').some(x => matches_([].concat(response)[0], x));
    return { points: hit ? q.points : 0, review: !hit };
  }
  const given = [].concat(response ?? []).map(v => quantity(v)?.n ?? NaN), truth = [];
  let points = 0, review = false;
  (q.steps || []).forEach((s, i) => {
    if (!s.expr) { review = true; return; } // text steps (formula, method) are checked by hand
    truth[i] = calc(s.expr, truth);
    const target = q.ecf ? calc(s.expr, given) : truth[i];
    if (same(given[i], truth[i]) || same(given[i], target)) points += Number(s.points);
  });
  if (!q.steps?.length) review = true;
  return { points: Math.min(points, q.points), review };
}

/* ---------- Publish: one frozen core per section ---------- */
const total = items => items.reduce((n, q) => n + Number(q.points), 0);
async function publish(a, classIds, extra = {}) {
  if (!a.items.length || !classIds.length) throw new Error('Add items and select at least one section.');
  const coreId = a.coreId || C().uid(), rows = await C().all('assessments');
  const ops = classIds.map(classId => {
    const old = rows.find(r => r.coreId === coreId && r.classId === classId);
    return ['assessments', { ...a, ...extra, coreId, classId, id: old?.id || C().uid(), status: 'open', totalScore: total(a.items) }];
  });
  ops.push(...a.items.map(q => ['questions', { ...q, tags: [q.topic, q.bloom, 'd' + q.difficulty] }]));
  await C().save(ops);
}
/* For the student quiz screen: enrolled, open now; answers stripped */
async function forStudent(studentId, now = new Date()) {
  const mine = (await C().all('classes')).filter(c => !c.archived && c.studentIds.includes(studentId) && !c.archivedStudentIds?.includes(studentId)).map(c => c.id);
  return (await C().all('assessments')).filter(a => mine.includes(a.classId) && a.status === 'open' && !a.deleted &&
    (a.availableNow || (a.opensAt && new Date(a.opensAt) <= now)) && (!a.closesAt || new Date(a.closesAt) > now))
    .map(a => ({ ...a, items: a.items.map(({ answer, explanation, steps, ...q }) => ({ ...q, steps: steps?.map(({ label, points }) => ({ label, points })) })) }));
}
function downloadPaper(a) { // question paper only, never the key
  if (me.role === 'student' && a.downloadLocked !== false) throw new Error('Download is locked by your instructor.');
  const d = new jspdf.jsPDF(); let y = 20, part = '';
  const put = t => { for (const line of d.splitTextToSize(t.replace(/₱/g, 'PHP '), 175)) { if (y > 280) { d.addPage(); y = 20; } d.text(line, 18, y); y += 6; } };
  d.setFontSize(11); put(`CITY COLLEGE OF TAGAYTAY\n${a.title}   (${total(a.items)} points)\nName: ______________________   Score: ________`);
  a.items.forEach((q, i) => {
    if (part !== q.type) { part = q.type; y += 3; put(KINDS[part].toUpperCase()); }
    put(`${i + 1}. ${q.stem}`); q.choices?.forEach((c, j) => put(`     ${'ABCD'[j]}. ${c}`));
  });
  d.save(a.title.replace(/[^\w-]+/g, '_') + '.pdf');
}

/* ---------- Read .docx and .pptx directly, so equations, numbering, tables and slides survive ---------- */
async function unzip(buffer) {
  const v = new DataView(buffer), bytes = new Uint8Array(buffer), files = new Map();
  let end = bytes.length - 22;
  while (end >= 0 && v.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('This file could not be opened. Save it again as .docx or .pptx.');
  for (let i = 0, at = v.getUint32(end + 16, true); i < v.getUint16(end + 10, true); i++) {
    const method = v.getUint16(at + 10, true), size = v.getUint32(at + 20, true), n = v.getUint16(at + 28, true), local = v.getUint32(at + 42, true);
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    files.set(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + n)), { method, data: bytes.subarray(start, start + size) });
    at += 46 + n + v.getUint16(at + 30, true) + v.getUint16(at + 32, true);
  }
  return async name => { const f = files.get(name); if (!f) return null;
    const stream = new Blob([f.data]).stream();
    const xml = await new Response(f.method ? stream.pipeThrough(new DecompressionStream('deflate-raw')) : stream).text();
    return new DOMParser().parseFromString(xml, 'application/xml'); };
}
const kids = (n, name) => [...(n?.childNodes || [])].filter(c => c.nodeType === 1 && (!name || c.nodeName === name));
const first = (n, tag) => n?.getElementsByTagName(tag)[0];
const SUP = { 0:'⁰',1:'¹',2:'²',3:'³',4:'⁴',5:'⁵',6:'⁶',7:'⁷',8:'⁸',9:'⁹','-':'⁻',n:'ⁿ' };
const group = s => s.length > 1 && !/^[\w.]+$/.test(s) ? `(${s})` : s;
/* Word equations become plain text, e.g. (a+b)/2, x², √7 */
function math(n) {
  const part = tag => kids(n, tag).map(math).join(''), chr = (pr, tag, def) => first(first(n, pr), tag)?.getAttribute('m:val') ?? def;
  switch (n.nodeName) {
    case 'm:t': case 'a:t': case 'w:t': return n.textContent.replace(/[\u{1D400}-\u{1D7FF}]/gu, c => c.normalize('NFKC')); // italic math letters to plain
    case 'm:f': return `${group(part('m:num'))}/${group(part('m:den'))}`;
    case 'm:sSup': { const s = part('m:sup'); return group(part('m:e')) + ([...s].every(c => SUP[c]) ? [...s].map(c => SUP[c]).join('') : '^' + group(s)); }
    case 'm:sSub': return part('m:e') + '_' + group(part('m:sub'));
    case 'm:sSubSup': return `${part('m:e')}_${group(part('m:sub'))}^${group(part('m:sup'))}`;
    case 'm:rad': { const deg = part('m:deg'); return (deg ? `[${deg}]` : '') + '√' + group(part('m:e')); }
    case 'm:d': return chr('m:dPr', 'm:begChr', '(') + kids(n, 'm:e').map(math).join(', ') + chr('m:dPr', 'm:endChr', ')');
    case 'm:nary': return `${chr('m:naryPr', 'm:chr', '∫')}[${part('m:sub')} to ${part('m:sup')}] ${part('m:e')}`;
    case 'm:limLow': return `${part('m:e')}(${part('m:lim')}) `;
    case 'm:func': return `${part('m:fName')} ${part('m:e')}`;
    case 'm:mr': return kids(n, 'm:e').map(math).join(', ') + '; ';
    default: return /Pr$/.test(n.nodeName) ? '' : kids(n).map(math).join('');
  }
}
function textOf(n) {
  if (n.nodeName === 'w:t' || n.nodeName === 'a:t') return n.textContent;
  if (n.nodeName === 'w:tab' && n.parentNode.nodeName === 'w:r') return '\t';
  if (n.nodeName === 'w:br' || n.nodeName === 'a:br') return '\n';
  if (n.nodeName === 'm:oMath') return math(n);
  if (/^(w:del|w:instrText|mc:Fallback|w:pPr|w:rPr)$/.test(n.nodeName)) return '';
  return kids(n).map(textOf).join('');
}
const ROW = '\u0001', CELL = '\u0002';
async function docxLines(zip) {
  const doc = await zip('word/document.xml'), num = await zip('word/numbering.xml'), formats = {}, count = {}, lines = [];
  if (num) {
    const abstract = Object.fromEntries([...num.getElementsByTagName('w:abstractNum')].map(a => [a.getAttribute('w:abstractNumId'),
      Object.fromEntries(kids(a, 'w:lvl').map(l => [l.getAttribute('w:ilvl'), first(l, 'w:numFmt')?.getAttribute('w:val')]))]));
    for (const n of num.getElementsByTagName('w:num')) formats[n.getAttribute('w:numId')] = abstract[first(n, 'w:abstractNumId').getAttribute('w:val')];
  }
  const paragraph = p => { // Word's automatic numbers are not stored as text, so rebuild them
    const text = textOf(p), id = first(p, 'w:numId')?.getAttribute('w:val'), level = first(p, 'w:ilvl')?.getAttribute('w:val') || '0';
    const format = formats[id]?.[level];
    if (!format || format === 'none') return text;
    if (format === 'bullet') return '• ' + text;
    const key = id + ':' + level, n = count[key] = (count[key] || 0) + 1;
    if (/Letter/.test(format)) return 'ABCDEFGHIJ'[(n - 1) % 10] + '. ' + text;
    Object.keys(count).forEach(k => { if (/Letter/.test(formats[k.split(':')[0]]?.[k.split(':')[1]])) delete count[k]; }); // choices restart at A
    return n + '. ' + text;
  };
  const block = n => {
    if (n.nodeName === 'w:p') lines.push(...paragraph(n).split('\n'));
    else if (n.nodeName === 'w:tbl') for (const row of kids(n, 'w:tr')) {
      const cells = kids(row, 'w:tc').map(c => [...c.getElementsByTagName('w:p')].map(paragraph));
      if (cells.length > 2 || (cells.length > 1 && cells.every(c => c.filter(t => t.trim()).length <= 1))) lines.push(ROW + cells.map(c => c.join(' ').replace(/\s+/g, ' ').trim()).join(CELL));
      else cells.forEach(c => lines.push(...c.join('\n').split('\n')));
    } else kids(n).forEach(block);
  };
  block(first(doc, 'w:body'));
  return lines;
}
async function pptxLines(zip) {
  const lines = [], slide = n => {
    if (n.nodeName === 'a:p') lines.push(...textOf(n).split('\n'));
    else if (n.nodeName === 'a:tbl') for (const row of kids(n, 'a:tr')) lines.push(ROW + kids(row, 'a:tc').map(c => textOf(c).trim()).join(CELL));
    else if (n.nodeName !== 'mc:Fallback') kids(n).forEach(slide);
  };
  for (let i = 1, doc; (doc = await zip(`ppt/slides/slide${i}.xml`)); i++) {
    const from = lines.length; slide(doc.documentElement);
    const own = lines.splice(from).filter(l => l.trim()), q = own.findIndex(l => /^\d+[.)](?!\d)/.test(l));
    // letters supplied by the slide design are not stored: a numbered question plus four plain lines means A to D
    if (q >= 0 && own.length - q === 5 && !own.some(l => /^[A-F][.)]/.test(l))) own.splice(q + 1, 4, ...own.slice(q + 1).map((l, j) => `${'ABCD'[j]}. ${l}`));
    lines.push(...own);
  }
  return lines;
}
async function examText(file) {
  const ext = file.name.split('.').pop().toLowerCase();
  if (ext === 'txt') return file.text();
  if (ext !== 'docx' && ext !== 'pptx') throw new Error('Use a .docx, .pptx or .txt file. Save older .doc or .ppt files in the new format first.');
  const zip = await unzip(await file.arrayBuffer());
  return (await (ext === 'docx' ? docxLines : pptxLines)(zip)).join('\n');
}
function parseExam(text) {
  const items = [], keys = [], lines = [];
  let columns = null, pastKey = false;
  for (const raw of text.split('\n')) { // answer-key tables first: any table headed "Item/No." and "Answer"
    if (!raw.startsWith(ROW)) { if (raw.trim()) { pastKey ||= /^(answer\s*key|key to correction)/i.test(raw.trim()); lines.push(raw.trim()); columns = null; } continue; }
    const cells = raw.slice(1).split(CELL).map(c => c.trim());
    const numbers = cells.map((c, i) => /^(item|no\.?|number|#)$/i.test(c) ? i : -1).filter(i => i >= 0);
    const answers = cells.map((c, i) => /^(ans\.?|answers?|key)$/i.test(c) ? i : -1).filter(i => i >= 0);
    if (numbers.length && answers.length) columns = answers.map(a => [numbers.filter(n => n < a).pop() ?? numbers[0], a]);
    else if (columns) columns.forEach(([n, a]) => { if (/^\d+\.?$/.test(cells[n]) && cells[a]) keys.push({ part: '', no: parseInt(cells[n], 10), value: cells[a] }); });
    else if (!pastKey) lines.push(...cells.filter(Boolean)); // working tables in a key are not answers
  }
  let type = 'mc', part = '', q = null, skip = false, inKey = false, auto = 0, waiting = 0, itemNo = 0, choice = null, context = [], hasContext = false;
  const make = (no, stem) => { q = { id: crypto.randomUUID(), type, part, no, stem: [...context, stem].filter(Boolean).join('\n'), blank: !stem,
    choices: type === 'mc' ? [] : undefined, answer: '', points: 1, topic: '', bloom: 'Understand', difficulty: 5 }; context = []; hasContext = false; items.push(q); };
  const heading = line => {
    if (/^[A-F][.)]\s|^\d+[.)]|^_{2,}/.test(line)) return false;
    const roman = line.match(/^(?:test|part)\s+([IVX]+|\d+)\b/i);
    const kind = /true or false/i.test(line) ? 'tf' : /identification/i.test(line) ? 'id' : /multiple[- ]choice/i.test(line) ? 'mc' : /(word problem|problem solving|solve the following|show your (complete )?solution)/i.test(line) ? 'wp' : null;
    if (!roman && !(kind && line.length < 140)) return false;
    waiting = 0; type = kind || 'wp'; part = roman ? roman[1].toUpperCase() : type; q = null; auto = 0; return true;
  };
  for (let line of lines) {
    if (/^(answer\s*key|key to correction)/i.test(line) || /^answers?\s*:?$/i.test(line)) { inKey = true; skip = false; part = ''; auto = 0; q = null; continue; }
    if (/general (directions|instructions)|instructions to students/i.test(line)) skip = true; // numbered rules are not items
    if (/^(directions\s*:|test\s+[IVX\d]|part\s+[IVX\d]|questions\s*:?$)|^_{2,}\s*\d/i.test(line)) skip = false;
    if (/^questions\s*:?$/i.test(line)) continue;
    line = line.replace(/^_{2,}\s*(?=\d+[.)])/, ''); // "____ 1." answer blanks
    if (!inKey && /(study )?situation\b.*(refer|:)|surveyed|(\d+\s*,\s*){6,}/i.test(line) && !/^(\d+[.)](?!\d)|[A-F][.)]\s)/.test(line)) { hasContext = true; q = null; }
    if (hasContext && !/^(\d+[.)](?!\d)|item \d+|directions|questions)/i.test(line) && !/^(general )?instructions|^compute for/i.test(line)) { context.push(line); continue; }
    if (skip || heading(line)) continue;
    if (inKey) {
      const pairs = /(\d+)\s*[.):\-]?\s*(true|false|[A-F])\b\.?/gi;
      if (waiting && /^\d+[.)](\s|$)/.test(line)) waiting = 0;
      if (waiting) { keys.push({ part, no: waiting, value: line }); waiting = 0; }
      else if (/^\d+[.)]$/.test(line)) waiting = parseInt(line, 10);
      else if (line.match(pairs) && !line.replace(pairs, '').replace(/[\s,;|]/g, '')) for (const m of line.matchAll(pairs)) keys.push({ part, no: +m[1], value: m[2] });
      else { const one = line.match(/^(\d+)\s*[.):\-]\s*(.+)$/); // bulleted working is not an answer
        if (one) keys.push({ part, no: +one[1], value: one[2] }); }
      continue;
    }
    const slide = line.match(/^item\s+(\d+)\s+of\s+\d+$/i), start = line.match(/^(?:(\d+)[.)](?!\d)|•)\s*(.*)/);
    const given = line.match(/^(?:correct\s+)?(?:answer|ans)\s*[:\-]\s*(.+)$/i);
    if (slide) { itemNo = +slide[1]; q = null; }
    else if (given && q) q.given = given[1];
    else if (start) { make(start[1] ? +start[1] : ++auto, start[2]); itemNo = 0; choice = null; }
    else if (itemNo) { make(itemNo, line); itemNo = 0; choice = null; }
    else if (q?.choices && /^[A-F][.)]?$/.test(line)) choice = 'ABCDEF'.indexOf(line[0]); // letter alone, text on the next line
    else if (q?.choices && choice !== null) { q.choices[choice] = line; choice = null; }
    else if (q?.choices && /^[A-F][.)]\s*\S/.test(line)) // "A. x <tab> C. y" may share a line
      line.split(/\t+(?=\s*[A-F][.)])|\s{2,}(?=[A-F][.)]\s)/).forEach(c => { const m = c.match(/^([A-F])[.)]\s*(.+)/); if (m) q.choices['ABCDEF'.indexOf(m[1])] = m[2]; });
    else if (/^(quiz\b|name\s*:|note\b|prepared|checked|approved|noted|math1a\b|stat\s*1\b|city college|republic of)/i.test(line)) q = null;
    else if (q && !q.choices?.some(Boolean) && !/^\d+$/.test(line)) { q.stem = q.blank ? line : q.stem + '\n' + line; q.blank = false; }
  }
  const PROBLEM = /(how many|how much|compute|calculate|solve|find|evaluate|what (was|is) the)/i;
  const done = items.map(i => { if (i.choices?.filter(Boolean).length) return i;
    const t = i.type === 'mc' ? (PROBLEM.test(i.stem) ? 'wp' : 'id') : i.type; return { ...i, type: t, choices: undefined }; });
  const setAnswer = (item, value) => {
    const v = value.replace(/\*+/g, '').trim(), letter = v.match(/^([A-F])(?:[.)]|$)/i);
    if (item.choices) item.answer = (letter && item.choices['ABCDEF'.indexOf(letter[1].toUpperCase())]) || item.choices.find(c => c?.toLowerCase() === v.toLowerCase()) || '';
    else item.answer = item.type === 'tf' ? (/^t(rue)?\.?$/i.test(v) ? 'True' : /^f(alse)?\.?$/i.test(v) ? 'False' : '') : v;
  };
  done.forEach(i => { if (i.given) setAnswer(i, i.given); });
  for (const k of keys) {
    let found = done.filter(i => i.no === k.no && (!k.part || i.part === k.part));
    if (!found.length && !k.part && done[k.no - 1]) found = [done[k.no - 1]];
    if (found.length === 1) setAnswer(found[0], k.value); // unclear matches are left blank for you
  }
  const seen = new Set(); // two identical copies printed on one page count once
  return done.filter(i => { const id = i.stem + '|' + (i.choices || []).join('|'); if ((i.blank && !i.answer && !keys.length) || seen.has(id)) return false; seen.add(id); return true; })
    .map(({ part, no, given, blank, ...i }) => ({ ...i, stem: i.stem || '[No text found. Retype this question.]' }));
}
const suggest = topic => [`Pre-test: 5 recall items on ${topic}`, `Activity: students photograph or sketch a real example of ${topic} and explain the rule`,
  `Quiz: 10 situational items on ${topic}, difficulty 3–7`, `Performance task: design a product or layout that applies ${topic}`];

/* ---------- UI ---------- */
const btn = (a, t, id = '') => `<button data-a="${a}" data-id="${esc(id)}" class="px-3 py-1.5 rounded text-sm bg-[#6B0F1A] text-white">${t}</button>`;
const box = 'border rounded p-1.5 text-sm';
const num = (id, label, v, min = 0, max = 200, type = 'number') => `<label class="text-sm">${label} <input id="${id}" type="${type}" min="${min}" max="${max}" value="${v}" class="${box} w-20"></label>`;
const opt = (list, on) => list.map(([v, t]) => `<option value="${v}" ${v === on ? 'selected' : ''}>${t}</option>`).join('');
const $ = id => root.querySelector('#' + id);

function itemEditor(q, i) {
  const steps = (q.steps || []).map(s => [s.label, s.points, s.expr].filter(v => v !== undefined).join(' | ')).join('\n');
  return `<fieldset class="item border rounded p-3 my-2 bg-white" data-i="${i}"><legend class="text-sm font-bold">${i + 1}. ${KINDS[q.type]}</legend>
  <textarea data-k="stem" class="${box} w-full">${esc(q.stem)}</textarea>
  ${q.choices ? `<textarea data-k="choices" rows="4" class="${box} w-full" aria-label="Choices">${esc(q.choices.join('\n'))}</textarea>` : ''}
  <input data-k="answer" value="${esc(q.answer)}" placeholder="Correct answer" class="${box} w-full">
  ${q.type === 'wp' ? `<textarea data-k="steps" rows="3" class="${box} w-full" placeholder="Step | points | expression (s1 = step 1 value)">${esc(steps)}</textarea>
    <select data-f="rubric" class="${box}"><option value="">Apply rubric preset…</option>${opt(Object.keys(RUBRICS).map(k => [k, k]))}</select>
    <label class="text-sm"><input data-k="ecf" type="checkbox" ${q.ecf ? 'checked' : ''}> Carry errors forward</label>` : ''}
  <input data-k="explanation" value="${esc(q.explanation)}" placeholder="Explanation or module reference" class="${box} w-full">
  <label class="text-sm">Points <input data-k="points" type="number" min="0" value="${q.points}" class="${box} w-16"></label>
  <label class="text-sm">Difficulty <input data-k="difficulty" type="number" min="1" max="10" value="${q.difficulty}" class="${box} w-16"></label>
  <select data-k="bloom" class="${box}">${opt(BLOOM.map(b => [b, b]), q.bloom)}</select>
  <input data-k="topic" value="${esc(q.topic)}" placeholder="Topic" class="${box}">
  <label class="text-sm"><input type="checkbox" class="pick"> Select</label> ${btn('remove', 'Remove', i)}</fieldset>`;
}
/* Copy what is on screen back into the draft */
function collect() {
  root.querySelectorAll('#topics,#min,#max,#target,[id^=n_],[id^=p_]').forEach(f => form[f.id] = f.value);
  draft.coverage = $('topics').value;
  draft.title = $('title').value.trim(); draft.type = $('type').value;
  root.querySelectorAll('.item').forEach(el => {
    const q = draft.items[el.dataset.i];
    el.querySelectorAll('[data-k]').forEach(f => {
      const k = f.dataset.k;
      if (k === 'choices') q.choices = f.value.split('\n').filter(Boolean);
      else if (k === 'steps') q.steps = f.value.split('\n').filter(Boolean).map(l => { const [label, points, expr] = l.split('|').map(s => s.trim()); return { label, points: Number(points) || 0, expr: expr || undefined }; });
      else q[k] = f.type === 'checkbox' ? f.checked : f.type === 'number' ? Number(f.value) : f.value;
    });
  });
}
async function render() {
  classes = (await C().all('classes')).filter(c => !c.archived && (me.role === 'admin' || c.instructorId === me.profileId));
  saved = (await C().all('assessments')).filter(a => !a.deleted && classes.some(c => c.id === a.classId));
  root.innerHTML = `<h1 class="text-2xl font-bold text-[#6B0F1A]">Assessment studio</h1>
  <div class="bg-white border rounded p-4 my-3 flex flex-wrap gap-3 items-center">
    <input id="title" value="${esc(draft.title)}" placeholder="Assessment title" class="${box} w-full">
    <select id="type" class="${box}">${opt(TYPES.map(t => [t, t === 'remediation' ? 'practice (not graded)' : t]), draft.type)}</select>
    <input id="topics" value="${esc(draft.coverage)}" placeholder="Coverage, e.g. symmetry, fibonacci" class="${box} flex-1">
    ${Object.entries(KINDS).map(([k, t]) => num('n_' + k, t + ' items', k === 'mc' ? 10 : 0) + num('p_' + k, 'pts each', k === 'wp' ? 5 : 1, 1)).join('')}
    ${num('min', 'Difficulty from', 1, 1, 10, 'range')}${num('max', 'to', 10, 1, 10, 'range')}
    ${num('target', 'Target total score (optional)', '')}
    ${btn('generate', 'Generate items')}${btn('suggest', 'Suggest assessments')}
    <label class="text-sm">Import exam <input id="file" type="file" accept=".docx,.pptx,.txt"></label>
    <input id="key" placeholder="Answer key: 1 D 2 B 3 A" class="${box} flex-1">${btn('key', 'Apply key')}
  </div>
  <p class="text-sm font-bold">${draft.items.length} items, ${total(draft.items)} points</p>
  ${draft.items.map(itemEditor).join('')}
  <div class="bg-white border rounded p-4 my-3 flex flex-wrap gap-3 items-center">
    <input id="tag" placeholder="Topic for selected" class="${box}"><select id="tagBloom" class="${box}">${opt(BLOOM.map(b => [b, b]))}</select>${num('tagDiff', 'Difficulty', 5, 1, 10)}${btn('tag', 'Tag selected')}
    <fieldset class="w-full text-sm"><legend>Assign to sections</legend>${classes.map(c => `<label class="mr-3"><input type="checkbox" class="sec" value="${esc(c.id)}"> ${esc(`${c.courseCode} ${c.program}-${c.year}-${c.section}`)}</label>`).join('')}</fieldset>
    <label class="text-sm">Opens <input id="opens" type="datetime-local" class="${box}"></label>
    <label class="text-sm">Term <select id="term" class="${box}"><option value="midterm">Midterm</option><option value="final">Final term</option></select></label>
    <label class="text-sm">Time limit (min) <input id="limit" type="number" min="0" class="${box} w-20"></label>
    <label class="text-sm">Closes <input id="closes" type="datetime-local" class="${box}"></label>
    <label class="text-sm"><input id="now" type="checkbox"> Available to answer now</label>
    <label class="text-sm"><input id="unlock" type="checkbox"> Unlocked for download</label>
    ${btn('publish', 'Publish to sections')}${btn('posttest', 'Make matching post-test')}${btn('new', 'Start over')}
  </div>
  ${saved.map(a => `<p class="text-sm my-1">${esc(a.title)} (${a.type}, ${a.totalScore} pts) ${btn('load', 'Edit', a.id)} ${btn('pdf', 'PDF', a.id)}</p>`).join('')}`;
  Object.entries(form).forEach(([id, v]) => $(id).value = v);
}
const fresh = () => ({ title: '', type: 'quiz', coverage: '', items: [] });
const actions = {
  async generate() {
    if (draft.items.length && !confirm('Replace the current items?')) return false;
    const counts = {}, points = {};
    Object.keys(KINDS).forEach(k => { counts[k] = +$('n_' + k).value; points[k] = +$('p_' + k).value; });
    draft.coverage = $('topics').value;
    const topics = draft.coverage.toLowerCase().split(',').map(s => s.trim()).filter(Boolean);
    const modules = (await C().all('modules')).filter(m => !m.deleted && classes.some(c => c.id === m.classId) &&
      (!topics.length || topics.some(t => (m.title + ' ' + m.content).toLowerCase().includes(t))));
    const range = [+$('min').value, +$('max').value].sort((a, b) => a - b), target = +$('target').value;
    const mine = new Set((await C().all('assessments')).filter(a => classes.some(c => c.id === a.classId)).flatMap(a => a.items.map(q => q.id)));
    const bank = (await C().all('questions')).filter(q => mine.has(q.id) && !q.deleted); // your saved questions
    const r = generate({ counts, points, min: range[0], max: range[1], topics, modules, bank });
    draft.items = r.items; draft.coreId = null;
    const notes = [...r.short.map(s => 'Not enough in the bank. ' + s)];
    if (target && target !== total(r.items)) notes.push(`Total is ${total(r.items)}, target is ${target}. Adjust item points.`);
    if (notes.length) alert(notes.join('\n'));
  },
  suggest() { alert(suggest($('topics').value || 'the current topic').join('\n')); return false; },
  key() {
    const pairs = [...$('key').value.matchAll(/(\d+)\W*([A-DTF])\b/gi)];
    pairs.forEach(([, n, l]) => { const q = draft.items[n - 1]; if (!q) return;
      q.answer = q.choices ? q.choices['ABCD'.indexOf(l.toUpperCase())] : /t/i.test(l) ? 'True' : 'False'; });
  },
  remove: i => { draft.items.splice(i, 1); },
  tag() { root.querySelectorAll('.pick:checked').forEach(p => Object.assign(draft.items[p.closest('.item').dataset.i],
    { topic: $('tag').value, bloom: $('tagBloom').value, difficulty: +$('tagDiff').value })); },
  async publish() {
    const missing = draft.items.filter(q => !q.answer && q.type !== 'wp').length;
    if (!draft.title || missing) throw new Error(missing ? `${missing} items have no correct answer.` : 'Add a title.');
    await publish(draft, [...root.querySelectorAll('.sec:checked')].map(s => s.value), { opensAt: $('opens').value, closesAt: $('closes').value, timeLimit: +$('limit').value || 0, term: $('term').value,
      availableNow: $('now').checked, downloadLocked: !$('unlock').checked });
    alert('Published. Each selected section has the same items.'); draft = fresh();
  },
  posttest() { draft = { ...draft, type: 'posttest', title: draft.title.replace(/pre-?test/i, 'Post-test'), coreId: null,
    items: shuffle(draft.items.map(q => ({ ...q, id: C().uid(), choices: q.choices && shuffle([...q.choices]) }))).sort((a, b) => a.type.localeCompare(b.type)) }; },
  new: () => { draft = fresh(); },
  load: id => { draft = structuredClone(saved.find(a => a.id === id)); },
  pdf: id => { downloadPaper(saved.find(a => a.id === id)); return false; }
};
async function init({ el, user }) {
  root = el; me = user; draft = fresh();
  if (me.role === 'student') return;
  root.onclick = async e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    try { collect(); if (await actions[b.dataset.a](b.dataset.id) !== false) await render(); }
    catch (err) { alert(err.message); }
  };
  root.onchange = async e => {
    const t = e.target;
    try {
      if (t.id === 'file' && t.files[0]) { collect(); const found = parseExam(await examText(t.files[0])), name = t.files[0].name;
        if (!found.length) { t.value = ''; return alert('No questions found in ' + name + '. Number each question like "1." and put choices on lines starting A. B. C. D.'); }
        draft.items = found; draft.coreId = null; await render();
        const blank = found.map((q, i) => q.answer ? null : i + 1).filter(Boolean);
        alert(`${name}: ${found.length} questions imported, ${found.length - blank.length} with answers.${blank.length ? ' Check items: ' + blank.join(', ') : ''}`); }
      if (t.dataset.f === 'rubric' && t.value) { const box = t.closest('.item'); box.querySelector('[data-k=steps]').value = RUBRICS[t.value];
        box.querySelector('[data-k=points]').value = 5; }
    } catch (err) { alert(err.message); }
  };
  await render();
}
window.CCT.Assess = { init, examText, generate, scoreItem, parseExam, publish, forStudent, downloadPaper, suggest };
})();
