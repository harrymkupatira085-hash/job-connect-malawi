-- Job Connect Malawi: Supabase schema
-- Run this whole file once in Supabase > SQL Editor.

-- ============ 1. Master data ============
create table districts (id serial primary key, name text unique not null, region text not null);
create table sectors   (id serial primary key, name text unique not null);
create table skills    (id serial primary key, name text unique not null, category text not null);

-- ============ 2. People ============
create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'job_seeker' check (role in ('job_seeker','employer','government','admin')),
  full_name text not null default '',
  phone text,
  created_at timestamptz not null default now()
);

create table job_seeker_details (
  user_id uuid primary key references profiles(id) on delete cascade,
  district_id int references districts(id),
  education_level text check (education_level in ('PSLCE','JCE','MSCE','Certificate','Diploma','Degree','Masters')),
  years_experience int not null default 0 check (years_experience >= 0),
  languages text[] not null default '{}',
  contract_types text[] not null default '{}',
  expected_min_pay int,
  willing_to_relocate boolean not null default false,
  preferred_districts int[] not null default '{}',
  cv_path text,
  updated_at timestamptz not null default now()
);

create table seeker_skills (
  user_id uuid references profiles(id) on delete cascade,
  skill_id int references skills(id) on delete cascade,
  primary key (user_id, skill_id)
);

-- Kept in its own table so it can have stricter access. Never used for ranking.
create table sensitive_profile_data (
  user_id uuid primary key references profiles(id) on delete cascade,
  disability_info text,
  accommodations text,
  background text[] not null default '{}',
  share_with_employers boolean not null default false
);

-- ============ 3. Employers, jobs, applications ============
create table employers (
  id uuid primary key references profiles(id) on delete cascade,
  company_name text not null,
  org_type text not null default 'company' check (org_type in ('company','ngo','government','school','hospital','farm_or_cooperative')),
  sector_id int references sectors(id),
  district_id int references districts(id),
  description text,
  registration_number text,
  accessible_workplace boolean not null default false,
  welcomes_disability boolean not null default false,
  verified boolean not null default false,
  plan text not null default 'free' check (plan in ('free','paid','sponsored')),
  created_at timestamptz not null default now()
);

create table jobs (
  id uuid primary key default gen_random_uuid(),
  employer_id uuid not null references employers(id) on delete cascade,
  title text not null,
  description text not null,
  opportunity_type text not null default 'job' check (opportunity_type in ('job','internship','apprenticeship','scholarship','training','tender')),
  contract_type text not null default 'full_time' check (contract_type in ('full_time','part_time','casual','internship','apprenticeship','other')),
  district_id int references districts(id),
  sector_id int references sectors(id),
  min_pay int, max_pay int,
  min_education text check (min_education in ('PSLCE','JCE','MSCE','Certificate','Diploma','Degree','Masters')),
  min_experience int not null default 0,
  positions int not null default 1,
  closing_date date,
  how_to_apply text,
  status text not null default 'open' check (status in ('open','closed')),
  is_government boolean not null default false,
  created_at timestamptz not null default now()
);
create index on jobs (status, closing_date);
create index on jobs (employer_id);
create index if not exists jobs_open_created_at_idx on jobs (created_at desc) where status = 'open';
create index if not exists jobs_open_closing_idx on jobs (closing_date asc, created_at desc) where status = 'open';
create index if not exists jobs_open_pay_idx on jobs (max_pay desc nulls last, created_at desc) where status = 'open';
create index if not exists jobs_open_district_idx on jobs (district_id) where status = 'open';
create index if not exists jobs_open_contract_idx on jobs (contract_type) where status = 'open';
create index if not exists jobs_open_opportunity_idx on jobs (opportunity_type) where status = 'open';
create index if not exists jobs_open_sector_idx on jobs (sector_id) where status = 'open';

create table job_skills (
  job_id uuid references jobs(id) on delete cascade,
  skill_id int references skills(id) on delete cascade,
  required boolean not null default true,  -- true = must have, false = nice to have
  primary key (job_id, skill_id)
);

