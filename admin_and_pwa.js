/* CCT Hub, Part 10: admin_and_pwa.js (load last). Staff sign-in, admin portal, user guide, PWA. */
(() => {
'use strict';
const C = () => CCT.core, esc = v => CCT.core.esc(v);
const btn = (a, t, id = '') => `<button type="button" data-a="${a}" data-id="${esc(id)}" class="px-3 py-1.5 rounded text-sm bg-[#6B0F1A] text-white">${t}</button>`;
const box = 'border rounded p-2 text-sm w-full';
const input = (id, label, type = 'text', v = '') => `<label class="block text-sm my-1">${label}<input id="${id}" type="${type}" value="${esc(v)}" class="${box}"></label>`;
const grants = new Map(); // instructorId -> expiry; memory only, so it ends on reload
const granted = id => (grants.get(id) || 0) > Date.now();
let root, me, open = null, tries = 0;

/* ---------- Role guard, run before every write ---------- */
async function guard(ops, user) {
  if (!user) return;
  if (user.role === 'student') {
    if (ops.some(([store]) => !['submissions', 'users'].includes(store))) throw new Error('Students cannot change that record.');
    return;
  }
  const classes = await C().all('classes');
  for (const [store, rec] of ops) {
    if (['users', 'instructors', 'settings'].includes(store)) { // account management
      if (user.role !== 'admin' && (store === 'instructors' || (store === 'users' && rec.role !== 'student' && rec.id !== user.id))) throw new Error('Only the administrator manages accounts.');
      continue;
    }
    const owner = store === 'classes' ? rec.instructorId : classes.find(c => c.id === rec.classId)?.instructorId;
    if (!owner || owner === user.profileId) continue;
    if (user.role !== 'admin' || !granted(owner)) throw new Error('This record belongs to another instructor. Approval is required.');
  }
}

/* ---------- Accounts ---------- */
async function createAccount(role, name, username, secret, profileId = C().uid(), mustChangePin = false) {
  if (!name || !username || secret.length < 6) throw new Error('Enter a name, a username and a password of at least 6 characters.');
  if ((await C().all('users')).some(u => u.username === username)) throw new Error('That username is taken.');
  const salt = C().uid(), id = C().uid();
  const ops = [['users', { id, role, username, salt, pinHash: await C().hash(secret, salt), profileId, active: true, mustChangePin }]];
  ops.push(['instructors', { id: profileId, userId: id, name, active: true, teaches: role === 'instructor' }]);
  await C().save(ops);
}
async function setPassword(userId, secret, field) {
  const u = (await C().all('users')).find(x => x.id === userId), salt = C().uid();
  if (field === 'approval') { u.approvalSalt = salt; u.approvalHash = await C().hash(secret, salt); }
  else { u.salt = salt; u.pinHash = await C().hash(secret, salt); u.mustChangePin = false; }
  await C().save([['users', u]]);
}
/* 1234 works only until the instructor sets a private approval PIN */
async function checkApprovalPin(instructorId, pin) {
  const u = (await C().all('users')).find(x => x.profileId === instructorId);
  return u?.approvalHash ? u.approvalHash === await C().hash(pin, u.approvalSalt) : pin === '1234';
}
async function server(body) {
  const { url, adminKey } = JSON.parse(localStorage.getItem('cct_admin') || '{}');
  if (!url || !adminKey) throw new Error('Enter the Web App URL and admin key first.');
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ ...body, adminKey }) });
  const out = await res.json();
  if (!out.ok) throw new Error(out.error);
  return out;
}

