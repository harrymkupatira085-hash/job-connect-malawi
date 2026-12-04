import React, { useEffect, useRef, useState } from 'react';
import { createClient } from '@supabase/supabase-js';
import { CONFIG } from '../js/config';

const isConfigured = Boolean(
  CONFIG.SUPABASE_URL &&
  CONFIG.SUPABASE_ANON_KEY &&
  !/YOUR-PROJECT|PASTE-YOUR-KEY|YOUR-ANON/i.test(`${CONFIG.SUPABASE_URL} ${CONFIG.SUPABASE_ANON_KEY}`),
);
const sb = isConfigured ? createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_ANON_KEY) : null;

const EDU = ['PSLCE', 'JCE', 'MSCE', 'Certificate', 'Diploma', 'Degree', 'Masters'];
const CONTRACTS = ['full_time', 'part_time', 'casual', 'internship', 'apprenticeship', 'other'];
const OPPS = ['job', 'internship', 'apprenticeship', 'scholarship', 'training', 'tender'];
const ORGS = ['company', 'ngo', 'government', 'school', 'hospital', 'farm_or_cooperative'];
const BACKGROUND = ['First-time job seeker', 'School leaver', 'Rural resident', 'Returning migrant', 'Orphan or vulnerable youth'];
const STAGES = ['applied', 'shortlisted', 'interview', 'offer', 'hired', 'rejected'];
const PAGE_SIZE = 20;

const nice = (value) => value ? value.charAt(0).toUpperCase() + value.slice(1).replace(/_/g, ' ') : '';
const today = () => new Date().toISOString().slice(0, 10);
const money = (value) => `MK ${Number(value).toLocaleString()}`;
const getHash = () => window.location.hash.slice(2);

function Options({ list, blank }) {
  return (
    <>
      {blank && <option value="">{blank}</option>}
      {list.map((item) => (
        <option key={item.id ?? item} value={item.id ?? item}>
          {item.name ?? nice(String(item))}
        </option>
      ))}
    </>
  );
}

function PostJob({ sb, me, master, notify, navigate }) {
  const [verified, setVerified] = useState(null);
  useEffect(() => {
    sb.from('employers').select('verified').eq('id', me.id).maybeSingle()
      .then(({ data }) => setVerified(data?.verified === true));
  }, [me.id]);
  if (verified === null) return <p className="muted">Checking verification…</p>;
  if (!verified) return <div className="card"><h1>Verification needed</h1><p>Only verified organisations can post vacancies. This protects job seekers from scams.</p><p><a className="btn" href="#/company">Go to my company</a></p></div>;

  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const { data: job, error } = await sb.from('jobs').insert({
      employer_id: me.id, title: form.get('title').trim(), description: form.get('description').trim(),
      opportunity_type: form.get('opportunity_type'), contract_type: form.get('contract_type'),
      district_id: Number(form.get('district_id')) || null, sector_id: Number(form.get('sector_id')) || null,
      min_pay: Number(form.get('min_pay')) || null, max_pay: Number(form.get('max_pay')) || null,
      min_education: form.get('min_education') || null, min_experience: Number(form.get('min_experience')) || 0,
      positions: Number(form.get('positions')) || 1, closing_date: form.get('closing_date') || null,
      how_to_apply: form.get('how_to_apply').trim() || null,
    }).select('id').single();
    if (error) return notify(error.message, true);
    const reqs = master.skills.map((skill) => [skill.id, form.get(`sk_${skill.id}`)])
      .filter(([, value]) => value)
      .map(([skill_id, value]) => ({ job_id: job.id, skill_id, required: value === 'must' }));
    if (reqs.length) {
      const { error: skillsError } = await sb.from('job_skills').insert(reqs);
      if (skillsError) return notify(skillsError.message, true);
    }
    notify('Vacancy published.');
    navigate('#/company');
  };

  return (
    <>
      <h1>Post a vacancy</h1>
      <form className="stack" onSubmit={submit}>
        <fieldset><legend>Basics</legend><div className="grid2">
          <label>Title<input name="title" required maxLength="120" /></label>
          <label>Type<select name="opportunity_type" defaultValue="job"><Options list={OPPS} /></select></label>
          <label>Contract<select name="contract_type" defaultValue="full_time"><Options list={CONTRACTS} /></select></label>
          <label>District<select name="district_id"><Options list={master.districts} blank="Any district" /></select></label>
          <label>Sector<select name="sector_id"><Options list={master.sectors} blank="Choose sector" /></select></label>
          <label>Number of positions<input name="positions" type="number" min="1" defaultValue="1" /></label>
          <label>Lowest pay (MK, optional)<input name="min_pay" type="number" min="0" /></label>
          <label>Highest pay (MK, optional)<input name="max_pay" type="number" min="0" /></label>
          <label>Closing date<input name="closing_date" type="date" min={today()} /></label>
        </div>
          <label>Description and duties<textarea name="description" required /></label>
          <label>How to apply<textarea name="how_to_apply" placeholder="For example: apply on this platform with your profile." /></label>
        </fieldset>
        <fieldset><legend>Requirements</legend><div className="grid2">
          <label>Lowest education<select name="min_education"><Options list={EDU} blank="No minimum" /></select></label>
          <label>Years of experience<input name="min_experience" type="number" min="0" defaultValue="0" /></label>
        </div>
          <h3>Skills</h3><div className="checks">{master.skills.map((skill) => <label key={skill.id}>{skill.name}<select name={`sk_${skill.id}`}><option value="">Not needed</option><option value="must">Must have</option><option value="nice">Nice to have</option></select></label>)}</div>
        </fieldset>
        <p className="muted">Vacancies that ask applicants to pay money are blocked.</p>
        <button className="btn">Publish vacancy</button>
      </form>
    </>
  );
}

