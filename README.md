# NZINC app

Nepal Zebrafish in Nature Center, Bharatpur-7, Chitwan.

One app for iPhone and Android: projects (details, plan, meetings, progress, photos), a meeting schedule,
member profiles, sign-in with ID and password, and printable ID cards.

## Try it on a computer

Install Node.js 22.13 or newer, open a terminal in this folder and run:

```bash
npm start
```

The first start prints an admin ID and password. Open http://localhost:3000 and sign in.

## Put it online with Render

`render.yaml` sets up the server, the persistent disk and HTTPS for you.

1. This code is in https://github.com/nzincnepal-hash/nzinc-app. Never put passwords, member data or ID documents in it.
2. Sign up at https://render.com with the `nzincnepal-hash` GitHub account and add a payment card.
3. Choose New, then Blueprint, and pick the repository.
4. Enter a strong `ADMIN_PASSWORD` when asked (12 characters or more), then Apply.
5. Open the web address Render shows. Sign in with ID `NZINC-0001` and that password.

To use app.nzinc.org.np: in Render open the service, Settings, Custom Domains, and add `app.nzinc.org.np`.
Then create the CNAME record Render shows, where the nzinc.org.np domain is managed.

Any other host that runs a Dockerfile also works. Attach a persistent disk at `/data`: without it, every restart
deletes all data. Run one copy only.

## Put it on phones

- iPhone: open the address in Safari, tap Share, then Add to Home Screen.
- Android: open the address in Chrome, tap the menu, then Install app or Add to Home screen.

## First steps for the admin

1. Tap NZINC at the top left, then Edit details. Check them and add the phone number and who signs ID cards.
2. Tap Create, then Member, for each person. Give them the ID and password shown.
3. Tap People, then Print all ID cards.

## Who can do what

| | Member | Admin |
|---|---|---|
| See projects, meetings, photos, names, phones, emails | Yes | Yes |
| Add photos and progress updates; change or delete their own | Yes | Yes |
| Edit profile and photo, print ID card | Own | Everyone |
| Address, blood group, emergency contact | Own | Everyone |
| Projects, plans, meetings, members, organization details | No | Yes |

## Backup and recovery

- Stop the app and copy the whole data folder (`/data` online, `data` on a computer). It holds everything.
- Admin locked out: run `node server.js reset-password 1` on the server.
- Run the tests with `npm test`.