create table applications (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references jobs(id) on delete cascade,
  seeker_id uuid not null references profiles(id) on delete cascade,
  status text not null default 'applied' check (status in ('applied','shortlisted','interview','offer','hired','rejected')),
  cover_note text,
  match_score int not null default 0,
  match_reasons jsonb not null default '[]',
  created_at timestamptz not null default now(),
  unique (job_id, seeker_id)
);
create index if not exists applications_seeker_created_idx on applications (seeker_id, created_at desc);
create index if not exists applications_job_score_idx on applications (job_id, match_score desc, created_at desc);

create table reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references profiles(id) on delete cascade,
  job_id uuid not null references jobs(id) on delete cascade,
  reason text not null,
  status text not null default 'open' check (status in ('open','actioned','dismissed')),
  created_at timestamptz not null default now()
);

-- ============ 4. Helper functions ============
create function is_admin() returns boolean
language sql stable security definer set search_path = public as
$$ select exists (select 1 from profiles where id = auth.uid() and role = 'admin') $$;

create function employer_has_applicant(p_seeker uuid) returns boolean
language sql stable security definer set search_path = public as
$$ select exists (
     select 1 from applications a join jobs j on j.id = a.job_id
     where a.seeker_id = p_seeker and j.employer_id = auth.uid()) $$;

create function edu_rank(e text) returns int language sql immutable as $$
  select case e when 'PSLCE' then 1 when 'JCE' then 2 when 'MSCE' then 3 when 'Certificate' then 4
                when 'Diploma' then 5 when 'Degree' then 6 when 'Masters' then 7 else 0 end $$;