function Applicants({ sb, master, id, notify }) {
  const [job, setJob] = useState(null);
  const [apps, setApps] = useState([]);
  const [profiles, setProfiles] = useState({});
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(0);

  const load = async (targetPage = 0, append = false) => {
    const currentRequest = ++requestId.current;
    if (append) setLoadingMore(true);
    else {
      setLoading(true);
      setLoadingMore(false);
      setApps([]);
      setProfiles({});
    }
    setError('');
    let appRequest = sb.from('applications')
      .select('*, profiles(full_name,phone)', { count: 'exact' })
      .eq('job_id', id)
      .order('match_score', { ascending: false })
      .range(targetPage * PAGE_SIZE, (targetPage + 1) * PAGE_SIZE - 1);
    if (status) appRequest = appRequest.eq('status', status);
    const [jobResult, appResult] = await Promise.all([
      sb.from('jobs').select('id,title,sectors(name)').eq('id', id).single(),
      appRequest,
    ]);
    if (currentRequest !== requestId.current) return;
    if (jobResult.error || appResult.error) {
      setError(jobResult.error?.message || appResult.error?.message);
    } else {
      setJob(jobResult.data);
      const rows = appResult.data || [];
      if (rows.length) {
        const ids = rows.map((row) => row.seeker_id);
        const [details, skills, sensitive] = await Promise.all([
          sb.from('job_seeker_details').select('*').in('user_id', ids),
          sb.from('seeker_skills').select('user_id, skills(name)').in('user_id', ids),
          sb.from('sensitive_profile_data').select('*').in('user_id', ids),
        ]);
        if (currentRequest !== requestId.current) return;
        const lookupError = details.error || skills.error || sensitive.error;
        if (lookupError) setError(lookupError.message);
        else {
          setProfiles((current) => ({
            details: { ...current.details, ...Object.fromEntries((details.data || []).map((x) => [x.user_id, x])) },
            skills: {
              ...current.skills,
              ...(skills.data || []).reduce((map, x) => {
                map[x.user_id] ||= [];
                map[x.user_id].push(x.skills.name);
                return map;
              }, {}),
            },
            sensitive: { ...current.sensitive, ...Object.fromEntries((sensitive.data || []).map((x) => [x.user_id, x])) },
          }));
        }
      }
      setApps((current) => append ? [...current, ...rows] : rows);
      setPage(targetPage);
      setHasMore((targetPage + 1) * PAGE_SIZE < (appResult.count || 0));
    }
    setLoading(false);
    setLoadingMore(false);
  };

  useEffect(() => {
    setJob(null);
    setPage(0);
    load(0);
    return () => { requestId.current += 1; };
  }, [id, status]);

  const updateStage = async (app, nextStatus) => {
    const { error: updateError } = await sb.from('applications').update({ status: nextStatus }).eq('id', app.id);
    if (updateError) return notify(updateError.message, true);
    setApps((current) => current.map((item) => item.id === app.id ? { ...item, status: nextStatus } : item));
    notify('Stage updated.');
  };

  if (loading && !job) return <p className="muted">Loading applicants…</p>;
  return (
    <>
      <p><a href="#/company">Back to my company</a></p>
      {job && <><JobImage job={job} featured /><h1>Applicants for {job.title}</h1></>}
      <p className="muted">Ranked by match score. Disability and background details are never used in the score.</p>
      <label className="filter-control">Filter by stage
        <select value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">All stages</option>
          {STAGES.map((stage) => <option key={stage} value={stage}>{nice(stage)}</option>)}
        </select>
      </label>
      {error && <p className="err" role="alert">{error}</p>}
      {loading && <p className="muted">Loading applicants…</p>}
      {apps.length ? apps.map((app) => {
        const d = profiles.details?.[app.seeker_id] || {};
        const s = profiles.sensitive?.[app.seeker_id];
        const district = master.districts.find((x) => x.id === d.district_id)?.name || 'Not stated';
        return <article className="card" key={app.id}>
          <h3>{app.profiles?.full_name}</h3>
          <ul className="facts"><li>{app.profiles?.phone || 'No phone'}</li><li>{district}</li><li>{d.education_level || 'Education not stated'}</li><li>{d.years_experience ?? 0} years experience</li></ul>
          <MatchBlock score={app.match_score} reasons={app.match_reasons} />
          <p><strong>Skills:</strong> {(profiles.skills?.[app.seeker_id] || []).join(', ') || 'None listed'}</p>
          {app.cover_note && <p><strong>Note:</strong> {app.cover_note}</p>}
          {s && <p><strong>Shared by the candidate:</strong> {[s.disability_info, s.accommodations && `Adjustments: ${s.accommodations}`, (s.background || []).join(', ')].filter(Boolean).join('. ')}</p>}
          <label>Stage<select value={app.status} onChange={(event) => updateStage(app, event.target.value)}><Options list={STAGES} /></select></label>
        </article>;
      }) : !loading && !error && <p className="empty">No applications match this stage.</p>}
      {hasMore && <button className="btn ghost" onClick={() => load(page + 1, true)} disabled={loadingMore}>{loadingMore ? 'Loading…' : 'Load more applicants'}</button>}
    </>
  );
}

function LoginRequired({ role }) {
  return (
    <div className="card">
      <h1>Please log in</h1>
      <p>This page is for {role} accounts.</p>
      <p><a className="btn" href="#/login">Log in</a></p>
    </div>
  );
}

function Home({ sb, master }) {
  const [query, setQuery] = useState('');
  const [district, setDistrict] = useState('');
  const [contract, setContract] = useState('');
  const [opportunityType, setOpportunityType] = useState('');
  const [sector, setSector] = useState('');
  const [minimumPay, setMinimumPay] = useState('');
  const [sort, setSort] = useState('newest');
  const [jobs, setJobs] = useState(null);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(0);

  const run = async (targetPage = 0, append = false) => {
    const currentRequest = ++requestId.current;
    if (append) setLoadingMore(true);
    else {
      setLoading(true);
      setLoadingMore(false);
      setPage(0);
      setJobs(null);
    }
    setError('');
    let request = sb.from('jobs')
      .select('id,title,opportunity_type,contract_type,closing_date,is_government,max_pay,districts(name),sectors(name),employers(company_name)')
      .eq('status', 'open')
      .or(`closing_date.is.null,closing_date.gte.${today()}`)
      .range(targetPage * PAGE_SIZE, (targetPage + 1) * PAGE_SIZE - 1);
    if (query.trim()) request = request.ilike('title', `%${query.trim()}%`);
    if (district) request = request.eq('district_id', Number(district));
    if (contract) request = request.eq('contract_type', contract);
    if (opportunityType) request = request.eq('opportunity_type', opportunityType);
    if (sector) request = request.eq('sector_id', Number(sector));
    if (minimumPay) request = request.gte('max_pay', Number(minimumPay));
    if (sort === 'closing') {
      request = request.order('closing_date', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: false });
    } else if (sort === 'pay') {
      request = request.order('max_pay', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false });
    } else {
      request = request.order('created_at', { ascending: false });
    }
    const { data, error: requestError } = await request;
    if (currentRequest !== requestId.current) return;
    if (requestError) {
      setRows([]);
      setError(requestError.message);
    }
    else {
      setJobs((current) => append ? [...(current || []), ...data] : data);
      setPage(targetPage);
      setHasMore(data.length === PAGE_SIZE);
    }
    setLoading(false);
    setLoadingMore(false);
  };

  useEffect(() => { run(); }, []);

  return (
    <>
      <section className="hero">
        <h1>Find work that fits your skills</h1>
        <p>Vacancies from verified companies, NGOs and government offices across Malawi.</p>
        <form className="searchbar" onSubmit={(event) => { event.preventDefault(); run(); }}>
          <input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Job title or keyword" aria-label="Job title or keyword" />
          <select value={district} onChange={(event) => setDistrict(event.target.value)} aria-label="District">
            <Options list={master.districts} blank="All districts" />
          </select>
          <select value={contract} onChange={(event) => setContract(event.target.value)} aria-label="Contract type">
            <Options list={CONTRACTS} blank="Any contract" />
          </select>
          <select value={opportunityType} onChange={(event) => setOpportunityType(event.target.value)} aria-label="Opportunity type">
            <Options list={OPPS} blank="All opportunities" />
          </select>
          <select value={sector} onChange={(event) => setSector(event.target.value)} aria-label="Sector">
            <Options list={master.sectors} blank="All sectors" />
          </select>
          <input type="number" min="0" value={minimumPay} onChange={(event) => setMinimumPay(event.target.value)} placeholder="Minimum pay (MK)" aria-label="Minimum monthly pay" />
          <select value={sort} onChange={(event) => setSort(event.target.value)} aria-label="Sort vacancies">
            <option value="newest">Newest first</option>
            <option value="closing">Closing soon</option>
            <option value="pay">Highest pay</option>
          </select>
          <button className="btn maize" disabled={loading}>Search</button>
        </form>
      </section>
      <section aria-live="polite">
        {error ? <p className="err">{error}</p> :
          jobs === null ? <p className="muted">{loading ? 'Loading vacancies…' : 'Search for vacancies above.'}</p> :
          jobs.length ? jobs.map((job) => <JobCard key={job.id} job={job} />) :
          <p className="empty">No vacancies match. Try another district or clear the keyword.</p>}
        {jobs?.length > 0 && <p className="muted">Showing {jobs.length}{hasMore ? '+' : ''} vacancies</p>}
        {hasMore && <button className="btn ghost" onClick={() => run(page + 1, true)} disabled={loadingMore}>
          {loadingMore ? 'Loading more…' : 'Load more vacancies'}
        </button>}
      </section>
    </>
  );
}

