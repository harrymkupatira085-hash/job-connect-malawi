(() => {
'use strict';
const sb = supabase.createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY);
const $ = s => document.querySelector(s);
const app = $('#app');

// ---------- small helpers ----------
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nice = s => s ? s.charAt(0).toUpperCase() + s.slice(1).replace(/_/g, ' ') : '';
const today = () => new Date().toISOString().slice(0, 10);
const money = n => 'MK ' + Number(n).toLocaleString();
const ok = async p => { const r = await p; if (r.error) throw r.error; return r.data; };

const EDU = ['PSLCE', 'JCE', 'MSCE', 'Certificate', 'Diploma', 'Degree', 'Masters'];
const CONTRACTS = ['full_time', 'part_time', 'casual', 'internship', 'apprenticeship', 'other'];
const OPPS = ['job', 'internship', 'apprenticeship', 'scholarship', 'training', 'tender'];
const ORGS = ['company', 'ngo', 'government', 'school', 'hospital', 'farm_or_cooperative'];
const BACKGROUND = ['First-time job seeker', 'School leaver', 'Rural resident', 'Returning migrant', 'Orphan or vulnerable youth'];
const STAGES = ['applied', 'shortlisted', 'interview', 'offer', 'hired', 'rejected'];

// Chichewa strings are a starting point: have a native speaker review them before launch.
const I18N = {
  en: { jobs: 'Jobs', recommended: 'Recommended', applications: 'My applications', profile: 'My profile', company: 'My company',
        admin: 'Admin', login: 'Log in', signup: 'Sign up', logout: 'Log out', search: 'Search', language: 'Chichewa' },
  ny: { jobs: 'Ntchito', profile: 'Mbiri yanga', login: 'Lowani', signup: 'Lembetsani', search: 'Fufuzani', language: 'English' }
};
let lang = localStorage.getItem('lang') || 'en';
const t = k => (I18N[lang] && I18N[lang][k]) || I18N.en[k] || k;

let me = null;
let M = { districts: [], sectors: [], skills: [] };

const view = h => { app.innerHTML = h; window.scrollTo(0, 0); };
let toastTimer;
function toast(msg, bad) {
  const el = $('#toast'); el.textContent = msg; el.className = bad ? 'bad show' : 'show';
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { el.className = ''; }, 5000);
}
const go = h => { if (location.hash === h) route(); else location.hash = h; };
const homeFor = r => r === 'job_seeker' ? '#/recommended' : r === 'admin' ? '#/admin' : r ? '#/company' : '#/';
const options = (list, sel, blank) => (blank ? `<option value="">${esc(blank)}</option>` : '') +
  list.map(x => `<option value="${esc(x.id)}" ${String(x.id) === String(sel) ? 'selected' : ''}>${esc(x.name)}</option>`).join('');
const strOptions = (list, sel, blank) => (blank ? `<option value="">${esc(blank)}</option>` : '') +
  list.map(x => `<option value="${esc(x)}" ${x === sel ? 'selected' : ''}>${esc(nice(x))}</option>`).join('');
const submit = fn => async e => {
  e.preventDefault();
  const btn = e.target.querySelector('button:not([type=button])'); if (btn) btn.disabled = true;
  try { await fn(new FormData(e.target), e); } catch (err) { toast(err.message || String(err), true); }
  finally { if (btn) btn.disabled = false; }
};
const on = (sel, fn) => $(sel)?.addEventListener('click', async e => { try { await fn(e); } catch (err) { toast(err.message || String(err), true); } });

function need(...roles) {
  if (me && roles.includes(me.role)) return true;
  view(`<div class="card"><h1>Please log in</h1><p>This page is for ${esc(roles.map(nice).join(' or ').toLowerCase())} accounts.</p><p><a class="btn" href="#/login">Log in</a></p></div>`);
  return false;
}

