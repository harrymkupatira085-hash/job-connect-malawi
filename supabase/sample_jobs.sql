-- Add 60 sample vacancies for local testing.
-- Run this whole script in Supabase SQL Editor after schema.sql.
-- It uses the dedicated sample-employer auth user, creates a verified sample
-- employer record, temporarily bypasses the free-plan insert limit, then
-- restores that employer's original plan.
-- Re-running the script does not add duplicate sample jobs.

begin;

do $$
declare
  seed_employer_id uuid;
  original_plan text;
  sample record;
  district record;
  sample_job_id uuid;
  sample_sector_id int;
  sample_skill_id int;
  sample_title text;
  skill_name text;
  inserted_jobs int := 0;
begin
  select id
    into seed_employer_id
    from auth.users
   where email = 'sample-employer@job-connect-malawi.invalid';

  if seed_employer_id is null then
    raise exception 'The sample employer auth user is missing. Create sample-employer@job-connect-malawi.invalid in Supabase Auth, then run this script again.';
  end if;

  insert into profiles (id, role, full_name)
  values (seed_employer_id, 'employer', 'Job Connect Sample Employer')
  on conflict (id) do update
    set role = 'employer', full_name = 'Job Connect Sample Employer';

  insert into employers (id, company_name, org_type, verified)
  values (seed_employer_id, 'Job Connect Sample Employer', 'company', true)
  on conflict (id) do update
    set company_name = 'Job Connect Sample Employer',
        org_type = 'company',
        verified = true;

  select plan into original_plan
    from employers
   where id = seed_employer_id
   for update;

  if (select count(*) from districts where name in ('Lilongwe', 'Blantyre', 'Mzuzu City', 'Zomba')) <> 4 then
    raise exception 'District seed data is incomplete. Run supabase/schema.sql before this script.';
  end if;

  update employers set plan = 'sponsored' where id = seed_employer_id;

  for sample in
    select * from (values
      ('Customer Service Assistant', 'Retail and trade', 'job', 'full_time', 'MSCE', 0, 180000, 300000, array['Customer service','Communication']::text[], array['Sales','Microsoft Office']::text[], 'Help customers, answer product questions, and record daily sales in a sample retail role.'),
      ('Agriculture Field Assistant', 'Agriculture', 'job', 'full_time', 'Certificate', 1, 220000, 380000, array['Crop farming','Communication']::text[], array['Irrigation','Report writing']::text[], 'Support farmers with crop visits, seasonal records, and basic field demonstrations in a sample agriculture role.'),
      ('Solar Installation Technician', 'Energy and solar', 'job', 'full_time', 'Certificate', 1, 280000, 520000, array['Solar installation','Electrical installation']::text[], array['Customer service','Teamwork']::text[], 'Assist with solar system installation, safe equipment checks, and basic maintenance in a sample technical role.'),
      ('Data Entry Clerk', 'ICT', 'job', 'full_time', 'MSCE', 0, 180000, 320000, array['Data entry','Microsoft Office']::text[], array['Communication','Time management']::text[], 'Enter and check sample records, organize files, and prepare simple spreadsheets in a sample office role.'),
      ('Community Health Assistant', 'Health', 'job', 'full_time', 'MSCE', 1, 220000, 380000, array['Community health work','First aid']::text[], array['Communication','Report writing']::text[], 'Support community outreach, basic health education, and routine activity records in a sample health role.'),
      ('Teaching Assistant', 'Education', 'internship', 'internship', 'MSCE', 0, 150000, 260000, array['Teaching','Communication']::text[], array['Microsoft Office','Teamwork']::text[], 'Assist teachers with classroom preparation, learner activities, and attendance records in a sample placement.'),
      ('Motor Mechanic Assistant', 'Transport and logistics', 'apprenticeship', 'apprenticeship', 'JCE', 0, 180000, 340000, array['Motor mechanics','Time management']::text[], array['Customer service','Teamwork']::text[], 'Help inspect vehicles, organize workshop tools, and learn routine servicing in a sample apprenticeship.'),
      ('Accounts Assistant', 'Finance and banking', 'job', 'full_time', 'Diploma', 1, 260000, 460000, array['Bookkeeping','Microsoft Office']::text[], array['Data entry','Communication']::text[], 'Organize sample invoices, maintain basic ledgers, and prepare routine finance records in a sample office role.'),
      ('Field Project Assistant', 'NGO and development', 'internship', 'internship', 'Diploma', 0, 220000, 400000, array['Project management','Report writing']::text[], array['Communication','Teamwork']::text[], 'Assist with activity planning, community visits, and progress notes in a sample development placement.'),
      ('Bricklayer', 'Construction', 'job', 'casual', 'JCE', 2, 250000, 500000, array['Bricklaying','Teamwork']::text[], array['Time management','Communication']::text[], 'Support a construction crew with masonry tasks, material handling, and safe site routines in a sample role.'),
      ('Hotel Receptionist', 'Hospitality and tourism', 'job', 'full_time', 'MSCE', 0, 180000, 320000, array['Customer service','Communication']::text[], array['Microsoft Office','Time management']::text[], 'Welcome visitors, answer routine questions, and maintain booking records in a sample hospitality role.'),
      ('Delivery Driver', 'Transport and logistics', 'job', 'full_time', 'MSCE', 2, 220000, 420000, array['Driving','Communication']::text[], array['Time management','Customer service']::text[], 'Plan local delivery routes, check dispatch notes, and report vehicle issues in a sample logistics role.'),
      ('Procurement Assistant', 'Public service', 'job', 'full_time', 'Diploma', 1, 260000, 460000, array['Procurement','Microsoft Office']::text[], array['Bookkeeping','Report writing']::text[], 'Organize sample quotations, maintain procurement records, and support routine stock checks in a sample role.'),
      ('Web Support Assistant', 'ICT', 'training', 'internship', 'Certificate', 0, 200000, 380000, array['Web development','Computer repair']::text[], array['Communication','Teamwork']::text[], 'Help update sample web pages, troubleshoot basic computer issues, and document support requests in a sample placement.'),
      ('Tailoring Assistant', 'Manufacturing', 'apprenticeship', 'apprenticeship', 'JCE', 0, 150000, 300000, array['Tailoring','Time management']::text[], array['Communication','Teamwork']::text[], 'Assist with measuring, garment preparation, and machine care in a sample tailoring apprenticeship.')
    ) as template(title, sector_name, opportunity_type, contract_type, min_education, min_experience, min_pay, max_pay, required_skills, nice_skills, description)
  loop
    select id into sample_sector_id from sectors where name = sample.sector_name;
    if sample_sector_id is null then
      raise exception 'Sector "%" is missing. Run supabase/schema.sql before this script.', sample.sector_name;
    end if;

    for district in
      select id, name
        from districts
       where name in ('Lilongwe', 'Blantyre', 'Mzuzu City', 'Zomba')
       order by name
    loop
      sample_title := sample.title || ' - ' || district.name;

      select id into sample_job_id
        from jobs
       where employer_id = seed_employer_id
         and title = sample_title;

      if not found then
        insert into jobs (
          employer_id, title, description, opportunity_type, contract_type,
          district_id, sector_id, min_pay, max_pay, min_education,
          min_experience, positions, closing_date, how_to_apply, status
        ) values (
          seed_employer_id, sample_title,
          'SAMPLE DATA for testing only. This is not a real vacancy; no recruitment is underway. ' || sample.description,
          sample.opportunity_type, sample.contract_type,
          district.id, sample_sector_id, sample.min_pay, sample.max_pay,
          sample.min_education, sample.min_experience, 1, current_date + 45,
          'Sample listing for website testing only. Do not contact the employer about this test data.',
          'open'
        ) returning id into sample_job_id;
        inserted_jobs := inserted_jobs + 1;
      end if;

      foreach skill_name in array sample.required_skills
      loop
        select id into sample_skill_id from skills where name = skill_name;
        if sample_skill_id is null then
          raise exception 'Required skill "%" is missing. Run supabase/schema.sql before this script.', skill_name;
        end if;
        insert into job_skills (job_id, skill_id, required)
        values (sample_job_id, sample_skill_id, true)
        on conflict (job_id, skill_id) do nothing;
      end loop;

      foreach skill_name in array sample.nice_skills
      loop
        select id into sample_skill_id from skills where name = skill_name;
        if sample_skill_id is null then
          raise exception 'Nice-to-have skill "%" is missing. Run supabase/schema.sql before this script.', skill_name;
        end if;
        insert into job_skills (job_id, skill_id, required)
        values (sample_job_id, sample_skill_id, false)
        on conflict (job_id, skill_id) do nothing;
      end loop;
    end loop;
  end loop;

  update employers set plan = original_plan where id = seed_employer_id;
  raise notice 'Added % sample vacancies. Existing sample jobs were left unchanged.', inserted_jobs;
end $$;

commit;