function Login({ sb, refreshMe, navigate, notify }) {
  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const { error } = await sb.auth.signInWithPassword({ email: form.get('email'), password: form.get('password') });
    if (error) return notify(error.message, true);
    await refreshMe();
    const { data: { session } } = await sb.auth.getSession();
    if (session) {
      const { data: profile } = await sb.from('profiles').select('role').eq('id', session.user.id).single();
      navigate(profile?.role === 'job_seeker' ? '#/recommended' : profile?.role === 'admin' ? '#/admin' : profile?.role ? '#/company' : '#/');
    }
  };
  return (
    <div className="card narrow">
      <h1>Log in</h1>
      <form className="stack" onSubmit={submit}>
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Password<input name="password" type="password" required autoComplete="current-password" /></label>
        <button className="btn">Log in</button>
      </form>
      <p>No account? <a href="#/signup">Sign up</a></p>
    </div>
  );
}

function Signup({ sb, refreshMe, navigate, notify }) {
  const [confirm, setConfirm] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const role = form.get('role');
    const { data, error } = await sb.auth.signUp({
      email: form.get('email'),
      password: form.get('password'),
      options: {
        data: { full_name: form.get('full_name').trim(), phone: form.get('phone').trim() || null, role },
        emailRedirectTo: new URL(import.meta.env.BASE_URL, window.location.origin).href,
      },
    });
    if (error) return notify(error.message, true);
    if (!data.session) return setConfirm(true);
    await refreshMe();
    navigate(role === 'employer' ? '#/company' : '#/profile');
  };
  if (confirm) return <div className="card narrow"><h1>Check your inbox</h1><p>We sent a JobLens account confirmation link. Open it to verify your email and return to JobLens, then log in.</p><p><a className="btn" href="#/login">Go to log in</a></p></div>;
  return (
    <div className="card narrow">
      <h1>Sign up</h1>
      <form className="stack" onSubmit={submit}>
        <label>Full name or organisation<input name="full_name" required /></label>
        <label>Phone (optional)<input name="phone" type="tel" autoComplete="tel" /></label>
        <label>Email<input name="email" type="email" required autoComplete="email" /></label>
        <label>Password (8 or more characters)<input name="password" type="password" minLength="8" required autoComplete="new-password" /></label>
        <label>I am<select name="role"><option value="job_seeker">Looking for work</option><option value="employer">Hiring</option></select></label>
        <button className="btn">Create account</button>
      </form>
      <p className="muted">Government offices: sign up as hiring, then ask an admin to switch your account.</p>
    </div>
  );
}

function MatchBlock({ score, reasons }) {
  return (
    <>
      <div className="match">
        <div className="bar" aria-hidden="true"><i style={{ width: `${Number(score) || 0}%` }} /></div>
        <strong>{Number(score) || 0}% match</strong>
      </div>
      <ul className="reasons">{(reasons || []).map((reason, index) => <li key={index}>{reason}</li>)}</ul>
    </>
  );
}

function AccountProfile({ me }) {
  const name = me.full_name?.trim() || 'Your account';
  const initials = name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();
  const roleLabel = nice(me.role);
  const profileLink = me.role === 'job_seeker'
    ? ['#/profile', 'Edit job-seeker profile']
    : ['#/company', 'Manage company profile'];

  return (
    <>
      <h1>My account</h1>
      <section className="card account-profile" aria-label="Your account details">
        <div className="account-avatar account-avatar-large" aria-hidden="true">{initials || '?'}</div>
        <div className="account-heading">
          <h2>{name}</h2>
          <span className="badge">{roleLabel}</span>
        </div>
        <dl className="account-details">
          {me.email && <div><dt>Email</dt><dd>{me.email}</dd></div>}
          {me.phone && <div><dt>Phone</dt><dd>{me.phone}</dd></div>}
        </dl>
      </section>
      <section className="card">
        <h2>Manage your profile</h2>
        <p className="muted">Update your details to keep your account information current.</p>
        {me.role === 'admin'
          ? <a className="btn" href="#/admin">Open admin dashboard</a>
          : <a className="btn" href={profileLink[0]}>{profileLink[1]}</a>}
      </section>
    </>
  );
}