const matchBlock = (s, r) => `<div class="match"><div class="bar" aria-hidden="true"><i style="width:${Number(s) || 0}%"></i></div><strong>${Number(s) || 0}% match</strong></div>` +
  `<ul class="reasons">${(r || []).map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
const jobCard = (j, extra = '') => `<article class="card"><h3><a href="#/job/${esc(j.id)}">${esc(j.title)}</a></h3>
  <p class="company">${esc(j.employers?.company_name)}${j.is_government ? ' <span class="tag">Government</span>' : ''}</p>
  <ul class="facts"><li>${esc(j.districts?.name || 'Any district')}</li><li>${esc(nice(j.contract_type))}</li>${j.closing_date ? `<li>Closes ${esc(j.closing_date)}</li>` : ''}</ul>${extra}</article>`;

// ---------- session ----------
async function refreshMe() {
  const { data: { session } } = await sb.auth.getSession();
  me = null;
  if (session) me = (await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle()).data;
  renderNav();
}
function renderNav() {
  const L = [['#/', 'jobs']];
  if (me?.role === 'job_seeker') L.push(['#/recommended', 'recommended'], ['#/applications', 'applications'], ['#/profile', 'profile']);
  if (me && ['employer', 'government'].includes(me.role)) L.push(['#/company', 'company']);
  if (me?.role === 'admin') L.push(['#/admin', 'admin']);
  const cur = location.hash || '#/';
  $('#nav').innerHTML = L.map(([h, k]) => `<a href="${h}" ${cur === h ? 'aria-current="page"' : ''}>${t(k)}</a>`).join('') +
    (me ? `<button id="logout" class="link">${t('logout')}</button>`
        : `<a href="#/login">${t('login')}</a><a class="cta" href="#/signup">${t('signup')}</a>`) +
    `<button id="lang" class="link">${t('language')}</button>`;
  $('#logout')?.addEventListener('click', async () => { await sb.auth.signOut(); me = null; renderNav(); go('#/'); });
  $('#lang').onclick = () => { lang = lang === 'en' ? 'ny' : 'en'; localStorage.setItem('lang', lang); renderNav(); route(); };
}

// ---------- public pages ----------
async function home() {
  view(`<section class="hero"><h1>Find work that fits your skills</h1>
    <p>Vacancies from verified companies, NGOs and government offices across Malawi.</p>
    <form id="sf" class="searchbar">
      <input name="q" placeholder="Job title or keyword" aria-label="Job title or keyword">
      <select name="d" aria-label="District">${options(M.districts, '', 'All districts')}</select>
      <select name="c" aria-label="Contract type">${strOptions(CONTRACTS, '', 'Any contract')}</select>
      <button class="btn maize">${t('search')}</button>
    </form></section>
    <section id="list" aria-live="polite"><p class="muted">Loading vacancies…</p></section>`);
  const run = async () => {
    const f = new FormData($('#sf'));
    let q = sb.from('jobs').select('id,title,contract_type,closing_date,is_government,districts(name),employers(company_name)')
      .eq('status', 'open').or(`closing_date.is.null,closing_date.gte.${today()}`)
      .order('created_at', { ascending: false }).limit(50);
    const kw = f.get('q').trim();
    if (kw) q = q.ilike('title', `%${kw}%`);
    if (f.get('d')) q = q.eq('district_id', +f.get('d'));
    if (f.get('c')) q = q.eq('contract_type', f.get('c'));
    const { data, error } = await q;
    $('#list').innerHTML = error ? `<p class="err">${esc(error.message)}</p>`
      : data.length ? data.map(j => jobCard(j)).join('')
      : '<p class="empty">No vacancies match. Try another district or clear the keyword.</p>';
  };
  $('#sf').onsubmit = e => { e.preventDefault(); run(); };
  run();
}

async function job(id) {
  const { data: j, error } = await sb.from('jobs')
    .select('*, districts(name), sectors(name), employers(company_name,description,accessible_workplace,welcomes_disability), job_skills(required, skills(name))')
    .eq('id', id).single();
  if (error || !j) return view('<p class="err">This vacancy was not found or has closed.</p>');
  const list = req => j.job_skills.filter(s => s.required === req).map(s => `<li>${esc(s.skills.name)}</li>`).join('') || '<li class="muted">None listed</li>';
  const pay = j.min_pay && j.max_pay ? `${money(j.min_pay)} to ${money(j.max_pay)}` : j.max_pay ? `Up to ${money(j.max_pay)}` : j.min_pay ? `From ${money(j.min_pay)}` : 'Not stated';
  const apply = me?.role === 'job_seeker'
    ? `<div class="card"><h2>Apply</h2><label>Short note to the employer (optional)<textarea id="note" maxlength="500"></textarea></label><p><button id="apply" class="btn">Apply with my profile</button></p></div>`
    : me ? '' : '<p class="card"><a href="#/login">Log in</a> or <a href="#/signup">create a free account</a> to apply.</p>';
  const report = me ? `<details class="card"><summary>Report this vacancy</summary><p class="muted">Report vacancies that ask for money or look fake.</p>
    <label>What is wrong?<textarea id="rr" maxlength="500"></textarea></label><p><button id="rep" class="btn ghost">Send report</button></p></details>` : '';
  view(`<p><a href="#/">Back to vacancies</a></p><article class="card"><h1>${esc(j.title)}</h1>
    <p class="company">${esc(j.employers?.company_name)}${j.is_government ? ' <span class="tag">Government</span>' : ''}</p>
    <ul class="facts"><li>${esc(nice(j.opportunity_type))}</li><li>${esc(nice(j.contract_type))}</li><li>${esc(j.districts?.name || 'Any district')}</li>
    <li>Pay: ${esc(pay)}</li><li>Positions: ${esc(j.positions)}</li>${j.closing_date ? `<li>Closes ${esc(j.closing_date)}</li>` : ''}</ul>
    <h2>About the role</h2><p style="white-space:pre-wrap">${esc(j.description)}</p>
    <div class="grid2"><div><h2>Must have</h2><ul>${list(true)}</ul></div><div><h2>Nice to have</h2><ul>${list(false)}</ul></div></div>
    <p><strong>Education:</strong> ${esc(j.min_education ? j.min_education + ' or higher' : 'Not specified')}. <strong>Experience:</strong> ${esc(j.min_experience)} years.</p>
    <h2>Workplace access</h2><p>${j.employers?.accessible_workplace ? 'The employer says the workplace is accessible.' : 'The employer has not said the workplace is accessible.'}
    ${j.employers?.welcomes_disability ? ' Applicants with disabilities are welcome.' : ''}</p>
    ${j.how_to_apply ? `<h2>How to apply</h2><p style="white-space:pre-wrap">${esc(j.how_to_apply)}</p>` : ''}
    <p class="muted">Real employers never ask you to pay to apply.</p></article>${apply}${report}`);
  on('#apply', async () => {
    const r = await sb.from('applications').insert({ job_id: id, seeker_id: me.id, cover_note: $('#note').value.trim() || null }).select('match_score').single();
    if (r.error) throw r.error.code === '23505' ? new Error('You have already applied for this vacancy.') : r.error;
    toast(`Application sent. Your match is ${r.data.match_score}%.`);
  });
  on('#rep', async () => {
    const reason = $('#rr').value.trim();
    if (reason.length < 5) throw new Error('Please describe the problem.');
    await ok(sb.from('reports').insert({ reporter_id: me.id, job_id: id, reason }));
    $('#rr').value = ''; toast('Report sent. An admin will review it.');
  });
}

// ---------- accounts ----------
function login() {
  view(`<div class="card narrow"><h1>${t('login')}</h1><form id="lf" class="stack">
    <label>Email<input name="email" type="email" required autocomplete="email"></label>
    <label>Password<input name="password" type="password" required autocomplete="current-password"></label>
    <button class="btn">${t('login')}</button></form><p>No account? <a href="#/signup">${t('signup')}</a></p></div>`);
  $('#lf').onsubmit = submit(async f => {
    await ok(sb.auth.signInWithPassword({ email: f.get('email'), password: f.get('password') }));
    await refreshMe(); go(homeFor(me?.role));
  });
}
function signup() {
  view(`<div class="card narrow"><h1>${t('signup')}</h1><form id="sf2" class="stack">
    <label>Full name or organisation<input name="full_name" required></label>
    <label>Phone (optional)<input name="phone" type="tel" autocomplete="tel"></label>
    <label>Email<input name="email" type="email" required autocomplete="email"></label>
    <label>Password (8 or more characters)<input name="password" type="password" minlength="8" required autocomplete="new-password"></label>
    <label>I am<select name="role"><option value="job_seeker">Looking for work</option><option value="employer">Hiring</option></select></label>
    <button class="btn">Create account</button></form>
    <p class="muted">Government offices: sign up as hiring, then ask an admin to switch your account.</p></div>`);
  $('#sf2').onsubmit = submit(async f => {
    const d = await ok(sb.auth.signUp({ email: f.get('email'), password: f.get('password'),
      options: { data: { full_name: f.get('full_name').trim(), phone: f.get('phone').trim() || null, role: f.get('role') } } }));
    if (!d.session) return view('<div class="card narrow"><h1>Check your email</h1><p>We sent a link to confirm your address. Then log in.</p><p><a class="btn" href="#/login">Log in</a></p></div>');
    await refreshMe(); go(f.get('role') === 'employer' ? '#/company' : '#/profile');
  });
}

// ---------- job seeker ----------
async function profile() {
  if (!need('job_seeker')) return;
  const uid = me.id;
  const [d, ss, sp] = await Promise.all([
    sb.from('job_seeker_details').select('*').eq('user_id', uid).maybeSingle(),
    sb.from('seeker_skills').select('skill_id').eq('user_id', uid),
    sb.from('sensitive_profile_data').select('*').eq('user_id', uid).maybeSingle()]);
  const D = d.data || {}, S = sp.data || {}, mine = new Set((ss.data || []).map(x => x.skill_id));
  const cats = [...new Set(M.skills.map(s => s.category))];
  const chk = (name, val, on_, label) => `<label class="inline"><input type="checkbox" name="${name}" value="${esc(val)}" ${on_ ? 'checked' : ''}> ${esc(label ?? nice(String(val)))}</label>`;
  view(`<h1>My profile</h1><p class="muted">A fuller profile gives you better matches.</p><form id="pf">
    <fieldset><legend>About you</legend><div class="grid2">
      <label>Full name<input name="full_name" value="${esc(me.full_name)}" required></label>
      <label>Phone<input name="phone" type="tel" value="${esc(me.phone)}"></label>
      <label>District<select name="district_id">${options(M.districts, D.district_id, 'Choose district')}</select></label>
      <label>Highest education<select name="education_level">${strOptions(EDU, D.education_level, 'Choose level')}</select></label>
      <label>Years of work experience<input name="years" type="number" min="0" max="60" value="${esc(D.years_experience ?? 0)}"></label>
      <label>Languages (separate with commas)<input name="languages" value="${esc((D.languages || []).join(', '))}"></label></div></fieldset>
    <fieldset><legend>What you want</legend>
      <div class="checks">${CONTRACTS.map(c => chk('contract', c, (D.contract_types || []).includes(c))).join('')}</div>
      <div class="grid2" style="margin-top:12px"><label>Lowest monthly pay you would accept (MK)<input name="pay" type="number" min="0" value="${esc(D.expected_min_pay ?? '')}"></label>
      <label>Other districts you would work in<select name="pref" multiple size="5">${M.districts.map(x => `<option value="${x.id}" ${(D.preferred_districts || []).includes(x.id) ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label></div>
      <label class="inline"><input type="checkbox" name="relocate" ${D.willing_to_relocate ? 'checked' : ''}> I can move for the right job</label></fieldset>
    <fieldset><legend>Your skills</legend>${cats.map(c => `<h3>${esc(c)}</h3><div class="checks">${M.skills.filter(s => s.category === c).map(s => chk('skill', s.id, mine.has(s.id), s.name)).join('')}</div>`).join('')}</fieldset>
    <fieldset><legend>CV or certificates</legend>${D.cv_path ? '<p>A file is saved. Choose a new one to replace it.</p>' : ''}
      <label>PDF or photo, up to 2 MB<input name="cv" type="file" accept=".pdf,.jpg,.jpeg,.png"></label></fieldset>
    <fieldset><legend>Private information (optional)</legend>
      <p>Nobody sees this unless you tick the box below. It is never used to rank you lower.</p>
      <label>Disability or health needs at work<textarea name="disability">${esc(S.disability_info)}</textarea></label>
      <label>Adjustments that would help you<textarea name="accommodations">${esc(S.accommodations)}</textarea></label>
      <div class="checks">${BACKGROUND.map(b => chk('bg', b, (S.background || []).includes(b))).join('')}</div>
      <label class="inline"><input type="checkbox" name="share" ${S.share_with_employers ? 'checked' : ''}> Share this section with employers I apply to</label></fieldset>
    <button class="btn">Save profile</button></form>`);
  $('#pf').onsubmit = submit(async f => {
    await ok(sb.from('profiles').update({ full_name: f.get('full_name').trim(), phone: f.get('phone').trim() || null }).eq('id', uid));
    let cv_path = D.cv_path || null; const file = f.get('cv');
    if (file && file.size) {
      if (file.size > 2 * 1024 * 1024) throw new Error('The file must be smaller than 2 MB.');
      const ext = file.name.split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '') || 'pdf';
      const path = `${uid}/cv.${ext}`;
      await ok(sb.storage.from('documents').upload(path, file, { upsert: true }));
      cv_path = path;
    }
    await ok(sb.from('job_seeker_details').upsert({
      user_id: uid, district_id: +f.get('district_id') || null, education_level: f.get('education_level') || null,
      years_experience: +f.get('years') || 0,
      languages: f.get('languages').split(',').map(x => x.trim()).filter(Boolean),
      contract_types: f.getAll('contract'), expected_min_pay: +f.get('pay') || null,
      willing_to_relocate: !!f.get('relocate'), preferred_districts: f.getAll('pref').map(Number), cv_path, updated_at: new Date().toISOString() }));
    await ok(sb.from('seeker_skills').delete().eq('user_id', uid));
    const ids = f.getAll('skill').map(Number);
    if (ids.length) await ok(sb.from('seeker_skills').insert(ids.map(skill_id => ({ user_id: uid, skill_id }))));
    await ok(sb.from('sensitive_profile_data').upsert({ user_id: uid, disability_info: f.get('disability').trim() || null,
      accommodations: f.get('accommodations').trim() || null, background: f.getAll('bg'), share_with_employers: !!f.get('share') }));
    me.full_name = f.get('full_name').trim(); toast('Profile saved.');
  });
}