-- ============ 5. Rules-based matching (no AI) ============
-- Score out of 100: skills 40, education 20, experience 15, location 15, preferences 10.
-- Disability and background are NEVER read here, so they cannot lower anyone's score.
create function calculate_match(p_user uuid, p_job uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  d job_seeker_details%rowtype; j jobs%rowtype;
  must_total int; must_hit int; nice_total int; nice_hit int;
  s_skills numeric := 0; s_edu numeric := 0; s_exp numeric := 0; s_loc numeric := 0; s_pref numeric := 0;
  reasons text[] := '{}'; dname text;
begin
  select * into d from job_seeker_details where user_id = p_user;
  select * into j from jobs where id = p_job;
  if d.user_id is null or j.id is null then
    return jsonb_build_object('score', 0, 'reasons', '[]'::jsonb);
  end if;

  select count(*) filter (where js.required),
         count(*) filter (where js.required and ss.skill_id is not null),
         count(*) filter (where not js.required),
         count(*) filter (where not js.required and ss.skill_id is not null)
    into must_total, must_hit, nice_total, nice_hit
    from job_skills js
    left join seeker_skills ss on ss.skill_id = js.skill_id and ss.user_id = p_user
   where js.job_id = p_job;

  if must_total + nice_total = 0 then s_skills := 40;
  else s_skills := 40 * (2 * must_hit + nice_hit)::numeric / (2 * must_total + nice_total);
  end if;
  if must_total > 0 then reasons := array_append(reasons, format('Matches %s of %s required skills', must_hit, must_total)); end if;
  if nice_hit > 0 then reasons := array_append(reasons, format('Has %s of %s helpful skills', nice_hit, nice_total)); end if;

  if j.min_education is null then s_edu := 20;
  elsif edu_rank(d.education_level) >= edu_rank(j.min_education) then
    s_edu := 20; reasons := array_append(reasons, 'Education meets the ' || j.min_education || ' requirement');
  elsif edu_rank(d.education_level) = edu_rank(j.min_education) - 1 then s_edu := 10;
  end if;

  if j.min_experience = 0 then s_exp := 15;
  else
    s_exp := 15 * least(1, d.years_experience::numeric / j.min_experience);
    if d.years_experience >= j.min_experience then
      reasons := array_append(reasons, format('%s years of experience (needs %s)', d.years_experience, j.min_experience));
    end if;
  end if;

  if j.district_id is null then s_loc := 15;
  elsif j.district_id = d.district_id then
    s_loc := 15; select name into dname from districts where id = j.district_id;
    reasons := array_append(reasons, 'Based in ' || dname);
  elsif j.district_id = any (d.preferred_districts) then
    s_loc := 15; reasons := array_append(reasons, 'In a district you prefer');
  elsif d.willing_to_relocate then
    s_loc := 7; reasons := array_append(reasons, 'You said you can relocate');
  end if;

  if cardinality(d.contract_types) = 0 or j.contract_type = any (d.contract_types) then
    s_pref := s_pref + 5;
    if cardinality(d.contract_types) > 0 then reasons := array_append(reasons, 'Contract type you want'); end if;
  end if;
  if d.expected_min_pay is null or j.max_pay is null or j.max_pay >= d.expected_min_pay then
    s_pref := s_pref + 5;
  end if;

  return jsonb_build_object(
    'score', round(s_skills + s_edu + s_exp + s_loc + s_pref)::int,
    'reasons', to_jsonb(reasons));
end $$;
revoke all on function calculate_match(uuid, uuid) from public, anon, authenticated;

create function recommended_jobs()
returns table (job_id uuid, title text, company text, district text, contract_type text,
               closing_date date, score int, reasons jsonb)
language sql stable security definer set search_path = public as $$
  select j.id, j.title, e.company_name, d.name, j.contract_type, j.closing_date,
         (m ->> 'score')::int, m -> 'reasons'
    from jobs j
    join employers e on e.id = j.employer_id and e.verified
    left join districts d on d.id = j.district_id
    cross join lateral calculate_match(auth.uid(), j.id) m
   where auth.uid() is not null and j.status = 'open'
     and (j.closing_date is null or j.closing_date >= current_date)
   order by (m ->> 'score')::int desc, j.created_at desc
   limit 50 $$;

-- ============ 6. Triggers ============
create function handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, role, full_name, phone) values (
    new.id,
    case when new.raw_user_meta_data ->> 'role' = 'employer' then 'employer' else 'job_seeker' end,
    coalesce(new.raw_user_meta_data ->> 'full_name', ''),
    new.raw_user_meta_data ->> 'phone');
  return new;
end $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function handle_new_user();

-- Only admins can change roles, verification or plans (the SQL editor has no auth.uid(), so it is allowed).
create function protect_role() returns trigger language plpgsql as $$
begin
  if new.role is distinct from old.role and auth.uid() is not null and not is_admin() then
    raise exception 'You cannot change your role';
  end if;
  return new;
end $$;
create trigger protect_role before update on profiles for each row execute function protect_role();

create function protect_employer_flags() returns trigger language plpgsql as $$
begin
  if (new.verified is distinct from old.verified or new.plan is distinct from old.plan)
     and auth.uid() is not null and not is_admin() then
    raise exception 'Only an admin can change verification or plan';
  end if;
  return new;
end $$;
create trigger protect_employer_flags before update on employers for each row execute function protect_employer_flags();

-- No-fees rule + government flag
create function check_job_content() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (coalesce(new.title,'') || ' ' || coalesce(new.description,'') || ' ' || coalesce(new.how_to_apply,''))
     ~* '((registration|application|processing|administration|interview|training) fee)|pay (a )?fee|pay to apply|deposit to apply|send (us )?(money|mpamba|airtel)' then
    raise exception 'Vacancies that ask applicants to pay money are not allowed';
  end if;
  new.is_government := exists (select 1 from profiles where id = new.employer_id and role = 'government');
  return new;
end $$;
create trigger check_job_content before insert or update of title, description, how_to_apply on jobs
  for each row execute function check_job_content();