const WORK_SCENES = [
  { image: 'agriculture', label: 'agriculture', words: ['agriculture', 'agricultural', 'farm', 'farming', 'livestock', 'crop'] },
  { image: 'construction', label: 'construction', words: ['construction', 'builder', 'building', 'brick', 'plumb', 'carpenter'] },
  { image: 'education', label: 'education', words: ['education', 'teacher', 'teaching', 'school', 'tutor', 'scholarship', 'training'] },
  { image: 'energy', label: 'energy and solar', words: ['energy', 'solar', 'electric', 'renewable'] },
  { image: 'finance', label: 'finance', words: ['finance', 'bank', 'account', 'audit', 'insurance'] },
  { image: 'health', label: 'healthcare', words: ['health', 'medical', 'nurse', 'clinic', 'doctor', 'pharmacy'] },
  { image: 'hospitality', label: 'hospitality', words: ['hospitality', 'hotel', 'tourism', 'restaurant', 'chef', 'catering'] },
  { image: 'technology', label: 'technology', words: ['ict', 'technology', 'software', 'computer', 'web', 'data', 'digital'] },
  { image: 'manufacturing', label: 'manufacturing', words: ['manufacturing', 'factory', 'production', 'processing'] },
  { image: 'transport', label: 'transport and logistics', words: ['transport', 'logistics', 'driver', 'delivery', 'warehouse'] },
  { image: 'retail', label: 'retail and trade', words: ['retail', 'trade', 'sales', 'shop', 'market', 'customer service'] },
  { image: 'security', label: 'security', words: ['security', 'guard', 'police', 'safety'] },
  { image: 'community', label: 'public service', words: ['public service', 'government', 'administration', 'civil service', 'tender'] },
  { image: 'community', label: 'community and development', words: ['ngo', 'community', 'development', 'social', 'project'] },
];

function getWorkScene(job) {
  const text = `${job.sectors?.name || job.sector || ''} ${job.title || ''} ${job.opportunity_type || ''} ${job.is_government ? 'government' : ''}`.toLowerCase();
  return WORK_SCENES.find((scene) => scene.words.some((word) => text.includes(word))) || WORK_SCENES[WORK_SCENES.length - 1];
}

function JobImage({ job, compact = false, featured = false }) {
  const scene = getWorkScene(job);
  return (
    <img
      className={`job-image${compact ? ' job-image-compact' : ''}${featured ? ' job-image-featured' : ''}`}
      src={`${import.meta.env.BASE_URL}job-images/${scene.image}.jpg`}
      alt={`Photo showing ${scene.label} work`}
      loading="lazy"
      decoding="async"
    />
  );
}

function JobCard({ job, extra }) {
  return (
    <article className="card job-card">
      <JobImage job={job} />
      <div className="job-card-content">
        <h3><a href={`#/job/${job.id}`}>{job.title}</a></h3>
        <p className="company">{job.employers?.company_name}{job.is_government && ' Government'}</p>
        <ul className="facts">
          {job.opportunity_type && <li>{nice(job.opportunity_type)}</li>}
          <li>{job.districts?.name || 'Any district'}</li>
          <li>{nice(job.contract_type)}</li>
          {job.max_pay && <li>Up to {money(job.max_pay)}</li>}
          {job.closing_date && <li>Closes {job.closing_date}</li>}
        </ul>
        {extra}
      </div>
    </article>
  );
}