async function recommended() {
  if (!need('job_seeker')) return;
  const { data, error } = await sb.rpc('recommended_jobs');
  if (error) throw error;
  view(`<h1>Recommended for you</h1><p class="muted">Ranked by how well your skills, education, experience and location fit. <a href="#/profile">Improve your profile</a> for better matches.</p>` +
    (data.length ? data.map(r => jobCard({ id: r.job_id, title: r.title, employers: { company_name: r.company }, districts: { name: r.district },
      contract_type: r.contract_type, closing_date: r.closing_date }, matchBlock(r.score, r.reasons))).join('')
      : '<p class="empty">No open vacancies yet. Check back soon.</p>'));
}

async function applications() {
  if (!need('job_seeker')) return;
  const data = await ok(sb.from('applications').select('id,status,match_score,created_at,jobs(id,title,employers(company_name))').eq('seeker_id', me.id).order('created_at', { ascending: false }));
  view(`<h1>My applications</h1>` + (data.length ? `<div class="scroll"><table><thead><tr><th>Vacancy</th><th>Employer</th><th>Match</th><th>Status</th></tr></thead><tbody>` +
    data.map(a => `<tr><td><a href="#/job/${esc(a.jobs?.id)}">${esc(a.jobs?.title)}</a></td><td>${esc(a.jobs?.employers?.company_name)}</td><td>${a.match_score}%</td><td><span class="badge">${esc(nice(a.status))}</span></td></tr>`).join('') + '</tbody></table></div>'
    : '<p class="empty">You have not applied yet. <a href="#/recommended">See jobs matched to you</a>.</p>'));
}

