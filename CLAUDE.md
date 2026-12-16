# CLAUDE.md

**Rule: Update CLAUDE.md whenever a decision changes.**

**Workflow:** after finishing a change, run the tests and the build. If both pass, merge the pull request into main yourself (squash merge), then confirm the GitHub Pages deploy succeeded. Never merge if tests or the build fail. Tell me instead. When the deploy is live, tell me it's ready to test on my phone.

## Project purpose

**Phred** is a personal health-tracking web app used only on one iPhone 15 Pro
Max, added to the home screen. The owner is not a developer: when they need to do
something on GitHub, give exact plain-English click steps.

Current stage: **connection tests**. One screen with two sections:
1. "Health Sync Test": Apple Health data via an Apple Shortcut ("Health Sync
   Test") that copies an HSYNC1 payload to the clipboard.
2. "COROS Connection Test": sign in to the official COROS MCP server from the
   browser, list its tools, and fetch sample data as raw JSON (not saved).
No other screens yet.

## Stack

- Vite + React + TypeScript, Dexie (IndexedDB), vite-plugin-pwa.
- Vitest unit tests: `npm test`. Build: `npm run build`.
- App icon: the owner's artwork is `assets/icon-original.png` (white "P" with a
  heartbeat line on black). `npm run icons` (Python + Pillow) turns it into the
  PNGs in `public/` on a solid #0a0a0c square; iOS rounds the corners itself.
- Deployed by `.github/workflows/deploy.yml` on every push to `main`.
  The Vite base path comes from `BASE_PATH` (set to `/<repo-name>/` in the
  workflow; `/` locally).

## Code map

- `src/parser.ts` – HSYNC1 parser and `dedupeKey`.
- `src/importer.ts` – saves a parsed payload to Dexie, skipping duplicates.
- `src/db.ts` – Dexie schema (db "health").
- `src/summary.ts` – per-type summary and last night's sleep stages.
- `src/App.tsx` – the screen (Health Sync Test, then the COROS section).
- `src/coros/pkce.ts` – PKCE helpers and "paste code" parsing.
- `src/coros/tokens.ts` – COROS sign-in data stored in the `settings` table.
- `src/coros/oauth.ts` – discovery, client registration, sign-in, token refresh.
- `src/coros/mcp.ts` – MCP calls via `@modelcontextprotocol/sdk` (loaded on demand).
- `src/coros/samples.ts` – which COROS tools "Fetch samples" calls, and helpers.
- `src/coros/CorosSection.tsx`, `src/coros/JsonBox.tsx` – the COROS UI.
- `coros-callback/index.html` + `src/callback.tsx` – OAuth callback page
  (`/phred/coros-callback/`). If it can't find the PKCE data (opened in Safari,
  separate storage), it shows the code with "Copy code"; the app has a
  "Paste code" field to finish sign-in.

## Payload format (HSYNC1, plain text, not JSON)

```
HSYNC1
type|start|end|value|unit|source
```

- Line 1: `HSYNC1`. Anything else → the whole import is rejected with a clear message.
- Every other line: `type|start|end|value|unit|source`
  - `type`: any lowercase word (sleep, weight, rhr, hrv, workout…)
  - `start` / `end`: ISO 8601 from Shortcuts, e.g. `2026-12-15T06:42:00-07:00`; `end` may be blank.
  - Any fields beyond 6 are kept in an `extra` array.
- Parser is tolerant: trims spaces, skips blank lines, handles any line
  endings (CRLF/CR/LF) and a BOM, stores `value` as a number when numeric.
  Bad lines are listed with the reason instead of failing the whole import.
  A line is bad if it has fewer than 6 fields, the type isn't one word, start
  is missing/not ISO, or end is not ISO or before start.
- A blank `source` is kept, stored as `"unknown"` (shown in the per-type summary).
- For sleep, `value` is the stage (Core, Deep, REM, Awake, In Bed).

## Database (Dexie, db name "health")

Version 1:

- `imports`: id, importedAt, rawText, lineCount, addedCount, duplicateCount, errorCount
- `healthSamples`: id, type, start, end, value, unit, source, extra, importId, dedupeKey (unique index)
- `dedupeKey = type|start|end|value|source`. Pasting the same payload twice adds 0 new rows.
Version 2 adds:
- `settings`: key, value (key/value store). COROS keys: `coros.server`,
  `coros.client`, `coros.pending` (PKCE state + verifier), `coros.tokens`.
  "Delete all test data" does not touch `settings`.

- Never change a shipped schema version; add a new `db.version(n)` instead.

## Decisions

- App name is Phred; repo is tjdawgy/phred; URL is https://tjdawgy.github.io/phred/
  (The IndexedDB database keeps the name "health"; the Shortcut is still named "Health Sync Test".)
- iPhone-only home-screen web app; no backend, accounts, analytics, or third-party scripts. All health data stays on the phone in IndexedDB (Dexie, versioned schema).
- Public repo, deployed to GitHub Pages via GitHub Actions. Never commit data or API keys; keys get entered in app Settings and stored on device.
- Apple Health is READ-ONLY: the app only pulls data from it (sleep, workouts, heart rate, weight) via the sync Shortcut. Nothing is ever written to Apple Health, and Siri is not used. Water, caffeine, food, check-ins, and supplements are logged directly in the app. Shortcut → app transfer is by clipboard, using the HSYNC1 format. Imports are idempotent via dedupeKey; raw import text is kept.
- Backup = a dated JSON file the user saves via the share sheet ("Save to Files"); restore = pick that file. Never write data anywhere else.
- US units (lb, fl oz, °F); nutrients in USDA units (g, mg, µg). ISO 8601 timestamps with offset; a day starts at local midnight; sleep belongs to the morning it ends.
- Every record stores its source (blank → "unknown").
- COROS connection: official MCP at https://mcp.coros.com/mcp, OAuth from the browser, tokens stored on device only.
  What we learned (Dec 2026): metadata at mcp.coros.com points to the US server
  https://mcpus.coros.com (resource `https://mcpus.coros.com/mcp`); CORS allows
  https://tjdawgy.github.io on discovery, registration, token and /mcp; dynamic
  client registration works for a public client (`token_endpoint_auth_method: none`);
  PKCE S256; scopes `openid mcp.tools offline_access`. Access tokens last 30 days,
  refresh tokens 180 days (rotated). Tool names: see the official guide
  https://github.com/coroslab/COROS-MCP/blob/main/docs/en/tools.md
  (e.g. querySleepOverview, queryRestingHeartRate, querySleepHrv, querySportRecords,
  getActivityDetail, queryActivityLapData). Dates are yyyyMMdd in the COROS account
  timezone; sleep dates are wake-up dates. No client secret; nothing secret in the repo.
- One feature per change; keep it simple and readable.

## iPhone notes

- Don't use `window.confirm` / `window.alert` / `prompt`: they behave badly in
  iOS home-screen apps. Use in-page confirms.
- `navigator.clipboard.readText()` must be called directly inside the tap handler.
- Respect safe areas (`env(safe-area-inset-*)`), tap targets ≥ 44px, inputs ≥ 16px font (prevents zoom), follow light/dark mode.
- "Most recent night" of sleep = sleep samples ending after 12:00 pm (local) on the day before the latest sleep end.
