# MogHub

```
moghub/
  docs/            the website (GitHub Pages)
    index.html
    styles.css
    app.js
    config.js      <- your settings
  worker/          the server (Cloudflare Worker + D1 database)
    src/index.js
    schema.sql
    wrangler.toml  <- your settings
```

Everything people create (accounts, photos, votes, reports) is stored in your Cloudflare D1 database.
The browser only remembers the login token and the vote timer.

**Time needed:** about 30 minutes. **Cost:** the free plans are enough to start.

---

## 0. What you need

1. A GitHub account: https://github.com/signup
2. A Cloudflare account: https://dash.cloudflare.com/sign-up (verify your email)
3. Node.js (LTS): https://nodejs.org

Unzip the project and open PowerShell in the `moghub` folder
(in File Explorer: open the folder, type `powershell` in the address bar, press Enter).

---

## 1. Put the server on Cloudflare

Go into the server folder:

```powershell
cd worker
```

Log in to Cloudflare (a browser window opens, click **Allow**):

```powershell
npx.cmd wrangler login
```

If it asks to install wrangler, answer `y`.

Create the database:

```powershell
npx.cmd wrangler d1 create moghub
```

It prints a `database_id` (a long code with dashes). Open `worker/wrangler.toml` in Notepad and
replace `PASTE-YOUR-DATABASE-ID-HERE` with it. If it offers to edit the file for you, say no,
otherwise you get a second database block.

In the same file, replace `YOUR-GITHUB-NAME` with your GitHub username, **in lowercase**.
Save.

Create the tables:

```powershell
npx.cmd wrangler d1 execute moghub --remote --file=schema.sql
```

Publish the server:

```powershell
npx.cmd wrangler deploy
```

The first time, it may ask you to pick a `workers.dev` subdomain. At the end it prints your
server address, like `https://moghub-api.something.workers.dev`. **Copy it.**

Set the secret that protects passwords. First make a long random value:

```powershell
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Copy the output, then run this and paste it when asked:

```powershell
npx.cmd wrangler secret put PEPPER
```

Save that value in a password manager. **Never put it on GitHub and never change it**:
changing it means nobody can log in any more.

---

## 2. Connect the website to the server

Open `docs/config.js` in Notepad:

- `apiUrl`: the server address you copied.
- `contact`: an email address for questions and removal requests. It is public, so make a
  separate one for the site.

Save.

---

## 3. Put the website on GitHub Pages

Easiest way, without Git:

1. On GitHub click **+** (top right) -> **New repository**.
2. Name it `moghub`, choose **Public**, click **Create repository**.
3. Click **uploading an existing file**.
4. Drag the `docs` folder, the `worker` folder and `README.md` into the page.
   Do **not** upload a `node_modules`, `.wrangler` or `.dev.vars` if you have them.
5. Click **Commit changes**.
6. Go to **Settings** -> **Pages**.
7. Under *Build and deployment* choose **Deploy from a branch**, branch **main**, folder **/docs**, **Save**.
8. Wait a minute or two. Your site is at `https://YOUR-GITHUB-NAME.github.io/moghub/`

---

## 4. Check that it works

Open your site and go through this:

- [ ] The leaderboard says nobody is on it yet (not "Can't reach the server")
- [ ] Create an account. It says you are a **Spectator**
- [ ] Add a photo, then **Join the leaderboard**
- [ ] Open the site in a private window and vote for yourself there, without logging in
- [ ] The vote shows up, and a 12 hour timer starts
- [ ] Log out and log in again

**"Can't reach the server"?** Check these two:

1. `apiUrl` in `docs/config.js` is exactly your worker address.
2. `ALLOWED_ORIGINS` in `worker/wrangler.toml` is exactly `https://yourname.github.io`
   (lowercase, no `/moghub`, no `/` at the end). After changing it run `npx.cmd wrangler deploy` again.

To see server errors live: `npx.cmd wrangler tail`

---

## 5. Your own domain (optional)

1. Buy a domain (Cloudflare sells them under **Domain Registration**).
2. GitHub: **Settings -> Pages -> Custom domain**, enter for example `moghub.com`, save.
3. Cloudflare: **DNS -> Records**, add the records GitHub lists at
   https://docs.github.com/pages/configuring-a-custom-domain-for-your-github-pages-site
   Set them to **DNS only** (grey cloud) until GitHub has issued the certificate, then tick **Enforce HTTPS**.