export default function App() {
  const [route, setRoute] = useState(getHash());
  const [me, setMe] = useState(null);
  const [master, setMaster] = useState({ districts: [], sectors: [], skills: [] });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toast, setToast] = useState({ message: '', bad: false, visible: false });

  const notify = (message, bad = false) => {
    setToast({ message, bad, visible: true });
    window.clearTimeout(window.__toastTimer);
    window.__toastTimer = window.setTimeout(() => setToast((value) => ({ ...value, visible: false })), 5000);
  };

  const refreshMe = async () => {
    if (!sb) return;
    const { data: { session } } = await sb.auth.getSession();
    if (!session) return setMe(null);
    const { data, error } = await sb.from('profiles').select('*').eq('id', session.user.id).maybeSingle();
    if (error) throw error;
    setMe(data ? { ...data, email: session.user.email } : null);
  };

  useEffect(() => {
    const onHash = () => { setRoute(getHash()); window.scrollTo(0, 0); };
    window.addEventListener('hashchange', onHash);
    if (!isConfigured) {
      setLoading(false);
      return () => window.removeEventListener('hashchange', onHash);
    }
    let disposed = false;
    let timeoutId;
    const { data: { subscription } } = sb.auth.onAuthStateChange((event) => {
      if (event === 'INITIAL_SESSION') return;
      window.setTimeout(() => refreshMe().catch((err) => setError(err.message || String(err))), 0);
    });
    const startup = Promise.all([
      sb.from('districts').select('*').order('name'),
      sb.from('sectors').select('*').order('name'),
      sb.from('skills').select('*').order('name'),
      refreshMe(),
    ]);
    const timeout = new Promise((resolve, reject) => {
      timeoutId = window.setTimeout(() => reject(new Error(
        'Connecting to Supabase timed out. Check your internet connection and Supabase project settings, then retry.',
      )), 15000);
    });
    Promise.race([startup, timeout]).then(([districts, sectors, skills]) => {
      for (const result of [districts, sectors, skills]) {
        if (result.error) throw result.error;
      }
      setMaster({ districts: districts.data, sectors: sectors.data, skills: skills.data });
      if (!disposed) setLoading(false);
    }).catch((err) => {
      if (!disposed) {
        setError(`${err.message || String(err)} Check that the Supabase URL and anon public key in web/js/config.js are correct, and that supabase/schema.sql has been run.`);
        setLoading(false);
      }
    }).finally(() => window.clearTimeout(timeoutId));
    return () => {
      disposed = true;
      window.clearTimeout(timeoutId);
      subscription.unsubscribe();
      window.removeEventListener('hashchange', onHash);
    };
  }, []);

  const navigate = (hash) => { window.location.hash = hash; };
  const logout = async () => { await sb.auth.signOut(); setMe(null); navigate('#/'); };
  let page;
  if (!isConfigured) {
    page = (
      <section className="card">
        <h1>Connect your Supabase project</h1>
        <p>The React app is running, but it cannot load jobs or accounts until Supabase is configured.</p>
        <ol>
          <li>In Supabase, open <strong>Project Settings → API</strong>.</li>
          <li>Copy the <strong>Project URL</strong> and <strong>anon/public key</strong> (not the service-role key).</li>
          <li>Paste both values into <code>web/js/config.js</code>, save, and refresh this page.</li>
        </ol>
        <p>Run <code>supabase/schema.sql</code> in the Supabase SQL Editor if you have not set up the database yet.</p>
      </section>
    );
  } else if (loading) {
    page = <div className="card"><h1>Connecting to Job Connect Malawi…</h1><p className="muted">Loading districts, skills, and vacancies.</p></div>;
  } else if (error) {
    page = (
      <section className="card" role="alert">
        <h1>Could not connect to Supabase</h1>
        <p className="err" style={{ whiteSpace: 'pre-wrap' }}>{error}</p>
        <p>After correcting the settings, retry the connection.</p>
        <button className="btn" onClick={() => window.location.reload()}>Retry</button>
      </section>
    );
  } else {
    const [path, arg] = route.split('/');
    if (!path) page = <Home sb={sb} master={master} />;
    else if (path === 'job') page = <JobPage sb={sb} me={me} master={master} id={arg} notify={notify} />;
    else if (path === 'login') page = <Login sb={sb} refreshMe={refreshMe} navigate={navigate} notify={notify} />;
    else if (path === 'signup') page = <Signup sb={sb} refreshMe={refreshMe} navigate={navigate} notify={notify} />;
    else if (path === 'account') page = me ? <AccountProfile me={me} /> : <LoginRequired role="signed-in user" />;
    else if (path === 'profile') page = me?.role === 'job_seeker' ? <Profile sb={sb} me={me} setMe={setMe} master={master} notify={notify} /> : <LoginRequired role="job seeker" />;
    else if (path === 'recommended') page = me?.role === 'job_seeker' ? <Recommended sb={sb} /> : <LoginRequired role="job seeker" />;
    else if (path === 'applications') page = me?.role === 'job_seeker' ? <Applications sb={sb} me={me} /> : <LoginRequired role="job seeker" />;
    else if (path === 'company') page = me && ['employer', 'government'].includes(me.role) ? <Company sb={sb} me={me} master={master} notify={notify} navigate={navigate} /> : <LoginRequired role="employer or government" />;
    else if (path === 'post-job') page = me && ['employer', 'government'].includes(me.role) ? <PostJob sb={sb} me={me} master={master} notify={notify} navigate={navigate} /> : <LoginRequired role="employer or government" />;
    else if (path === 'applicants') page = me && ['employer', 'government'].includes(me.role) ? <Applicants sb={sb} me={me} master={master} id={arg} notify={notify} /> : <LoginRequired role="employer or government" />;
    else if (path === 'admin') page = me?.role === 'admin' ? <Admin sb={sb} notify={notify} /> : <LoginRequired role="admin" />;
    else page = <Home sb={sb} master={master} />;
  }

  const links = [['#/', 'Jobs']];
  if (me?.role === 'job_seeker') links.push(['#/recommended', 'Recommended'], ['#/applications', 'My applications'], ['#/profile', 'My profile']);
  if (me && ['employer', 'government'].includes(me.role)) links.push(['#/company', 'My company']);
  if (me?.role === 'admin') links.push(['#/admin', 'Admin']);
  const accountName = me?.full_name?.trim() || 'My account';
  const accountInitials = accountName.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase();

  return (
    <>
      <header className="top">
        <a className="skip" href="#app">Skip to content</a>
        <a className="brand" href="#/" aria-label="JobLens home">
          <img src={`${import.meta.env.BASE_URL}joblens-logo.png`} alt="JobLens - Find your next job" width="1600" height="500" />
        </a>
        <nav id="nav" aria-label="Main">
          {!isConfigured ? <span>Setup required</span> : <>
            {links.map(([href, label]) => <a key={href} href={href} aria-current={window.location.hash === href ? 'page' : undefined}>{label}</a>)}
            {me ? <>
              <a className="account-link" href="#/account" aria-current={window.location.hash === '#/account' ? 'page' : undefined} aria-label={`View profile for ${accountName}`}>
                <span className="account-avatar" aria-hidden="true">{accountInitials || '?'}</span>
                <span className="account-name">{accountName}</span>
              </a>
              <button className="link" onClick={logout}>Log out</button>
            </> : <><a href="#/login">Log in</a><a className="cta" href="#/signup">Sign up</a></>}
          </>}
        </nav>
      </header>
      <main id="app" tabIndex="-1">{page}</main>
      <div id="toast" role="status" aria-live="polite" className={toast.visible ? (toast.bad ? 'bad show' : 'show') : ''}>{toast.visible ? toast.message : ''}</div>
      <footer className="foot">
        <div className="foot-inner">
          <div className="foot-about">
            <a className="foot-brand" href="#/">JobLens</a>
            <p>Connecting people with opportunities across Malawi.</p>
            <p className="foot-safety">Job seekers: applying for a job is always free. Never pay to apply.</p>
          </div>
          <nav className="foot-links" aria-label="Footer">
            <div>
              <h2>Explore</h2>
              <a href="#/">Browse jobs</a>
              <a href="#/signup">Create an account</a>
            </div>
            <div>
              <h2>Get started</h2>
              <a href="#/login">Log in</a>
              <a href="#/signup">I'm hiring</a>
            </div>
          </nav>
          <div className="foot-bottom">
            <span>© {new Date().getFullYear()} Job Connect Malawi</span>
            <span>Built to help Malawi find its next opportunity.</span>
          </div>
        </div>
      </footer>
    </>
  );
}

function JobPage({ sb, me, id, notify }) {
  const [job, setJob] = useState(null);
  const [loading, setLoading] = useState(true);
  const [note, setNote] = useState('');
  const [reason, setReason] = useState('');

  useEffect(() => {
    sb.from('jobs')
      .select('*, districts(name), sectors(name), employers(company_name,description,accessible_workplace,welcomes_disability), job_skills(required, skills(name))')
      .eq('id', id).single()
      .then(({ data, error }) => { setJob(error ? null : data); setLoading(false); });
  }, [id]);

  if (loading) return <p className="muted">Loading vacancy…</p>;
  if (!job) return <p className="err">This vacancy was not found or has closed.</p>;
  const required = job.job_skills?.filter((item) => item.required).map((item) => item.skills.name) || [];
  const niceToHave = job.job_skills?.filter((item) => !item.required).map((item) => item.skills.name) || [];
  const pay = job.min_pay && job.max_pay ? `${money(job.min_pay)} to ${money(job.max_pay)}`
    : job.max_pay ? `Up to ${money(job.max_pay)}` : job.min_pay ? `From ${money(job.min_pay)}` : 'Not stated';

  const apply = async () => {
    const { data, error } = await sb.from('applications')
      .insert({ job_id: id, seeker_id: me.id, cover_note: note.trim() || null })
      .select('match_score').single();
    if (error) return notify(error.code === '23505' ? 'You have already applied for this vacancy.' : error.message, true);
    notify(`Application sent. Your match is ${data.match_score}%.`);
  };
  const report = async () => {
    if (reason.trim().length < 5) return notify('Please describe the problem.', true);
    const { error } = await sb.from('reports').insert({ reporter_id: me.id, job_id: id, reason: reason.trim() });
    if (error) return notify(error.message, true);
    setReason('');
    notify('Report sent. An admin will review it.');
  };

  return (
    <>
      <p><a href="#/">Back to vacancies</a></p>
      <article className="card job-detail-card">
        <JobImage job={job} featured />
        <h1>{job.title}</h1>
        <p className="company">{job.employers?.company_name}{job.is_government && ' Government'}</p>
        <ul className="facts">
          <li>{nice(job.opportunity_type)}</li><li>{nice(job.contract_type)}</li>
          <li>{job.districts?.name || 'Any district'}</li><li>Pay: {pay}</li>
          <li>Positions: {job.positions}</li>{job.closing_date && <li>Closes {job.closing_date}</li>}
        </ul>
        <h2>About the role</h2><p style={{ whiteSpace: 'pre-wrap' }}>{job.description}</p>
        <div className="grid2">
          <div><h2>Must have</h2><ul>{required.length ? required.map((x) => <li key={x}>{x}</li>) : <li className="muted">None listed</li>}</ul></div>
          <div><h2>Nice to have</h2><ul>{niceToHave.length ? niceToHave.map((x) => <li key={x}>{x}</li>) : <li className="muted">None listed</li>}</ul></div>
        </div>
        <p><strong>Education:</strong> {job.min_education ? `${job.min_education} or higher` : 'Not specified'}.</p>
        <p><strong>Experience:</strong> {job.min_experience} years.</p>
        <h2>Workplace access</h2>
        <p>{job.employers?.accessible_workplace ? 'The employer says the workplace is accessible.' : 'The employer has not said the workplace is accessible.'} {job.employers?.welcomes_disability ? 'Applicants with disabilities are welcome.' : ''}</p>
        {job.how_to_apply && <><h2>How to apply</h2><p style={{ whiteSpace: 'pre-wrap' }}>{job.how_to_apply}</p></>}
        <p className="muted">Real employers never ask you to pay to apply.</p>
      </article>
      {me?.role === 'job_seeker' ? (
        <div className="card"><h2>Apply</h2><label>Short note to the employer (optional)<textarea maxLength="500" value={note} onChange={(event) => setNote(event.target.value)} /></label><p><button className="btn" onClick={apply}>Apply with my profile</button></p></div>
      ) : !me ? <p className="card"><a href="#/login">Log in</a> or <a href="#/signup">create a free account</a> to apply.</p> : null}
      {me && <details className="card"><summary>Report this vacancy</summary><p className="muted">Report vacancies that ask for money or look fake.</p><label>What is wrong?<textarea maxLength="500" value={reason} onChange={(event) => setReason(event.target.value)} /></label><p><button className="btn ghost" onClick={report}>Send report</button></p></details>}
    </>
  );
}

