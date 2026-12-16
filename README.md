# Phred

Phred is a personal health tracker that runs as a home-screen app on iPhone. All data
stays on the phone. See `CLAUDE.md` for the design decisions and data format.

**Live app:** https://tjdawgy.github.io/phred/

## Deploying (plain-English steps)

The app deploys itself every time something is merged into the `main` branch.
You only need to do the one-time setup once.

### One-time setup: turn on GitHub Pages

1. Open https://github.com/tjdawgy/phred in a browser.
2. Click **Settings** (the gear tab at the top of the repo; on iPhone, tap the
   "…" or scroll the tab bar sideways to find it).
3. In the left-hand menu, click **Pages**.
4. Under **Build and deployment**, find **Source** and choose **GitHub Actions**.
   There is no save button; it saves straight away.

### Deploying a change

1. Merge the pull request into `main` (open the **Pull requests** tab, open
   the PR, click **Merge pull request**, then **Confirm merge**).
2. Click the **Actions** tab. You'll see a run called **Deploy to GitHub Pages**.
3. Wait for the yellow dot to turn into a green check (1–2 minutes).
   A red X means it failed: click it to see why.
4. If the run didn't start by itself, click **Deploy to GitHub Pages** in the
   left list, then **Run workflow** → **Run workflow**.

### Install on the iPhone

1. Open the live app link above in **Safari**.
2. Tap the **Share** button → **Add to Home Screen** → **Add**.
3. Open **Phred** from the home screen. It opens on **Today**; the gear icon
   (top right) opens **Settings**, where you connect COROS.

After a new deploy, close the app (swipe it away) and reopen it, once or
twice, to pick up the new version.

## For developers

```
npm install
npm test        # unit tests
npm run dev     # local dev server
npm run build   # production build into dist/
```