4. Add the new address to `ALLOWED_ORIGINS` (for example
   `https://moghub.com,https://www.moghub.com`) and run `npx.cmd wrangler deploy`.

---

## Running your site

Run these in the `worker` folder. You can also paste the SQL into
**Cloudflare dashboard -> Storage & Databases -> D1 -> moghub -> Console**.

**Read reports** (check this regularly):

```powershell
npx.cmd wrangler d1 execute moghub --remote --command "SELECT u.name, r.reason, COUNT(*) AS times FROM reports r JOIN users u ON u.id = r.target_id GROUP BY u.name, r.reason ORDER BY times DESC"
```

**Block someone** (removes them from the board and deletes their photo). Replace `NAME`:

```powershell
npx.cmd wrangler d1 execute moghub --remote --command "UPDATE users SET banned = 1, listed = 0, photo = NULL, photo_key = NULL WHERE name = 'NAME'"
```

**Delete an account completely** (also for someone who forgot their password). Replace `NAME`:

```powershell
npx.cmd wrangler d1 execute moghub --remote --command "DELETE FROM sessions WHERE user_id IN (SELECT id FROM users WHERE name = 'NAME'); DELETE FROM votes WHERE target_id IN (SELECT id FROM users WHERE name = 'NAME'); DELETE FROM reports WHERE target_id IN (SELECT id FROM users WHERE name = 'NAME'); DELETE FROM users WHERE name = 'NAME'"
```

**Change the banner:** edit `event` in `docs/config.js`.

**Change the website:** edit the files on GitHub; the site updates by itself.
**Change the server:** edit, then `npx.cmd wrangler deploy`.

---

## Try it on your own computer first (optional)

In `worker`, create a file called `.dev.vars` containing one line: `PEPPER=any-test-text`. Then:

```powershell
npx.cmd wrangler d1 execute moghub --local --file=schema.sql
```

```powershell
npx.cmd wrangler dev
```

In a second PowerShell window, in the `moghub` folder:

```powershell
npx.cmd serve docs -l 8000
```

Open http://localhost:8000. This uses a test database on your computer, not the real one.

---

## Good to know

- **Votes without an account** have their timer in the browser, so someone can get round it by
  clearing their browser data. The server therefore accepts at most 5 such votes per network
  per 12 hours (`ANON_VOTES_PER_NETWORK`). People with an account are checked by the server.
  Someone determined can still cheat with many networks or accounts. If that happens, add
  Cloudflare Turnstile (a free bot check) to voting and sign-up.
- **No email means no password reset.**
- **Free limits** are per day (requests, database reads and writes). If the site gets busy,
  Cloudflare's paid Workers plan raises them. See https://developers.cloudflare.com/d1/platform/pricing/
- **Legal, before you share the link:** you host photos of people who are being ranked on looks.
  In the EU the GDPR applies. Keep the 18+ rule, answer removal requests quickly, check reports,
  and have the privacy text (in `app.js`, `rulesSheet`) reviewed. A tick box does not prove age,
  so remove anyone who looks under 18.

## Launch countdown

The whole site is locked until the launch time. Visitors see a countdown, an "I'll be there" headcount and a TikTok button.
The server refuses logins, votes and everything else until then.

To change the moment, edit both of these and keep them the same (`2026-12-16T16:00:00+02:00` = 16:00 GMT+2):
`launchAt` in `docs/config.js` and `LAUNCH_AT` in `worker/wrangler.toml`, then run `npx.cmd wrangler deploy`.

Headcount (D1 console): `SELECT COUNT(*) FROM rsvps;`

Updating an existing install, in the `worker` folder:

```powershell
npx.cmd wrangler d1 execute moghub --remote --file=schema.sql
npx.cmd wrangler deploy
```

## Shop poll

The Shop page has a button where visitors pick what comes next (one answer per account and browser).
To see the results: Cloudflare dashboard -> Storage & databases -> D1 -> moghub -> Console, then run:

```sql
SELECT choice, COUNT(*) AS answers FROM poll_votes WHERE poll = 'next-update-1' GROUP BY choice;
```

`cosmetics` = exclusive tags and frames, `boosts` = buying votes and boosts.

When updating an existing install, create the new table first, then deploy (run in the `worker` folder):

```powershell
npx.cmd wrangler d1 execute moghub --remote --file=schema.sql
npx.cmd wrangler deploy
```

