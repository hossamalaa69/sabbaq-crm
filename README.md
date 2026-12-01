# AI Tutor · Sales CRM

One-page CRM for the Private Teachers leads. It has a login popup, live KPIs and charts,
editable statuses and meeting times, and an activity log. The page refreshes itself every 10 seconds,
so anyone who has it open sees changes almost live.

There's no database. All data is one JSON file (`crm-data.json`) in a **secret GitHub Gist**.
A small Vercel function (`api/clients.js`) reads and writes that file, and it checks the login on every request.

## Deploy to Vercel (≈5 minutes)

1. **Create the gist:** go to https://gist.github.com, create a **secret** gist with a file named
   `crm-data.json` containing `{}`, then save it. The gist ID is the last part of its URL.
2. **Create a token:** GitHub → Settings → Developer settings → Personal access tokens → *Tokens (classic)* →
   generate one with **only** the `gist` scope.
3. **Deploy:** push this folder to a GitHub repo and import it in Vercel (Framework preset: **Other**, no build command).
4. **Environment variables:** in Vercel → Project → Settings → Environment Variables, add:
   - `GITHUB_TOKEN` = the token
   - `GIST_ID` = the gist ID
   - `APP_USER` / `APP_PASSWORD` (optional; the defaults are `sabbaq` / `sabbaq-pwd`)

   Then **redeploy**.

On the first request the gist is filled automatically from `lib/seed.json`, which holds the 41 clients imported from the Excel sheet.
The gist's *Revisions* tab keeps a full history of every change.

## Run locally

```
npm run dev      # http://localhost:3000, stores data in .data/db.json when the gist env vars are missing
```

## Notes

- Statuses: New, Contacted, Not Reachable, Scheduled, Meeting Done, No-Show, Cancelled, Interested, Not Interested, Won.
- Picking **Scheduled** asks for a meeting date. Setting a meeting date on a New or Contacted client switches it to Scheduled.
- Meetings whose time has passed while the client is still *Scheduled* show up under **Needs update**.
- Two saves at the very same second can overwrite each other. That's fine for a small team, but this isn't built for heavy concurrent use.
- To reset all data, put `{}` back into the gist file.
