# Days Off

A small, installable web app for planning annual leave: allowance, trips, a year calendar, bank holidays and places. Built as plain HTML, CSS and JavaScript (no build step) and served by GitHub Pages.

## How it's protected

- Everything personal is encrypted with AES-256-GCM. The key is derived from the passcode with PBKDF2-SHA256 (600,000 rounds). Nothing readable is stored in this repo.
- `vault.json` holds the encrypted starting data and, once set up, the encrypted sync key.
- "Remember this device" keeps the derived key on that phone so it opens without the passcode. Turn it off in Settings, or use **Lock now**.
- A 6-digit passcode keeps casual visitors out, but it is not strong against a determined attacker with the encrypted files. Don't store anything here you'd mind being read.

## Sync

Edits are saved on the phone first, then synced to an encrypted `data.json` in a separate **private** repo through the GitHub API. Two phones editing at once are merged trip by trip; the newest change to each trip wins.

To switch sync on (one time, by whoever manages the app):

1. On GitHub, create a fine-grained personal access token with **Repository access: only the private data repo** and **Repository permissions → Contents: Read and write**.
2. In the app: Settings → **Set up sync** → paste the token → **Connect**.
3. Copy the setup code it shows and paste it into `vault.json` as the value of `"sync"`, in quotes: `"sync": "eyJpdiI6…"`. Every phone picks it up the next time it opens.

## Files

- `index.html`, `css/app.css`: page and styles (fonts: Funnel Display and Funnel Sans).
- `js/leave.js`: leave maths (working days, bank holidays, half days, bridge ideas).
- `js/store.js`: encrypted local cache, merge and GitHub sync.
- `js/views.js`, `js/ui.js`, `js/main.js`: screens, sheets, motion and the passcode screen.
- `sw.js`: offline support.
- `.github/workflows/pages.yml`: publishes the site on every push to `main`. It stamps the commit id into `sw.js` and `js/main.js` and writes `version.json`; open copies of the app compare against it and offer "New version ready". Run locally, the id stays `__BUILD__` and the check is off.
