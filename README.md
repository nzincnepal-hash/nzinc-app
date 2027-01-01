<p align="center">
  <a href="https://app.nzinc.org.np"><img src=".github/images/banner.png" alt="Nepal Zebrafish in Nature Center: the members' app for Android and iPhone" width="100%"></a>
</p>

<p align="center">
  <a href="https://app.nzinc.org.np"><b>Open the app</b></a> ·
  <a href="https://app.nzinc.org.np/docs/nzinc.apk"><b>Download for Android</b></a> ·
  <a href="https://nzinc.org.np">Website</a> ·
  <a href="https://app.nzinc.org.np/docs/privacy.html">Privacy and rules</a> ·
  <a href=".github/SECURITY.md">Security</a>
</p>

# NZINC app

The members' app of Nepal Zebrafish in Nature Center, Bharatpur-7, Chitwan.

One app for iPhone and Android, in English and Nepali: notices and news, projects (details, plan, meetings, progress, photos),
a meeting schedule, member profiles, sign-in with ID and password, and printable ID cards.

<p align="center">
  <img src=".github/images/home.jpg" alt="Home screen with counts of projects, meetings and members" width="30%">
  <img src=".github/images/projects.jpg" alt="Projects screen" width="30%">
  <img src=".github/images/meetings.jpg" alt="Meetings screen" width="30%">
</p>
<p align="center"><sub>Sample information, not real members.</sub></p>

The screens (`docs/`) run on GitHub Pages. Members, photos and sign-in are in a free Supabase project (`supabase/setup.sql`).

| Path | What it holds |
|---|---|
| `docs/` | The app itself: screens, styles, icons, Nepali wording and the Android download |
| `supabase/` | Database setup, access rules, backups and phone alerts |
| `android/` | The Android app's source, build script and Google Play texts |
| `test/` | Tests for the database rules and the Nepali wording |

**For admins:** [Put it online](#put-it-online-for-free) · [Put it on phones](#put-it-on-phones) ·
[First steps](#first-steps-for-the-admin) · [Who can do what](#who-can-do-what) · [Backup and recovery](#backup-limits-and-recovery)

## Put it online for free

1. Sign up at https://supabase.com and create a project named `nzinc` on the **Free** plan. Choose a region near Nepal
   (Mumbai or Singapore) and save the database password somewhere safe.
2. Open `supabase/setup.sql` here on GitHub and use the copy button. In Supabase open **SQL Editor**, paste, and press **Run**.
   If it warns about the query, confirm. The result shows the first ID and password: write them down now.
   Then do the same with `supabase/notices.sql`, which adds notices and news, and then with
   `supabase/cards-and-dates.sql`, which adds notice dates and the signature and QR code on ID cards.
   For phone alerts, run `supabase/alerts.sql`, then deploy `supabase/functions/alerts` with "Verify JWT" off and open
   `https://<project>.supabase.co/functions/v1/alerts` once. Last, run `supabase/replies.sql` for meeting replies, `supabase/backups.sql` for nightly backups and
   `supabase/delete-account.sql` so admins can delete accounts.
3. In Supabase, find the **Project URL** and the **Publishable key** (Project Settings, API Keys) and put them in `docs/config.js`.
   These two are safe to publish. Never put the **secret** or **service_role** key or a password in this repository.
4. In this repository: Settings, Pages, Deploy from a branch, `main`, `/ (root)`, Save.
5. Open https://app.nzinc.org.np/ and sign in.

Optional: in Supabase, Authentication, Sign In / Providers, turn off "Allow new users to sign up". Outsiders who sign up
cannot see or change anything either way.

## Put it on phones

- Android app: https://app.nzinc.org.np/docs/nzinc.apk. Open the download, allow installs from the
  browser when asked, and tap Install. It shows the live app, so changes to the app need no new download.
- iPhone: open https://app.nzinc.org.np/docs/ in Safari, tap Share, then Add to Home Screen.

`android/build.sh` rebuilds the Android app. It needs NZINC's signing key, which must stay out of this repository.
`android/play-store.md` has the texts and answers for Google Play.

## Phone alerts

Each member turns them on once per device: their picture at the top right, then Phone alerts. A new notice (dated in the last
two days) or a coming meeting then alerts every active member, including the person who added it. Android alerts come through
Chrome, because the Android app cannot receive them itself. iPhones need iOS 16.4 or newer and NZINC on the Home Screen.

## Nepali

Each person chooses the language on the sign-in page or in their profile. The Nepali wording is in `docs/ne.js`; correct it
there. What members write is never translated, and ID cards stay in English.

## First steps for the admin

1. Tap NZINC at the top left, then Edit details. Check them and add the phone number and who signs ID cards.
2. Tap Create, then Member, for each person. Give them the ID and password shown.
3. Tap People, then Print all ID cards.

## Who can do what

| | Member | Admin |
|---|---|---|
| See notices, projects, meetings, photos, names, phones, emails | Yes | Yes |
| Say if they will attend a meeting, and see who else will | Yes | Yes, and who has not answered |
| Add photos and progress updates; change or delete their own | Yes | Yes |
| Edit profile and photo, print ID card | Own | Everyone |
| Address, blood group, emergency contact | Own | Everyone |
| Notices, projects, plans, meetings, members, organization details | No | Yes |

Anyone who scans the QR code on an ID card sees the name, position, ID and whether the card is valid, and nothing else.

## Backup, limits and recovery

- `supabase/backups.sql` keeps a copy of the information every night for 30 days. To bring back something that was deleted, find its
  id with `select x->>'id', x->>'title' from private.backups, jsonb_array_elements(data->'projects') x where day = '2027-01-31';`
  then run `select private.bring_back('2027-01-31', 'projects', 12);` in the SQL Editor (also `meetings` and `notices`).
  Deleted photo files cannot be brought back.
- **Those copies are lost if the Supabase project is lost.** Once a month, an admin should tap NZINC, then Download backup. The file holds all
  members' private details, so keep it safe. It does not include photos.
- The free plan has about 1 GB for photos, roughly 5,000. It pauses after about a week without use: an admin then signs in
  to Supabase and restores the project. Nothing is lost.
- Admin locked out: run `select private.set_password((select user_id from members where id = 1), 'a-new-password');`
  in the Supabase SQL Editor.

## Test

With Docker running, in an empty folder: `npx supabase init`, `npx supabase start`, then run `setup.sql`, `notices.sql`, `cards-and-dates.sql`, `alerts.sql`, `replies.sql` and `backups.sql` with `psql -1 -f`
on the database address it prints. Then:

```bash
SUPABASE_KEY=<publishable key> ADMIN_PASSWORD=<from setup.sql> node --test
```

## Contact

[nzincnepal@gmail.com](mailto:nzincnepal@gmail.com) · © 2026–2027 Nepal Zebrafish in Nature Center (NZINC). All rights reserved.