-- Free plan: 3 open vacancies at a time
create function enforce_free_plan() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'open'
     and (select plan from employers where id = new.employer_id) = 'free'
     and (select count(*) from jobs where employer_id = new.employer_id and status = 'open') >= 3 then
    raise exception 'The free plan allows 3 open vacancies. Close one first, or ask us about a paid plan.';
  end if;
  return new;
end $$;
create trigger enforce_free_plan before insert on jobs for each row execute function enforce_free_plan();

-- Applications: score is computed by the server, so nobody can fake it
create function applications_before_insert() returns trigger language plpgsql security definer set search_path = public as $$
declare j jobs%rowtype; m jsonb;
begin
  select * into j from jobs where id = new.job_id;
  if j.id is null or j.status <> 'open' or (j.closing_date is not null and j.closing_date < current_date) then
    raise exception 'This vacancy is closed';
  end if;
  if not exists (select 1 from job_seeker_details where user_id = new.seeker_id) then
    raise exception 'Please complete your profile before applying';
  end if;
  m := calculate_match(new.seeker_id, new.job_id);
  new.match_score := (m ->> 'score')::int;
  new.match_reasons := m -> 'reasons';
  new.status := 'applied';
  return new;
end $$;
create trigger applications_before_insert before insert on applications
  for each row execute function applications_before_insert();

create function applications_before_update() returns trigger language plpgsql as $$
begin
  if auth.uid() is not null then
    new.job_id := old.job_id; new.seeker_id := old.seeker_id;
    new.match_score := old.match_score; new.match_reasons := old.match_reasons;
  end if;
  return new;
end $$;
create trigger applications_before_update before update on applications
  for each row execute function applications_before_update();

-- ============ 7. Row Level Security ============
alter table districts enable row level security;
alter table sectors enable row level security;
alter table skills enable row level security;
alter table profiles enable row level security;
alter table job_seeker_details enable row level security;
alter table seeker_skills enable row level security;
alter table sensitive_profile_data enable row level security;
alter table employers enable row level security;
alter table jobs enable row level security;
alter table job_skills enable row level security;
alter table applications enable row level security;
alter table reports enable row level security;

create policy "read master" on districts for select using (true);
create policy "read master" on sectors   for select using (true);
create policy "read master" on skills    for select using (true);

create policy "profiles read" on profiles for select
  using (id = auth.uid() or is_admin() or employer_has_applicant(id));
create policy "profiles update own" on profiles for update
  using (id = auth.uid()) with check (id = auth.uid());

create policy "details read" on job_seeker_details for select
  using (user_id = auth.uid() or employer_has_applicant(user_id));
create policy "details write" on job_seeker_details for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "seeker skills read" on seeker_skills for select
  using (user_id = auth.uid() or employer_has_applicant(user_id));
create policy "seeker skills write" on seeker_skills for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "sensitive own" on sensitive_profile_data for all
  using (user_id = auth.uid()) with check (user_id = auth.uid());
create policy "sensitive shared" on sensitive_profile_data for select
  using (share_with_employers and employer_has_applicant(user_id));

create policy "employers read" on employers for select
  using (verified or id = auth.uid() or is_admin());
create policy "employers insert" on employers for insert
  with check (id = auth.uid() and exists (select 1 from profiles where id = auth.uid() and role in ('employer','government')));
create policy "employers update" on employers for update
  using (id = auth.uid() or is_admin());

create policy "jobs read" on jobs for select using (
  (status = 'open' and exists (select 1 from employers e where e.id = employer_id and e.verified))
  or employer_id = auth.uid() or is_admin());
create policy "jobs insert" on jobs for insert
  with check (employer_id = auth.uid() and exists (select 1 from employers e where e.id = auth.uid() and e.verified));
create policy "jobs update" on jobs for update using (employer_id = auth.uid() or is_admin());
create policy "jobs delete" on jobs for delete using (employer_id = auth.uid() or is_admin());

