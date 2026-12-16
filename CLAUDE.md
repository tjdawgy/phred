# CLAUDE.md

**Rule: Update CLAUDE.md whenever a decision changes.**

**Workflow:** after finishing a change, run the tests and the build. If both pass, merge the pull request into main yourself (squash merge), then confirm the GitHub Pages deploy succeeded. Never merge if tests or the build fail. Tell me instead. When the deploy is live, tell me it's ready to test on my phone.

## Project purpose

**Phred** is a personal health-tracking web app used only on one iPhone 15 Pro
Max, added to the home screen. The owner is not a developer: when they need to do
something on GitHub, give exact plain-English click steps.

Current stage: a **sync test**. The only screen tests getting Apple Health
data into the app via an Apple Shortcut ("Health Sync Test") that copies an
HSYNC1 payload to the clipboard. No other screens yet.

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
- `src/App.tsx` – the Sync Test screen.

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

## Database (Dexie, db name "health", version 1)

- `imports`: id, importedAt, rawText, lineCount, addedCount, duplicateCount, errorCount
- `healthSamples`: id, type, start, end, value, unit, source, extra, importId, dedupeKey (unique index)
- `dedupeKey = type|start|end|value|source`. Pasting the same payload twice adds 0 new rows.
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
- One feature per change; keep it simple and readable.

## iPhone notes

- Don't use `window.confirm` / `window.alert` / `prompt`: they behave badly in
  iOS home-screen apps. Use in-page confirms.
- `navigator.clipboard.readText()` must be called directly inside the tap handler.
- Respect safe areas (`env(safe-area-inset-*)`), tap targets ≥ 44px, inputs ≥ 16px font (prevents zoom), follow light/dark mode.
- "Most recent night" of sleep = sleep samples ending after 12:00 pm (local) on the day before the latest sleep end.