function Profile({ sb, me, setMe, master, notify }) {
  const [details, setDetails] = useState(null);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    Promise.all([
      sb.from('job_seeker_details').select('*').eq('user_id', me.id).maybeSingle(),
      sb.from('seeker_skills').select('skill_id').eq('user_id', me.id),
      sb.from('sensitive_profile_data').select('*').eq('user_id', me.id).maybeSingle(),
    ]).then(([d, s, sp]) => setDetails({ details: d.data || {}, skills: new Set((s.data || []).map((x) => x.skill_id)), sensitive: sp.data || {} }));
  }, [me.id]);
  if (!details) return <p className="muted">Loading profile…</p>;
  const D = details.details;
  const S = details.sensitive;
  const cats = [...new Set(master.skills.map((x) => x.category))];

  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const fullName = form.get('full_name').trim();
    const file = form.get('cv');
    if (file && file.size > 2 * 1024 * 1024) return notify('The file must be smaller than 2 MB.', true);
    setSaving(true);
    const { error: profileError } = await sb.from('profiles').update({ full_name: fullName, phone: form.get('phone').trim() || null }).eq('id', me.id);
    if (profileError) {
      setSaving(false);
      return notify(profileError.message, true);
    }
    let cvPath = D.cv_path || null;
    if (file && file.size) {
      const ext = file.name.split('.').pop().toLowerCase().replace(/[^a-z0-9]/g, '') || 'pdf';
      const path = `${me.id}/cv.${ext}`;
      const { error: uploadError } = await sb.storage.from('documents').upload(path, file, { upsert: true });
      if (uploadError) {
        setSaving(false);
        return notify(uploadError.message, true);
      }
      cvPath = path;
    }
    const payload = {
      user_id: me.id, district_id: Number(form.get('district_id')) || null,
      education_level: form.get('education_level') || null, years_experience: Number(form.get('years')) || 0,
      languages: form.get('languages').split(',').map((x) => x.trim()).filter(Boolean),
      contract_types: form.getAll('contract'), expected_min_pay: Number(form.get('pay')) || null,
      willing_to_relocate: !!form.get('relocate'), preferred_districts: form.getAll('pref').map(Number), cv_path: cvPath,
      updated_at: new Date().toISOString(),
    };
    const skillIds = form.getAll('skill').map(Number);
    const updateSkills = async () => {
      const { error: deleteError } = await sb.from('seeker_skills').delete().eq('user_id', me.id);
      if (deleteError || !skillIds.length) return deleteError;
      const { error: insertError } = await sb.from('seeker_skills').insert(skillIds.map((skill_id) => ({ user_id: me.id, skill_id })));
      return insertError;
    };
    const [detailsResult, skillsError, sensitiveResult] = await Promise.all([
      sb.from('job_seeker_details').upsert(payload),
      updateSkills(),
      sb.from('sensitive_profile_data').upsert({
      user_id: me.id, disability_info: form.get('disability').trim() || null,
      accommodations: form.get('accommodations').trim() || null, background: form.getAll('bg'),
      share_with_employers: !!form.get('share'),
      }),
    ]);
    const saveError = detailsResult.error || skillsError || sensitiveResult.error;
    setSaving(false);
    if (saveError) return notify(saveError.message, true);
    setMe({ ...me, full_name: fullName });
    notify('Profile saved.');
  };

  const check = (name, value, checked, label) => (
    <label className="inline" key={value}><input type="checkbox" name={name} value={value} defaultChecked={checked} /> {label ?? nice(String(value))}</label>
  );
  return (
    <>
      <h1>My profile</h1><p className="muted">A fuller profile gives you better matches.</p>
      <form className="stack" onSubmit={submit}>
        <fieldset><legend>About you</legend><div className="grid2">
          <label>Full name<input name="full_name" defaultValue={me.full_name || ''} required /></label>
          <label>Phone<input name="phone" type="tel" defaultValue={me.phone || ''} /></label>
          <label>District<select name="district_id" defaultValue={D.district_id || ''}><Options list={master.districts} blank="Choose district" /></select></label>
          <label>Highest education<select name="education_level" defaultValue={D.education_level || ''}><Options list={EDU} blank="Choose level" /></select></label>
          <label>Years of work experience<input name="years" type="number" min="0" max="60" defaultValue={D.years_experience ?? 0} /></label>
          <label>Languages (separate with commas)<input name="languages" defaultValue={(D.languages || []).join(', ')} /></label>
        </div></fieldset>
        <fieldset><legend>What you want</legend><div className="checks">{CONTRACTS.map((value) => check('contract', value, (D.contract_types || []).includes(value)))}</div>
          <div className="grid2" style={{ marginTop: 12 }}>
            <label>Lowest monthly pay you would accept (MK)<input name="pay" type="number" min="0" defaultValue={D.expected_min_pay ?? ''} /></label>
            <label>Other districts you would work in<select name="pref" multiple size="5" defaultValue={(D.preferred_districts || []).map(String)}>{master.districts.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
          </div>
          <label className="inline"><input type="checkbox" name="relocate" defaultChecked={D.willing_to_relocate} /> I can move for the right job</label>
        </fieldset>
        <fieldset><legend>Your skills</legend>{cats.map((category) => <div key={category}><h3>{category}</h3><div className="checks">{master.skills.filter((x) => x.category === category).map((x) => check('skill', x.id, details.skills.has(x.id), x.name))}</div></div>)}</fieldset>
        <fieldset><legend>CV or certificates</legend>{D.cv_path && <p>A file is saved. Choose a new one to replace it.</p>}<label>PDF or photo, up to 2 MB<input name="cv" type="file" accept=".pdf,.jpg,.jpeg,.png" /></label></fieldset>
        <fieldset><legend>Private information (optional)</legend>
          <p>Nobody sees this unless you tick the box below. It is never used to rank you lower.</p>
          <label>Disability or health needs at work<textarea name="disability" defaultValue={S.disability_info || ''} /></label>
          <label>Adjustments that would help you<textarea name="accommodations" defaultValue={S.accommodations || ''} /></label>
          <div className="checks">{BACKGROUND.map((value) => check('bg', value, (S.background || []).includes(value)))}</div>
          <label className="inline"><input type="checkbox" name="share" defaultChecked={S.share_with_employers} /> Share this section with employers I apply to</label>
        </fieldset>
        <button className="btn" disabled={saving}>{saving ? 'Saving…' : 'Save profile'}</button>
      </form>
    </>
  );
}