/* ---------- Sign-in ---------- */
async function loginView(message = '') {
  const first = !(await C().all('users')).some(u => u.role === 'admin');
  root.innerHTML = `<section class="max-w-sm mx-auto bg-white border-t-4 border-[#6B0F1A] rounded p-4 mt-8">
    <h1 class="text-xl font-bold text-[#6B0F1A]">${first ? 'Create the administrator account' : 'Staff sign in'}</h1>
    ${first ? input('name', 'Full name') : ''}${input('user', 'Username')}${input('pass', 'Password or PIN', 'password')}
    <div class="flex gap-2 mt-2">${first ? btn('setup', 'Create account') : btn('login', 'Sign in as instructor', 'instructor') + btn('login', 'Admin', 'admin')}</div>
    <p class="text-sm text-red-700" role="alert">${esc(message)}</p><a href="student.html" class="text-sm underline">Student portal</a></section>`;
}
async function startTeaching(u) {
  const user = { role: 'instructor', profileId: u.profileId, id: u.id };
  root.innerHTML = '';
  const mount = id => document.getElementById(id);
  await CCT.Roster.init({ el: mount('app'), user, hooks: { verifyApproval: checkApprovalPin } });
  for (const [mod, id] of [['Lessons','lessons'], ['Assess','assess'], ['Exam','tos'], ['Grade','grade'], ['Analytics','analytics-board'], ['Sync','sync']])
    await CCT[mod].init({ el: mount(id), user });
  addMenu(user);
  const panel = mount('account');
  panel.innerHTML = `<section class="bg-white border rounded p-4"><h2 class="font-bold text-[#6B0F1A]">My approval PIN</h2>
    <p class="text-sm">${u.approvalHash ? 'A private PIN is set.' : '<b class="text-red-700">The test PIN 1234 is still active. Change it before real use.</b>'}</p>
    ${input('apin', 'New approval PIN (6 digits)', 'password')}${btn('apin', 'Save PIN')} ${btn('logout', 'Sign out')}</section>`;
  panel.onclick = async e => {
    const a = e.target.dataset.a;
    if (a === 'logout') location.reload();
    if (a === 'apin') { const v = panel.querySelector('#apin').value;
      if (!/^\d{6}$/.test(v)) return alert('Use exactly 6 digits.');
      await setPassword(u.id, v, 'approval'); alert('Approval PIN saved.'); }
  };
}

/* One section at a time, chosen from a menu that stays at the top */
function addMenu(user) {
  const tabs = [['app','Classes'], ['lessons','Lessons'], ['assess','Assessments'], ['tos','TOS and exams'], ['grade','Grades and attendance'],
    ['analytics-board','Analytics'], ['sync','Sync and backup'], ['account','Account']];
  const nav = document.createElement('nav');
  nav.className = 'sticky top-0 z-10 bg-white border-b-4 border-[#6B0F1A] p-2 flex flex-wrap gap-2 justify-center';
  nav.innerHTML = tabs.map(([id, label]) => `<button type="button" data-tab="${id}" class="px-3 py-1.5 rounded text-sm">${label}</button>`).join('');
  document.body.prepend(nav);
  const stale = new Set();
  window.addEventListener('cct:changed', () => ['lessons', 'grade'].forEach(id => stale.add(id)));
  const show = async id => {
    for (const [other] of tabs) document.getElementById(other).hidden = other !== id;
    nav.querySelectorAll('button').forEach(b => b.className = `px-3 py-1.5 rounded text-sm ${b.dataset.tab === id ? 'bg-[#6B0F1A] text-white' : 'border'}`);
    window.scrollTo(0, 0);
    if (stale.delete(id)) await CCT[id === 'lessons' ? 'Lessons' : 'Grade'].init({ el: document.getElementById(id), user }); // pick up new classes
  };
  nav.onclick = e => { const id = e.target.dataset.tab; if (id) show(id).catch(err => alert(err.message)); };
  show('app');
}

