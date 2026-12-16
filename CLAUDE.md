# CLAUDE.md

**Rule: Update CLAUDE.md whenever a decision changes.**

**Workflow:** after finishing a change, run the tests and the build. If both pass, merge the pull request into main yourself (squash merge), then confirm the GitHub Pages deploy succeeded. Never merge if tests or the build fail. Tell me instead. When the deploy is live, tell me it's ready to test on my phone.

## Project purpose

**Phred** is a personal health-tracking web app used only on one iPhone 15 Pro
Max, added to the home screen. The owner is not a developer: when they need to do
something on GitHub, give exact plain-English click steps.

Current stage: **COROS sync**. One screen, "Sync": COROS connection status,
last sync time, "Sync now", Connect/Disconnect, plus a temporary data view
(last 14 days, last 10 workouts) for checking the sync. No other screens yet.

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

- `src/App.tsx` – the Sync screen and temporary data view.
- `src/db.ts` – Dexie schema (db "health").
- `src/coros/allowlist.ts` – the read-only COROS tool allowlist (anything else throws).
- `src/coros/parsers.ts` – tested parsers for COROS text responses.
- `src/coros/sync.ts` – the sync (backfill, chunking, upserts, warnings, auto-sync rule).
- `src/coros/mcp.ts` – MCP calls via `@modelcontextprotocol/sdk` (loaded on demand); enforces the allowlist.
- `src/coros/oauth.ts` – discovery, client registration, sign-in, token refresh.
- `src/coros/pkce.ts` – PKCE helpers and "paste code" parsing.
- `src/coros/tokens.ts` – settings-table helpers (tokens, sync state).
- `src/coros/RawBox.tsx` – collapsible raw text box with Copy.
- `src/coros/warnings.ts`, `src/coros/WarningsBox.tsx` – sync warnings grouped by type (×count), "Copy all warnings".
- `src/util/display.ts` – display rules (e.g. when a night shows "—").
- `src/util/time.ts`, `src/util/units.ts` – dates, and metric → US display conversion.
- `coros-callback/index.html` + `src/callback.tsx` – OAuth callback page
  (`/phred/coros-callback/`). If it can't find the PKCE data (opened in Safari,
  separate storage), it shows the code with "Copy code"; the Sync screen has a
  "Paste code" field to finish sign-in.

## COROS sync

- First sync backfills 90 days; later syncs re-read the last 7 days (late updates).
  Backfill is marked done only after a fully successful sync.
- Calls are made one at a time with a 400 ms pause.
- Date-range tools (querySleepOverview, querySleepHrv, querySportRecords) are
  called in 7-day chunks (querySleepHrv allows max 7 days). Days-only tools
  (queryRestingHeartRate, queryStressLevel, queryDailyHealthData) try `days: 90`,
  then 30, then 7 if COROS refuses.
- Every response is stored in `corosRaw`. COROS tool errors and unreadable
  lines become sync warnings (shown on the Sync screen with the raw text);
  network/sign-in failures stop the sync and are saved as `lastError`.
- Workouts: one row per labelId, updated on every re-sync. getActivityDetail is
  called once per workout (until it succeeds). Strength workouts (sportType 402,
  or a custom code whose name contains "Strength" or that reports Sets) also get
  queryActivityLapData with the workout's OWN labelId and sportType; its raw
  response is kept in `workouts.lapRaw`.
- labelId is stored as text (it is too large for a JS number).
- Auto-sync when the app opens or comes back to the front, if online and the
  last successful sync was over 1 hour ago. Offline: fail quietly and show
  "Offline, last synced X".
- Time zones: never hardcode an offset. COROS timezone values are in
  15-minute units and change with daylight saving (e.g. -24 = UTC-6 in
  September, -28 = UTC-7 in December). Use the value given in an entry, or the
  phone's local time zone FOR THAT DATE. Sleep windows have no offset: stored as
  local "YYYY-MM-DDTHH:mm" (`sleepStartLocal`/`sleepEndLocal`) and as ISO with
  the phone's offset for that date (`sleepStart`/`sleepEnd`). Workout start/end
  come from Unix timestamps → ISO with that date's offset.