// ---------- employer and government ----------
async function company() {
  if (!need('employer', 'government')) return;
  const E = (await sb.from('employers').select('*').eq('id', me.id).maybeSingle()).data;
  const e = E || {};
  const jobs = E ? await ok(sb.from('jobs').select('id,title,status,applications(count)').eq('employer_id', me.id).order('created_at', { ascending: false })) : [];
  view(`<h1>My company</h1><p>${!E ? 'Save your details to ask for verification.' : e.verified ? '<span class="badge ok">Verified</span> You can post vacancies.' : '<span class="badge">Waiting for approval</span> An admin is checking your registration number. You can post once you are verified.'}</p>
    <form id="cf" class="stack card"><div class="grid2">
      <label>Organisation name<input name="company_name" value="${esc(e.company_name)}" required></label>
      <label>Type<select name="org_type">${strOptions(ORGS, e.org_type || (me.role === 'government' ? 'government' : 'company'))}</select></label>
      <label>Sector<select name="sector_id">${options(M.sectors, e.sector_id, 'Choose sector')}</select></label>
      <label>District<select name="district_id">${options(M.districts, e.district_id, 'Choose district')}</select></label>
      <label>Business registration number<input name="registration_number" value="${esc(e.registration_number)}"></label></div>
      <label>About the organisation<textarea name="description">${esc(e.description)}</textarea></label>
      <label class="inline"><input type="checkbox" name="accessible" ${e.accessible_workplace ? 'checked' : ''}> Our workplace is accessible to people with disabilities</label>
      <label class="inline"><input type="checkbox" name="welcomes" ${e.welcomes_disability ? 'checked' : ''}> We welcome applicants with disabilities</label>
      <button class="btn">Save details</button></form>
    ${E ? `<h2>My vacancies</h2><p><a class="btn" href="#/post-job">Post a vacancy</a></p>` + (jobs.length ? `<div class="scroll"><table><thead><tr><th>Vacancy</th><th>Status</th><th>Applicants</th><th></th></tr></thead><tbody>` +
      jobs.map(j => `<tr><td>${esc(j.title)}</td><td>${esc(nice(j.status))}</td><td>${j.applications?.[0]?.count ?? 0}</td><td><a href="#/applicants/${esc(j.id)}">View applicants</a>${j.status === 'open' ? ` <button class="link" data-act="close-job" data-id="${esc(j.id)}">Close</button>` : ''}</td></tr>`).join('') + '</tbody></table></div>' : '<p class="empty">No vacancies yet.</p>') : ''}`);
  $('#cf').onsubmit = submit(async f => {
    await ok(sb.from('employers').upsert({ id: me.id, company_name: f.get('company_name').trim(), org_type: f.get('org_type'),
      sector_id: +f.get('sector_id') || null, district_id: +f.get('district_id') || null, description: f.get('description').trim() || null,
      registration_number: f.get('registration_number').trim() || null, accessible_workplace: !!f.get('accessible'), welcomes_disability: !!f.get('welcomes') }));
    toast('Details saved.'); route();
  });
}