create policy "job skills read" on job_skills for select using (exists (select 1 from jobs j where j.id = job_id));
create policy "job skills write" on job_skills for all
  using (exists (select 1 from jobs j where j.id = job_id and j.employer_id = auth.uid()))
  with check (exists (select 1 from jobs j where j.id = job_id and j.employer_id = auth.uid()));

create policy "applications read" on applications for select using (
  seeker_id = auth.uid() or is_admin()
  or exists (select 1 from jobs j where j.id = job_id and j.employer_id = auth.uid()));
create policy "applications insert" on applications for insert with check (seeker_id = auth.uid());
create policy "applications update" on applications for update
  using (exists (select 1 from jobs j where j.id = job_id and j.employer_id = auth.uid()));

create policy "reports insert" on reports for insert with check (reporter_id = auth.uid());
create policy "reports read" on reports for select using (reporter_id = auth.uid() or is_admin());
create policy "reports update" on reports for update using (is_admin());

-- ============ 8. Private file storage (CVs, certificates) ============
insert into storage.buckets (id, name, public, file_size_limit)
values ('documents', 'documents', false, 2097152) on conflict (id) do nothing;

create policy "own documents" on storage.objects for all to authenticated
  using (bucket_id = 'documents' and (storage.foldername(name))[1] = auth.uid()::text)
  with check (bucket_id = 'documents' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "employers read applicant documents" on storage.objects for select to authenticated
  using (bucket_id = 'documents' and employer_has_applicant(((storage.foldername(name))[1])::uuid));

-- ============ 9. Starting data ============
insert into districts (name, region) values
 ('Chitipa','Northern'),('Karonga','Northern'),('Likoma','Northern'),('Mzimba','Northern'),('Mzuzu City','Northern'),('Nkhata Bay','Northern'),('Rumphi','Northern'),
 ('Dedza','Central'),('Dowa','Central'),('Kasungu','Central'),('Lilongwe','Central'),('Mchinji','Central'),('Nkhotakota','Central'),('Ntcheu','Central'),('Ntchisi','Central'),('Salima','Central'),
 ('Balaka','Southern'),('Blantyre','Southern'),('Chikwawa','Southern'),('Chiradzulu','Southern'),('Machinga','Southern'),('Mangochi','Southern'),('Mulanje','Southern'),('Mwanza','Southern'),('Neno','Southern'),('Nsanje','Southern'),('Phalombe','Southern'),('Thyolo','Southern'),('Zomba','Southern');

insert into sectors (name) values
 ('Agriculture'),('Education'),('Health'),('ICT'),('Construction'),('Retail and trade'),('Hospitality and tourism'),
 ('Manufacturing'),('Finance and banking'),('NGO and development'),('Transport and logistics'),('Public service'),
 ('Security'),('Energy and solar'),('Other');

insert into skills (name, category) values
 ('Electrical installation','Trades'),('Plumbing','Trades'),('Carpentry','Trades'),('Welding','Trades'),('Bricklaying','Trades'),
 ('Tailoring','Trades'),('Motor mechanics','Trades'),('Solar installation','Trades'),('CCTV and security systems','Trades'),('Driving','Trades'),
 ('Microsoft Office','Digital'),('Data entry','Digital'),('Web development','Digital'),('Graphic design','Digital'),('Social media marketing','Digital'),('Computer repair','Digital'),
 ('Bookkeeping','Business'),('Customer service','Business'),('Sales','Business'),('Project management','Business'),('Report writing','Business'),('Procurement','Business'),('Teaching','Business'),
 ('Nursing','Health'),('Community health work','Health'),('First aid','Health'),
 ('Crop farming','Agriculture'),('Livestock','Agriculture'),('Irrigation','Agriculture'),
 ('Communication','Soft skills'),('Leadership','Soft skills'),('Teamwork','Soft skills'),('Time management','Soft skills');

-- To make yourself an admin (after signing up in the app), run:
--   update profiles set role = 'admin' where id = (select id from auth.users where email = 'YOUR_EMAIL');