/* ---------- Admin portal ---------- */
async function adminView() {
  const [people, users, classes, assessments, subs] = await Promise.all(['instructors','users','classes','assessments','submissions'].map(C().all));
  const cfg = JSON.parse(localStorage.getItem('cct_admin') || '{}'), self = people.find(p => p.id === me.profileId);
  let detail = '';
  const p = people.find(x => x.id === open);
  if (p) {
    const account = users.find(u => u.id === p.userId), can = granted(p.id);
    detail = `<section class="bg-white border rounded p-4 my-3"><h2 class="font-bold text-lg">${esc(p.name)} <span class="text-sm font-normal">${can ? 'Editing approved' : 'Read-only'}</span></h2>
      <div class="flex flex-wrap gap-2 my-2">${p.id === me.profileId ? '' : btn('access', account?.active ? 'Deactivate account' : 'Activate account', p.id)}${btn('close', 'Close folder')}</div>
      ${classes.filter(c => c.instructorId === p.id).map(c => { const exams = assessments.filter(a => a.classId === c.id);
        const got = subs.filter(s => exams.some(a => a.id === s.assessmentId)), pct = got.map(s => 100 * s.total / exams.find(a => a.id === s.assessmentId).totalScore);
        return `<div class="border rounded p-2 my-1 text-sm"><b>${esc(`${c.courseCode} ${c.program}-${c.year}-${c.section}`)}</b>: ${c.studentIds.length} students, ${exams.length} assessments, average ${pct.length ? Math.round(pct.reduce((a, b) => a + b, 0) / pct.length) + '%' : '-'}${c.archived ? ' (archived)' : ''}
          ${can ? `<div class="flex gap-2 mt-1"><input data-sched="${c.id}" value="${esc(c.schedule)}" class="${box}" aria-label="Schedule">${btn('saveClass', 'Save schedule', c.id)}</div>` : ''}</div>`; }).join('') || '<p class="text-sm">No classes on this device.</p>'}
      ${can ? input('rename', 'Instructor name', 'text', p.name) + btn('rename', 'Save name', p.id) : `<div class="border-t mt-3 pt-2">${btn('request', 'Request Edit Access (email a code)', p.id)}${input('code', '6-digit code, or the instructor types their approval PIN', 'password')}${btn('approve', 'Approve', p.id)}</div>`}</section>`;
  }
  root.innerHTML = `<div class="flex justify-between"><h1 class="text-2xl font-bold text-[#6B0F1A]">Admin portal</h1>${btn('logout', 'Sign out')}</div>
  <div class="grid gap-3 grid-cols-2 md:grid-cols-4 my-3">${people.map(x => `<button type="button" data-a="folder" data-id="${x.id}" class="text-left bg-[#F4C430]/30 border-t-8 border-[#F4C430] rounded p-3">
    <b>${esc(x.name)}</b><span class="block text-sm">${classes.filter(c => c.instructorId === x.id && !c.archived).length} classes, ${users.find(u => u.id === x.userId)?.active ? 'active' : 'inactive'}</span></button>`).join('')}</div>
  ${detail}
  <section class="bg-white border rounded p-4 mb-3"><h2 class="font-bold">Add instructor</h2>${input('iname', 'Full name')}${input('iuser', 'Username')}${input('ipin', 'Temporary password', 'password')}${btn('add', 'Create account')}
    ${self && !self.teaches ? btn('selfAssign', 'Assign myself as instructor') : ''}</section>
  <section class="bg-white border rounded p-4"><h2 class="font-bold">Email approval codes</h2>${input('url', 'Web App URL', 'text', cfg.url)}${input('akey', 'Admin key', 'password', cfg.adminKey)}${input('iemail', 'Email of the open instructor (as registered in the script)', 'email')}</section>`;
}
const $ = id => root.querySelector('#' + id);
const value = id => $(id)?.value.trim() || '';
const remember = () => localStorage.setItem('cct_admin', JSON.stringify({ url: value('url'), adminKey: value('akey') }));
async function audit(action, instructorId) {
  await C().save([['settings', { id: C().uid(), kind: 'adminAudit', action, instructorId, by: me.profileId }]]);
}
function allow(id) { grants.set(id, Date.now() + 15 * 60000); return audit('edit access approved', id); }
const actions = {
  async setup() {
    const classes = await C().all('classes'); // adopt classes made before sign-in existed
    await createAccount('admin', value('name'), value('user'), $('pass').value, classes.some(c => c.instructorId === 'demo-instructor') ? 'demo-instructor' : undefined);
    await loginView();
  },
  async login(as) {
    if (tries >= 5) return loginView('Too many tries. Reload the page.');
    const u = await CCT.Roster.verifyPin(value('user'), $('pass').value);
    const person = u && (await C().all('instructors')).find(x => x.id === u.profileId);
    if (!u || u.role === 'student' || (as === 'admin' && u.role !== 'admin') || (as === 'instructor' && !person?.teaches)) { tries++; return loginView('Wrong sign-in, inactive account, or no access for that role.'); }
    if (u.mustChangePin) { const next = prompt('Choose a new password (at least 6 characters):');
      if (!next || next.length < 6 || next === $('pass').value) return loginView('A new password is required.');
      await setPassword(u.id, next); }
    if (as === 'instructor') return startTeaching(u);
    me = { role: 'admin', profileId: u.profileId, id: u.id };
    await CCT.Roster.connect(me); await adminView();
  },
  logout: () => location.reload(),
  folder: id => { open = id; return adminView(); },
  close: () => { open = null; return adminView(); },
  async add() { await createAccount('instructor', value('iname'), value('iuser'), $('ipin').value, undefined, true); await adminView(); },
  async selfAssign() { const p = (await C().all('instructors')).find(x => x.id === me.profileId); p.teaches = true; await C().save([['instructors', p]]); alert('Done. Sign out, then sign in as instructor.'); await adminView(); },
  async access(id) {
    const p = (await C().all('instructors')).find(x => x.id === id), u = (await C().all('users')).find(x => x.id === p.userId);
    p.active = u.active = !u.active;
    await C().save([['instructors', p], ['users', u]]); await audit(u.active ? 'activated' : 'deactivated', id); await adminView();
  },
  async request() { remember(); await server({ action: 'otp', email: value('iemail') }); alert('A 6-digit code was emailed to the instructor. It expires in 10 minutes.'); },
  async approve(id) {
    const code = value('code');
    if (tries >= 5) throw new Error('Too many tries. Sign in again.');
    let ok = await checkApprovalPin(id, code);
    if (!ok && /^\d{6}$/.test(code) && value('url')) { remember(); ok = (await server({ action: 'verifyOtp', email: value('iemail'), code })).valid; }
    if (!ok) { tries++; throw new Error('Code or PIN not accepted.'); }
    await allow(id); await adminView();
  },
  async saveClass(id) {
    const c = (await C().all('classes')).find(x => x.id === id);
    c.schedule = root.querySelector(`[data-sched="${id}"]`).value;
    await C().save([['classes', c]]); await audit('schedule changed', c.instructorId); await adminView();
  },
  async rename(id) {
    if (!granted(id)) throw new Error('Approval expired.');
    const p = (await C().all('instructors')).find(x => x.id === id);
    p.name = value('rename') || p.name; await C().save([['instructors', p]]); await audit('renamed', id); await adminView();
  }
};