- Real response formats (first real sync, Dec 2026):
  - querySleepHrv has two sections: "HRV Assessment" (daily summaries, parsed)
    and "Sleep HRV Time Series — Last N days" + "====" + per-date
    "timestamp=…, timezone=…, hrv=… ms, status=…, confidence=…" lines. The time
    series is cut off before storing or parsing (never kept, no warnings).
  - HRV no data (not a warning): "2026-09-17:\n  No data" and
    "2026-12-12: no official sleep HRV value for this day; raw HRV points omitted."
  - Sleep no data (not a warning): "2026-10-17\nSleep detail for this day is
    not available yet." Within the last 2 days (of the fetch): left unset so the
    next sync fills it in. Older: saved as a `noData: true` night (never
    overwriting real data).
  - queryDailyHealthData: header line "Daily Health Data — Last N days |
    Resting HR: … | HRV Baseline: …" (ignored; we get those per day elsewhere),
    a "Note:" line, then per-date blocks "--- yyyyMMdd ---" with pieces like
    "Steps: 14,591 | Calories: 1,357 kcal | Exercise: 2h 27min", "Stress: Avg 47",
    and an optional "Sleep Summary:" with "Total: … | Deep: … | …" and
    "Sleep HR: Avg 72 bpm | Min 64 bpm | Max 85 bpm". Numbers have commas;
    durations look like "2h 27min", "1h 0min", "58 min", "0 min". Stored per
    date: steps, calories, exerciseMin, stressAvg, sleepHrAvg/Min/Max. The
    Sleep Summary Total includes awake time: asleep time and stages come only
    from querySleepOverview; only Sleep HR is taken from here.
  - HRV statuses: "Above normal" → Above, "Normal", "Below normal" → Below,
    "Low" (e.g. "HRV Avg: 29 ms — Low"). Any other status word is stored and
    shown as-is, without a warning. Low and Below show in red.
  - queryActivityLapData (strength) is JSON: lapGroups[0].laps[] with
    exerciseNameKey, sets, reps, time (seconds), weight, avgHr, maxHr. Work sets
    = laps with reps > 0; laps with reps = 0 between them are rest; a lap with
    sets > 0 is the summary total; exerciseNameKey "Rest" is the total rest.
    Stored as `workouts.strength`: work sets (exercise, reps, seconds, avgHr,
    maxHr, weight only if > 0), totalSets/totalReps (from the summary lap when
    present, else counted), totalRestSec (Rest lap, else sum of rest laps),
    bodyParts (exerciseNameKey labels such as "Legs/Hips"). Lap calories are
    ignored (unclear units).
- Display: a night with sleep score 0 or no sleep data shows "—". Tapping a
  strength workout shows its set list ("Set 1: 13 reps · 1:03 · avg 106 bpm…")
  above the raw lap data box.
- Not worn: a date is "not worn" when steps < 1,000 AND there is no sleep
  record for it (`isNotWorn()` in `src/util/display.ts`; unknown steps never
  count). Not-worn rows are greyed out with "Not worn" in the 14-day table.
  **Any averages or baselines Phred computes must skip not-worn days.**
- Warnings are grouped by tool + reason with a count; "Copy all warnings"
  copies them as text.
- Parser updates: bump `PARSER_VERSION` in `src/coros/sync.ts`. On next launch
  the app re-parses every stored raw response (`reparseStored`, oldest first,
  no network) and rebuilds the last sync's warnings, so fixes apply without a
  full re-sync. Recovery snapshots are not re-created by re-parsing.

## Shelved: Apple Health Shortcut (HSYNC1)

