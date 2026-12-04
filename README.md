# Job Connect Malawi (MVP)

A realistic first version of the platform in your requirements document. It uses **React**, **Vite**, **Supabase** (Postgres, Auth, Storage), and no AI. Matching is a simple scoring formula written in SQL that anyone can read and change.

## What is in the MVP

| Requirement area | What is built |
|---|---|
| Accounts (FR-1, 2, 5) | Email and password sign-up and login. Roles: job seeker, employer, government, admin |
| Job seeker profile (FR-8 to 17) | District, education, years of experience, languages, skills, preferences, CV upload (private, 2 MB limit) |
| Private information (FR-14, 15, 56) | Disability, adjustments and background kept in a separate table. Employers see it only if the person ticks share and has applied to them. It is never used in scoring |
| Employers (FR-22 to 28) | Company profile, admin verification, post vacancy with must-have and nice-to-have skills, accessibility info, view ranked applicants, move them through stages |
| Matching (FR-36 to 38) | Score out of 100 with plain-language reasons, calculated on the server |
| Government (FR-43, 44) | Government accounts post with a Government tag, opportunity types include internships, apprenticeships, scholarships, training and tenders |
| Safety (FR-61 to 63) | Unverified employers cannot post, vacancies that ask for fees are blocked, one-tap report, admin review |
| Plans (FR-73, simplified) | Free plan allows 3 open vacancies. Admin can switch an employer to `paid` or `sponsored` |
| Admin (FR-78, 79) | Approve employers, handle reports, close scam vacancies |
| Languages (FR-53) | English plus a small Chichewa starter set (needs review by a native speaker) |

### How the score works (out of 100)
Skills 40, education 20, experience 15, location 15, pay and contract preferences 10. Missing must-have skills count double. The code is in `calculate_match` in `supabase/schema.sql`. Talents and languages are left out of the score for now to keep it simple.

## Not in this version (do these later)
Phone one-time code login (needs an SMS provider), SMS/USSD, push notifications, payments (mobile money), interview scheduling, CV builder, skills gap and training directory, offline mode, Play Store release packaging, national ID checks, reviews and trust scores, reject reasons, and analytics dashboards. Add them one at a time after real users try the MVP.

## Setup (about 15 minutes)

1. Create a free project at https://supabase.com.
2. Open **SQL Editor**, paste all of `supabase/schema.sql`, and click **Run**. This creates tables, security rules, the matching function, the private `documents` storage bucket, and the starting data (all districts, sectors and skills).
   If the database is already set up, run `supabase/upgrade_search_and_recommendations.sql` once instead. It fixes matching explanations and adds indexes used by search and paginated lists without recreating tables.
3. Open **Project Settings > API Keys**. Copy the **Project URL** and the **anon/public** or **publishable** key into `web/js/config.js`. Never use a `service_role` or secret key in the website.
4. To test without waiting for email, you can temporarily turn off **Authentication > Providers > Email > Confirm email**. Turn it back on for real user verification.
   For the branded JobLens verification flow:
   - In **Authentication > URL Configuration**, set the Site URL to `https://harrymkupatira085-hash.github.io/job-connect-malawi/` and allow that URL plus `http://localhost:5173/` for local testing.
   - In **Authentication > Email Templates > Confirm signup**, set the subject to `Confirm your JobLens account` and paste `supabase/confirm-signup-template.html` as the message body.
   - To replace Supabase's default sender address/name, configure SMTP with a verified sender address. The website directs confirmation back to JobLens, but the sender identity is controlled by the email provider.
5. Run the React website from the `web` folder:
   ```bash
   cd web
   npm install
   npm run dev
   ```
   Then open the local address printed by Vite (normally http://localhost:5173).
   Do not use VS Code Live Server or open `index.html` directly; React JSX must be served by Vite.
   To create a production build, run `npm run build`.
6. Make yourself admin: sign up in the app, then run this in the SQL Editor (use your email):
   ```sql
   update profiles set role = 'admin' where id = (select id from auth.users where email = 'YOUR_EMAIL');
   ```
   Log out and back in.

### Add sample vacancies for testing

After running `schema.sql` and creating `sample-employer@job-connect-malawi.invalid` under **Authentication > Users**, open `supabase/sample_jobs.sql` in the Supabase SQL Editor and run the whole script. It adds 60 sample vacancies with normal job titles across Lilongwe, Blantyre, Mzuzu City, and Zomba, including required and optional skills. The descriptions identify them as test data. The script verifies the dedicated sample employer, is safe to rerun, and restores that employer's original plan after inserting.

## Test the whole flow
1. Sign up as **Hiring**, save company details, log out.
2. Log in as admin, open **Admin**, approve the employer.
3. Log in as the employer, **Post a vacancy** with some must-have skills.
4. Sign up as **Looking for work**, fill in the profile, open **Recommended** to see scores and reasons, apply.
5. Log in as the employer, open **View applicants** to see the ranking and change the stage.
6. Report the vacancy as a job seeker, then close it from **Admin**.

## Deploy the website

The root `netlify.toml` configures Netlify to build from `web` and publish `web/dist`. Netlify is connected to the repository, but its current team has paused production deploys after reaching its credit limit.

GitHub Actions is configured to publish the website to GitHub Pages whenever changes are pushed to `main`. After the first successful workflow, the public site URL is <https://harrymkupatira085-hash.github.io/job-connect-malawi/>.

## Build and install the Android app

The Android wrapper uses Capacitor. With Node.js, Java 17+, and Android SDK platform 34/build tools installed:

```powershell
cd web
npm install
npm run build
npx cap sync android
cd android
.\gradlew.bat assembleDebug
```

The debug APK is written to `web/android/app/build/outputs/apk/debug/app-debug.apk`. Copy it to the Android phone and open it to install; Android may ask you to allow installs from that file source. This debug build is for testing, not Play Store distribution.

## Job photos

Job cards use locally stored, resized Wikimedia Commons photographs matched to each vacancy's sector or title. They are illustrative and do not represent a specific employer or vacancy. Source and license details are in `web/public/photo-credits.html`; that page is intentionally not linked in the app footer.

## Government accounts and paid plans
Have the office sign up as Hiring, then run:
```sql
update profiles set role = 'government' where id = (select id from auth.users where email = 'OFFICE_EMAIL');
update employers set org_type = 'government', plan = 'sponsored' where id = (select id from auth.users where email = 'OFFICE_EMAIL');
```
Same pattern for a paid employer: `update employers set plan = 'paid' where ...`.

## Folder layout
```
supabase/schema.sql   database, security rules, matching, starting data
web/index.html        Vite page shell
web/src/main.jsx      React entry point
web/src/App.jsx       React screens and Supabase actions
web/css/style.css     light styles, system fonts only (saves data)
web/js/config.js      your Supabase URL and key
```

## Security notes
- Row Level Security is on for every table. The anon key is safe in the browser only because of these rules, so do not turn RLS off.
- The match score is calculated by the database, so users cannot fake it.
- Roles, verification and plans can only be changed by an admin.
- All user text is escaped before it is shown on the page.
- Before launch: check Malawi's data protection requirements with a legal adviser (especially for disability data), turn on email confirmation, set Supabase auth rate limits, and enable backups on a paid Supabase plan.

## Suggested next steps
1. Test with 5 real employers and 20 job seekers.
2. Add phone login and SMS alerts.
3. Add mobile money payments for paid plans.
4. Prepare a signed Android release for distribution through Google Play.