function Recommended({ sb }) {
  const [jobs, setJobs] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    sb.rpc('recommended_jobs').then(({ data, error }) => {
      if (error) setError(error.message); else setJobs(data || []);
    });
  }, []);
  if (error) return <p className="err">{error}</p>;
  return (
    <>
      <h1>Recommended for you</h1>
      <p className="muted">Ranked by how well your skills, education, experience and location fit. <a href="#/profile">Improve your profile</a> for better matches.</p>
      {jobs === null ? <p className="muted">Loading recommendations…</p> : jobs.length ? jobs.map((job) => (
        <JobCard key={job.job_id} job={{ id: job.job_id, title: job.title, employers: { company_name: job.company }, districts: { name: job.district }, contract_type: job.contract_type, closing_date: job.closing_date }} extra={<MatchBlock score={job.score} reasons={job.reasons} />} />
      )) : <p className="empty">No open vacancies yet. Check back soon.</p>}
    </>
  );
}

function Applications({ sb, me }) {
  const [rows, setRows] = useState(null);
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const requestId = useRef(0);

  useEffect(() => {
    const currentRequest = ++requestId.current;
    setRows(null);
    setLoadingMore(false);
    setError('');
    let request = sb.from('applications')
      .select('id,status,match_score,created_at,jobs(id,title,opportunity_type,sectors(name),employers(company_name))')
      .eq('seeker_id', me.id).order('created_at', { ascending: false })
      .range(0, PAGE_SIZE - 1);
    if (status) request = request.eq('status', status);
    request.then(({ data, error: requestError }) => {
      if (currentRequest !== requestId.current) return;
      if (requestError) setError(requestError.message);
      else {
        setRows(data || []);
        setPage(0);
        setHasMore((data || []).length === PAGE_SIZE);
      }
    });
    return () => { requestId.current += 1; };
  }, [me.id, status]);

  const loadMore = async () => {
    const currentRequest = ++requestId.current;
    setLoadingMore(true);
    let request = sb.from('applications')
      .select('id,status,match_score,created_at,jobs(id,title,opportunity_type,sectors(name),employers(company_name))')
      .eq('seeker_id', me.id).order('created_at', { ascending: false })
      .range((page + 1) * PAGE_SIZE, (page + 2) * PAGE_SIZE - 1);
    if (status) request = request.eq('status', status);
    const { data, error: requestError } = await request;
    if (currentRequest === requestId.current) {
      if (requestError) setError(requestError.message);
      else {
        setRows((current) => [...(current || []), ...(data || [])]);
        setPage((current) => current + 1);
        setHasMore((data || []).length === PAGE_SIZE);
      }
      setLoadingMore(false);
    }
  };

  return (
    <>
      <h1>My applications</h1>
      <label className="filter-control">Filter by status
        <select value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">All statuses</option>
          {STAGES.map((stage) => <option key={stage} value={stage}>{nice(stage)}</option>)}
        </select>
      </label>
      {error && <p className="err" role="alert">{error}</p>}
      {rows === null ? <p className="muted">Loading applications…</p> : rows.length ? (
        <>
          <div className="scroll"><table><thead><tr><th>Vacancy</th><th>Employer</th><th>Match</th><th>Status</th><th>Applied</th></tr></thead>
            <tbody>{rows.map((row) => <tr key={row.id}><td>{row.jobs ? <a className="application-job" href={`#/job/${row.jobs.id}`}><JobImage job={row.jobs} compact />{row.jobs.title}</a> : 'Vacancy no longer available'}</td><td>{row.jobs?.employers?.company_name || '—'}</td><td>{row.match_score}%</td><td><span className={`badge status-${row.status}`}>{nice(row.status)}</span></td><td>{new Date(row.created_at).toLocaleDateString()}</td></tr>)}</tbody>
        </table></div>
          {hasMore && <button className="btn ghost" onClick={loadMore} disabled={loadingMore}>{loadingMore ? 'Loading…' : 'Load more applications'}</button>}
        </>
      ) : !error && <p className="empty">No applications in this view. <a href="#/recommended">See jobs matched to you</a>.</p>}
    </>
  );
}