The Shortcut import was removed from the app (see PR #1 in git history for the
code). Its tables (`imports`, `healthSamples`) stay in the schema so existing
data isn't lost. Format, for reference:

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
  `coros.client`, `coros.pending` (PKCE state + verifier), `coros.tokens`,
  `coros.sync` (lastSyncAt, lastError, backfillDone, warnings),
  `coros.parserVersion` (parser version the stored data was parsed with).

Version 3 adds (all metric, as COROS sends them; every row has `source: 'COROS'`):
- `corosRaw`: ++id, tool, args, fetchedAt, rawText, isError (every response).
- `sleepNights`: key `date` (wake-up date): sleepScore, asleepMin, periodMin,
  deep/light/rem/awakePct, awakeMin, awakeCount, sleepStartLocal, sleepEndLocal,
  sleepStart, sleepEnd (ISO with offset), napsMin, noData, rawId.
- `dailyMetrics`: key `date`: rhr (null = "No data"), hrvAvg, hrvStatus
  (Above/Normal/Below/Low, or any other word as-is), hrvLow, hrvHigh, hrvBaseline
  (daily assessment only, no raw HRV points), stress (queryStressLevel), steps,
  calories, exerciseMin, stressAvg, sleepHrAvg, sleepHrMin, sleepHrMax
  (queryDailyHealthData), stressFields, dailyFields (all fields as text).
- `recoverySnapshots`: ++id, syncedAt, fields, rawText, rawId.
- `workouts`: key `labelId`: date, sportName, sportType, location, startTs,
  endTs, start, end, durationSec, distanceKm, sets, avgHr, calories,
  listFields, isStrength, detailFields, detailRawId, lapRaw, lapRawId,
  strength (parsed sets/totals, see above).

- Never change a shipped schema version; add a new `db.version(n)` instead.

## Decisions

- COROS is Phred's primary data source. The Apple Health Shortcut is shelved; weight will be entered manually later.
- Phred may ONLY call these read-only COROS tools: querySleepOverview, querySleepHrv, queryRestingHeartRate, queryAvgHeartRate, queryStressLevel, queryDailyHealthData, queryRecoveryStatus, queryTrainingLoadAssessment, querySportRecords, getActivityDetail, queryActivityLapData. Enforced by an allowlist in code (`src/coros/allowlist.ts`): any other tool name throws. Never call write tools.
- COROS returns mostly human-readable TEXT, not JSON. Always store the raw text response, parse it with tested parsers, and if a line or block can't be parsed, keep the raw text and show a "couldn't read" warning. Never guess a value. (The text often arrives as a JSON string inside "text"; decode it first.)
- COROS units are metric. Store as received, convert to US for display (miles, mph, min/mile, feet).
- Sleep and HRV are dated by wake-up day (matches our rule that sleep belongs to the morning it ends).
- App name is Phred; repo is tjdawgy/phred; URL is https://tjdawgy.github.io/phred/
  (The IndexedDB database keeps the name "health"; the Shortcut is still named "Health Sync Test".)
- iPhone-only home-screen web app; no backend, accounts, analytics, or third-party scripts. All health data stays on the phone in IndexedDB (Dexie, versioned schema).
- Public repo, deployed to GitHub Pages via GitHub Actions. Never commit data or API keys; keys get entered in app Settings and stored on device.
- Apple Health is READ-ONLY and nothing is ever written to it; Siri is not used. (The Shortcut import is shelved, see above.) Water, caffeine, food, check-ins, and supplements are logged directly in the app.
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
  Dates are yyyyMMdd in the COROS account
  timezone; sleep dates are wake-up dates. No client secret; nothing secret in the repo.
- One feature per change; keep it simple and readable.

## iPhone notes

- Don't use `window.confirm` / `window.alert` / `prompt`: they behave badly in
  iOS home-screen apps. Use in-page confirms.
- `navigator.clipboard.readText()` must be called directly inside the tap handler.
- Respect safe areas (`env(safe-area-inset-*)`), tap targets ≥ 44px, inputs ≥ 16px font (prevents zoom), follow light/dark mode.