async function postJob() {
  if (!need('employer', 'government')) return;
  const E = (await sb.from('employers').select('verified').eq('id', me.id).maybeSingle()).data;
  if (!E?.verified) return view('<div class="card"><h1>Verification needed</h1><p>Only verified organisations can post vacancies. This protects job seekers from scams.</p><p><a class="btn" href="#/company">Go to my company</a></p></div>');
  view(`<h1>Post a vacancy</h1><form id="jf" class="stack">
    <fieldset><legend>Basics</legend><div class="grid2">
      <label>Title<input name="title" required maxlength="120"></label>
      <label>Type<select name="opportunity_type">${strOptions(OPPS, 'job')}</select></label>
      <label>Contract<select name="contract_type">${strOptions(CONTRACTS, 'full_time')}</select></label>
      <label>District<select name="district_id">${options(M.districts, '', 'Any district')}</select></label>
      <label>Sector<select name="sector_id">${options(M.sectors, '', 'Choose sector')}</select></label>
      <label>Number of positions<input name="positions" type="number" min="1" value="1"></label>
      <label>Lowest pay (MK, optional)<input name="min_pay" type="number" min="0"></label>
      <label>Highest pay (MK, optional)<input name="max_pay" type="number" min="0"></label>
      <label>Closing date<input name="closing_date" type="date" min="${today()}"></label></div>
      <label>Description and duties<textarea name="description" required></textarea></label>
      <label>How to apply<textarea name="how_to_apply" placeholder="For example: apply on this platform with your profile."></textarea></label></fieldset>
    <fieldset><legend>Requirements</legend><div class="grid2">
      <label>Lowest education<select name="min_education">${strOptions(EDU, '', 'No minimum')}</select></label>
      <label>Years of experience<input name="min_experience" type="number" min="0" value="0"></label></div>
      <h3>Skills</h3><div class="checks">${M.skills.map(s => `<label>${esc(s.name)}<select name="sk_${s.id}"><option value="">Not needed</option><option value="must">Must have</option><option value="nice">Nice to have</option></select></label>`).join('')}</div></fieldset>
    <p class="muted">Vacancies that ask applicants to pay money are blocked.</p><button class="btn">Publish vacancy</button></form>`);
  $('#jf').onsubmit = submit(async f => {
    const j = await ok(sb.from('jobs').insert({ employer_id: me.id, title: f.get('title').trim(), description: f.get('description').trim(),
      opportunity_type: f.get('opportunity_type'), contract_type: f.get('contract_type'), district_id: +f.get('district_id') || null,
      sector_id: +f.get('sector_id') || null, min_pay: +f.get('min_pay') || null, max_pay: +f.get('max_pay') || null,
      min_education: f.get('min_education') || null, min_experience: +f.get('min_experience') || 0, positions: +f.get('positions') || 1,
      closing_date: f.get('closing_date') || null, how_to_apply: f.get('how_to_apply').trim() || null }).select('id').single());
    const reqs = M.skills.map(s => [s.id, f.get('sk_' + s.id)]).filter(([, v]) => v).map(([skill_id, v]) => ({ job_id: j.id, skill_id, required: v === 'must' }));
    if (reqs.length) await ok(sb.from('job_skills').insert(reqs));
    toast('Vacancy published.'); go('#/company');
  });
}