function Company({ sb, me, master, notify }) {
  const [employer, setEmployer] = useState(undefined);
  const [jobs, setJobs] = useState([]);
  const [jobFilter, setJobFilter] = useState('all');
  const [dashboardError, setDashboardError] = useState('');
  const [closingId, setClosingId] = useState(null);

  const load = async () => {
    setDashboardError('');
    const employerResult = await sb.from('employers').select('*').eq('id', me.id).maybeSingle();
    if (employerResult.error) {
      setDashboardError(employerResult.error.message);
      setEmployer(null);
      return;
    }
    setEmployer(employerResult.data || null);
    if (employerResult.data) {
      const result = await sb.from('jobs')
        .select('id,title,status,created_at,opportunity_type,sectors(name),applications(count)')
        .eq('employer_id', me.id)
        .order('created_at', { ascending: false });
      if (result.error) setDashboardError(result.error.message);
      else setJobs(result.data || []);
    }
  };
  useEffect(() => { load(); }, [me.id]);

  const closeJob = async (job) => {
    setClosingId(job.id);
    const { error } = await sb.from('jobs').update({ status: 'closed' }).eq('id', job.id);
    setClosingId(null);
    if (error) return notify(error.message, true);
    notify('Vacancy closed.');
    load();
  };

  const submit = async (event) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const { error } = await sb.from('employers').upsert({
      id: me.id, company_name: form.get('company_name').trim(), org_type: form.get('org_type'),
      sector_id: Number(form.get('sector_id')) || null, district_id: Number(form.get('district_id')) || null,
      description: form.get('description').trim() || null, registration_number: form.get('registration_number').trim() || null,
      accessible_workplace: !!form.get('accessible'), welcomes_disability: !!form.get('welcomes'),
    });
    if (error) return notify(error.message, true);
    notify('Details saved.');
    load();
  };
  if (employer === undefined) return <p className="muted">Loading company…</p>;
  const e = employer || {};
  const visibleJobs = jobs.filter((job) => jobFilter === 'all' || job.status === jobFilter);
  const openCount = jobs.filter((job) => job.status === 'open').length;
  const applicantCount = jobs.reduce((total, job) => total + (job.applications?.[0]?.count || 0), 0);
  return (
    <>
      <h1>My company</h1>
      <p>{!employer ? 'Save your details to ask for verification.' : e.verified ? <><span className="badge ok">Verified</span> You can post vacancies.</> : <><span className="badge">Waiting for approval</span> An admin is checking your registration number.</>}</p>
      <form id="cf" className="stack card" onSubmit={submit}>
        <div className="grid2">
          <label>Organisation name<input name="company_name" defaultValue={e.company_name || ''} required /></label>
          <label>Type<select name="org_type" defaultValue={e.org_type || (me.role === 'government' ? 'government' : 'company')}><Options list={ORGS} /></select></label>
          <label>Sector<select name="sector_id" defaultValue={e.sector_id || ''}><Options list={master.sectors} blank="Choose sector" /></select></label>
          <label>District<select name="district_id" defaultValue={e.district_id || ''}><Options list={master.districts} blank="Choose district" /></select></label>
          <label>Business registration number<input name="registration_number" defaultValue={e.registration_number || ''} /></label>
        </div>
        <label>About the organisation<textarea name="description" defaultValue={e.description || ''} /></label>
        <label className="inline"><input type="checkbox" name="accessible" defaultChecked={e.accessible_workplace} /> Our workplace is accessible to people with disabilities</label>
        <label className="inline"><input type="checkbox" name="welcomes" defaultChecked={e.welcomes_disability} /> We welcome applicants with disabilities</label>
        <button className="btn">Save details</button>
      </form>
      {employer && <>
        <h2>My vacancies</h2><p><a className="btn" href="#/post-job">Post a vacancy</a></p>
        <div className="dashboard-stats" aria-label="Vacancy summary">
          <div className="card"><strong>{openCount}</strong><span>Open vacancies</span></div>
          <div className="card"><strong>{jobs.length}</strong><span>Total vacancies</span></div>
          <div className="card"><strong>{applicantCount}</strong><span>Applications received</span></div>
        </div>
        <label className="filter-control">Show vacancies
          <select value={jobFilter} onChange={(event) => setJobFilter(event.target.value)}>
            <option value="all">All vacancies</option><option value="open">Open</option><option value="closed">Closed</option>
          </select>
        </label>
        {dashboardError && <p className="err" role="alert">{dashboardError}</p>}
        {visibleJobs.length ? <div className="scroll"><table><thead><tr><th>Vacancy</th><th>Status</th><th>Applicants</th><th>Posted</th><th>Actions</th></tr></thead><tbody>{visibleJobs.map((job) => <tr key={job.id}><td className="company-job"><JobImage job={job} compact /><span>{job.title}</span></td><td><span className={`badge status-${job.status}`}>{nice(job.status)}</span></td><td>{job.applications?.[0]?.count ?? 0}</td><td>{new Date(job.created_at).toLocaleDateString()}</td><td className="table-actions"><a href={`#/applicants/${job.id}`}>View applicants</a>{job.status === 'open' && <button className="link" disabled={closingId === job.id} onClick={() => closeJob(job)}>{closingId === job.id ? 'Closing…' : 'Close'}</button>}</td></tr>)}</tbody></table></div> : !dashboardError && <p className="empty">{jobs.length ? 'No vacancies in this filter.' : 'No vacancies yet. Post one to start receiving applications.'}</p>}
      </>}
    </>
  );
}

function Admin({ sb, notify }) {
  const [employers, setEmployers] = useState([]);
  const [reports, setReports] = useState([]);
  const load = async () => {
    const [employerResult, reportResult] = await Promise.all([
      sb.from('employers').select('id,company_name,org_type,registration_number,created_at').eq('verified', false).order('created_at'),
      sb.from('reports').select('id,reason,created_at,jobs(id,title)').eq('status', 'open').order('created_at'),
    ]);
    setEmployers(employerResult.data || []);
    setReports(reportResult.data || []);
  };
  useEffect(() => { load(); }, []);
  const act = async (action, id, reportId) => {
    let error = null;
    if (action === 'approve') ({ error } = await sb.from('employers').update({ verified: true }).eq('id', id));
    if (action === 'close-reported') {
      ({ error } = await sb.from('jobs').update({ status: 'closed' }).eq('id', id));
      if (!error) ({ error } = await sb.from('reports').update({ status: 'actioned' }).eq('id', reportId));
    }
    if (action === 'dismiss') ({ error } = await sb.from('reports').update({ status: 'dismissed' }).eq('id', reportId));
    if (error) return notify(error.message, true);
    notify('Done.');
    load();
  };
  return (
    <>
      <h1>Admin</h1><h2>Employers waiting for verification</h2>
      {employers.length ? employers.map((employer) => <div className="card" key={employer.id}><h3>{employer.company_name}</h3><p className="muted">{nice(employer.org_type)}. Registration number: {employer.registration_number || 'not given'}</p><button className="btn" onClick={() => act('approve', employer.id)}>Approve</button></div>) : <p className="empty">Nobody is waiting.</p>}
      <h2>Reported vacancies</h2>
      {reports.length ? reports.map((report) => <div className="card" key={report.id}><h3>{report.jobs?.title}</h3><p>{report.reason}</p><p><a href={`#/job/${report.jobs?.id}`}>Open vacancy</a></p><button className="btn" onClick={() => act('close-reported', report.jobs?.id, report.id)}>Close vacancy</button> <button className="btn ghost" onClick={() => act('dismiss', null, report.id)}>Dismiss report</button></div>) : <p className="empty">No open reports.</p>}
    </>
  );
}