/* ---------- User guide and QA checklist ---------- */
const GUIDE = {
  'Instructor Quick Start': ['Sign in, then Create class. Fill total class hours and midterm end date.', 'Upload the class record to create student accounts.', 'Add the syllabus and lessons, then publish lessons.', 'Build an assessment, set the term and closing time, and publish.', 'Take attendance. UD is never automatic.', 'Check the grading scheme, then export the class record.', 'Change your approval PIN from 1234.'],
  'Student Quick Start': ['Open the student page and set up your device with your student number and access code.', 'Choose a private 6-digit PIN, then sign in.', 'Press Sync Now before and after a quiz.', 'Answers save as you type. Submit before the timer ends.', 'Use practice quizzes and the study plan. Practice never affects grades.'],
  'Google Sheet Sync Guide': ['Paste Code.gs into a new project at script.google.com.', 'Run addInstructor (set the name and email), then setAdmin. Keep both keys private.', 'Deploy as a web app: execute as you, access for anyone. Copy the /exec URL.', 'Paste the URL and key under Sync and backup, then press Sync Now.', 'After editing the script, deploy a new version of the same deployment.'],
  'QA Checklist': ['Import a dummy class list and check the student count.', 'Turn off the internet, reload, and confirm the app opens.', 'Take a quiz as a student, sync, and check the sheet.', 'Reach 20% absences and confirm a warning with no UD.', 'Compare three computed grades by hand.', 'Open exported Word, Excel, PDF and PowerPoint files.', 'As admin, try editing before and after approval.', 'Back up, then restore on a test browser.']
};
function showGuide() {
  const d = document.createElement('dialog');
  d.className = 'rounded-lg p-5 w-full max-w-xl text-[#1E293B]';
  d.innerHTML = `<h2 class="text-lg font-bold text-[#6B0F1A]">User Guide</h2>${Object.entries(GUIDE).map(([title, steps], i) => `<details ${i ? '' : 'open'} class="my-2"><summary class="font-bold">${title}</summary>
    ${title === 'QA Checklist' ? steps.map(s => `<label class="block text-sm"><input type="checkbox"> ${s}</label>`).join('') : `<ol class="list-decimal pl-5 text-sm">${steps.map(s => `<li>${s}</li>`).join('')}</ol>`}</details>`).join('')}
    <form method="dialog"><button class="px-3 py-1.5 rounded bg-[#6B0F1A] text-white">Close</button></form>`;
  document.body.append(d); d.onclose = () => d.remove(); d.showModal();
}
function pwa() {
  const b = Object.assign(document.createElement('button'), { textContent: 'User Guide', onclick: showGuide,
    className: 'fixed bottom-3 right-3 px-4 py-2 rounded-full bg-[#F4C430] text-[#1E293B] font-bold shadow' });
  document.body.append(b);
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('service-worker.js').catch(() => {});
}
async function start({ el }) {
  root = el; pwa();
  await CCT.Roster.connect(null); // no user until sign-in
  root.onclick = async e => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    try { await actions[b.dataset.a](b.dataset.id); } catch (err) { alert(err.message); }
  };
  await loginView();
}
window.CCT.guard = guard;
window.CCT.App = { start, pwa, showGuide };
})();
