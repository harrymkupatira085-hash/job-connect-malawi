-- Apply this once to an existing database after deploying the matching/search updates.
-- Safe to re-run.

create index if not exists jobs_open_created_at_idx
  on jobs (created_at desc) where status = 'open';
create index if not exists jobs_open_closing_idx
  on jobs (closing_date asc, created_at desc) where status = 'open';
create index if not exists jobs_open_pay_idx
  on jobs (max_pay desc nulls last, created_at desc) where status = 'open';
create index if not exists jobs_open_district_idx
  on jobs (district_id) where status = 'open';
create index if not exists jobs_open_contract_idx
  on jobs (contract_type) where status = 'open';
create index if not exists jobs_open_opportunity_idx
  on jobs (opportunity_type) where status = 'open';
create index if not exists jobs_open_sector_idx
  on jobs (sector_id) where status = 'open';
create index if not exists applications_seeker_created_idx
  on applications (seeker_id, created_at desc);
create index if not exists applications_job_score_idx
  on applications (job_id, match_score desc, created_at desc);

create or replace function calculate_match(p_user uuid, p_job uuid) returns jsonb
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