async function applicants(id) {
  if (!need('employer', 'government')) return;
  const j = await ok(sb.from('jobs').select('id,title').eq('id', id).single());
  const apps = await ok(sb.from('applications').select('*, profiles(full_name,phone)').eq('job_id', id).order('match_score', { ascending: false }));
  const ids = apps.map(a => a.seeker_id);
  const [det, sk, sens] = ids.length ? await Promise.all([
    ok(sb.from('job_seeker_details').select('*').in('user_id', ids)),
    ok(sb.from('seeker_skills').select('user_id, skills(name)').in('user_id', ids)),
    ok(sb.from('sensitive_profile_data').select('*').in('user_id', ids))]) : [[], [], []];
  const D = Object.fromEntries(det.map(d => [d.user_id, d])), S = Object.fromEntries(sens.map(s => [s.user_id, s]));
  const K = {}; sk.forEach(r => (K[r.user_id] ||= []).push(r.skills.name));
  const cv = {};
  await Promise.all(det.filter(d => d.cv_path).map(async d => { const r = await sb.storage.from('documents').createSignedUrl(d.cv_path, 300); if (r.data) cv[d.user_id] = r.data.signedUrl; }));
  const dist = x => M.districts.find(d => d.id === x)?.name || 'Not stated';
  view(`<p><a href="#/company">Back to my company</a></p><h1>Applicants for ${esc(j.title)}</h1>
    <p class="muted">Ranked by match score. Disability and background details are never used in the score. You can read every profile and decide for yourself.</p>` +
    (apps.length ? apps.map(a => { const d = D[a.seeker_id] || {}, s = S[a.seeker_id];
      return `<article class="card"><h3>${esc(a.profiles?.full_name)}</h3>
        <ul class="facts"><li>${esc(a.profiles?.phone || 'No phone')}</li><li>${esc(dist(d.district_id))}</li><li>${esc(d.education_level || 'Education not stated')}</li><li>${esc(d.years_experience ?? 0)} years experience</li></ul>
        ${matchBlock(a.match_score, a.match_reasons)}
        <p><strong>Skills:</strong> ${esc((K[a.seeker_id] || []).join(', ') || 'None listed')}</p>
        ${a.cover_note ? `<p><strong>Note:</strong> ${esc(a.cover_note)}</p>` : ''}
        ${s ? `<p><strong>Shared by the candidate:</strong> ${esc([s.disability_info, s.accommodations && 'Adjustments: ' + s.accommodations, (s.background || []).join(', ')].filter(Boolean).join('. '))}</p>` : ''}
        ${cv[a.seeker_id] ? `<p><a href="${esc(cv[a.seeker_id])}" target="_blank" rel="noopener">Open CV (link works for 5 minutes)</a></p>` : ''}
        <label>Stage<select data-status="${esc(a.id)}">${strOptions(STAGES, a.status)}</select></label></article>`; }).join('')
      : '<p class="empty">No applications yet.</p>'));
}

