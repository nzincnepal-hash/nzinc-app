# Google Play: what to enter

Build the files with `android/build.sh`, then upload `nzinc.aab`. Use an **organization** account in NZINC's name.

## Store listing

- **App name:** NZINC
- **Short description:** Projects, meetings, news and ID cards for members of NZINC in Nepal.
- **Full description:**

  > The members' app of the Nepal Zebrafish in Nature Center (NZINC), a research and conservation organization in Chitwan, Nepal.
  >
  > - Read notices and news
  > - Follow projects: details, plan, progress and photos
  > - See coming meetings and answer if you will attend
  > - Find other members and keep your own profile
  > - Print your NZINC ID card, with a code that anyone can scan to check it
  > - Use the app in English or Nepali
  >
  > You need an NZINC member ID to sign in. An NZINC admin creates it for you.

- **Category:** Productivity. **Price:** free. **Ads:** no.
- **Pictures:** `docs/icon-512.png`, a 1024 x 500 banner and phone screenshots taken with the sample sign-in, never with real members.
- **Privacy policy:** https://nzincnepal-hash.github.io/nzinc-app/docs/privacy.html

## App content

- **App access:** all of the app needs a sign-in. ID `DEMO`, password `nzinc-sample`. Note for the reviewer: "Accounts are created by the
  organization. This sample account shows made-up information, and changes are lost when the app is reopened."
- **Target audience:** 18 and over.
- **Content rating:** category "All other app types". Members can share photos and text with each other: yes. Everything else: no.
- **Government, financial or health app:** no.

## Data safety

- Collects data: yes. Shares it with other companies: no (Supabase and GitHub only provide the service).
- Encrypted while sent: yes. People can ask for deletion: yes, https://nzincnepal-hash.github.io/nzinc-app/docs/privacy.html#delete
- For each kind below: collected, not shared, for "App functionality" and "Account management".

| Kind | Required? |
|---|---|
| Name, user ID | Required |
| Email, phone number, address | Optional |
| Health info (blood group on the ID card) | Optional |
| Other personal info (emergency contact, education) | Optional |
| Photos | Optional |
| Other user-generated content (updates, notices, answers to meetings) | Optional |

## Signing

Accept Google's own app signing key when Play offers it. Anyone who installed the direct download must then remove it once before installing from Play.