// ---------- admin ----------
async function admin() {
  if (!need('admin')) return;
  const [emp, rep] = await Promise.all([
    ok(sb.from('employers').select('id,company_name,org_type,registration_number,created_at').eq('verified', false).order('created_at')),
    ok(sb.from('reports').select('id,reason,created_at,jobs(id,title)').eq('status', 'open').order('created_at'))]);
  view(`<h1>Admin</h1><h2>Employers waiting for verification</h2>` +
    (emp.length ? emp.map(e => `<div class="card"><h3>${esc(e.company_name)}</h3><p class="muted">${esc(nice(e.org_type))}. Registration number: ${esc(e.registration_number || 'not given')}</p>
      <button class="btn" data-act="approve" data-id="${esc(e.id)}">Approve</button></div>`).join('') : '<p class="empty">Nobody is waiting.</p>') +
    `<h2>Reported vacancies</h2>` +
    (rep.length ? rep.map(r => `<div class="card"><h3>${esc(r.jobs?.title)}</h3><p>${esc(r.reason)}</p>
      <p><a href="#/job/${esc(r.jobs?.id)}">Open vacancy</a></p>
      <button class="btn" data-act="close-reported" data-id="${esc(r.jobs?.id)}" data-report="${esc(r.id)}">Close vacancy</button>
      <button class="btn ghost" data-act="dismiss" data-report="${esc(r.id)}">Dismiss report</button></div>`).join('') : '<p class="empty">No open reports.</p>'));
}

// ---------- delegated actions ----------
app.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  try {
    const { act, id, report } = b.dataset;
    if (act === 'close-job') await ok(sb.from('jobs').update({ status: 'closed' }).eq('id', id));
    if (act === 'approve') await ok(sb.from('employers').update({ verified: true }).eq('id', id));
    if (act === 'close-reported') { await ok(sb.from('jobs').update({ status: 'closed' }).eq('id', id)); await ok(sb.from('reports').update({ status: 'actioned' }).eq('id', report)); }
    if (act === 'dismiss') await ok(sb.from('reports').update({ status: 'dismissed' }).eq('id', report));
    toast('Done.'); route();
  } catch (err) { toast(err.message || String(err), true); }
});
app.addEventListener('change', async e => {
  const s = e.target.closest('[data-status]'); if (!s) return;
  try { await ok(sb.from('applications').update({ status: s.value }).eq('id', s.dataset.status)); toast('Stage updated.'); }
  catch (err) { toast(err.message || String(err), true); }
});

// ---------- router ----------
async function route() {
  const [path, arg] = (location.hash.slice(2) || '').split('/');
  const R = { '': home, job, login, signup, profile, recommended, applications, company, 'post-job': postJob, applicants, admin };
  renderNav();
  try { await (R[path] || home)(arg); }
  catch (err) { view(`<p class="err">${esc(err.message || String(err))}</p>`); }
}

async function boot() {
  if (CONFIG.SUPABASE_URL.includes('YOUR-PROJECT')) return view('<div class="card"><h1>Almost ready</h1><p>Open <code>web/js/config.js</code> and paste your Supabase URL and anon key.</p></div>');
  const [d, s, k] = await Promise.all([sb.from('districts').select('*').order('name'), sb.from('sectors').select('*').order('name'), sb.from('skills').select('*').order('name')]);
  if (d.error) return view(`<div class="card"><h1>Database not ready</h1><p class="err">${esc(d.error.message)}</p><p>Did you run <code>supabase/schema.sql</code>?</p></div>`);
  M = { districts: d.data, sectors: s.data, skills: k.data };
  await refreshMe();
  sb.auth.onAuthStateChange(() => setTimeout(refreshMe, 0));
  window.addEventListener('hashchange', route);
  route();
}
boot();
})();
