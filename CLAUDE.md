# CLAUDE.md

**Rule: Update CLAUDE.md whenever a decision changes (D20).**

**FLEXIBILITY RULE (D32):** Nothing rigid. Logging = tap Add, then type the amount.
No fixed preset buttons (recent-amount chips are allowed only as optional
shortcuts). Libraries (like drinks) build themselves from what I log; don't
seed examples. Every target or threshold is editable on the Goals page; never
hardcode goal numbers in UI or logic. Food goals are any nutrient, per meal or
per day, max / min / range, and can be added or deleted (D58).

**Workflow (D3):** after finishing a change, run the tests and the build. If both pass, merge the pull request into main yourself (squash merge), then confirm the GitHub Pages deploy succeeded. Never merge if tests or the build fail. Tell me instead. When the deploy is live, tell me it's ready to test on my phone.

## Project purpose

**Phred** (D1) is a personal health-tracking web app used only on one iPhone 15 Pro
Max, added to the home screen. The owner is not a developer: when they need to do
something on GitHub, give exact plain-English click steps.

Current stage: **Flexible logging + Goals + Backup + Check-ins + Weight + Tabs + Supplements & meds v1 + Ingredients & label reading + Food v1 (meal logging) + Labs v1 + Training step 1 (workouts list, weekly chart, Today Workouts tile, raw data copy) + Food v1.1 (flexible nutrient goals, full nutrient panel with %DV, supplements in totals, upper limits, display names, 2-line list rows) + Training step 2 (workout details, laps, strength sets, FIT charts, heart-rate zones, weekly Zone 2, automatic FIT loading) + readable chart axes (D64) + drinks with nutrition (D65) + supplement barcode scanning (D66, D67) + logging and editing on past days (D70) + Food v2a: food barcode scanning (D66–D68), Nutrition Facts label scanning (D68), "Add another" (D71) and the meal time default (D69) + night check-in "Grateful for…" (D75) + Workouts v1a: training program import and the live lifting log (D73, D76–D78) + workout day preview (D79) + Workouts v1c: program tests and goal progress (D80) + Workouts v1b: manual workouts (D74) and linking COROS workouts to Phred workouts (D81) + Phred as the only source of truth for sets, reps and weights (D82) + Food v2b: saved meals and USDA Dishes (D72) + cardio logging, weekly time in zones and the weight calculator (D83, D84, D86) + drink barcode scanning in Caffeine "+ Add" (D85) + stretch minutes (D87) + "Paste from Claude" food import (D88)**.
A fixed bottom tab bar (D46): Today · Food · Supplements · Training · Health.
Tab roots are `#/today`, `#/food`, `#/supplements`, `#/training`, `#/health`;
sub-pages open inside the tab you're in as `#/<tab>/<page>` (e.g. `#/health/weight`,
`#/food/water`, `#/today/settings`, `#/food/goals`, `#/supplements/items`,
`#/supplements/item/new`, `#/supplements/item/<id>`, `#/food/add/lunch`, `#/food/entry/<id>`,
`#/food/custom/new`, `#/food/estimate/dinner`, `#/food/library`, `#/food/meals`, `#/food/meals/<id>[/add|/estimate]`, `#/food/drink/<id>/link`, `#/health/labs`, `#/health/labs/marker/<id>`,
`#/health/labs/panels`, `#/health/labs/panel/new|<id>`, `#/health/labs/import`, `#/health/labs/next`,
`#/training/program`, `#/training/program/import`, `#/training/program/goals`, `#/training/day/<mon…sun>[/week/<n>]`, `#/training/session/<id>`, `#/training/manual/new|<id>`, `#/training/sessions`, `#/training/exercise/<name>`). Any route may
end in `/on/YYYY-MM-DD` (D70): the Food tab's day (`#/food/on/2026-12-18`, `#/food/add/lunch/on/2026-12-18`). Old routes (`#/`, `#/water`,
`#/settings`, `#/workout/ID`, …) still work and are rewritten to their home tab.
Screens:
- **Today** (tab, `#/today`): greeting + date, gear → Settings, "Synced 5m ago",
  the backup reminder banner (see Backup & restore), Readiness, the Water and Caffeine
  tiles side by side (amount / goal, bar, "+ Add"), a check-in prompt
  card while one is due (otherwise a slim status row, e.g. "Morning ✓ · Night opens
  6 PM", → Check-ins), the Labs prep card (from 14 days before the next draw through the draw day:
  the draw date and the prep items due now, by lead time, with checkboxes), a full-width Supplements tile ("4 of 9 taken" + the next
  group due; hidden until an item exists), a full-width Food tile ("1,420 kcal" ·
  the first two per-day food goals, e.g. "88 g carbs · 21 g fiber", amber when one is over its max), then a 2-column
  grid of four small tiles (no lone half-width tile): Sleep (asleep + score), Weight
  (trend + weekly rate), Activity (steps + exercise min), Workouts (today's workouts: COROS,
  manual and finished Phred workouts, a linked set once (D74, D81); name (sport / type / day name) ·
  start · duration, up to 3, each → its detail / form / log; else "N days since" + "Last: Walk ·
  Yesterday" (calendar days, yesterday = 1) → that workout; none: "No workouts yet").
  Each tile opens its tab. No sparklines or long lists.
- **Food** (tab): a ‹ date › day switcher (D70; "Today" / "Yesterday" / "Fri, Dec 18", no future days, "Back to
  today" when not on today; everything below shows that day and its "+ Add"s add to it), the totals card (titled with the day) (calories, protein · fat · carbs, a bar per per-day
  food goal (D58), the "Supplements · 20 kcal · 2 g fat" line when doses were taken, an amber
  "N nutrients above upper limit" link, "All nutrients" (D59: Include supplements toggle, then
  Macros / Vitamins / Minerals / Other rows with total, unit, %DV, "food x / supplements y",
  amber "Above upper limit (X)"; tap a row for the limit and "Provider-approved"; then
  supplement "Other" ingredients and "Not converted" amounts); with the eating window on: "Window 10:30–6:30 · open, 3h 12m left" / "opens in 45m" /
  "closed" and last night's fast), then the full Water and Caffeine cards, then
  Breakfast / Lunch / Dinner / Snack sections (entries, each per-meal goal "32 / 50 g carbs"
  amber when over a max, "+ Add", and "Save as meal" once it has entries (D72: a sheet with the name and the items); entries
  outside the window get an amber "outside window" tag), then "Saved meals" and "Food library".
- **Date + time (D70)**: every add/edit sheet (water, caffeine incl. linked drinks, Add food's amount step, food
  entry, Quick estimate, weigh-in, a supplement dose's "Edit time") has a compact "When  Yesterday · 11:59 PM  Change"
  row (`WhenField`); tapped: "Today" / "Yesterday" chips, a date picker (max today) and the time; future dates/times
  refused ("That's in the future." / "That's later than now."). Opening "Change" never moves what's above it:
  the keyboard is put away first, the bottom sheet's top edge is held (`SheetTopContext`; the sheet then changes
  height at the bottom only and scrolls inside, only as far as the controls need, `revealBy`), and the date/time
  inputs have a fixed 44 px height, full column width and 16 px text (iOS sized them by their text, so picking a
  value made the row jump; under 16 px iOS zooms). New entries default to the day shown at the current
  time; 00:00–04:00 → yesterday 23:59 with "Logging for yesterday · change". Toasts name another day ("· Yesterday").
- **Add food** (`#/food/add[/<meal>]`): one search box with "Scan barcode" beside it (D68). Empty: Recent (logged or just
  created) and Most used. Typing: filter chips (All / Whole foods / Dishes / Branded, D72), Your foods first, then USDA "Whole
  foods" (Foundation, SR Legacy), "Dishes" (Survey FNDDS, each line "Dish · …") and "Branded" (debounced). "Saved meals" (D72)
  come first in both (typing filters them; hidden under a chip other than All). No key / offline / USDA error: your foods only,
  with a note (+ link to Settings). Pick → the amount step (portion, amount, live
  nutrients, meal, time) → Add (adds the food to the library) → the page stays with "✓ Added Granola Bar to
  Dinner", "Add another to Dinner" (back to search; the next entry keeps that date, meal and time, shown as
  "Next entry: Dinner · Today · 6:40 PM") and "Done" (D71). "Create food" and "Quick estimate" buttons at the
  bottom (Quick estimate also ends with Add another / Done), and "Paste from Claude" (D88, also at the top of Quick estimate).
- **Paste from Claude** (D88, opens inside Add food / Quick estimate): reads the clipboard in the tap; unreadable or not Phred food text → a paste
  box ("Check") + "The format". Preview: per item its name, amount, kcal, protein · carbs · fat · fiber, every other value, "Save to my foods"
  (off), amber lines for unknown columns; the total; "Can't be added (n)" with every reason; Meal + When; "Add 2 items" → Add another / Done.
- **Saved meal review** (D72, from Add food): every item with a checkbox, amount and portion (changes are for this time only),
  "Missing food" rows (skipped), the checked items' totals, meal + When (same defaults as a single food), "Add all" ("Add 2 items"
  when some are left out) → "✓ Added Usual dinner (2 items) to Dinner", Add another / Done; Undo removes them all.
- **Saved meals** (`#/food/meals`): search, most used first → **Saved meal** (`#/food/meals/<id>`): name, items (amount, portion,
  Remove with Undo; every change saved at once), "+ Add item" (`…/add`: Add food's search incl. Create food; Quick estimate →
  `…/estimate`), "Delete meal" (Undo).
- **Food entry** (`#/food/entry/<id>`): the amount step for an entry (Save, Delete entry),
  "Rename" (display name; "Original name: …" shown when renamed).
- **My food** (`#/food/custom/new|<id>`): Create / edit your own food. "Scan label" (camera) and "Paste from
  label" (Live Text) at the top → the Nutrition Facts review sheet → "Use these values" fills the form (D68).
  Shows "Barcode 0 38000 13841 6 · Remove" when it has one. As the barcode review ("Check the food"): "From
  Open Food Facts: Pringles · Original Potato Crisps", notes (things left out), the form prefilled, "Save and add"
  (saves with the barcode, then Add food's amount step). Opened from Add food, Save → that food's amount step.
- **Quick estimate** (`#/food/estimate[/<meal>]`): name + calories, carbs, protein, fat,
  fiber (any blank), meal, time, "Save to my foods".
- **Food library** (`#/food/library`): search (display name, name, brand); tap a food for its
  original name, Rename, its nutrients, Edit (your own foods only), Hide / Unhide, Delete (only when no entry uses it); hidden foods listed apart.
- **Supplements** (tab, `#/supplements`, always opens on today): refill alerts,
  the "stop the replaced item?" question, taper status cards, a date control
  (‹ date ›, past days only), then today's doses grouped by label in time order
  (Taken / Skip, tap again to undo; "Take all" per group; amber when its time has
  passed and a dose isn't logged; past days show "Missed"); each row shows its
  ingredients on one muted line and the boron warning; a Taken or Skipped dose shows
  "Taken 8:12 AM · Edit time" (tap → time field, Save / Cancel; Undo toast). "Items" → the list.
- **Supplements & meds** (`#/supplements/items`): active, upcoming ("Starts Feb 15"),
  stopped; each with its label (strength, or the ingredients), 7- and 30-day adherence,
  the boron warning; "+ Add item".
- **Item editor** (`#/supplements/item/<id|new>`, also the item's detail): boron warning
  at the top, a "Scan barcode" card on a new item (D67), fields (Strength optional; "Barcode
  0 31604 02616 5 · Remove" once one is set), Ingredients (rows, "Scan barcode", "Scan label",
  "Paste from label" → the label reader sheet), doses, weekday picker, as-needed, taper editor,
  on hand + "+ Refill", Stop (date, confirm) / Resume, Delete item.
- **Label reader** (bottom sheet from the item editor): photo → crop → "Read label"
  (on-device OCR), or pasted text, or a barcode result ("From NIH DSLD: Brand · Product" /
  "From your items: …") → "Check the label" review → "Add to ingredients"
  (into the editor; Save stores it).
- **Food barcode lookup** (D67, D68, `FoodBarcode.tsx`, from Add food): "Looking up" → your food with that barcode →
  the amount step (several: "Which food?"); a USDA food already in the library (by fdcId) gets the barcode → the
  amount step; one USDA / Open Food Facts result → Create food as "Check the food"; several → "Which product?"
  (name · brand, source · serving · kcal); "Not found" → Scan label / Paste from label / Create food (all keep the
  barcode) / Scan again; error or offline → message, Try again + the same.
- **Nutrition Facts review** (sheet from Create food, `NutritionLabelReader.tsx`): crop → "Read label" (OCR) or
  paste → "Check the label": Serving (household) + Grams (ml and servings per container shown), "two columns: the
  first was used" note, a row per nutrient (Include, nutrient picker, amount, unit, note, amber "Check"), "Not
  converted" (%DV only / IU / folate not DFE), "Not recognized" lines (Ignore), Scan again / Paste instead, "Use
  these values (n)".
- **Barcode scanner** (D66, full screen over everything): live rear camera, target box, "Light
  on/off" when the phone offers a torch, reads by itself and closes, "Type barcode" fallback (also
  shown when the camera is refused). Supplements' lookup (D67, `BarcodeLookup`): "Looking up" →
  "Already in your items" (Open it / Use its ingredients / Look up on NIH instead; "already on this
  item") → or DSLD: one product → review, several → "Which product?" (name · brand, net contents,
  serving, entered date, off market) → review; "Not found" ("Not in NIH's database. Try Scan label or
  Paste from label." + Scan label / Paste from label / Scan again); offline or error → message, Try
  again + the same fallbacks.
- **Training** (tab): first the "1 workout to link" banner (D81, mint-edged, while any link suggestion is unanswered → the
  first session with one), then the "Today's workout" card (D76; see "Training program and lifting log"): no program →
  "Import program"; a workout in progress → "Resume"; else the program's day for today's weekday ("Leg Day 1 · Week 3 ·
  Phase 1", its exercises, easy-day and week notes; "Starts Mon Jan 4 · you can try any day now" before the start date;
  "Rest day · Week 3" when nothing is planned; the day name → its preview), Start, "Preview or do another day" chips (each
  day of this week → its preview, D79), and
  "This week: N lb lifted" (Mon–Sun) with Sessions / Program links ("Test first: Heavy 5 squat" in amber when today has a test, D80).
  Then "+ Add workout" (D74 → the manual workout form).
  Then "This week's tests" (D80: the program week's any-day tests, each a Test card with its result box), the Goals card
  ("Goals: 1 of 4 met · next test: Heavy 5 squat, Mon Jan 11" + "This week: 2 of 4 gym days" → Training goals). Then Activity, Training load (COROS EvoLab: short-term, long-term, ratio, COROS's
  word, "As of" when not today; 28-day lines of short- and long-term; "Recovery 97% · Fresh · full in 8h
  (COROS estimate, trend only)" from the latest recovery snapshot; hidden until either exists), Weekly (this week's count and minutes; uPlot bars of minutes
  for the last 8 Monday-start weeks, plus a training-load line when COROS gave one), Zone 2 (D62: this
  week's Zone 2 minutes incl. manual estimates ("includes N min entered by hand"), 8-week bars, "From N of M workouts this
  week"), Time in zones (D84: ‹ Dec 14 – Dec 20 ›, bars of minutes in Z1–Z5, the minutes per zone under them, "Zone 2 goal
  (cardio only): N of 120 min"), then "Workouts (n)": every entry newest first (D74, D81: unlinked COROS workouts → workout detail; manual workouts
  with a "Manual" tag → their form; finished Phred sessions "Leg Day 1 · Mon, 12/21" tagged "Phred" or "Phred + COROS ×2",
  "1:25:00 · 12 sets · 2,160 lb · 112 bpm avg · 600 kcal (estimate)" and the linked workouts' "Indoor Bike 1:10–1:40 AM" →
  the log; one muted line above the list says COROS strength reps are auto-counted while it shows an unlinked one, D82), sport filter chips (All + one per sport with its count; sessions count as Strength).
- **Manual workout** (`#/training/manual/new|<id>`, D74): Type chips (Basketball, Walk, Run, Bike, Row, Elliptical, Stair
  stepper, Hike, Strength, then custom types typed before, then Other → a text box), Started (D70 When row), Minutes, Miles
  (optional), Effort chips 1–10 (tap again to clear), Zone 2 minutes (estimate, optional), "Counts as a gym day" (follows the
  type until toggled), Notes, "Add workout" / Save (Undo toast), Delete workout (in-page confirm, Undo).
- **Lifting log** (`#/training/session/<id>`, D76): "Week 3 · Phase 1 · program", "Started 6:02 PM · 2,160 lb lifted"
  (kept current), then the week's notes, then (D81) a mint card per link suggestion "Link to COROS Strength 12:05–1:10 PM?"
  (its time, HR and calories, no watch reps; Link / Not this one, Undo toasts), then every item in order, pairs in one card ("Pair A · alternate sets"). An exercise:
  its name (→ history), "3 × 6–8 · 2 reps left" (easy: "· about 10% lighter"), its cue, grey "Last: 185 × 8, 8, 7 · Jan 5",
  the "Try +10 lb → 195" chip, set rows (weight with its unit above the box: lb, "lb each" (D86), "+lb" for bodyweight, none for bands;
  a calculator button beside it → the weight calculator sheet, D86), reps/steps/sec with the target
  as placeholder, ✓; reps-left chips 0 1 2 3 4+ on rep sets), then + Set / − Set / "Swap: <swap>" ("Back to …") / Skip /
  Note. Cardio (D83): a checkbox, Minutes, a Machine picker and notes; stretch (D87): a checkbox, Minutes and notes. "+ Add an exercise" (name with suggestions, load, count,
  per side; 3 sets), then, below Phred's sets (D82), a card per linked COROS workout ("COROS · Strength", time · duration,
  avg / max HR, calories (estimate), time in zones, the FIT heart-rate chart, the closed, muted "COROS set detail
  (auto-counted, not accurate)" for strength, "Heart rate & charts" → workout detail, Unlink with Undo) and on a finished
  session "Link a COROS workout" (that day's unlinked COROS workouts, or ones matching its time; Link / Cancel), then
  Finish workout (in progress) or the Started / Finished When rows (D70, Save times, Undo) for a
  finished one; Delete workout (in-page confirm, Undo).
- **Test card** (D80): mint-edged card "Test first · baseline" / "retest": name, note, (retest) "Baseline 225 lb · Target
  247.5–258.8 lb (+10–15%)", the result box in its measure (lb / reps / m: number; time: "mm:ss" text; in: ± button + decimal
  pad, negatives and decimals; yesno: Yes / No chips), "Save result" (Undo toast); saved: "✓ 225 lb · Mon Jan 11 · Edit".
  At the top of a day's preview (input only in the current program week, from the start date on; other weeks read-only with
  "Enter this result in week N, or any time on Training goals") and of a workout (dated now if the workout is today's, else
  its start; stores the session id). Weekday tests on a rest day show in the preview too (Today's card: "Enter test result").
- **Training goals** (`#/training/program/goals`, D80): "Tests": per test_key a card with its status tag (Waiting for baseline /
  Target set / Met in mint / Not met muted, never coral), note, "Baseline 225 lb · Mon Jan 11 · Edit" (or its schedule "Mon Jan
  11" / "Week 1 · any day" + Enter), "Target …", "Retest …" (or "not in the plan"); Enter/Edit opens the value + When (D70) +
  Save / Cancel / Remove (Undo). "Consistency": "Gym days: 4+ days in at least 10 of 12 weeks", "N of M weeks so far reached
  4+" (· goal met / not met at the end, or "can't be reached now"), "Zone 2: 120 min a week" + weeks reached (no max HR → link
  to Settings), Edit goals (gym days a week, weeks needed, Zone 2 minutes), then a row per program week (from its start
  day): gym days · Zone 2 min (mint when reached; future weeks "—"). "Weight": a row → the Weight screen (not duplicated).
- **Workout day** (`#/training/day/<weekday>[/week/<n>]`, D79): read-only preview of a program day for a week (no week =
  the current one; before the start date week 1): day name, "Mon · Week 8 · Phase 2 · this week", easy and week notes, every
  item in order (pairs in one card): name (→ history), optional tag, target ("2 × 5–7 · 2 reps left · about 10% lighter",
  per side, steps/sec), cue, "Swap: …"; cardio/stretch with minutes. Start at the bottom ("Start week 8" + "You're in week 3.
  Starting this logs it as week 8." for another week); a workout in progress → "Resume workout" instead. Opening it never
  creates or changes a session.
- **Program** (`#/training/program`): name, start date (Save), "Week 3 of 12 · …", a ‹ Week N › switcher (starts on the
  current week, week 1 before the start date; 1…last week; phase and "easy week" under it) and that week's days (→ Workout
  day for that week; "easy" tag), "Import a new plan",
  Retire program (confirm, Undo), Retired programs (Make active). **Import program** (`#/training/program/import`):
  paste → preview (rows, weeks, days, exercises, phases; problems row by row with every reason; Import disabled until
  none) → Replace "<name>" plan / New program, name, start date → import.
- **Lifting sessions** (`#/training/sessions`): every session newest first (day, date, time, minutes, sets, lb, ticked cardio and stretches
  "Bike 30 min · After-lift stretch 4 min") → its log. **Exercise** (`#/training/exercise/<name>`): best set, then each session's sets ("185 × 8, 190 × 7"), best, lb.
- **Health** (tab): Sleep (with sparkline), Heart, Weight card (→ Weight screen),
  one-line summaries of today's done check-ins, the "Check-ins" row (→ list), and the Labs
  row ("Last panel Nov 25, 2026 · 5 outside range · next ~May 25"; "~" = the default date) → Labs.
- **Labs** (`#/health/labs`): Next labs card (date, days away, Edit date / "Use the default",
  Prep checklist), "Import results" and "Panels (n)", then "Tracked" markers, then every marker
  by category (collapsible `<details>`, "Other" last). Row: name, latest value + unit, status
  chip, change arrow + delta, sparkline across panels (2+ numeric results).
- **Marker** (`#/health/labs/marker/<id>`): big latest value, status chip, change since the last
  test, "discuss with your provider" note when outside range, the range band, reference /
  optimal text, sparkline, every result (tap → edit / delete sheet), ★ Track / Tracked,
  "Changed between draws" (per pair of panels that have this marker), Edit marker (name,
  category, unit), Delete marker (only with no results).
- **Panels** (`#/health/labs/panels`) → **Panel** (`#/health/labs/panel/new|<id>`): details
  (date, lab, ordered by, fasting Yes/No/Not noted, notes; Edit details), results (tap to edit),
  "+ Add result" (sheet: marker from the list or "New marker…" with name + category, value as
  printed, unit, ref low/high, printed reference, optimal low/high, live status; a new draw of
  a marker prefills its last ranges; replacing a marker already on the panel asks first),
  "Delete panel" (in-page confirm, Undo).
- **Import results** (`#/health/labs/import`): "Paste from clipboard" (fallback: paste box) →
  preview (panels, results, new markers, replacements, unreadable rows with reasons) → Import
  (Undo toast). A collapsible "Import format" shows the header.
- **Next labs** (`#/health/labs/next`): the Next labs card, the prep checklist by lead time
  (check off for this draw date), "Edit list" (text, lead time, remove, "+ Add item").
- **Check-ins** (`#/checkins`, also from Today's status row): "Morning check-in" / "Night check-in" buttons and
  the last 14 days (Morning and Night per date; tap to edit, or "Add"; a night check-in with a
  "Grateful for…" text shows a muted one-line "Grateful: …" preview under its summary, D75).
- **Check-in** (`#/checkin/morning` or `#/checkin/night`, optional `/YYYY-MM-DD`;
  no date = the current one): items, (night only) "Grateful for…" (D75), tags, note, Save.
- **Water** (`#/water`) and **Caffeine** (`#/caffeine`) (the Food tab's day, D70): that day's total with
  "+ Add" and an "Edit goal" link, today's entries (tap to edit amount/time
  or delete), last 14 days as bars (total vs goal); Caffeine also lists
  "Drinks you've used" (rename, change default mg, fl oz, "Counts toward water", Nutrition
  link (D65): "Nutrition: linked to [food]" + "1 can (473 ml) = 200 mg caffeine", Change / Unlink, delete).
  A caffeine log with a linked food entry shows a "+ food" tag.
- **Drink barcode** (D85, from Caffeine "+ Add" → "Scan barcode", `DrinkBarcode.tsx`): scanner → "Looking up" → a saved drink → back
  to the Add sheet filled in (several: "Which drink?") → else the **New drink** sheet: where it's from, notes, name, brand, the
  serving, fl oz, mg caffeine (blank and required when unknown: "Check the can"), "Counts toward water" (off), Scan label / Paste
  from label (not for a library food), "Nutrition in this drink" (closed), When, "Save and log" (Undo). Several products: "Which
  product?"; error or offline: Try again / Enter it by hand / Scan again.
- **Link drink** (`#/food/drink/<id>/link`, D65): a "Create food" button at the top (→
  `#/food/custom/new/drink/<id>`; after Save it comes back with the new food picked), then Add food's
  search (library, USDA) → "mg caffeine in this serving" + the amount form without meal/time → Link (Undo).
- **Weight** (`#/weight`, tap the Weight card): trend, scale weight, weekly rate,
  goal progress, 90-day sparkline, "+ Add", and every weigh-in (newest first;
  tap to edit weight/date or delete).
- **Goals** (`#/goals`, from Settings and the "Edit goal" links): every goal; "Food goals" is a
  list (tap → edit) with "+ Add goal" (nutrient search, Per meal / Per day, At most / At least /
  Between, values, Starts) and "Delete goal" (from a date, in-page confirm, Undo).
- **Settings** (`#/settings`): link to Goals, "Check-in tags" (rename / hide), "Heart-rate zones"
  (D62: max HR field, Save / Remove, the 5 zones in bpm), "Weight plates" (D86: the plate sizes; tap to remove, add one, back to the default), "USDA API key"
  (paste, show/hide, Test, Remove, sign-up link), COROS connection status, last sync, "Sync now",
  Connect/Disconnect, warnings, "COROS tools (n)" (the server's tool list), "Latest raw COROS replies", "Backup & restore" (Back up now, Export CSV,
  Restore from backup, "Last backup: …"), plus the 14-day diagnostics table
  for checking the sync. (The workouts list moved to Training.)
- **Workout detail** (`#/workout/<labelId>`): "Part of Phred workout: Leg Day 1 ›" when linked (D81; then a strength workout's
  sets are only in the closed "COROS set detail (auto-counted, not accurate)" after the zones, D82; unlinked they show as
  below with the note "Reps auto-counted by the watch; log sets in Phred for accurate numbers"), then the summary (start–end; "Calories (estimate)";
  strength: "Avg HR (low trust while lifting)", D23), "Details" (every queryActivitySummary field,
  else the activity detail's, in US units: avg / moving pace min/mi, steps, cadence spm, elevation
  gain ft, training load…; unknown fields and unreadable values shown as sent, with a note), "Laps (n)"
  for non-strength sports (pace-per-lap bars + avg HR line when 2+ laps, then a row per lap and the
  Total: distance · time · pace, then the other columns), the strength sets (totals line; per-set
  chart: time bars + avg HR line "low trust while lifting"; then per exercise group "Legs/Hips · 4 sets ·
  17 reps · work 2:48 · rest 5:27" and its sets "Set 1: 7 reps · 0:29 · avg 98 bpm · max 100 · rest
  1:13", 0 reps = "reps not counted"; strength Details: training load, aerobic / anaerobic training
  effect, training focus), and "Raw COROS
  data" with "Copy raw data" (this workout's querySportRecords block, queryActivitySummary,
  queryActivityDetail (or getActivityDetail) and queryActivityLapData as text, plus the parsed FIT
  file's fields, its "set" messages (strength) and load log, for building the parsers). A strength
  FIT loaded before set messages were read offers "Load FIT file again (to read its set details)". "Heart rate, pace & elevation": "Load FIT
  file" (new workouts load by themselves during the sync, D63; older ones on request; COROS allows 50 FIT files a day) → uPlot lines over time (HR; pace min/mi,
  inverted, stops as gaps; elevation ft + gain/loss), or the step-by-step log of what failed (e.g. the
  download link blocked by the browser). "Heart-rate zones" (D62, once the FIT is loaded): time and % in
  zones 5→1 and below zone 1 (strength: low trust while lifting); no max HR → link to Settings; a FIT
  loaded before zones were counted offers "Load FIT file again (to count heart-rate zones)". Full detail grid and lap / zone / set charts come once real
  raw data has been pasted.

## Stack

- Vite + React + TypeScript, Dexie (IndexedDB), vite-plugin-pwa (D4, D5, D6).
- FIT files: our own decoder (`src/training/fit.ts`, the open FIT protocol; Garmin's FIT SDK is
  not used because of its license terms) + `fflate` (MIT) to unzip. Parsed on the phone.
- Charts (D28): uPlot (npm `uplot`, MIT), bundled, no CDN. `src/ui/Chart.tsx` wraps it
  (category x axis, bars / lines, left and right axes); colors and fonts come from
  `src/theme.ts` (canvas can't read CSS variables). Shape data in pure tested functions.
- On-device OCR (D48): Tesseract.js (npm `tesseract.js`, English data from the
  `@tesseract.js-data/eng` dev dependency, `4.0.0_best_int`). `vite.config.ts` copies
  the worker, the three LSTM-only core builds (the worker picks one for the phone) and
  `eng.traineddata.gz` to `ocr/<tesseract.js version>/` on our own site (and serves
  them in dev). They are NOT precached; the service worker caches them on first use
  (CacheFirst, cache `phred-ocr`). Tesseract's own IndexedDB cache is off
  (`cacheMethod: 'none'`), so there is one copy. Never point any path at a CDN.
- Barcodes (D66): zxing-wasm (npm `zxing-wasm`, MIT; ZXing-C++ in WebAssembly), reader build only,
  loaded on demand (`src/barcode/engine.ts`). Its `zxing_reader.wasm` is imported with `?url`, so it is
  a hashed asset of our own build and precached by the service worker (`wasm` is in `globPatterns`,
  ~1 MB), so scanning works offline. The library's default CDN `locateFile` is always overridden;
  never point it at a CDN. iOS Safari has no BarcodeDetector, so it isn't used.
- Food by barcode (D67, D68): USDA Branded search by GTIN (same key and host as D49), then Open Food Facts
  (`https://world.openfoodfacts.org/api/v2/product/<GTIN-13>.json?fields=…&app_name=Phred&app_version=1`, read-only,
  no account; header `X-User-Agent: Phred/1.0 (personal app)` because browsers can't set User-Agent; CORS `*` with
  X-User-Agent allowed, checked Dec 20 2026; one call per scan, well under OFF's 100 product reads a minute).
- Supplement label data (D67): NIH DSLD (`https://api.ods.od.nih.gov/dsld/v9`, no key, CORS `*`,
  checked Dec 17 2026), called straight from the phone. Lookup by UPC: `search-filter?q="0 31604 02616
  5"&size=10` (the UPC as printed, quoted), then `q=031604026165`; the search is free text, so every hit
  is opened (`label/<id>`) and kept only if its `upcSku` normalizes to the scanned code.
- Food data (D49): USDA FoodData Central, called straight from the phone
  (`https://api.nal.usda.gov/fdc/v1`, CORS `*`, checked Dec 2026) with the key from
  Settings as `api_key`. No proxy, no DEMO_KEY in the app. Every food search is a POST
  (`foods/search`, JSON body): USDA's server answers GETs with parentheses or quotes in the address (e.g. "Survey (FNDDS)")
  with a 400 at random (checked Dec 21–22 2026). It also reads the typed text as search syntax ("1/2 cup", "egg!", "rice (",
  a lone AND/OR/NOT → 400 every time, POST too), so `cleanQuery` turns `! ( ) { } [ ] ^ " ~ * ? : \ /` into spaces first. A
  USDA call that fails (network, 400, 5xx) is tried once more after 0.5 s (`fetchWithRetry`; not for a refused key or 429).
- Vitest unit tests: `npm test`. Build: `npm run build`. `npm run check:calc` (real Chromium, ~10 s, not part of the deploy) measures that
  the weight calculator sheet and its keys never move (D86); run it after touching the calculator, `Sheet` or their CSS.
- Routing (D30, D46): hash routes (`src/router.ts`), route = `{ tab, page? }`.
  A lifting session in progress (localStorage `phred.activeWorkout`) reopens at launch instead of Today (D76); an explicit
  deep link still wins.
  Each screen change is a real history entry (pushState) so back works; sub-pages
  have a visible ‹ Back button named after the screen it returns to (iOS
  home-screen apps have no reliable back swipe). Back from a deep link goes to
  the tab's top page. Launch (`initRoute` in `main.tsx`): every launch opens Today,
  except an explicit deep link (a hash with no Phred history state; an address the
  app itself navigated to, e.g. after an iOS reload or an update, is not one).
  Tapping the active tab: from a sub-page → its top page; on the top page →
  scroll to the top.
- App icon: the owner's artwork is `assets/icon-original.png` (white "P" with a
  heartbeat line on black). `npm run icons` (Python + Pillow) turns it into the
  PNGs in `public/` on a solid square of the theme's `bg` color (read from `src/theme.ts`); iOS rounds the corners itself.
- Deployed (D2) by `.github/workflows/deploy.yml` on every push to `main`.
  The Vite base path comes from `BASE_PATH` (set to `/<repo-name>/` in the
  workflow; `/` locally).

## Code map

- `src/App.tsx` – picks the screen for the current route, renders the tab bar; owns the shared sync state.
- `src/theme.ts` – the design system tokens (see "Design system").
- `src/router.ts` – hash routing with tabs: `navigate(page)` (sub-page in the current
  tab, keeps its day), `goTab()` (today), `tapTab()`, `goBack()`, `backLabel()`, `setDay()` (D70, replaces the
  address), `launchRoute()`/`initRoute()`.
  Tested in `router.test.ts`.
- `src/readiness.ts` – Readiness v1 watch score + v1.1 check-in adjustment
  (tested in `readiness.test.ts` and `checkins.test.ts`).
- `src/goals.ts` – goal versions: first-run values, `goalOn()`, water goal
  (fixed/ramp + active bonus), `ensureGoals`, `saveGoal`, `useGoals`.
- `src/migrations.ts` – data-moving database upgrades (v5: drinks library, goals; v6: starter tags).
- `src/today/model.ts` – loads Today's data from Dexie; sparkline series, labels.
- `src/screens/Today.tsx` (Readiness + tiles), `Food.tsx`, `Supplements.tsx`,
  `Training.tsx` (Activity, Weekly summary, workouts list + sport chips), `Health.tsx` (Sleep, Heart
  cards), `TabBar.tsx`, `Settings.tsx`, `WorkoutDetail.tsx`, `BackBar.tsx` – screens.
- `src/today/useTodayData.ts` – loads `loadToday` data; reloads on sync, goal or check-in changes.
- `src/logging/when.ts` (D70) – pure: `defaultWhen` (day shown, now; 00:00–04:00 → yesterday 23:59), `viewDay`
  (clamp: no future), `whenProblem`, `whenIso`, `dayText`, `whenText`, `onDay`. `src/screens/WhenField.tsx` – the
  date + time row; `src/screens/DateControl.tsx` – ‹ date › (Supplements, Food). Tested in `pastdays.test.ts`.
- `src/ui/sheetFit.ts` – pure: `fitSheet` (every bottom sheet's bottom / top / max height from `visualViewport`, below the status
  bar and above the keyboard; the held top of D70), `scrollToShow` (keeps the focused field in view). Used by `Sheet` in
  `AddSheets.tsx`. Tested in `sheetfit.test.ts`. USDA search failures: `usdasearch.test.ts`.
- `src/ui/axis.ts` (D64) – pure: x-label thinning (`thinIndices`, `labelsThatFit`), `fitToData`,
  `axisDate` ("Dec 11"), `numericTicks`. Used by `Chart.tsx`. Tested in `axis.test.ts`.
- `src/logging/drinkLink.ts` (D65) – pure: linked entry values (no caffeine), servings from mg,
  `scaleLog`, `mealAfterMove`, `portionFlOz`. The Dexie side is in `logging/store.ts` (addCaffeine,
  updateCaffeine, deleteCaffeine/restoreCaffeine, setDrinkLink) and `food/store.ts` (updateLog,
  deleteLog/restoreLog, ensureFood). Tested in `drinklink.test.ts`.
- `src/logging/scanDrink.ts` (D85) – `lookupDrinkBarcode`, `drinkDraft`, `drinkServing` / `servingScale` / `scaledMg` / `drinkPortion`
  (pure), `saveScannedDrink` / `undoScannedDrink` (one transaction each). `src/screens/DrinkBarcode.tsx` – the flow and the New
  drink review. Tested in `drinkscan.test.ts`.
- `src/ui/Ring.tsx`, `Sparkline.tsx` (+ `sparkline.ts` geometry), `icons.tsx` – hand-drawn SVG.
  `src/ui/Chart.tsx` – uPlot wrapper for full charts (memoize its labels/series).
- `src/training/training.ts` – pure: workout date/order, sport filters, training load (per workout, and
  the EvoLab daily series `loadSeries` + `recoveryText`), weekly totals, the Today Workouts tile, days since, the raw-data report. `useWorkouts.ts` loads all
  workouts. Tested in `training.test.ts`.
- `src/training/detail.ts` – pure: activity summary rows in US units (`summaryRows`), the lap table
  (`parseLapTable`, `lapCell`, `lapHeading`). Parsed at display time from the stored fields / `lapRaw`
  (no re-parse needed). Tested in `workoutdetail.test.ts` (the real walk).
- `src/training/fit.ts` (FIT decoder: record messages → time, HR, distance, speed, altitude; compressed
  timestamps, both byte orders, dev fields skipped, ZIP unpacking, cut-off files warn), `fitSeries.ts`
  (pure: ≤ 600-point buckets, pace, elevation gain), `fitLoad.ts` (link → browser download → else the
  file in `downloadActivityFitFiles`'s reply → parse → `workouts.fit` + `fitLog`). Tested in `fit.test.ts`
  (FIT files written in the test from the spec). `src/ui/Chart.tsx` also has `TimeChart`.
  `fitSeries.ts` also has `hrSeconds` (seconds at each bpm, stored as `fit.hrSeconds`).
- `src/training/zones.ts` (D62) – pure: zone bounds from max HR, time in zones, weekly Zone 2; the
  `heart.maxHr` setting (`getMaxHr`, `saveMaxHr`, `useMaxHr`). `src/screens/HrZones.tsx` – the Settings
  section, the workout's zones card, Training's Zone 2 card. Tested in `zones.test.ts`.
- `src/logging/` – water & caffeine: `day.ts` (local-day helpers),
  `caffeine.ts` (totals, late flag, bedtime estimate), `store.ts` (Add-form
  parsing, recent chips, prefill/autocomplete, Dexie reads/writes, drinks
  library, change events), `summary.ts` (per-day summaries vs goals),
  `useLogs.ts` (loads it all). Tested in `logging.test.ts`.
- `src/screens/LogCards.tsx` (Water/Caffeine cards: Today tiles → Food tab; Food → detail screens), `AddSheets.tsx` ("+ Add" bottom
  sheets), `WaterDetail.tsx`, `CaffeineDetail.tsx`, `Goals.tsx`,
  `logParts.tsx` (shared rows/forms, "Edit goal" link).
- `src/ui/Toast.tsx` – toast with "Undo" (5 s), shown after every add or delete.
- `src/checkins/checkins.ts` – check-in items and words, the 4 AM date rule
  (`checkinDateFor`), prompt hours, starter tags (`LATE_CAFFEINE_TAG`), the
  late-caffeine suggestion (`hadLateCaffeine`), summary line.
  `src/checkins/store.ts` – Dexie reads/writes (save = replace), tags (add,
  rename, hide, `ensureTags`), change event. Tested in `checkins.test.ts`.
- `src/screens/CheckinScreen.tsx` (one check-in), `Checkins.tsx` (Today prompt cards,
  Health summaries + row, the 14-day list), `TagsSection.tsx` (Settings).
- `src/backup/backup.ts` – backup file (create, validate, migrate older
  versions, preview, restore in one transaction), reminder rule.
- `src/weight/weight.ts` – weight math (pure): entry checks, trend, weekly rate,
  amber rule, goal defaults/progress. `src/weight/store.ts` – Dexie reads/writes
  (one per date, replace), change event, `useWeights`. Tested in `weight.test.ts`.
- `src/supplements/supplements.ts` – supplements math (pure): what's due on a date
  (start/stop, schedule versions, weekdays, taper weeks, replaced items), day
  groups, late groups, adherence, days left, refill state, taper week math and
  status text. `src/supplements/store.ts` – Dexie reads/writes (items, schedule
  versions, logs with on-hand updates, Take all, refill, stop, repeat week),
  change event, `useSupplements`. Tested in `supplements.test.ts`.
- `src/screens/Supplements.tsx` (tab page, Today tile, taper status card),
  `SupplementItems.tsx` (list), `SupplementEditor.tsx` (item + taper editor),
  `IngredientsSection.tsx` (ingredient rows, nutrient picker), `LabelReader.tsx`
  (crop, OCR progress, paste, review sheet).
- `src/supplements/ingredients.ts` – the fixed nutrient list (keys, names, aliases),
  `matchNutrient`, boron warning, label text, drafts, merge. Tested in `ingredients.test.ts`.
- `src/barcode/` (D66, reusable for Food v2): `barcode.ts` (pure: check digits, UPC-E expansion,
  `normalizeBarcode` → one canonical code, `formatBarcode`), `engine.ts` (the `BarcodeEngine` interface,
  the self-hosted zxing-wasm engine, `createZxingEngine(overrides)` for tests), `BarcodeScanner.tsx` (the
  full-screen scanner). Tested in `barcode.test.ts` (including the real wasm on barcodes drawn from the spec).
- `src/food/barcodeLookup.ts` (D67, D68): `lookupFoodBarcode` (library by the `foods.barcode` index → USDA
  `usdaIdsForBarcode` + `fetchUsdaFood` → Open Food Facts `searchOff`), `gtinQueries`, `draftFromUsda`, `mapOffProduct`,
  `FoodDraft` / `Candidate` (what the review shows). Fetch injectable. Tested in `foodscan.test.ts` (recorded USDA replies
  in `fixtures/usda`, recorded OFF replies in `fixtures/off`).
- `src/labels/parseNutrition.ts` (D68): the pure US Nutrition Facts parser (`parseNutritionLabel`, `parseServingSize`,
  `parseServingsPer`). Tested in `nutritionlabel.test.ts`. `src/screens/FoodBarcode.tsx` (the scan flow),
  `NutritionLabelReader.tsx` (the review sheet; reuses `CropBox` from `LabelReader.tsx` and the Tesseract engine).
- `src/supplements/dsld.ts` (D67): pure DSLD mapper (`mapDsldLabel`, `dsldRowKey`, `dsldUnit`), the
  search (`searchDsld`, fetch injectable), `lookupBarcode` (library first, then DSLD).
  `src/screens/BarcodeLookup.tsx` – the flow from the item editor. Tested in `dsld.test.ts` with
  recorded DSLD replies in `src/__tests__/fixtures/dsld/`.
- `src/labels/` (reused for food labels later): `parseLabel.ts` (the pure label parser),
  `ocr.ts` (the `OcrEngine` interface — image in → text + line confidences out — and the
  Tesseract.js engine, loaded on demand), `image.ts` (crop math, grayscale + contrast
  stretch, upscaling), `PhotoInput.tsx` (camera / Photos button, reusable for a barcode
  scanner). Tested in `labels.test.ts` (OCR mocked).
- `src/food/nutrientGoals.ts` (D58): goal versions (pure: in effect on a date, per period, status,
  words, form checks, migration from the old food target; Dexie: save / delete from a date / undo).
  `src/food/panel.ts` (D59, D60): sections, the %DV table, the upper-limit table, unit conversion,
  supplement totals, the day's panel. Tested in `nutrition.test.ts`. `src/screens/FoodGoals.tsx`.
- `src/food/` (D49–D52): `nutrients.ts` (macro keys + the D47 keys, each in one fixed unit;
  scale, sum, display), `usda.ts` (the pure USDA mapper, search/details calls, key test),
  `food.ts` (pure: meal default by time, portion scaling, entry snapshots, meal/day totals
  vs targets, eating window, overnight fast, library search, delete rules), `search.ts`
  (library first, then USDA; falls back to the library), `store.ts` (Dexie: log, undo,
  estimate, edit, delete, custom foods, hide, USDA key setting, `useFood`). Tested in
  `food.test.ts` with recorded USDA responses in `src/__tests__/fixtures/usda/` (no key in them).
- Saved meals (D72): `src/food/meals.ts` – pure: `itemsFromLogs` (drinks left out), `resolveItems` (items ↔ library, missing foods,
  portions), `itemValues`, `searchMeals`. `src/food/mealStore.ts` – Dexie: create, rename, item edits, `logMeal` / `undoLogMeal`,
  delete / restore. `src/screens/SavedMeals.tsx` – the save sheet, Add food's list and review, the two screens. `FoodParts.tsx`
  `newEntryStart` / `useMealWhen` = the meal + time defaults shared with single foods. Tested in `savedmeals.test.ts` (with recorded
  FNDDS replies).
- `src/screens/Food.tsx` (Food tab, Today's Food tile), `FoodScreens.tsx` (Add food, entry,
  My food, Quick estimate, Food library), `FoodParts.tsx` (amount form, meal picker,
  nutrient preview), `UsdaKeySection.tsx` (Settings).
- `src/labs/` (D53–D56): `labs.ts` (pure: marker keys, value and printed-range parsing,
  reference/optimal ranges, status, change since last, changes between draws, next draw,
  prep timing, default prep items, category grouping), `import.ts` (pure: CSV reader, the
  import-format parser with bad-row reasons, the import plan), `store.ts` (Dexie: import in one
  transaction + Undo, panels, results, markers, lab settings, `useLabs`). Tested in `labs.test.ts`.
- `src/screens/Labs.tsx` (Health's Labs row, Labs screen, Next labs page, Today's Labs prep card),
  `LabMarker.tsx`, `LabPanels.tsx` (list + panel), `LabImport.tsx`, `LabParts.tsx` (dates,
  status chip, range band, result sheet). `src/goalText.ts` – a goal version in words
  (goals.csv and "Changed between draws").
- `src/workouts/program.ts` (D73, D76, D77) – pure: the program CSV parser (`parseProgramCsv`, row-by-row reasons),
  week → phase → day (`weekNumber`, `programWeek`, `daysOfWeek`, `weekSettings`, `dayPlan`), session items
  (`sessionItems`, easy halving, `groupItems`, `targetText`), `setsText` / `lastText`, `weightHint`, `setVolume`, `bestSet`,
  `weekRange`, `dayPreview` (D79: the day + session items for a weekday and week, shared by the preview and Start).
  `src/workouts/store.ts` – Dexie: import / replace / retire / activate programs, start a session (blank
  set rows, weights from last time), set and item edits (each written at once), swap, add/remove sets and extra
  exercises, finish, move, delete / restore, `lastSetsFor`, `exerciseHistory`, `weekVolume`, `useLifting`.
  `src/screens/Lifting.tsx` (Training card, day preview, log, sessions, exercise history), `ProgramScreens.tsx` (Program
  with the week switcher, Import).
  Tested in `workouts.test.ts`.
- `src/workouts/cardio.ts` (D83, D87) – pure: `MACHINES`, `machineInName`, `defaultMachine`, `lastMachine`, `customMachines`, `tidyMachine`,
  `actualMinutes`, `doneTimed`, `timedText` (cardio and stretch). Saved by `setTimed` in `store.ts`; fields in `Lifting.tsx` (`TimedFields`).
- `src/workouts/calc.ts` (D86) – pure: `evaluate`, `pressKey`, `plateBreakdown`, `platesText`, `parseLb`, `DEFAULT_PLATES`, `BARS`,
  `defaultBar`. `src/workouts/plateStore.ts` – the plates and bar settings. `src/screens/WeightCalc.tsx` – the sheet and Settings'
  Weight plates. `weekZones` (D84) is in `src/training/zones.ts`, its card in `HrZones.tsx`. Tested in `cardiocalc.test.ts`.
- `src/workouts/manual.ts` (D74) – pure: `MANUAL_TYPES`, `GYM_DAY_TYPES`, `defaultGymDay`, `tidyType`, `customTypes`,
  `checkManual`. `src/workouts/manualStore.ts` – Dexie: add / update (returns the old row) / delete / restore.
  `src/screens/ManualWorkout.tsx` – the form.
- `src/workouts/links.ts` (D81) – pure: `LINK_WINDOW_MIN`, `corosSpan`, `sessionSpan`, `timesMatch`, `linkOwners`,
  `linkSuggestions`, `linkCandidates`, `corosSetsView` and `AUTO_REPS_NOTE` (D82). `src/workouts/linkStore.ts` – Dexie: `linkWorkout` (refuses one linked elsewhere),
  `unlinkWorkout`, `dismissSuggestion`, `undismiss`.
- `src/training/entries.ts` (D74, D81) – pure: the one list (`trainingEntries`: kind coros | manual | session, a session with
  its linked workouts as one entry, `unionMs` for its minutes), `entryFilters`, `weeklyEntryTotals`, `entriesTile`,
  `entryTitle`, `gymDaySources`, `manualZone2`. `src/training/useTraining.ts` – `loadTraining` / `useTraining` (entries +
  suggestions; reloads on sync and the lifting event). `src/screens/TrainingEntries.tsx` – `EntryRow`, `openEntry`,
  `LinkBanner`, `CorosSuggestions` and `CorosLinksCard` (session page, above and below the sets), `LinkedSessionNote` (workout detail), `workoutFacts`, `maxHrOf`.
  Tested in `linking.test.ts`.
- `src/screens/CorosSets.tsx` (D82) – COROS's own strength set list (`StrengthSets`) and its collapsed form
  (`CorosSetDetail`, drawn only once opened). `corostruth.test.ts` proves a synced, linked, re-parsed COROS strength workout
  changes no set, lb lifted, "Last:", hint, history, test or goal.
- `src/workouts/tests.ts` (D80) – pure: result parsing/display per measure (`parseTestValue`, `parseMmSs`, `mmSs`,
  `testValueText`), `testTarget`, `testStatus`, `programTests` (one per test_key), `testsForDay`, `anyDayTests`, `testDate`,
  `nextTest`, `goalsMet`, `gymDaysByWeek`, `consistencyProgress`, `DEFAULT_CONSISTENCY`. `src/workouts/testStore.ts` – Dexie:
  `saveTestResult` (replaces, returns the old row for Undo), delete / restore, `saveConsistency`, `useTestResults`.
  `src/training/zones.ts` `zone2Between` (Zone 2 minutes between two dates). `src/screens/ProgramTests.tsx` (Test card,
  This week's tests, Goals card, Training goals page). Tested in `programtests.test.ts`.
- `src/screens/Weight.tsx` – Today's Weight tile, Health's Weight card, the Weight screen, the
  add/edit sheet, the weight sparkline (trend line + scale dots).
- `src/backup/csv.ts` – the CSV exports. `src/backup/share.ts` – iOS share
  sheet with files. `src/backup/useBackup.ts` – last backup date, Back up / Export
  actions. `src/screens/BackupSection.tsx` – Settings section + Today banner.
  Tested in `backup.test.ts`.
- `src/coros/useSync.ts` – connection + sync state shared by every screen (auto-sync runs on any screen).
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
- `src/coros/ToolsBox.tsx` – Settings: the server's tool list from the last sync, and "Latest raw COROS
  replies" (`latestRawReport` in `rawReport.ts`: newest good reply per daily/account tool, EvoLab per
  section; per-workout tools left out), each with Copy. Tested in `rawReport.test.ts`.
- `src/util/display.ts` – display rules (e.g. when a night shows "—").
- `src/util/time.ts`, `src/util/units.ts` – dates, and metric → US display conversion.
- `coros-callback/index.html` + `src/callback.tsx` – OAuth callback page
  (`/phred/coros-callback/`). If it can't find the PKCE data (opened in Safari,
  separate storage), it shows the code with "Copy code"; the Settings page has a
  "Paste code" field to finish sign-in (Settings page, gear icon).

## Design system (D26)

Every screen uses the tokens in `src/theme.ts` (never hardcode a color, space
or font size in a component or CSS). `vite.config.ts` injects them into each
HTML page as CSS variables (`--c-*` colors, `--space-*`, `--r-*` radii,
`--fs-*` font sizes) and uses `colors.bg` for the manifest background/theme
color; `scripts/make-icons.py` reads `bg` for the icon.

- Always dark, calm (no light mode). Background `#0B0F14`, cards `#151B23`
  with a subtle 1px border `#232C37`, rounded corners (cards 18px, controls 14px).
- One accent: mint/teal `#5FD8C0` (buttons, links, sparklines, progress bars); its light tint `#BFF0E5` (`accentLight`) only for the
  hand-entered part of a bar (D84).
- Status colors, muted: good = green `#7CC492`, moderate = amber `#E2B562`,
  low = coral `#E8866E` (also errors). No harsh red.
- Apple system font (-apple-system). Big numbers use tabular figures. Labels
  small (13px) and muted grey `#8B97A4`; card titles small uppercase. Generous
  spacing (4/8/12/16/20/24/32/40 scale). Respect safe areas.
- Status bar: black-translucent; content padded by safe-area insets.
- Chart axes (D64, in `src/ui/Chart.tsx` for every chart): at most ~6 x labels (`MAX_X_LABELS`),
  as many as fit the width, thinned evenly counting back from the newest (always shown), short
  dates ("Dec 11"); the x-range is cut to the first..last slot with data (leading/trailing empty
  slots dropped, gaps inside kept; 0 is data); time charts use round minute ticks. Right padding
  leaves room for the last label. Checked at 375 and 430 px.
- Sparklines (D28): thin accent line, last point highlighted, gaps for missing or
  not-worn days. Hand-drawn SVG only.

## Today, Health and Training cards (D30, D46)

Today shows Readiness, the check-in prompt and the small tiles; the full cards
below live on Health (Sleep, Heart, Weight) and Training (Activity, Weekly, Workouts).
- "Today" = today's wake-up date (sleep and HRV for last night are dated today).
- Sleep card: hours asleep vs the Goals sleep target (progress bar), sleep score,
  bedtime → wake time, 7-night sparkline of hours asleep. If last night is not
  worn or has no data: "No sleep data for last night".
- Heart card: resting HR vs "usual" (median of the last 30 worn days before
  today, needs at least 3), shown as "+9 vs usual"; HRV avg with its COROS
  status; 7-day sparklines for both.
- Activity card: steps today and yesterday, exercise minutes, avg stress
  (`stressAvg`, else `stress`).
- Workout cards (Training list): type, day, duration, avg HR, calories (estimate), miles if
  any, sets/reps for strength; tap → workout detail.
- Data comes only from Dexie. Today makes no COROS calls of its own (the
  normal auto-sync rule still runs).

## Readiness v1 (D27, the watch score)

Each component is 0–100 (clamped):
- HRV: z = (todayHrvAvg − baseline) / ((rangeHigh − rangeLow) / 2);
  hrv = clamp(70 + 30·z). Uses COROS's baseline and normal range for that date.
- RHR: d = todayRhr − median RHR of the previous 30 worn days (needs ≥ 3);
  rhr = clamp(85 − 7·d).
- Sleep: sleep = clamp(asleepMinutes / sleep goal (Goals) × 100).

readiness = round(0.40·hrv + 0.35·rhr + 0.25·sleep). One component missing →
the others are re-weighted proportionally. Two or more missing → "Not enough data".
The sleep target is the Goals sleep target for that date (7.5 h at first).
Labels: ≥ 70 Ready (green), 50–69 Moderate (amber), < 50 Take it easy (coral).
Up to 3 reason lines, weakest component first, e.g. "HRV below your normal
range", "Resting HR 9 bpm above usual", "Sleep on target (7h 41m)"; a missing
component says so ("No HRV reading for last night"). Not-worn days are skipped
in all medians and averages. Tapping the card shows how it's calculated.
Examples (tests): HRV 27 / 38 / 33–43, RHR 69 vs 60, 461 min → 34 Take it easy;
HRV 43 / 38 / 33–43, RHR 58 vs 59, 452 min → 97 Ready.

## Readiness v1.1 (D35)

The decision is D35 (see Decisions). Details:
- If today's morning check-in has answers: final = clamp(watch + adjustment,
  0, 100). Labels use the final score. Examples: +2.5 → +3, −2.5 → −3.
- No morning check-in, or nothing answered: no adjustment, and the Readiness
  card shows a small "Add morning check-in" link.
- The card shows "Watch 72 · Check-in +5". At −5 or lower, a reason
  "You feel: low energy, sore" (items at 2 or lower, lowest first) is sorted
  with the other reasons by its 0–100 value ((avg − 1) / 4 × 100), weakest first.

## Check-ins (D34, D36, D37)

The decisions are D34, D36 and D37 (see Decisions). Details:
- Word labels (1–5): Rested/Energy Drained · Low · OK · Good · Great; Mood
  Rough · Low · OK · Good · Great; Soreness None · Mild · Moderate · Sore ·
  Very sore (1 = none); Stress Calm · Low · Some · High · Very high (1 = calm);
  Day rating Bad · Meh · OK · Good · Great. Tapping the selected word clears it.
- Screen: the items, then (night only, D75) "Grateful for…": an optional multi-line box (3–10 rows,
  grows with its lines), then tag chips (non-hidden tags, plus hidden ones already
  on this check-in), "+ New tag" (type a name → added and selected; an existing
  name, any case, is reused and un-hidden), the optional note, Save. Aim: under
  30 seconds.
- Grateful for (D75): stored trimmed in `checkins.grateful` (line breaks kept; blank → ''); morning
  check-ins have no such key; older rows without it read as ''. The summary line adds "grateful" (like
  "note"); the 14-day list adds the one-line preview (whitespace collapsed, `gratefulPreview`); opening the
  check-in shows it in full (editable). No reminders or prompts.
- One check-in per kind per date; editing replaces it (createdAt kept). The
  before-4 AM rule is `checkinDateFor`; morning check-ins never shift.
- Today: a prompt card while one is due and not done. Health: once done, a
  one-line summary ("Morning ✓ Rested Good · …") that opens it for editing, and a
  "Check-ins" row that opens either check-in, and any of the last 14 days, any time.
- Tags: the starter set is seeded once (migration v6 for existing data,
  `ensureTags` on a fresh install); "late caffeine" has the fixed id
  `late-caffeine`. Rename refuses duplicate names. Renaming and hiding are in
  Settings → "Check-in tags".
- Late caffeine uses the cutoff goal version in effect on that date, and the
  same rule as the Caffeine card's "Late" tag (`isLate`: at or after). The
  Suggested chip is dashed amber; one tap selects it. Never auto-applied.
- Check-ins count as hand-logged data for the backup reminder.
- Out of scope for now (Insights later): charts/trends of check-in data, push
  notifications, any check-in effect on goals.

## Supplements & meds (D41–D45)

The decisions are D41–D45 (see Decisions). Details:
- Item stop date = the first day it is no longer taken (Stop sets today, changeable;
  Resume clears it). Stop keeps history.
- "Delete item" (item editor, quiet coral text below Stop): confirm first; the confirm
  names the logged doses it also deletes ("To keep the history, use Stop instead.")
  and any taper that replaces this item (that link is removed). `deleteItem` removes
  the item, its schedule versions and logs and clears other tapers' `replacesItemId`
  in one transaction, then returns to the Items list with an Undo toast
  (`restoreDeletedItem` puts back the same rows and the links).
- Schedule in effect on a date = latest `effectiveFrom` ≤ date; nothing is due
  before the first version. A new item's first version starts at max(start date,
  today), so adding something you've taken for months doesn't create missed doses.
  Editing: a schedule change saves a version effective today (changeable); a
  second save on the same effective date replaces it. Dose ids stay the same across
  versions so logs keep pointing at them.
- Taper: week index = floor(days since start / 7) on the calendar (DST-safe);
  after the last week the last week's days continue; before the start nothing is
  due. Doses apply only on the week's days (and their own weekdays). On taper days
  the replaced item isn't due. "Repeat this week" edits the taper in the version in
  effect today (inserting after the current week, so past weeks don't move). "Stop
  taper" = stop the taper item today. The last-week question is stored on the
  taper item (`taperAsked` = start date + number of weeks), so it's asked once per
  taper shape.
- Status text: "Week 3 of 7 · Betaine today" / "… · Prilosec today" /
  "… · No Betaine today" (no replaced item) / "After week 7 · …" / "Taper starts Dec 21".
- Day view: logged doses that are no longer due (e.g. stopped later that day) still show.
  Groups are by label (case-insensitive), sorted by their earliest time; as-needed
  doses with no time sort last.
- Adherence counts only due, non-as-needed doses; unlogged ones count as missed only
  after their day (today never). 7d / 30d end today.
- On hand: Taken subtracts the log's amount; un-marking or switching to Skipped adds it
  back (not clamped, shown as ≥ 0). Days left = days, starting today, whose scheduled
  doses are fully covered (today's already-logged doses excluded; as-needed ignored;
  tapers and replacement included). "Refill or stop?" at on hand ≤ 0; a refill alert
  when days left ≤ the item's alert days.
- Today tile: taken / total counts only due, non-as-needed doses.
- Log time: `at` defaults to when Taken/Skip was tapped. "Edit time" (`moveDoseLog`, D70) sets date + time:
  only `date`/`at` change (status, amount and on hand stay); a new date re-files the log to that day's dose
  (the old day's dose is open again / missed), refused when that day already has this dose logged. Undo:
  `restoreMovedDoseLog`. (`setDoseLogTime` = time only, on the log's own date.)

## Ingredients (D47)

The decision is D47 (see Decisions). Details:
- `supplementItems.ingredients`: `[{id, key|null, name, amount, unit}]`, per one unit
  (cap/tab). Units: IU, mcg, mcg DFE, mg, g, kcal, CFU, other (mcg DFE and kcal since D59). Zero rows allowed; every row needs a
  nutrient (listed, or Other with a typed name) and an amount > 0 to save.
- The list (`NUTRIENTS` in `src/supplements/ingredients.ts`): Vitamin A, C, D, E, K1,
  K2, Thiamin (B1), Riboflavin (B2), Niacin (B3), Pantothenic acid (B5), Vitamin B6,
  Biotin (B7), Folate, Vitamin B12, Choline, Calcium, Iron, Magnesium, Zinc, Selenium,
  Copper, Manganese, Chromium, Iodine, Molybdenum, Potassium, Boron, EPA, DHA,
  Omega-3 (total), Caffeine, and (D59) the macro keys with food's names: Calories
  (energy_kcal), Fat, Saturated fat, Cholesterol, Sodium, Carbs, Fiber, Sugars, Added sugars,
  Protein. Keys are stable (e.g. `vitamin_d`); never rename one.
  Aliases (cholecalciferol/D3, MK-7/menaquinone, pyridoxine, cobalamin, folic
  acid/methylfolate, …) are matched as whole words, longest first.
- Editor: picker = search field over names and aliases + "Other"; ↑/↓ reorder; ✕ remove.
- Boron (`boron`): amber "Contains boron — your plan says to avoid it (low SHBG)." on
  the row, the item (editor top), the Items list, the Supplements tab row and the review.
- Label text (`itemLabel`): the strength if set, else the ingredients ("D3 5,000 IU ·
  K2 100 mcg"; CFU as "10 billion CFU").
- Taken doses count in Food's totals (D59); upper limits D60.

## Barcode scanning and supplement lookup (D66, D67)

The decisions are D66 and D67 (see Decisions). Details:
- Codes (`normalizeBarcode`): spaces/dashes ignored. Canonical form (stored in
  `supplementItems.barcode`): UPC-A as 12 digits; UPC-E expanded to UPC-A; an EAN-13 starting with 0
  (and a GTIN-14 starting with 00) = that UPC-A; other EAN-13s 13 digits; EAN-8 8 digits. 11 digits =
  UPC-A without its check digit (computed); 6/7 digits = UPC-E without check (number system 0 when
  missing). Typed 8 digits starting with 0/1 whose UPC-E check digit fits = UPC-E, else EAN-8 (the
  scanner says which). Wrong check digit → "The last digit (check digit) doesn't match"; a GTIN-14 not
  starting with 0 = a carton code (refused). Shown as printed: "0 31604 02616 5".
- Scanner: `getUserMedia` (rear camera, ideal 1920×1080), decodes the middle 90% × 50% of the frame
  every 150 ms, scaled to ≤ 1280 px wide; formats UPC-A, UPC-E, EAN-13, EAN-8; try harder + rotate.
  Torch via `applyConstraints({advanced: [{torch}]})` only when `getCapabilities().torch`.
- Lookup (`lookupBarcode`): supplement items with that barcode (index, no network, works offline) →
  DSLD (see Stack) → not found. Offline (`navigator.onLine` false) and no item: a message, no call.
- DSLD mapping (`mapDsldLabel`): product name (`fullName`), brand, serving (`servingSizes[0].minQuantity`
  + unit: "Capsule(s)" → "capsules"; the item's Unit = its last word singular, "capsule"), every row of
  `ingredientRows` and their `nestedRows`. A row's amount = the quantity for serving size 1, scaled to the
  label serving (quantity × serving count ÷ its servingSizeQuantity); the review divides per unit (same as
  the label parser). Units: mg, mcg, mcg DFE, g ("Gram(s)"), kcal ("Calorie(s)"), IU, CFU (×10⁹ / ×10⁶ for
  "Billion/Million CFU"); "mcg RAE" → mcg and "mg NE" / "mg AT" → mg (food's own units for those),
  noted "mcg RAE on the label". IU is never converted here. Matching: the name before any "(" must START
  with a listed nutrient (D47 aliases, macro keys included: "Boron Glycinate" yes, "Trans Fat" not Fat), not
  contain "from" ("Calories from Fat"), not repeat its parent row's nutrient, and blends and botanicals are
  never matched ("Aquamin F (Proprietary Blend) with Calcium" is not calcium); a vitamin/mineral/fatty-acid
  row whose name doesn't match may match by its DSLD group. Plain "Vitamin K" with MK-7/menaquinone forms →
  K2. Not recognized (never guessed): unmatched rows ("Inositol 100 mg", "Aquamin F 60 mg (Proprietary
  Blend)"), rows with no amount ("EPA (no amount on the label)", unit NP), comparator amounts ("Total Fat less
  than 1 g"), unknown units. Zero amounts are left out. A note "On the label: X" when the label's name isn't
  one of the nutrient's names/aliases. Boron warning as everywhere.
- Several DSLD labels for one UPC (e.g. a 2018 and a 2021 entry): "Which product?", on-market first, newest first.
- "Add to ingredients" from a barcode result fills Name, Brand and Unit only if they're blank, and sets the
  barcode; the fallbacks (Scan label / Paste) also keep the barcode. Save stores it. "Use its ingredients" (a
  library hit) copies that item's per-unit rows into the review (serving 1).

## Label reading (D48)

The decision is D48 (see Decisions). Details:
- Scan: `<input type=file accept=image/* capture=environment>` → the photo with a
  draggable crop box (default whole image) → `prepareForOcr` (crop, scale so the long
  side is ≥ 1800 px (max ×3) or ≤ 3200 px, grayscale, stretch so the darkest/brightest
  1% go black/white) → Tesseract (English, LSTM only, PSM auto). Progress shows
  "Getting the text reader ready…" / "Reading label…". Until the first successful load
  (`localStorage` `phred.ocrReady`) the crop screen notes the one-time ~7 MB download.
- Paste: `navigator.clipboard.readText()` in the tap; if it fails or is empty, a text box
  with "Camera or Photos → tap the text icon → Copy All on the Supplement Facts panel."
- Parser (`parseLabel`): a row = a listed nutrient name + an amount with a unit. The
  first amount/unit as printed is used; other amounts on the line become a note
  ("also 5,000 IU on the label"). Only the name before any "(" counts (a blend listing
  "(… Caffeine)" is not caffeine), except "Vitamin K (as MK-7)" → K2. A name alone on a
  line takes the amount on the next line. Menaquinone or MK-7/MK-4 (also OCR "MK=7", "MK 7")
  forces vitamin_k2, even when OCR reads the subscript as "Vitamin K3" or "Vitamin K 2"
  (an explicit "K1" stays K1). Continuation lines (no amount, starting with "(" or "from"
  (OCR "fom"), or closing a ")" they never opened) are joined to the line above
  (`joinContinuations`), so they help matching and never show as Not recognized. Ignored: %DV, "Daily Value", "Amount Per
  Serving", "Servings Per Container", footnotes (`*`, `†`), and everything after "Other
  ingredients" / "Suggested use" / "Warning" … until the next "Supplement Facts"; a line with
  no amount containing "not established" (the DV footnote, however OCR mangles its start).
  Macro lines (D59): "Calories 10" (no unit) → 10 kcal; "Total Fat 1 g", "Saturated Fat",
  "Cholesterol", "Sodium", "Total Carbohydrate", "Dietary Fiber", "Total Sugars", "Includes 1 g
  Added Sugars" (→ Added sugars 1 g), "Protein". "680 mcg DFE" keeps the unit mcg DFE.
  OCR fixes: O/o → 0 and l/I → 1 inside numbers, "meg"/"rncg"/"mcq"/"µg" → mcg,
  "rng"/"mq" → mg, "lU"/"1U" → IU, glued units ("125mcg"); a row with a fix, or from a
  line with OCR confidence < 70 (`LOW_CONFIDENCE`), is amber ("Check"). "10 billion CFU"
  → 10,000,000,000 CFU. Lines with an amount but no listed nutrient (e.g. "Proprietary
  Blend 250 mg"), names with no amount, and other text lines go to "Not recognized".
- "Serving Size N capsules/tablets/softgels/gummies" → "Label serving: 2 capsules → per
  capsule", N editable (amounts not typed by hand follow it). No serving found → N = 1.
- Review: every row editable (nutrient, amount, unit) with Include; amber rows; "Not
  recognized" lines → "Add as Other" (name = text before the amount, amount/unit only if
  printed) or "Ignore"; "Scan another photo" appends rows (earlier edits kept). "Add to
  ingredients": a duplicate nutrient (same key, or same Other name) asks "Replace" (in
  place) / "Keep both" / Cancel. Nothing is stored until the editor's Save.

## Food (D49–D52)

The decisions are D49–D52 (see Decisions). Details:
- Nutrient keys (`src/food/nutrients.ts`): energy_kcal (kcal), protein, carbs, fiber, sugars,
  added_sugars, fat, sat_fat, trans_fat (g), cholesterol, sodium (mg), plus the D47 keys in
  USDA units (vitamin A mcg RAE, C mg, D mcg, E mg, K1/K2 mcg, B1–B6 mg, biotin mcg, folate
  mcg DFE, B12 mcg, choline mg, minerals mg except selenium/chromium/iodine/molybdenum/boron
  mcg, EPA/DHA/omega-3 g, caffeine mg). A missing key = unknown (shown "—"), never 0.
- USDA mapper (`mapUsdaFood`), by nutrient id: energy 1008 (kcal), else Atwater specific
  2048, else general 2047; carbs 1005 else 1050; sugars 2000 else 1063; fat 1004 else 1085;
  vitamin D 1114 µg, else 1110 IU ÷ 40; folate 1190 DFE, else 1177 total only when there is
  no added folic acid (1186); vitamin A only as RAE (IU is never converted); boron and
  omega-3 total aren't mapped. Mass units convert (g/mg/µg); anything else is left out.
  Foundation / SR Legacy: per 100 g; portions from foodPortions in USDA order ("1 cup
  slices", "1 medium (3" dia)"; RACC skipped) + g and oz. Branded with servingSize in
  g/GRM: per serving, labelNutrients win (calories, fat, sat fat, trans fat, cholesterol,
  sodium, carbs, fiber, sugars, added sugar, protein, calcium, iron, potassium), the rest
  scaled from per-100 g; portions "1 container (150 g)" (household text, else "1 serving")
  + g and oz. Serving in ml: per serving, + fl oz. No serving: per 100 g. ALL-CAPS names
  are title-cased. Search hits show "52 kcal per 100 g" / "190 kcal per serving (42 g)".
- Scaling: per-100 g factor = grams / 100; per-serving factor = servings (a portion's
  `servings`, or grams ÷ serving grams). Entries store `factor` and a snapshot of their
  totals; editing an entry rescales its OWN snapshot (`snapshotFood`), so editing or
  deleting a library food never changes past days.
- Meal default: before 11 AM Breakfast, before 3 PM Lunch, before 9 PM Dinner, else Snack;
  the meal follows the time until picked by hand (a meal's "+ Add" picks it).
- Library: saving an entry adds the food (USDA matched by fdcId) and bumps lastUsedAt and
  useCount; Undo of that entry removes a food it added. Quick estimates are one "serving";
  not saved to the library unless asked (then kind 'estimate', editable like custom).
  Delete only when no entry uses the food; otherwise Hide (out of search and Recent).
- Totals: see "Food goals, nutrient panel, upper limits" below (D58–D61).
- Eating window: inside = start ≤ time < end (end after start, same day), using the window
  version in effect on the entry's date. Status: before → "opens in 45m", open → "open,
  3h 12m left", after → "closed". Overnight fast = last entry of the day before → today's
  first entry ("Last night's fast 15h 05m"); nothing today yet → "Fasting 13h so far";
  nothing the day before → not shown. Only shown while the window is on.
- Out of scope (Food v3): recipes, favorites, plant-diversity count, olive oil and dairy
  tracking, notifications. "Add several" (logging many foods in one sheet) is dropped in favor of Add another (D71)
  and saved meals (D72). (Logging on past days came with D70; barcodes and label scanning with D68.)

## Saved meals and Dishes (D72)

The decision is D72 (see Decisions). Details:
- Items: `food` (foodId, amount, portion; numbers come from the library food when it's logged) or `estimate` (its own numbers for
  one portion; also an entry whose food isn't in the library). Entries with `caffeineEntryId` (D65) are left out with the note
  "Drinks with caffeine are logged from Caffeine". Default name = meal + first item ("Dinner: Chicken").
- Portion used = the food's portion with the saved label (`linkPortion`), else the saved portion.
- `logMeal`: one transaction, one normal `foodLogs` row per checked item (all at the picked time; foodId null for estimates), each
  with its own snapshot; bumps the foods' and the meal's useCount / lastUsedAt; a hidden food stays hidden. An amount that
  can't be worked out saves nothing. Later edits of the food, the meal or an entry never change other entries.
- Missing food: deleting a library food (the confirm names the saved meals that use it) sets its items to `foodId: null` +
  `lostFoodId`, so a reused id can never stand in; Undo of the delete links them again. A saved meal doesn't block deleting a food,
  but undoing the entry that created a food keeps the food if a saved meal uses it.
- Add food lists 5 saved meals, then "Show all saved meals (n)". Search matches the meal's name and its items' names.
- Dishes: per 100 g with USDA's portions in USDA order (default the first); "Quantity not specified" is skipped. Whole foods, Dishes
  and Branded are separate requests: a part that fails (after its retry) never hides the others or your foods; a note says "Branded
  didn't load: USDA answered 503. Try again" (`failedText`). The search isn't re-sent when the data changes (e.g. after Add). A dish already in the library shows under Your foods (also under
  the Dishes chip). They also show when linking a drink or adding an item to a saved meal.

## Food barcodes, Nutrition Facts labels, Add another (D66–D69, D71)

The decisions are D66–D69 and D71 (see Decisions). Details:
- Codes: `normalizeBarcode` (D66) → the canonical code, stored in `foods.barcode` (indexed, v15). USDA's `gtinUpc`
  ("0016000160583", 12/13/14 digits) is stored canonical too (`canonicalBarcode`); migrateToV15 rewrote old rows.
- Lookup order (`lookupFoodBarcode`), the first source with a match wins: 1) your foods with that barcode (offline
  too; hidden ones included, logging unhides) → straight to the amount step; 2) USDA Branded (needs the key; none →
  skipped with a note): `foods/search?dataType=Branded&query=` the UPC-A, then GTIN-13, then GTIN-14 form, stopping
  at the first that matches; the search is free text, so a hit counts only if its `gtinUpc` normalizes to the scanned
  code; newest first, details for at most 5 (`USDA_MAX_DETAILS`). A match already in the library by fdcId gets the
  barcode and goes to the amount step. 3) Open Food Facts (also when USDA failed; its error then shows as a note).
  Offline with no saved match: a message, no calls.
- Drafts (per serving, for the review = Create food prefilled): USDA per-serving foods keep the household label
  without the "(42 g)" part (ml stays in the label, e.g. "8 oza (240 ml)", so linked drinks read it) + serving grams;
  per-100 g foods get a "100 g" serving. OFF: `_serving` values, else `_100g` × serving quantity / 100, else per 100 g
  / 100 ml ("Package serving: 2 Bars (no weight given…)" note); mass values arrive in grams → mg / mcg; energy kJ only
  → ÷ 4.184; vitamins and minerals only when OFF's `_unit` is a mass (IU → "not converted" note); vitamin K (K1/K2)
  and folate (DFE) never taken. Saved with kind 'usda' + fdcId (USDA) or 'custom' (OFF), source 'USDA' /
  'Open Food Facts', and the barcode; an ml serving with no grams adds a "fl oz" portion.
- Nutrition Facts parser (`parseNutritionLabel`): rows = a known name (anchored; the longest name wins, so "Saturated
  Fat" isn't Fat; names inside "( )" don't count) + the first amount after it. Names: Calories, Total Fat, Saturated /
  Sat. Fat, Trans Fat, Cholesterol, Sodium, Total Carbohydrate / Total Carb., Dietary Fiber, Total Sugars, "Includes N g
  Added Sugars", Protein, and the vitamins / minerals of the D47 list ("Vitamin K" = K1). Read but listed as Not
  recognized: polyunsaturated / monounsaturated fat, soluble / insoluble fiber, sugar alcohol, net carbs, phosphorus,
  chloride… Ignored: "Calories from Fat", "Amount per serving", "% Daily Value", the dual-column header; everything
  after the footnote ("The % Daily Value (DV) tells you…", "Percent Daily Values are based…", "Calories: 2,000 2,500",
  "Ingredients") until the next "Nutrition Facts" (old labels' DV table would read as nutrients). %DV is ignored when an
  amount is printed; a vitamin/mineral with only "%DV" → Not converted ("10% DV only"), never guessed. Units →
  food units: g / mg / mcg exact; "mcg RAE" = mcg; vitamin D IU ÷ 40 (noted); other IU and folate not in "mcg DFE" →
  Not converted. Dual-column labels (per serving / per container, or as packaged / as prepared): the first amount is
  used, the rest noted "also 24 g in the next column"; also when Live Text puts the second column on its own line.
  Side-by-side rows ("Total Fat 4.5g 7% Total Carb. 29g 10%") give two rows. A name alone on a line takes the next
  numbers-only line(s), in order. "<1 g" / "less than 1 g" → 1 g, amber, "label says less than 1 g". Serving: "Serving
  size 2/3 cup (55g)" → household "2/3 cup" + 55 g (or ml), also on the next line; "8 servings per container",
  "Servings Per Container about 4", "Servings 6". OCR fixes (amber "Check"): O/o → 0 and l/I → 1 in numbers (also a
  lone O before a unit: "Omg"), "m9" → mg, "mc9"/"meg"/"µg" → mcg, a grams nutrient's unitless number ending in 9 → the
  9 was the "g" ("89" → 8 g, noted), a unitless amount otherwise "no unit printed"; serving "(559)" → 55 g (flagged);
  lines under 70% OCR confidence (`LOW_CONFIDENCE`).
- Review → "Use these values" fills Create food (included rows overwrite those fields; vitamins/minerals are added to
  the form); nothing is stored until Save.
- Add another (D71): after Add on Add food (or Quick estimate), the page shows what was added with "Add another to
  <meal>" and "Done" (Undo toast as before). Add another keeps the date, meal and time for every following entry of
  that visit (also through Create food / a barcode review / Quick estimate). Done = back to where "+ Add" was tapped.
- Meal time default (D69, `latestMealTime`): a new entry whose meal already has entries that day starts at that
  meal's latest entry time (the day shown, or the date picked); picking another meal moves the time to its latest
  entry (or back to now) until the time is changed by hand. Not when Add another carried a time.

## Paste from Claude (D88)

The decision is D88 (see Decisions). Details:
- Format (`src/food/claudeImport.ts`): first line exactly `phred-food v1` (any case), a header row, one CSV row per item. Columns in any
  order: `name,amount,unit` (required), `grams` (optional), then any food nutrient key (`FOOD_NUTRIENTS`; Phred's own name for it, e.g.
  "Calories" or "Saturated fat", also works; nothing looser). Values are for the whole amount, in Phred's food units, blank = unknown.
  All columns, and an example (a test reads it from here):

```
phred-food v1
name,amount,unit,grams,energy_kcal,fat,sat_fat,trans_fat,cholesterol,sodium,carbs,fiber,sugars,added_sugars,protein,vitamin_a,vitamin_c,vitamin_d,vitamin_e,vitamin_k1,vitamin_k2,thiamin,riboflavin,niacin,pantothenic_acid,vitamin_b6,biotin,folate,vitamin_b12,choline,calcium,iron,magnesium,zinc,selenium,copper,manganese,chromium,iodine,molybdenum,potassium,boron,epa,dha,omega_3,caffeine
"Chicken burrito bowl, brown rice",1,bowl,520,640,22,7,0,125,1350,62,12,5,0,45,,,,,,,,,,,,,,,,180,4.5,,,,,,,,,1100,,,,,
Fish taco,2,taco,,420,18,3.5,,60,780,42,5,4,1,24,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,,
```

- Units: energy_kcal kcal; fat, sat_fat, trans_fat, carbs, fiber, sugars, added_sugars, protein, epa, dha, omega_3 g; vitamin_a (RAE), vitamin_d,
  vitamin_k1, vitamin_k2, biotin, folate (DFE), vitamin_b12, selenium, chromium, iodine, molybdenum, boron mcg; everything else mg.
- Whole text refused: another first line or version, no header or items, name / amount / unit column missing, a column twice. ``` lines
  are ignored. A row can't be added (listed with every reason; the good rows still can): no name / unit, amount or grams not above 0, a value
  that isn't a plain number ("~300", "12 g", "-5", "1,5"; "1,350" in quotes is fine), more or fewer values than columns, no nutrient
  values, unit g with a different grams. Unknown columns: named on top and on each item with a value there; never counted.
- `logClaudeItems` (one transaction; `undoClaudeItems`): entries have kind 'estimate', source 'Claude estimate', factor 1, amount and unit
  as given. Saved foods (`claudeFood`): kind 'custom', source 'Claude estimate', one serving = the whole amount ("2 taco"), plus one unit
  ("taco") and g / oz when grams are known; logging them again gives kind 'estimate' (`entryKind`).
- The "estimate" tag on Food tab entries = kind 'estimate' (quick estimates too). A `caffeine` value counts in Food's nutrients only, not on the
  Caffeine card. food_log.csv has a `source` column. No schema bump. Tested in `claudefood.test.ts`; screen: `ClaudePaste.tsx`.

## Food goals, nutrient panel, upper limits, display names (D58–D61)

The decisions are D58–D61 (see Decisions). Details:
- Goals (`nutrientGoals`, `src/food/nutrientGoals.ts`): a goal = all versions with one `goalId`;
  in effect on a date = the latest version with startDate ≤ date (none before the first; an
  `ended` version = deleted from that date). Saving a version replaces one on the same date and
  removes later ones. Delete = an ended version from a chosen date (rows are never all removed,
  so the starting goals aren't re-seeded). Values are in the nutrient's food unit; unused bounds
  null. Status: max → ok / over (strictly above; amber); min → under (neutral grey) / met (mint);
  range → under / met / over. Meal goals count each meal's food; day goals count the day's totals
  (food + supplements when included). Starting goals (`INITIAL_NUTRIENT_GOALS`, ids `carbs-meal`,
  `carbs-day`, `fiber-day`): carbs ≤ 50 g per meal, ≤ 150 g per day, fiber ≥ 35 g per day.
- Supplements in totals: each Taken log adds log amount × the item's per-unit ingredients on that
  date (skipped add nothing). Conversion (`toFoodUnit`): g / mg / mcg exact; kcal as kcal; vitamin
  D 40 IU = 1 mcg; folate only as "mcg DFE". Not converted (listed apart, never guessed): vitamin
  A IU, vitamin E IU, folate in plain mcg/mg, other IU, CFU, "other". "Other" ingredients (no key)
  are listed by name. "Include supplements" (setting `food.includeSupplements`, default on) only
  changes the totals and goals; upper limits always count supplements.
- Panel rows: every nutrient with data today (unknown = hidden, never 0); %DV from the FDA adult
  DVs (`DAILY_VALUES`; vitamin K's 120 mcg applies to K1 and K2 each; none for calories, sugars,
  trans fat, boron, EPA/DHA/omega-3, caffeine).
- Upper limits (`UPPER_LIMITS`, IOM adult ULs per NIH ODS): A 3,000 mcg (preformed; noted), C
  2,000 mg, D 100 mcg, E 1,000 mg*, niacin 35 mg*, B6 100 mg, folate 1,700 mcg DFE* (= 1,000 mcg
  folic acid), choline 3,500 mg, calcium 2,500 mg (2,000 after 50; noted), iron 45, magnesium 350
  mg*, zinc 40, selenium 400 mcg, copper 10 mg, manganese 11 mg, iodine 1,100 mcg, molybdenum
  2,000 mcg, boron 20,000 mcg. * = supplements only (food not counted). Above = strictly over.
  Provider-approved (`providerApprovals`, key + `since` date): silences the amber, shown
  "Provider-approved since …", Undo. No notifications.
- Display names: `foods.displayName` (blank = the name). An entry shows its library food's display
  name, else its own `foodLogs.displayName` (Rename on an estimate not in the library), else the
  logged `foodName`; numbers never change. food_log.csv and food_library.csv have `display_name`
  next to the original name.
- List rows app-wide: `.list-row` / `.row-text` (min-width 0) / `.clamp-2` (2 lines then "…") /
  `.row-nums` (fixed right column, no wrap); button.workout and lab rows let their text shrink.
  Checked at 375 and 430 px with very long names.

## Labs (D53–D56)

The decisions are D53–D56 (see Decisions). Details:
- Import format (CSV, header required, any column order, extra columns ignored, quoted fields
  with commas / line breaks / "" allowed):
  `date,lab,ordered_by,fasting,category,marker,value,unit,ref_low,ref_high,ref_text,optimal_low,optimal_high,tracked`.
  date YYYY-MM-DD (a real date); fasting and tracked yes/no/blank; value = a number ("1,234"
  ok), a comparator number ("<0.5", "≥ 60" → value + comparator '<'/'>'), or text ("Negative",
  value null); ranges blank or numbers. Bad rows (bad date, no marker, no value, a range that
  isn't a number, low above high, unreadable yes/no, the same marker twice for one panel) are
  listed with the reason and skipped. A one-sided printed reference fills an empty bound
  ("<100" → ref_high 100).
- Panels = rows with the same date + lab (lab compared trimmed, any case); an existing panel
  is reused (its blank ordered-by / fasting filled). Markers match by key (`markerKey`: name
  lowercased, non-letters/digits → "_", e.g. "LDL-C" → `ldl_c`) or exact name; new names create
  markers with the row's category, unit and tracked. Existing markers are not changed. A
  result for the same panel + marker replaces the old one (listed in the preview). Import = one
  transaction; Undo deletes what it added and puts back what it replaced.
- labs.csv (CSV export) is exactly this format (one row per result, oldest panel first), so it
  re-imports to the same data.
- Reference range (`referenceRange`): both bounds stored → inclusive. Otherwise the printed text
  decides a one-sided bound: "<100" exclusive, "≤1.0" / "<=1.0" inclusive, ">39" exclusive,
  "≥" / ">=" inclusive; "3.5-5.0" both inclusive. A lone stored bound with no usable text is
  inclusive. Optimal bounds are inclusive.
- Status (`resultStatus`): "Outside range" (amber chip; marker screen adds "Outside the
  reference range: discuss with your provider.") if outside the reference; "Outside optimal"
  (muted chip) if inside it but outside optimal; else "In range" (green text). No number or
  no range → "No range"; a text value equal (any case) to the printed reference is In range.
  Comparator values: "<c" = anything under c; In range only if every possible value is, else
  outside on the side it could cross (e.g. "<20" with 10–50 → below). Shown with "≈".
- Change since last test: the latest numeric result − the previous panel's numeric result for
  that marker (panels without it are skipped), "↑ 12" / "↓ 0.4" / "→ 0" ("≈" with comparators).
- Changed between draws (`changesBetweenDraws`): between each pair of panels that have the
  marker, supplement items with startDate / stopDate in [earlier draw, later draw) ("Started
  Magnesium", "Stopped Fish oil") and goal versions starting in that window (not a goal's first
  version), in words (`describeGoal`), plus food goal versions ("Food goal: Carbs ≤ 120 g per
  day"; the starting goals' first versions are not changes).
- Next draw: `labSettings.nextDrawDate`, else the latest panel + 6 months (month end clamps:
  Aug 31 → Feb 28). Prep items `{id, text, leadTime '2w'|'72h'|'24h'|'morning', doneFor}`;
  checked = doneFor equals the current draw date (a new date starts unchecked). Lead times are
  14 / 3 / 1 / 0 calendar days before the draw (DST-safe); an item applies from its lead time
  until the draw (cumulative). Today's card shows 0–14 days before the draw. The default list
  (the provider's sheet, `DEFAULT_PREP_ITEMS`) is used until the list is saved.
- Out of scope: PDF/photo extraction of lab reports, charts beyond sparklines and the range
  band, doctor-visit PDF, any interpretation text beyond "discuss with your provider".

## Training program and lifting log (D73, D76–D78)

The decisions are D73, D76, D77 and D78 (see Decisions). Details:
- Import format (CSV, header required, any column order):
  `kind,phase,weeks,weekday,day_name,order,name,sets,reps_low,reps_high,unit,per_side,load,pair,step_lb,reps_left,minutes,optional,easy,swap,notes`.
  kind week | exercise | cardio | stretch. weeks "1-4" or "8". weekday Mon…Sun (any case, 3+ letters); week rows may list
  several ("Mon,Tue,Wed", in quotes; blank = every day); other rows exactly one. Exercise rows need day_name, order, name,
  sets, reps_low (reps_high blank = same), load (barbell, dumbbell, dumbbells, cable, machine, kettlebell, bodyweight,
  band); unit reps (default) | steps | sec; per_side / optional / easy yes|no|blank; pair one letter; step_lb a number
  (blank = no hint); reps_left "2" / "2-3" / "4+". Cardio/stretch rows need minutes. Every problem of a row is listed
  (line + reasons); also a weekday named two ways in overlapping weeks, or the same exercise twice on a day. A row with
  more columns than the header is refused ("a comma inside a field needs quotes"). Nothing imports until no row has a
  problem.
- Programs (`programs`): one active; a new import retires it; "Replace plan" keeps the same program (rows, csv, name,
  start date replaced). Sessions keep a snapshot of their items, and history is linked by exercise name
  (`exerciseKey`: trimmed, spaces collapsed, any case), so re-importing never touches logged data.
- Week = floor(days since start / 7) + 1 (calendar days, DST-safe); before the start week 1 (to try it); after the last
  week the last week repeats. The weekday picks the day; the day's rows give its name and phase. Week rows: those for
  every day first, then ones naming this weekday; they set the default reps left (rep sets only; a row's own reps_left
  always wins), easy and notes. Easy = sets ÷ 2 rounded up, "about 10% lighter" on the target, no weight hint.
- Preview (D79): `dayPreview(rows, startDate, today, weekday, week?)` → {week, planWeek, day, items}; `startSession(db,
  program, weekday, now, week?)` uses it, so the preview is exactly what Start creates. A session started from another week's
  preview stores that week.
- Session (`workoutSessions`): startedAt = the Start tap, endedAt = the Finish tap (kept for COROS linking in v1b),
  date = startedAt's local day; items = the plan snapshot + skipped / note / done / swapped / extra. Sets
  (`workoutSets`): created blank at Start (one per set), every keystroke / ✓ / chip saved at once; only ✓ (`done`) sets
  count anywhere. Weight prefill = last time's set n (else its last set); bodyweight 0; band none. Reps blank.
- Last time = the latest other session with done sets of the name being logged. Swap logs the item's sets under the
  swap's name (from swap "Name (reason)"); not-done sets take that name's last weights; swapping back restores the name.
- Hint "Try +N lb": every done set last time reached reps_high and the row has step_lb; → last time's heaviest + step,
  applied to not-done sets on tap. Not on easy days or swapped items.
- Lb lifted per set = weight × reps, × 2 for dumbbells, × 2 per side; bodyweight = the added weight; bands and sec sets
  0. "This week" = Monday–Sunday. Best set = heaviest weight, more reps break ties.
- Cardio (D83): `items[].actualMin` (starts as the plan's minutes; null = left blank) and `machine` (null = not picked), saved on every
  change. Default machine at Start: the one machine the item's name says ("Easy bike" → Bike; "Bike or rower" = none), else the machine
  the last time that item was ticked, else none. Custom names = every non-built-in name in any session, newest first. A session from
  before D83 has neither key: its plan minutes are shown. Only ticked cardio is in history and CSV. Never counted as Zone 2 or lb.
- Stretch (D87): `items[].actualMin` the same way, no `machine`; missing = before D87 (its plan minutes are shown). Every Start sets
  cardio and stretch minutes from the plan, never from last time.
- Weight calculator (D86): × and ÷ before + and −, rounded to 0.01; an unfinished sum, ÷ 0 or a result under 0 shows a message and "Use"
  is off. It opens with the box's weight: a digit replaces it, an operator adds to it. "Use" fills that one box (saved like typing).
  Plates (load barbell only): any number of each size; heaviest first, else the fewest plates that fit; not loadable → nearest below and
  above, each tappable; up to 2,000 lb (`MAX_PLATE_LB`). Bar default 45 (25 when the name says EZ), remembered per logged exercise name.
  "lb each" (`weightIsEach`) = load dumbbells, or load dumbbell that is per side or named one-arm / single-arm. Lb lifted is unchanged (D77).
  The sheet holds still from open to "Use": `Sheet still` ignores `visualViewport`, has no slide-in, sits at the bottom by CSS alone and
  can't be dragged; `afterKeyboard` (`AddSheets.tsx`) first lets an open keyboard slide away (at most 0.7 s). Fixed heights in
  `styles.css`: expression line (its end stays in view), result line, keys, buttons, four equal bar buttons, `.plate-info` (176 px,
  reserved while empty, scrolls inside; a shorter screen shrinks only this area). No text field: "Custom" bar is typed on the same
  keypad ("Bar: 22.5 lb" → "Set bar 22.5 lb"; operators off; tap Custom again to cancel). Never add content there without a fixed height.
- Out of scope now: month/year totals (Insights), a rest timer. (Manual workouts and COROS linking came with v1b, D74 and
  D81; tests with v1c, D80.)

## Program tests and goal progress (D80)

The decision is D80 (see Decisions). Details:
- CSV: kind `test`, and 7 columns after notes: `test_key,test_role,measure,better,goal_type,goal_low,goal_high`
  (`TEST_CSV_COLUMNS`; optional, so files without them import; a test row in such a file is refused with "test rows need the
  columns …"). Test rows use phase, weeks, weekday (one, or blank = any day that week), name and notes; other columns are
  ignored. test_key any text (matched any case); test_role baseline | retest; measure lb | reps | m | time | in | yesno;
  better higher | lower (may be blank for yesno); goal_type pct | abs (goal_low required, goal_high blank = goal_low, low ≤
  high, not both 0) | beat | yes (no goal values). yes ⇔ yesno. Across rows: one baseline and one retest per key, a retest
  needs a baseline with the same measure / better / goal, and can't start before it. Every reason listed per row.
- Test rows are not workout items (`isDayItem`): days, day plans, sessions and lb lifted ignore them. Stored in
  `programs.rows` with `test` (TestSpec).
- Where: `testsForDay(rows, start, date, weekday, week)` (weekday tests of the actual program week, not the repeated last
  week; none when date < start); `anyDayTests(rows, start, today)` (the week today falls in, from week 1). Dates of a weekday in
  week w: `testDate` (week w = start + 7(w−1) … +6).
- Values: lb / m decimals ≥ 0; reps whole; time "m:ss", "h:mm:ss" or with tenths ("7:36.4"), seconds < 60, stored as seconds;
  in may be negative / decimal ("−" accepted); yesno 1 / 0.
- Target (`testTarget`): pct = baseline ± |baseline| × goal% (toward better), abs = baseline ± goal units (time: seconds), each
  bound rounded like the measure (time and reps whole, others 0.1); "lower" goes down ("7:36 (5% faster)"). Met when the retest
  reaches the goal_low bound (≥ for higher, ≤ for lower; above the range still counts). beat: strictly better than the
  baseline. yes: the retest is Yes (a baseline only moves it from Waiting to Target set). (225 lb at 10–15% → 247.5–258.8 lb.)
- Results (`testResults`): one per program × test_key × role; entering again replaces (Undo restores). Separate from sets:
  never in lb lifted, history or sets.csv.
- Consistency: gym days = distinct dates of finished (`done`) Phred sessions and of manual workouts with "Counts as a gym day"
  (D74, `gymDaySources`) within a program week; sessions before the start
  date belong to no week (still in history and lb lifted). Weeks met so far counts started weeks; "can't be reached now" when
  met + weeks still open < weeks needed. Zone 2 per program week = `zone2Between` (the Zone 2 card's rules, plus manual Zone 2
  estimates, shown as "includes N min entered by hand"). Goals
  (`programs.consistency`, default `DEFAULT_CONSISTENCY` 4 days / 10 weeks of the program's weeks / 120 min) are edited on the
  Training goals page (not versioned; per program).
- Out of scope: charts of test results, linking results to COROS, retest reminders.

## Manual workouts and COROS linking (D74, D81)

The decisions are D74 and D81 (see Decisions). Details:
- Manual workouts (`manualWorkouts`): type (built-in or typed; a typed built-in name keeps its own spelling, `tidyType`),
  start (When row, no future), whole minutes (> 0, ≤ a day), miles (2 decimals), effort 1–10, notes (trimmed), Zone 2
  minutes (≤ the minutes), gymDay. Gym day defaults on for Bike, Row, Elliptical, Stair stepper, Strength (any case), off for
  the rest, and follows the type until toggled. Custom types: every type typed before that isn't built in, newest first, one
  per spelling (any case). They have no heart rate: zones and training load stay blank; their minutes count in the weekly
  chart, their Zone 2 estimate in the Zone 2 card (`weeklyZone2(..., manual)`, `manualMin`) and the consistency Zone 2
  (`zone2Between(..., manual)`); gymDay counts as a gym day. A manual workout counts as hand-logged data for the backup reminder.
- Matching (`timesMatch`, absolute ms: session ISO with its own offset vs COROS Unix seconds, so offsets and DST never
  matter): the COROS span = startTs → endTs (else start + duration); it matches when the spans overlap or the COROS start is
  within 30 min (`LINK_WINDOW_MIN`, inclusive) before the session's start or after its end. No startTs → never.
- Suggestions (`linkSuggestions`, recomputed whenever the data changes, so after each sync and after Finish): finished
  sessions × matching COROS workouts that aren't linked to any session and weren't dismissed for that session (newest
  session first, then the workouts newest first). Never linked without a tap. "Not this one" = a `linkDismissals` row (one
  per session × workout; Undo deletes it); a re-sync never brings it back; it can still be linked by hand.
- Links: `workoutSessions.corosIds` (labelIds, in link order). `linkWorkout` refuses a workout linked to another session
  ("linked-elsewhere": unlink it there first); Unlink always available (Undo relinks). Deleting a session takes its links
  with it (Undo restores them).
- The one list (`trainingEntries`): each finished session with its linked workouts is one entry (date = the session's;
  minutes = the session span joined with the linked workouts' spans, overlaps once, gaps not counted; training load = the
  linked workouts' sum); linked COROS workouts aren't listed apart; sessions in progress aren't listed. Used by the list, the
  Today tile, days since and the weekly chart. Zone 2 (card and consistency) and training load keep using every COROS
  workout, linked or not, unchanged. Gym days count a date once.

## Weight (D38, D39, D40)

The decisions are D38, D39 and D40 (see Decisions). Details:
- Entry: "+ Add" (Today card and Weight screen) opens a sheet: big lb field
  (decimal keypad, focused in the same tap), the hint text, When (date + time, D70; now by
  default, 00:00–04:00 → yesterday 23:59; not in the future). Stored rounded to one decimal at the
  picked time. If the date already
  has a weigh-in, or the value is outside 80–500 lb, an in-page box asks first
  ("Replace" / "Yes, save" or "Change"). Editing (tap an entry on the Weight
  screen) can change weight and date; moving onto a date that has one replaces
  it (asks first). Every add/edit/delete has a toast with Undo.
- Trend (`trendPoints`, recomputed from all entries every time, so edits and
  deletes update later trends). Trend on a day without a weigh-in: straight line
  between the weigh-ins around it, carried forward after the last, none before
  the first (`trendOn`). Weekly rate = trendOn(today) − trendOn(today − 7);
  none until there are 7 days of trend ("Weekly rate after 7 days").
- Today's Weight tile: trend + weekly rate (opens Health).
- Health's Weight card: trend (big, one decimal), latest scale
  weight + its date (small), "−0.8 lb/wk" (amber only when losing faster than
  1% of the trend weight a week; exactly 1% isn't amber; gains are never
  colored), "4.2 of 9.6 lb · goal 182.4 lb" + bar (how far the trend has moved
  from the start toward the target), 30-day sparkline (trend line + small grey
  dots for scale weights, one shared scale). Tap → Weight screen.
- Goal: see Goals. Until a start weight exists: "Set after your first weigh-in".
- Out of scope: body fat %, body measurements, smart-scale import, any link
  between weight and food or water targets.

## Water & caffeine

- Every entry: source "manual", time = ISO with offset, `date` = its local day
  (a day = local midnight to midnight; editing the date/time moves it to the right day, D70).
- Today cards: Water "42 / 75 oz" + mint bar, "+15 oz active day" when the
  bonus applies. Caffeine "140 / 190 mg" + bar (mint, amber at ≥ 80% of the
  cap, coral above the cap), "Last 9:12 AM", "Late" tag if any caffeine is at
  or after the cutoff. Each card has ONE "+ Add" button (no preset buttons).
  Each add/edit/delete shows a toast with Undo for 5 seconds.
- Water "+ Add" sheet: big number field (inputmode decimal, focused in the
  same tap so the keypad opens), "oz", time (now, editable), Add (Return
  also adds). "Recent" chips: up to 4 most-used amounts from the last 30 days
  (ties → most recent), hidden until 3+ entries; a tap fills the field only.
- Caffeine "+ Add" sheet: Drink name (optional) with autocomplete from drinks
  logged before, "mg caffeine", optional "fl oz", "also counts as water"
  (needs fl oz), time (now). Picking or typing a known name (case-insensitive)
  prefills mg, fl oz and the toggle from the drinks library (all editable).
  "Recent" chips: the 3 most recently logged drinks (tap fills the form).
  No name → stored with drinkName '' and shown as "Caffeine" (no library entry).
- Drinks library (`drinks`): built only from logged entries, never seeded.
  Each named log updates its drink with that log's values (if it's the newest)
  and lastUsedAt/uses. A typed name matches a drink by `drinkKey` (trimmed, spaces collapsed, any
  case) and keeps the drink's own name (the entry is stored under it too); renaming is only in the list. The Caffeine screen's "Drinks you've used" list can
  rename (also renames that drink's past entries; refuses a duplicate name),
  change the default mg, or remove a drink (entries keep their name).
- Drinks with nutrition (D65): `drinks.foodLink` {foodId, portionLabel, amount, mg}: amount ×
  the food's portion is one serving with `mg` caffeine. Logging the drink (Add sheet or a recent
  chip; the sheet says "Also logs 1 can of … to Food (Lunch), without its caffeine") also logs a
  food entry: mg / link.mg servings, meal from the time (D50), the food's lastUsedAt/useCount bumped,
  snapshot WITHOUT `caffeine` (the caffeine log is the source of truth). `caffeineEntries.foodLogId`
  ↔ `foodLogs.caffeineEntryId`. Edits: caffeine mg/time → the entry scales by the mg ratio and moves
  (meal follows only if it was the old time's default), the log's fl oz scale too; the entry's
  amount/time → the caffeine mg and fl oz scale by the factor ratio and move. Deleting either
  deletes both; Undo puts both rows back. Food entries show a ☕ marker; the entry screen explains
  the link. Linking sets the drink's fl oz from the portion ("(473 ml)", "fl oz") if it had none.
  A linked food can't be deleted (counts as used) until unlinked; a missing food → caffeine only.
  The link also saves the portion itself (`foodLink.portion`); the portion used = the food's portion
  with the link's label (exact, then any case/spacing), else the saved portion. A link that still can't
  log food (food deleted, serving gone) says so in amber on the drink and in the Add sheet
  (`linkProblem`), and the toast says "No food entry: check its Nutrition link"; caffeine is still logged.
  Unlinked drinks work exactly as before. "Counts toward water" is per drink in the drinks list
  (needs fl oz, off by default) and prefills the Add sheet's toggle.
- Drink barcodes (D85): a drink matches by its own `barcode`, or by being linked to a food that has it. Caffeine comes only from the
  data (USDA nutrient 1057; Open Food Facts grams → mg, per serving, else per 100 × serving); missing or 0 → blank. A USDA food
  (found now, or already in the library) without caffeine: Open Food Facts' caffeine only (`caffeineFrom`, `caffeineForServing`):
  as is when the servings are the same size (within 2%), else converted by volume (or weight); sizes not comparable, no answer in 6 s
  (`CAFFEINE_WAIT_MS`), an error or offline → blank. Name, serving and nutrition stay USDA's. On Open Food
  Facts a liquid (`liquid`: listed per 100 ml, or package sold in ml) with a "355 g" serving is 355 ml. Changing the fl oz scales
  caffeine (until typed by hand) and the linked amount; data only per 100 ml / 100 g needs the fl oz (or servings) typed first.
  A new food is saved with the checked mg as its own `caffeine`; the drink's food entry still leaves caffeine out. No nutrition → no
  food, only the drink with its barcode. A typed name you already have gets the barcode (its nutrition link stays); if it has
  another barcode, it's refused. The drink's edit form shows "Barcode … · Remove".
- A drink that counts as water adds its oz to that day's water total and shows
  in the water list as "from Brewed coffee" (edited on the Caffeine screen).
- Caffeine at bedtime (rough estimate, labelled so): bedtime = median sleep
  start of the last 14 worn nights (nights with real COROS sleep data), measured
  from noon so times after midnight work. mg still active = Σ mg · 0.5^(hours
  from entry to bedtime / 5); entries after bedtime don't count. Shown on the
  Caffeine screen as "≈ 45 mg still active at bedtime (estimate)".

## Goals (D31, D32)

- Stored in `targets` as versions with a `startDate`; the version in effect on
  a date is the latest starting on or before it (the earliest for older
  dates). Saving on the Goals page creates a version starting today (a second
  save the same day updates it), so past days keep the goal they had. Each
  goal shows its current value and "since <date>".
- Water: mode "Fixed" (`fixedOz`) or "Ramp" (`rampStart` week, `startOz`,
  `stepOz` per week on `stepDay` (0 = Sun … 6 = Sat), up to `goalOz`); plus
  `activeBonusOz` on days with COROS exercise minutes ≥ `activeMinutes`.
- Caffeine: `capMg` per day; `cutoff` ("HH:mm") for "late".
- Sleep: `targetMin` (minutes asleep). Used by the Sleep card and Readiness's
  sleep component (which never uses a fixed 450).
- Food (D58): nutrient goals in their own table (see "Food goals …"). The old `kind: 'food'`
  target (D51, versions 10–11) is moved there by migrateToV12 and no longer stored.
- Eating window (D52): `enabled`, `start`, `end` ("HH:mm", end after start). Turning it
  on or off saves a version starting today, so past days keep theirs.
- Weight: `fromDate` (Goals page "Start date"), `startLb` (blank/null = the
  first weigh-in on or after `fromDate`), `targetLb` (blank/null = start × 0.95,
  rounded to 0.1). Resolved by `resolveWeightGoal` (src/weight/weight.ts).
- First-run values live ONLY in `INITIAL_GOALS` (src/goals.ts), used to create
  the first versions: water ramp 75 oz the week of 2026-12-15, +10 oz each
  Monday, up to 95, +15 oz on days with ≥ 45 exercise minutes; caffeine 190 mg,
  late after 2:00 PM; sleep 7.5 h; weight from 2026-12-15, start and target
  blank (defaults); food goals carbs ≤ 50 g per meal and ≤ 150 g per day, fiber ≥ 35 g
  (`INITIAL_NUTRIENT_GOALS`, deletable);
  eating window off (10:30 AM–6:30 PM when turned on).

## Formula constants (change only on purpose)

These are formula calibration, not goals. They stay FIXED and are NOT on the
Goals page (owner's decision, Dec 2026). The Flexibility rule's "every target
or threshold is editable" covers goals, not these. Change one only when the
owner asks, and update this list and its tests.

- Readiness label cutoffs: ≥ 70 Ready, 50–69 Moderate, < 50 Take it easy
  (`labelFor` in `src/readiness.ts`). Also fixed there: the weights
  (0.40 / 0.35 / 0.25) and the "a little short" margin (within 60 min of the
  sleep goal).
- Caffeine bar turns amber at 80% of the cap (`capStatus` in `src/logging/caffeine.ts`).
- Caffeine half-life 5 hours for the bedtime estimate (`HALF_LIFE_HOURS` in
  `src/logging/caffeine.ts`).
- Not worn = steps < 1,000 and no sleep record (`NOT_WORN_STEPS` in
  `src/util/display.ts`).
- Backup reminder after 7 days (`BACKUP_REMINDER_DAYS` in `src/backup/backup.ts`).
- Readiness check-in adjustment: ×5 per point of the average away from 3
  (`CHECKIN_POINTS`), capped at ±10 (`CHECKIN_MAX`); the "You feel" reason
  appears at −5 or lower (`CHECKIN_REASON_AT`), all in `src/readiness.ts`.
- Refill alert default 7 days (`DEFAULT_REFILL_ALERT_DAYS`, editable per item, so
  only the starting value), and days-left looks ahead at most 366 days
  (`DAYS_LEFT_HORIZON`), in `src/supplements/supplements.ts`.
- Check-in hours: night before 4 AM → previous date; morning prompt 4 AM–noon;
  night prompt from 6 PM (`src/checkins/checkins.ts`).
- Late-night logging (D70): before 4 AM new entries default to yesterday at 23:59 (`LATE_NIGHT_END_HOUR`,
  `LATE_NIGHT_TIME` in `src/logging/when.ts`).
- Label reader: rows from OCR lines under 70% confidence are amber (`LOW_CONFIDENCE` in
  `src/labels/parseLabel.ts`); OCR image scaling 1800–3200 px long side, contrast
  stretch at 1% (`src/labels/image.ts`).
- Food: meal-time defaults (11 AM / 3 PM / 9 PM) in `mealForTime`, `src/food/food.ts`.
- Labs: next draw default = latest panel + 6 months (`NEXT_DRAW_MONTHS`), the Today prep card
  from 14 days out (`PREP_CARD_DAYS`), lead times 14/3/1/0 days (`LEAD_DAYS`), all in
  `src/labs/labs.ts`.
- COROS linking (D81): a COROS workout starting within 30 minutes of a session is suggested (`LINK_WINDOW_MIN` in
  `src/workouts/links.ts`).
- Training: weeks start Monday (`WEEK_START_DAY`), the weekly chart shows 8 weeks, Today's
  Workouts tile lists at most 3 (`TILE_MAX` in `src/screens/Today.tsx`), lap data for at most
  20 workouts per sync (`LAPS_PER_SYNC` in `src/coros/sync.ts`), the Training load card charts 28 days
  (`LOAD_CHART_DAYS` in `src/training/training.ts`).
- FIT charts: at most 600 points (`MAX_CHART_POINTS`), slower than 0.8 m/s = stopped (no pace,
  `STOPPED_SPEED_MS`), elevation changes under 1 m ignored for gain/loss, all in `src/training/fitSeries.ts`.
- Heart-rate zones (D62): zone 1–5 start at 50 / 60 / 70 / 80 / 90% of max HR, rounded (`ZONE_PCTS`);
  max HR accepted 100–230 bpm (Settings); an HR sample counts the time to the next sample, at most 5 s
  (`MAX_SAMPLE_GAP_SEC` in `fitSeries.ts`); the last sample counts 1 s.
- Automatic FIT loading (D63): at most 10 a day (`FIT_AUTO_PER_DAY`), workouts from the last 7 days
  (`FIT_AUTO_DAYS`), in `src/coros/sync.ts`.
- Food reference tables (not goals, not on the Goals page): FDA Daily Values (`DAILY_VALUES`),
  adult upper limits (`UPPER_LIMITS`, supplement-only ones marked) and vitamin D 40 IU = 1 mcg,
  all in `src/food/panel.ts`.
- Chart axes (D64): at most 6 x labels (`MAX_X_LABELS`), ~7 px per character + 14 px gap to
  decide how many fit, in `src/ui/axis.ts`.
- Weight trend α = 0.25 per day (`TREND_ALPHA`), and the amber line: losing
  faster than 1% of body weight per week (`FAST_LOSS_PER_WEEK`), both in
  `src/weight/weight.ts`.

## Backup & restore (D18)

- "Back up now" (Settings, and the Today banner) makes `phred-backup-YYYY-MM-DD.json`:
  `{ format: "phred-backup", schemaVersion (DB version), appVersion (package.json),
  exportedAt, tables: { <table>: rows[] } }` with EVERY table, including COROS
  data and raw responses, EXCEPT the COROS auth settings (`coros.server`,
  `coros.client`, `coros.pending`, `coros.tokens`), the USDA API key (`usda.apiKey`) and
  `backup.*` settings. Tokens and the USDA key never go in a backup, and a restore strips
  them if a file has them.
- Saved through the iOS share sheet (`navigator.share` with files; if the phone
  says the tap is too old, a "tap to save" button appears). Fallback: download links.
  `backup.lastAt` is recorded only when the share succeeds or a download link is tapped.
- Restore: pick a JSON file → validated (Phred format, schemaVersion, every
  table known for that version, rows are objects). Newer than this app →
  refused with "Update Phred first". Older → migrated forward by loading it into
  a scratch database at its version and running the app's own Dexie upgrades.
  Preview (backup date, count and date range per table) → in-page confirm "This
  replaces ALL data on this phone with the backup." with "Back up current data
  first" → replace everything (clear + add every table) in ONE transaction, so a
  failure changes nothing. Afterwards COROS is disconnected ("Restored. Reconnect
  COROS to resume syncing."), the next sync backfills 90 days again, and
  `backup.lastAt` = the backup's exportedAt.
- Ingredients are in every backup (on the item). An older backup (before version 9)
  restores with `ingredients: []`. supplements.csv has an `ingredients` column
  ("Vitamin D 5000 IU; Vitamin K2 100 mcg").
- CSV export (shared together, US units, local times "YYYY-MM-DD HH:mm", ISO dates,
  commas/quotes quoted, BOM for Excel): water.csv (includes drinks that count as
  water), caffeine.csv, sleep.csv, daily.csv (with not_worn), workouts.csv
  (minutes, miles), goals.csv (goal, value in words, start date), checkins.csv
  (date, kind, rested, energy, mood, soreness, stress, day_rating as 1–5 or
  blank, tags as labels joined with "; ", note, grateful (D75; blank for morning and skipped)), weight.csv (date, lb, trend;
  one decimal, oldest first).
- Check-ins and tags are in every backup. An older backup (no such tables)
  restores with no check-ins and the starter tags.
- Supplement items, schedule versions and logs are in every backup. An older
  backup (before version 8) restores with none. CSVs: supplements.csv (name, brand,
  kind, strength, ingredients, unit, start/stop date, on hand, refill alert days, the schedule in
  effect today in words, notes, barcode) and supplement_log.csv (date, item, dose label,
  status, time "YYYY-MM-DD HH:mm"; missed doses have no row).
- Foods and food logs are in every backup. An older backup (before version 10) restores
  with none, plus the food and eating-window goals' first versions. CSVs: food_log.csv
  (date, time, meal, food, display_name, amount, portion, grams, kcal, protein, carbs, fiber, sugars,
  added sugars, fat, sat fat, sodium, …, source (D88); blank = unknown) and food_library.csv (name, display_name, brand,
  kind, USDA id and data type, basis, serving grams, portions, main nutrients per basis,
  uses, last used, hidden).
- Saved meals (`savedMeals`) are in every backup; an older backup (before version 19) restores with none. CSV: saved_meals.csv (one
  row per item: meal, uses, last_used, item, food, kind (food / estimate / missing food), amount, portion, grams, kcal, protein_g,
  carbs_g, fiber_g, fat_g; numbers from the food as it is now). A saved meal counts as hand-logged data for the backup reminder.
- Food goals (`nutrientGoals`), provider-approved marks and display names are in every backup.
  An older backup (before version 12) restores with its food targets as food goals and no marks.
  goals.csv lists every food goal version ("Food goal,Carbs ≤ 50 g per meal,2026-12-15";
  deleted versions end in "(deleted)").
- Drink links (D65) are in every backup (`drinks.foodLink`, `caffeineEntries.foodLogId`,
  `foodLogs.caffeineEntryId`). An older backup (before version 13) restores with nothing linked.
  caffeine.csv has `linked_food` (the food entry's name); food_log.csv has `linked_caffeine_mg`.
- Lab markers, panels, results and lab settings are in every backup. An older backup (before
  version 11) restores with none (default prep list). CSV: labs.csv (the import format, above).
- Programs, lifting sessions and sets are in every backup. An older backup (before version 16) restores with none.
  CSVs: sessions.csv (date, start, end, minutes, program, week, phase, day, status, sets_done, lb_lifted, skipped, notes, coros_ids, cardio (D83: "Bike 30 min; Rower 10 min"), stretch (D87: "After-lift stretch 4 min"))
  and sets.csv (one row per ✓ set: date, session_start, day, exercise, planned_exercise (when swapped), set, weight_lb,
  reps, unit, reps_left, load, per_side, lb_lifted, logged_at, minutes, machine; after a session's sets, a row per ticked
  cardio or stretch item with unit "min", its minutes and machine (blank for stretches) (D83, D87)). A lifting session counts as hand-logged data for the
  backup reminder.
- Program test results are in every backup (`testResults`); an older backup (before version 17) restores with none. CSV:
  tests.csv (date, time, program, test, test_key, role, measure, result as shown ("225 lb", "7:36", "-1.5 in", "No"), value
  (time in seconds, yes 1 / no 0)). A test result counts as hand-logged data for the backup reminder.
- Manual workouts (`manualWorkouts`), COROS links (`workoutSessions.corosIds`) and dismissed suggestions (`linkDismissals`)
  are in every backup; an older backup (before version 18) restores with none. CSVs: manual_workouts.csv (date, start, type,
  minutes, miles, effort, zone2_min_estimate, gym_day, notes); sessions.csv gains `coros_ids` (labelIds joined with "; ").
- Weigh-ins are in every backup. An older backup (before version 7) restores
  with no weigh-ins and the weight goal's first version (defaults).
- Reminder: Settings shows "Last backup: Never / Today / Yesterday / N days ago".
  Today shows a dismissible banner "Back up your Phred data" when the last backup
  is over 7 days old (or never) AND there is manually logged water/caffeine, a check-in, a weigh-in, a supplement log, a food entry, a lab panel, a lifting session, a test result, a manual workout or a saved meal;
  ✕ hides it until the next day (`backup.bannerDismissedOn`).

## COROS sync (D21, D22, D24, D25)

- COROS text often arrives as a JSON string inside "text"; decode it first.
- Display units for COROS's metric values: miles, mph, min/mile, feet.
- First sync backfills 90 days; later syncs re-read the last 7 days (late updates).
  Backfill is marked done only after a fully successful sync.
- Calls are made one at a time with a 400 ms pause.
- Date-range tools (querySleepOverview, querySleepHrv, querySportRecords) are
  called in 7-day chunks (querySleepHrv allows max 7 days). Days-only tools
  (queryRestingHeartRate, queryStressLevel, queryDailyHealthData) try `days: 90`,
  then 30, then 7 if COROS refuses.
- Every response is stored in `corosRaw`. COROS tool errors and unreadable
  lines become sync warnings (shown on the Settings page with the raw text);
  network/sign-in failures (`stopsSync`) stop the sync and are saved as `lastError`.
  Any other failed call (e.g. "MCP error -32602: Unknown tool") is caught per call: a
  warning, stored in `corosRaw` with isError, and the sync goes on (a tool that answered
  "Unknown tool" isn't called again in that sync; days-only tools don't retry smaller windows).
- Tool names (Dec 17 2026 COROS renamed / dropped tools, which broke the sync): each sync
  first reads the server's tools/list (`listCorosTools`, no tool call), saves it in setting
  `coros.tools` (shown in Settings → "COROS tools (n)" with each tool's read-only hint and
  "Phred may call"), and calls only tools it offers. For each job the current name is
  tried first, then the older one: activity detail queryActivityDetail → getActivityDetail;
  recovery queryEvoLab {section: 'recovery'} → queryRecoveryStatus (saved as a recovery
  snapshot); training load queryEvoLab {section: 'trainingLoad', days} (parsed per date, below) →
  queryTrainingLoadAssessment (kept raw only). queryRestingHeartRate and queryStressLevel have no current
  name: while the server doesn't offer them they're skipped with one warning ("COROS doesn't
  offer this tool now; skipped"); their data now comes from queryDailyHealthData (below). A tools/list failure is a warning; then the current names are tried.
- Resting HR (Dec 17 2026 on): queryDailyHealthData's per-day "Test RHR: 69 bpm" ("No data" → null) →
  `dailyMetrics.rhr`. Checked against the old queryRestingHeartRate: the same value for every shared day,
  so it's the same measurement (not a new calculation) and Readiness uses it unchanged. A day without the
  line leaves `rhr` alone. The header's "Resting HR (current)" is ignored. Daily stress: "Average
  Stress: 33" (before: "Stress: Avg 47") → `stressAvg`. queryHealthCheckTimeSeries {days: 7} is fetched
  each sync and kept raw only (it holds manual spot checks, e.g. "Resting Heart Rate: 55 bpm" from one
  check weeks ago, not a daily value).
- Workouts: one row per labelId, updated on every re-sync. getActivityDetail is
  called once per workout (until it succeeds). Every workout (any sport, also ones stored
  before) gets queryActivitySummary once (`summaryFields` / `summaryRawId`, up to
  `LAPS_PER_SYNC` per sync, newest first; raw kept, fields as text) and queryActivityLapData once, with its OWN labelId and sportType, up to
  `LAPS_PER_SYNC` (20) per sync, newest first; the raw response is kept in `workouts.lapRaw`.
  Strength laps are parsed at sync (sportType 402, or a custom code whose name contains
  "Strength" or that reports Sets); other sports' laps are read at display time (`parseLapTable`).
- FIT files (D63, `fitAutoQueue` in `src/coros/sync.ts`): after the lap data, if the server offers
  queryActivityFitFileDownloadUrls or downloadActivityFitFiles, workouts dated in the last
  `FIT_AUTO_DAYS` (7) days with a sport type, no `fit` and no `fitAutoAt` are loaded with the same
  `loadWorkoutFit` as the button (`SyncOptions.loadFit`, passed by `useSync`), newest first. Each try
  sets `workouts.fitAutoAt` and counts in setting `fit.autoDay` ({date, count}); at most
  `FIT_AUTO_PER_DAY` (10) tries a day. A try that gets no FIT data is a warning (`FIT_NOT_LOADED`, with
  its log) and isn't retried automatically.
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
    "Sleep HR: Avg 72 bpm | Min 64 bpm | Max 85 bpm". Since Dec 17 2026 also "Average Stress: 33",
    "Relaxed/Low/Medium/High: No data" lines, "Heart Rate: Avg 73 bpm | Min 35 bpm | Max 80 bpm" (the
    whole day → hrAvg/hrMin/hrMax) and "Test RHR: 69 bpm" / "Test RHR: No data". Numbers have commas;
    durations look like "2h 27min", "1h 0min", "58 min", "0 min". Stored per
    date: steps, calories, exerciseMin, stressAvg, rhr, hrAvg/Min/Max, sleepHrAvg/Min/Max. The
    Sleep Summary Total includes awake time: asleep time and stages come only
    from querySleepOverview; only Sleep HR is taken from here.
  - queryEvoLab {section: 'trainingLoad'}: "Training Load Assessment", "====", then per date a
    "YYYY-MM-DD" line + "Comment: Optimized" (also "Maintaining", …), "Short-Term Load: 37",
    "Long-Term Load: 36", "Load Ratio: 1.02" → dailyMetrics loadComment, loadShort, loadLong, loadRatio
    (`parseTrainingLoad`). {section: 'recovery'}: "Recovery: 97%", "Level: Fresh", "Estimated Full
    Recovery: 8h" (same as the old queryRecoveryStatus).
  - HRV statuses: "Above normal" → Above, "Normal", "Below normal" → Below,
    "Low" (e.g. "HRV Avg: 29 ms — Low"). Any other status word is stored and
    shown as-is, without a warning. Low and Below show in red.
  - queryActivityLapData (strength) is JSON (with Chinese column labels): lapGroups[0].laps[] with
    exerciseNameKey (a body-part label), sets, reps, time (s), totalLength, weight, avgHr, maxHr,
    calories. Real structure (Dec 14 2026 workout, checked against COROS's totals): per exercise
    group, work and rest laps alternate (sets = 0), then the group's summary lap (sets > 0: set
    count, reps, work time), then a "Rest" lap (sets > 0: the group's rest = the sum of its rest laps).
    A work lap has calories > 0, a rest lap 0 (no calories → reps > 0 = work); the watch sometimes
    counts 0 reps on a work set. Lap calories are 1/1000 kcal (the group summaries add up to the
    workout's 202 kcal); used only for the work/rest test, never stored. Stored as `workouts.strength`:
    work sets (exercise, reps, seconds, avgHr, maxHr, weight only if > 0, restAfterSec, group),
    groups (exercise, sets, reps, workSec, restSec, avgHr, maxHr), totalSets / totalReps (sum of the
    group summaries, else counted), totalRestSec (sum of Rest laps, else of rest laps), bodyParts. A
    group summary whose set count differs from the sets found is a warning.
  - queryActivitySummary (strength): Workout Time, Total Time, Sets, Average Heart Rate, Calories,
    Training Load, "Aerobic TE: 2.1", "Anaerobic TE: 0.0", "Training Focus: Base".
  - FIT (strength): records have heart_rate only; 28 "set" messages (14 work + 14 rest) and 28 laps.
    Set messages (set_type, duration, reps, weight, exercise category) are decoded into `fit.sets`
    and shown only in the raw report. Real file (Dec 14 2026): they match the lap data exactly (also
    work sets with 0 reps); categories 28 (Legs/Hips) and 5 (Core) are FIT's generic squat / core groups,
    with no subtype and no weight, so there are no exercise names (confirms D25).
  - queryActivityLapData (other sports, seen on a walk Dec 2026) is JSON with `columns`
    [{name, label}] and `lapGroups`: the first group = the watch's laps (type 2 = auto km laps), type
    -1 = one whole-workout row. Units, checked against the summary: distance cm (284520 = 2.85 km),
    time / totalLength (elapsed) s, avgPace s/km, avgHr bpm, avgCadence spm, totalCadence = steps,
    avgStrideLength cm. Columns with no values (bodyTemperature) are dropped; unknown columns show the
    number as sent.
  - queryActivitySummary (walk): "Workout Time: 43:33", "Distance: 2.85 km", "Average Pace: 15:18 /km",
    "Moving Average Pace: 11:01 /km", "Steps: 3963", "Average Heart Rate: 127 bpm", "Average Cadence:
    100 spm", "Elevation Gain: 37 m", "Calories: 377 kcal", "Training Load: 40" (getActivityDetail gave
    the same text). No HR zones in any reply so far.
  - FIT (walk, via the download link, which works from the phone's browser): record fields
    position_lat/long, altitude, heart_rate, cadence, distance, speed, step_length, timestamp, field 42.
- Display: a night with sleep score 0 or no sleep data shows "—". A
  strength workout's detail screen shows its set list ("Set 1: 13 reps · 1:03 · avg 106 bpm…")
  above the raw lap data box.
- Not worn (D24): a date is "not worn" when steps < 1,000 AND there is no sleep
  record for it (`isNotWorn()` in `src/util/display.ts`; unknown steps never
  count). Not-worn rows are greyed out with "Not worn" in the 14-day table (Settings).
  **Any averages or baselines Phred computes must skip not-worn days.**
- Warnings are grouped by tool + reason with a count; "Copy all warnings"
  copies them as text.
- Parser updates: bump `PARSER_VERSION` in `src/coros/sync.ts`. On next launch
  the app re-parses every stored raw response (`reparseStored`, oldest first,
  no network) and rebuilds the last sync's warnings, so fixes apply without a
  full re-sync. Recovery snapshots are not re-created by re-parsing.

## Shelved: Apple Health Shortcut (HSYNC1) (D22)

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

## Database (Dexie, db name "health") (D5)

Version 1:

- `imports`: id, importedAt, rawText, lineCount, addedCount, duplicateCount, errorCount
- `healthSamples`: id, type, start, end, value, unit, source, extra, importId, dedupeKey (unique index)
- `dedupeKey = type|start|end|value|source`. Pasting the same payload twice adds 0 new rows.
Version 2 adds:
- `settings`: key, value (key/value store). COROS keys: `coros.server`,
  `coros.client`, `coros.pending` (PKCE state + verifier), `coros.tokens`,
  `coros.sync` (lastSyncAt, lastError, backfillDone, warnings),
  `coros.parserVersion` (parser version the stored data was parsed with),
  `coros.tools` ({at, tools: [{name, readOnly}]}, the server's tools/list).

Version 3 adds (all metric, as COROS sends them; every row has `source: 'COROS'`):
- `corosRaw`: ++id, tool, args, fetchedAt, rawText, isError (every response).
- `sleepNights`: key `date` (wake-up date): sleepScore, asleepMin, periodMin,
  deep/light/rem/awakePct, awakeMin, awakeCount, sleepStartLocal, sleepEndLocal,
  sleepStart, sleepEnd (ISO with offset), napsMin, noData, rawId.
- `dailyMetrics`: key `date`: rhr (null = "No data"), hrvAvg, hrvStatus
  (Above/Normal/Below/Low, or any other word as-is), hrvLow, hrvHigh, hrvBaseline
  (daily assessment only, no raw HRV points), stress (queryStressLevel), steps,
  calories, exerciseMin, stressAvg, sleepHrAvg, sleepHrMin, sleepHrMax
  (queryDailyHealthData), stressFields, dailyFields (all fields as text); added later without a
  version bump: hrAvg, hrMin, hrMax (queryDailyHealthData), loadComment, loadShort, loadLong,
  loadRatio (queryEvoLab trainingLoad).
- `recoverySnapshots`: ++id, syncedAt, fields, rawText, rawId.
- `workouts`: key `labelId`: date, sportName, sportType, location, startTs,
  endTs, start, end, durationSec, distanceKm, sets, avgHr, calories,
  listFields, isStrength, detailFields, detailRawId, summaryFields, summaryRawId (no index,
  no version bump), lapRaw, lapRawId, strength (parsed sets/groups/totals, see above), fit (FIT chart data:
  via, sampleCount, first/lastTs, recordFields, messageCounts, series, elevation, sets, hrSeconds, warnings) and fitLog
  (no index, no version bump; FIT files themselves are never stored), fitAutoAt (D63, no index).

Version 4 adds (manual logging, source "manual"):
- `waterEntries`: ++id, date, time: oz.
- `caffeineEntries`: ++id, date, time: mg, drinkId, drinkName, oz, countsAsWater.
- `drinkPresets`: ++id, order: name, mg, oz, countsAsWater, note.
- `targets`: ++id, kind, startDate (goal versions, see Goals).

Version 5 adds (migration in `src/migrations.ts`):
- `drinks`: ++id, &key (lowercased name), lastUsedAt: name, mg, oz,
  countsAsWater, uses. Built from existing caffeine entries; old unused seeded
  presets (Brewed coffee / Espresso shot / Energy drink) dropped, other presets
  kept; entries' drinkId re-pointed. `drinkPresets` is left empty (unused).
- `caffeineEntries` gets an index on drinkId.
- Water goals get mode "ramp", stepDay 1 (Monday), fixedOz = goalOz; a sleep
  goal (`kind: 'sleep'`, targetMin) is added. Settings `water.bottles` and
  `logging.seeded` are removed.

Version 6 adds (migration in `src/migrations.ts` seeds the starter tags):
- `checkins`: ++id, &[date+kind], date: kind ('morning' | 'night'), answers
  (item id → 1–5 or null), tagIds[], note, source 'manual', createdAt,
  updatedAt (ISO with offset). `grateful` (D75, night only) was added later with no index and no
  version bump; older rows and backups simply lack it (read as '').
- `tags`: key `id` (text; starter ids fixed, e.g. 'late-caffeine'): label,
  hidden, createdAt.

Version 7 adds (migration in `src/migrations.ts` adds the weight goal's first version):
- `weights`: ++id, &date: lb (one decimal), time (ISO with offset), source
  'manual', createdAt, updatedAt. One per date (unique index).
- `targets` can hold `kind: 'weight'` versions (fromDate, startLb, targetLb).

Version 8 adds (no data to move):
- `supplementItems`: ++id, name: brand, kind ('supplement' | 'med' | 'rx'), strength,
  unit, startDate, stopDate|null, onHand|null, refillAlertDays (7 by default), notes,
  taperAsked, source 'manual', createdAt, updatedAt.
- `supplementSchedules`: ++id, &[itemId+effectiveFrom], itemId: doses[{id, label,
  time 'HH:MM', amount, weekdays 'daily' | number[] (0 = Sun … 6 = Sat), asNeeded}],
  taper|null {startDate, weeks: number[][], replacesItemId|null}, source, createdAt.
- `supplementLogs`: ++id, &[date+itemId+doseId], date, itemId: status 'taken' |
  'skipped', amount, at (ISO with offset), source 'manual'.

Version 9 adds (migration in `src/migrations.ts` gives existing items `ingredients: []`):
- `supplementItems.ingredients`: [{id, key (stable nutrient key) | null (Other), name,
  amount, unit 'IU' | 'mcg' | 'mg' | 'g' | 'CFU' | 'other'}], per one unit. Same indexes.

Version 10 adds (migration in `src/migrations.ts` adds the food and eating-window goals' first versions):
- `foods`: ++id, name, fdcId, lastUsedAt: brand|null, kind ('usda' | 'custom' | 'estimate'),
  usdaDataType|null, basis ('per100g' | 'perServing'), servingGrams|null, nutrients
  {key: amount}, portions [{label, grams|null, servings?}], barcode|null, hidden, useCount,
  source ('USDA' | 'manual'), createdAt, updatedAt.
- `foodLogs`: ++id, date, at, foodId (null = an estimate not in the library): meal, foodName
  (copy), kind, amount, portionLabel, grams|null, factor, nutrients (snapshot of this
  entry's totals), source 'manual', createdAt, updatedAt.
- `targets` can hold `kind: 'food'` and `kind: 'eatingWindow'` versions.
- Settings key `usda.apiKey` (never backed up).

Version 11 adds (no data to move):
- `labMarkers`: ++id, &key, category: name, unit, tracked, sortOrder, createdAt, updatedAt.
- `labPanels`: ++id, date: lab, orderedBy, fasting (bool|null), notes, source ('import' |
  'manual'), createdAt, updatedAt.
- `labResults`: ++id, &[panelId+markerId], panelId, markerId: value|null, valueText,
  comparator ('<' | '>' | null), unit, refLow|null, refHigh|null, refText, optimalLow|null,
  optimalHigh|null, source, createdAt, updatedAt.
- `labSettings`: key `id` (one row, 'main'): nextDrawDate|null, prepItems[], updatedAt.

Version 12 adds (migrateToV12 moves the `kind: 'food'` targets into nutrient goals and deletes them):
- `nutrientGoals`: ++id, goalId, startDate, key: period ('meal' | 'day'), type ('max' | 'min' |
  'range'), min|null, max|null, ended, source, createdAt (D58).
- `providerApprovals`: key `key` (nutrient key): since (YYYY-MM-DD), createdAt (D60).
- No index, no migration: `foods.displayName`, `foodLogs.displayName` (D61); ingredient units
  'kcal' and 'mcg DFE' (D59). Setting `food.includeSupplements` (false = off; missing = on).

Version 13 adds (migrateToV13: drinks get `foodLink: null`, caffeine entries `foodLogId: null`,
food logs `caffeineEntryId: null`) (D65):
- `caffeineEntries` gets an index on foodLogId. `drinks.foodLink` {foodId, portionLabel, amount, mg,
  portion? (added later, no version bump)} | null; `foodLogs.caffeineEntryId` (no index).

Version 15 adds (migrateToV15: each food's barcode rewritten in canonical form, unreadable → null) (D68):
- `foods` gets an index on barcode (`'++id, name, fdcId, lastUsedAt, barcode'`). `foods.source` can also be
  'Open Food Facts'. An older backup restores with its barcodes made canonical.

Version 16 adds (no data to move) (D73, D76–D78):
- `programs`: ++id, status: name, startDate, status ('active' | 'retired'), rows (parsed plan rows), csv, retiredAt,
  source 'import', createdAt, updatedAt.
- `workoutSessions`: ++id, date, status: status ('active' | 'done'), startedAt, endedAt|null (ISO with offset),
  programId, programName, week, phase, dayName, weekday, weekNotes[], items[] (SessionItem), source 'manual', createdAt,
  updatedAt.
  Cardio items may have `actualMin` and `machine` (D83; no index, no version bump; missing = before D83); stretch items
  `actualMin` (D87, same rules).
- `workoutSets`: ++id, sessionId, exerciseKey, date: itemId, exercise, idx, weightLb|null, reps|null, repsLeft (0–4,
  4 = "4+")|null, unit, load, perSide, done, loggedAt|null, source 'manual'.

Version 17 adds (no data to move) (D80):
- `testResults`: ++id, &[programId+testKey+role], programId, date: name, measure, value (time = seconds, yes = 1),
  at (ISO with offset), sessionId|null, source 'manual', createdAt, updatedAt.
- `programs.consistency` {daysPerWeek, weeksNeeded, zone2Min} (no index, no version bump; missing = defaults);
  `programs.rows[].test` for test rows.

Version 18 adds (no data to move) (D74, D81):
- `manualWorkouts`: ++id, date: start (ISO with offset), type, durationMin, distanceMi|null, effort (1–10)|null, notes,
  zone2Min|null, gymDay, source 'manual', createdAt, updatedAt.
- `linkDismissals`: ++id, &[sessionId+labelId], sessionId: at.
- `workoutSessions.corosIds` (labelIds; no index, no version bump; missing = none).

Version 19 adds (no data to move) (D72):
- `savedMeals`: ++id: name, items[{id, kind 'food' | 'estimate', foodId|null, lostFoodId?, name, amount, portion, nutrients (in one
  portion; estimates only)|null}], useCount, lastUsedAt, source 'manual', createdAt, updatedAt.

- `drinks.barcode` (canonical code | null) and `drinks.brand` (D85; no index, no version bump; missing = none; in every backup).

Version 14 adds (migrateToV14: supplement items get `barcode: null`) (D66):
- `supplementItems` gets an index on barcode (`'++id, name, barcode'`); `barcode` = the canonical code
  (src/barcode/barcode.ts) | null. In every backup; an older backup restores with null.

- Never change a shipped schema version; add a new `db.version(n)` instead.
  The schema lives in `STORES` (and data upgrades in `UPGRADES`) in `src/db.ts`;
  backups use them to migrate old files, so add new versions there.
- Settings keys `backup.lastAt` (ISO) and `backup.bannerDismissedOn` (date); `heart.maxHr` (bpm, D62); `fit.autoDay` ({date, count}, D63);
  `lifting.plates` (lb[], missing = the default plates) and `lifting.bars` ({exercise key: bar lb}) (D86, both in backups).

## Decisions

- D1 iPhone-only home-screen web app (PWA) named Phred. No native app, no Apple Developer account, $0 budget.
- D2 Public GitHub repo tjdawgy/phred → GitHub Pages via GitHub Actions. The repo holds code only, never data or keys.
- D3 Built with Claude Code cloud sessions. Each prompt: branch → PR → Claude Code squash-merges itself if tests and build pass → confirms deploy. Never merge on failure.
- D4 React + TypeScript + Vite, Vitest tests.
- D5 IndexedDB via Dexie, versioned schema with migrations; the schema list is shared so restore can migrate old backups. navigator.storage.persist() is requested.
- D6 Service worker; works offline except syncing, food lookups and barcode lookups in USDA / Open Food Facts / NIH DSLD (a saved food's or item's barcode is found offline).
- D7 No backend, accounts, analytics, or third-party scripts. Outside calls: COROS MCP, USDA FoodData Central (D49), NIH DSLD (supplement labels by barcode, D67), Open Food Facts (food by barcode, read-only, D67), the FIT download links COROS hands out (during the sync for new workouts, D63, and on the workout screen on request). (The OCR files and the barcode decoder are served from our own site, D48, D66.)
- D14 US units (lb, fl oz, mi, °F); nutrients in USDA units (g, mg, µg).
- D15 ISO timestamps with local offset. A day starts at local midnight. Sleep and HRV belong to the wake-up day (matches COROS). Exception: D34's before-4 AM night check-in rule.
- D16 Every logged or synced data record stores its source; config tables and raw COROS logs don't need one.
- D17 All health data stays on the phone. API keys are entered in Settings, never committed.
- D18 Backup = phred-backup-YYYY-MM-DD.json via share sheet → Save to Files. Includes all health data and goals, including COROS history (COROS only re-sends ~90 days). The backup excludes COROS tokens and all COROS sign-in settings and the backup reminder's own settings (sign in to COROS again after a restore); the USDA API key is also left out (D49). Restore previews first, replaces everything in one transaction, migrates older versions, refuses newer ones. CSV export of each data type. Banner if the last backup is older than 7 days and something has been logged by hand (water, caffeine, check-in, weigh-in, supplement log, food).
- D19 One feature per prompt, tested on the phone before the next.
- D20 Every prompt starts with "Read CLAUDE.md first"; Claude Code updates CLAUDE.md when decisions change.
- D21 Read-only COROS allowlist enforced in code (any other tool throws). Current names (COROS tool list, Dec 17 2026): querySleepOverview, querySleepHrv, queryDailyHealthData, querySportRecords, queryActivitySummary, queryActivityDetail, queryActivityLapData, queryEvoLab (sections overview / recovery / trainingLoad), queryHeartRateTimeSeries; approved Dec 17 2026: queryActivityFitFileDownloadUrls, downloadActivityFitFiles, queryStressTimeSeries, queryHealthCheckTimeSeries, querySleepStages, queryPersonalRecords; approved Dec 18 2026: queryUserInfo (account profile, fetched each sync and kept raw only). Also, a tool the server's own tools/list marks as changing data (readOnlyHint false) is never called, even if allowlisted (`assertNotChangingData`). Older names, kept only for as long as the server's tools/list still offers them: queryRestingHeartRate, queryAvgHeartRate, queryStressLevel, queryRecoveryStatus, queryTrainingLoadAssessment, getActivityDetail. Never write tools (e.g. saveWeight, uploadActivityFile, create/update/schedule workouts and plans, uploadRouteFile, submitFeedback).
- D22 COROS official MCP is the primary data source: browser OAuth with PKCE + dynamic registration, no server. Tokens stored on the device only. Replies are mostly human-readable text: raw text is always kept, parsed by tested parsers, unparseable items flagged, never guessed. Metric converted to US for display. COROS timezone offsets are never hardcoded (15-min units, change with DST). Apple Health is not used.
- D23 Trust levels: high = resting HR, steady-cardio HR, sleep timing/duration; trend-only = HRV, sleep score, stages, recovery %; low = workout calories and HR during lifting. Watch calories never drive food targets. Lifting effort comes from RPE.
- D24 Not worn = steps < 1,000 AND no sleep record. Excluded from all averages and baselines.
- D25 COROS strength laps give per-set reps (approximate), set time, HR, totals, rest. Exercise name is only a body-part category and weight is 0, so lifting details are logged in Phred.
- D26 Always dark and calm, near-black background, lighter cards, one mint accent, muted green/amber/coral, system font, tabular numbers, theme in src/theme.ts.
- D27 Readiness v1 (watch score) = 40% HRV + 35% RHR + 25% sleep, re-weighted if one part is missing, "Not enough data" if 2+ are missing. HRV z vs COROS baseline/range → clamp(70+30z); RHR d vs median of 30 worn days → clamp(85−7d); sleep = asleep / sleep goal. Labels ≥70 Ready, 50–69 Moderate, <50 Take it easy; reasons shown, weakest first. D35 adds the check-in adjustment.
- D28 Small trend lines are hand-drawn SVG sparklines. Full charts use uPlot, bundled and self-hosted, dark-theme styled.
- D30 Today is the home tab and opens on every launch (except a lifting session in progress, which reopens, D76). Gear on Today → Settings. Sub-pages keep explicit ‹ Back buttons (the iOS home-screen back swipe is unreliable).
- D31 Starting goal values (the editable, versioned Goals in the app are the source of truth): water 75 oz → 85 (Mon 12-21) → 95 (Mon 12-28), +15 oz on days with ≥45 COROS exercise minutes; caffeine cap 190 mg, late cutoff 2 PM, bedtime estimate with a 5 h half-life labeled an estimate; sleep 7.5 h.
- D32 Flexibility rule: nothing rigid. Log by tapping "+ Add" and typing the amount; recent chips are optional shortcuts; libraries (drinks) build themselves from what's logged, nothing seeded. Every goal is editable on Settings → Goals and versioned by start date (past days keep their old goal).
- D33 New Claude Code session for each new feature prompt (CLAUDE.md carries context). Same session only for fixes to what it just built.
- D34 Check-ins: morning (rested, energy, mood, soreness) and night (energy, mood, stress, day rating), 1–5 tap scales with word labels, any item skippable, optional note, editable later. Morning card 4 AM–noon, night card from 6 PM until done, either openable any time. A night check-in before 4 AM belongs to the previous day. No push reminders. When neither check-in is due, Today shows a slim status row (e.g. 'Morning ✓ · Night opens 6 PM') that opens the Check-ins list.
- D35 Readiness v1.1: watch score (D27, unchanged) + morning check-in adjustment = round((avg − 3) × 5), −10 to +10, avg = mean of answered items (rested, energy, mood, 6 − soreness). Half-points round away from zero. No check-in = no adjustment. "Not enough data" rule unchanged.
- D36 Tags: stored by id with a label; rename or hide, never delete. Starter set seeded once (exception to D32): work deadline, poor sleep, travel, sick, late caffeine, late meal. Tags attach to the check-in's date.
- D37 Late caffeine: night check-in shows "late caffeine" as Suggested (not selected) if any caffeine was logged at or after that day's cutoff goal.
- D38 Weight entry: manual, lb to one decimal, one weigh-in per date (re-entering asks to replace), any date can be added or edited, entries can be deleted. Hint text: "Same time each morning, after the bathroom, before food or drink." Values outside 80–500 lb ask to confirm.
- D39 Weight trend: gap-aware exponential average, α = 0.25 per day; effective α = 1 − 0.75^(days since the previous entry); first trend = first weight. The trend is the headline number; the day's scale weight is shown smaller. Weekly rate = trend today − trend 7 days ago (interpolate/carry the trend for days without entries). Amber only if losing faster than 1% of body weight per week. Gains are never colored coral.
- D40 Weight goal: versioned in Settings → Goals like the others. Start weight defaults to the first weigh-in on or after 2026-12-15; target defaults to start × 0.95. Both editable. Until there's a weigh-in, the goal shows "Set after your first weigh-in".
- D41 Supplements/meds v1 scope: item library, versioned schedules, Taken/Skipped, adherence, on-hand counts and refill alerts, tapers. Not yet: label scanning, nutrient totals, upper-limit alerts, boron warning (need Food first). Nothing seeded (D32).
- D42 Items: name, brand, kind (supplement / med / Rx), strength text, unit (cap, tab, etc.), start date (future allowed), stop date, optional on-hand count, notes. Stop (keeps history) is the normal way to end an item; Delete is also available: confirm first, removes the item, its schedules and logs, with Undo. Schedules are versioned by effective date so past adherence keeps the old schedule.
- D43 Doses: each has a label (e.g. "With breakfast"), clock time, amount, weekdays (every day or chosen days), and an "as needed" flag (shown, never counted as missed). Logs: one per date × item × dose, Taken or Skipped. Unlogged doses become Missed after the day ends. Adherence = taken ÷ (taken + skipped + missed), excluding as-needed.
- D44 Tapers: a taper is a list of weeks, each with its weekdays, from a start date; after the last week the last set continues. A taper can replace another item: on taper days the replaced item isn't due. "Repeat this week" inserts a copy of the current week after it; "Stop taper" sets the taper item's stop date and the replaced item returns to its normal schedule. When the last week starts, ask once whether to stop the replaced item. The taper screen shows "call your provider" warning signs.
- D45 Refills: if on-hand is set, Taken subtracts the dose amount (un-marking adds it back). Alert when days left (from the current schedule) ≤ 7 (editable per item). At 0, ask "Refill or stop?". No push reminders; #/supplements opens straight to today's doses so an iPhone Reminder or Shortcut can link there.
- D47 Ingredients per item: name picked from a fixed USDA-style nutrient list (stable key) or 'Other', amount, unit (IU, mcg, mg, g, CFU, other), per one unit. Boron shows a warning. Strength stays an optional label. Food will total these later.
- D48 Label reading: in-app Scan label (camera photo, crop, Tesseract.js bundled and self-hosted, cached for offline, no outside calls) is primary; Paste from label (iPhone Live Text) is the fallback. One tested parser proposes rows; every row is reviewed before saving; unmatched lines are shown, never guessed. Reused for food labels later.
- D49 Food data: USDA FoodData Central (Foundation + SR Legacy shown as "whole foods", Survey FNDDS as "Dishes" (D72), Branded with brand). Key entered in Settings, stored on the phone, not in backups. Every food keeps its full nutrient profile under the D47 nutrient keys plus macro keys, so later versions can total vitamins. The library builds itself from what's logged (D32). Custom foods (own nutrition facts) and quick estimates (eating out).
- D50 Food logs: date, time, meal (Breakfast / Lunch / Dinner / Snack, defaulted from the time, editable), food, amount + portion, grams when known, and a nutrient snapshot (editing a library food never rewrites past days). Edit/delete with Undo.
- D51 Food targets (versioned goals) — the fixed-target part is replaced by D58: carbs ≤50 g per meal and ≤150 g per day, fiber 35 g, all editable. Calories, protein, fat, saturated fat, sugars, added sugars, sodium shown without targets. Over a limit = amber, never coral.
- D52 Eating window (optional, off by default): versioned goal with on/off dates and times (default 10:30 AM–6:30 PM when turned on). Shows open/closed and time left, flags entries outside it, and overnight fasting hours (last entry → first entry).
- D53 Labs data: panels (draw date, lab, ordered by, fasting, notes) and results (marker, value, unit, reference range as low/high plus the printed text like "<100", optional functional "optimal" range). The marker list builds itself from what's entered (D32); markers can be starred as tracked.
- D54 Labs entry = paste/import text: lab PDFs are turned into import text (CSV) in the planning project, pasted into Phred → preview → import (same pattern as restore). Manual add/edit also available. PDF auto-extraction stays parked.
- D55 Labs display: grouped by category; each marker shows latest value, status vs reference (outside = amber, "discuss with your provider"; outside optimal only = muted note), change since last test, and a sparkline across panels. Marker detail lists every result and what changed between draws (supplements started/stopped, goal changes). No separate plan-version documents.
- D56 Next labs + prep: next draw date (default latest panel + 6 months, editable). Editable prep checklist with lead times (2 weeks, 72 h, 24 h, morning of). Shown on Today from 14 days out.
- D58 Flexible nutrient goals: any nutrient key, per meal or per day, as a max, min or range; add/edit/delete, versioned by start date. Plan v1's carbs (≤50/meal, ≤150/day) and fiber (≥35/day) are just the starting goals and can be deleted. Over a max = amber; a min shows progress (mint when met), never amber during the day. (Replaces D51's fixed targets.)
- D59 Full nutrient panel + supplements in totals: the Food tab shows every nutrient (macros, vitamins, minerals) with amount, unit and %DV, split food vs supplements. Taken supplement doses count (amount × per-unit ingredients). Supplement ingredients gain macro keys. Units normalized to USDA units; only exact conversions (vitamin D: 40 IU = 1 mcg). Ambiguous ones (vitamin A IU, vitamin E IU, folate vs DFE) are flagged "not converted", never guessed.
- D60 Upper limits: nutrients with an adult upper limit show amber "Above upper limit" when the day's total (food + supplements) exceeds it, with a per-nutrient "Provider-approved" mark that silences it (records the date). Informational only.
- D61 Display names: foods can have a short display name used everywhere (original name kept on the detail). Long names wrap to 2 lines then "…"; numbers keep a fixed right column app-wide.
- D62 Heart-rate zones: COROS's docs list no zones, max HR or threshold HR in queryUserInfo (only height, weight, birthday, gender), so zones come from a max HR typed in Settings: the standard 5 zones at 50/60/70/80/90% of max HR. If a real queryUserInfo reply shows COROS's zones, switch to them. Time in zones per workout from the FIT heart rate. Training's weekly Zone 2 minutes count only workouts whose FIT is loaded (D63 loads new ones during the sync), strength excluded (D23 low trust while lifting).
- D63 Automatic FIT loading: each sync loads the FIT file of new workouts (all sports; from the last 7 days, never tried before), newest first, at most 10 a day (COROS allows 50), after the lap data. One automatic try per workout; a failure is a sync warning and the workout screen's button stays for it and for older workouts.
- D64 Time axes show at most ~5–6 readable labels, thinned, short format; the x-range fits the data present.
- D66 Barcode scanner: in-app live camera scanner, bundled and self-hosted library (zxing-wasm; iOS Safari has no BarcodeDetector), UPC-A/UPC-E/EAN-13/EAN-8. One scanner for supplements and food. Barcodes stored on supplement items and foods (canonical form) so a rescan hits the library first (works offline).
- D67 Barcode lookup order. Supplements: your items, then NIH DSLD (no key). Food: your food library, then USDA Branded by GTIN (leading zeros normalized; UPC-A, GTIN-13 and GTIN-14 forms tried), then Open Food Facts (read-only, no account, app named per its API rules; browser calls allowed, checked Dec 20 2026). Several matches → pick one. Every result goes through a review screen before it's saved; not found → create it (food: Create food with the barcode + Scan label; supplements: Scan label / Paste from label).
- D68 Food barcode and Nutrition Facts scanning: "Scan barcode" on Add food; a reviewed result is saved to the library with its barcode and goes to the amount step; rescanning a saved food goes straight to the amount step. Create food has "Scan label" (on-device OCR, D48's reader) and "Paste from label" (Live Text): a tested US Nutrition Facts parser (serving size with grams, servings per container, every macro, listed vitamins/minerals; per serving, dual-column labels use the first column; %DV ignored when an amount is printed; %DV-only nutrients listed as "not converted", never guessed; OCR fixes flagged), every row reviewed, unrecognized lines shown. Existing nutrient keys only.
- D69 Adding to a meal that already has entries that day defaults the time to that meal's latest entry time.
- D71 Add another: after saving a food entry the sheet stays, "Added X to Dinner", with "Add another to Dinner" (same date, meal and time) and "Done". "Add several" (many foods in one sheet) is dropped in favor of Add another and saved meals (D72).
- D72 Saved meals and Dishes (Food v2b): "Save as meal" on a Food tab meal section saves its items (library food + amount + portion, or a quick estimate with its numbers; default name "Dinner: Chicken") — drinks linked to caffeine are left out so caffeine is never counted twice. Add food shows Saved meals at the top (filtered by the search, most used first); one opens a review (amounts and portions editable, items can be unchecked, meal + date + time as for single foods), "Add all" makes one normal entry per item, each with its own snapshot (D50), then Add another / Done (D71). Food → Saved meals: rename, change / add / remove items, delete (Undo). A food deleted from the library shows as "Missing food" and is skipped. USDA Survey (FNDDS) foods are in food search as "Dishes" with their USDA portions, in All and under their own filter chip. New table with a source, in backups (older ones restore), saved_meals.csv.
- D70 Every add/edit sheet (food, quick estimate, water, caffeine, linked drinks, supplements, weigh-ins) has a date + time picker with a 'Yesterday' chip; no future dates. The Food tab has a ‹ date › day switcher so Food/Water/Caffeine show and add to the chosen day; Today tiles stay on today. Moving an entry re-files it to the new day; linked drink pairs move together. All per-day math uses the entry's own date. Between midnight and 4 AM, add sheets default to yesterday (same idea as D34).
- D73 Training program: imported as CSV (paste → preview → import, like labs), problems listed row by row and nothing imported until fixed. One active program; programs can be retired (and made active again); re-importing replaces the plan and keeps all history (linked by exercise name). Editable start date; week = weeks since the start date; the week picks the phase and the weekday picks the day. Week rows set default reps left, easy weeks/days (half the sets, rounded up, about 10% lighter) and notes.
- D76 Live lifting log: Training's "Today's workout" card (any other day can be picked; before the start date it says "Starts …" but any day can be tried), one screen with every exercise in order and pairs together, target, cue and "Last:"; weight prefilled from last time, reps typed (target as placeholder), optional reps-left chips, ✓ per set; missed reps are never an error. Add/remove set, skip, swap (logged under the swap's own name and history), extra exercises, a note per exercise, cardio/stretch checkboxes. Every change is saved at once and a workout in progress reopens at launch. Start and Finish taps are stored (for COROS linking in v1b). Past sessions can be opened, edited (D70 picker) or deleted with Undo. No rest timer.
- D77 Progression and volume: "Try +step lb" when every set last time hit the top of the rep range (tap applies it). Exercise history (date, each set, best set). Lb lifted = weight × reps, × 2 for dumbbells, × 2 per side; bodyweight counts only added weight; bands 0 (timed sets 0). Training shows this week's (Mon–Sun) lb lifted; month/year totals wait for Insights.
- D78 Workouts data: programs, sessions and sets are new tables with a source (D16), in every backup (older backups still restore), with sessions.csv and sets.csv. COROS still records time and heart rate; linking COROS workouts and manual workouts came in v1b (D74, D81), tests in v1c (D80).
- D79 Workout day preview: tapping a day (Training's day chips or the card's day name; the Program page's week switcher and
  its days, any week) opens a read-only preview for that program week: everything Start would create (pairs, sets × range,
  per side, reps left, cue, swap, optional, cardio/stretch minutes; easy weeks halved). Start at the bottom starts that day
  (for another week: logged as that week); Back leaves without a session. Previewing never creates or changes a session.
- D80 Program tests and goal progress (Workouts v1c): the program CSV gains kind "test" and 7 optional columns (test_key, test_role baseline/retest, measure lb/reps/m/time/in/yesno, better higher/lower, goal_type pct/abs/beat/yes, goal_low, goal_high); old files still import. A test with a weekday shows as a "Test first" card on that day's preview and workout; "any day" tests show on Training during their week; results can also be entered or edited on the Training goals page (D70 picker). Results are stored apart from sets (no lb lifted). Training goals page: per test the baseline, the target from the goal (lower-is-better goes down), the retest and a status (Waiting for baseline / Target set / Met in mint / Not met muted, never coral); Consistency per program week: gym days (finished Phred workouts) vs "4+ days in at least 10 of 12 weeks" and Zone 2 minutes vs 120 (both editable); a link to the weight goal. Workouts before the program's start date stay in history and lb lifted but count toward no week, and test cards appear only from the start date. New table with a source, in backups (older ones restore), tests.csv.
- D74 Manual workouts (no watch): Training "+ Add workout" with type (Basketball, Walk, Run, Bike, Row, Elliptical, Stair stepper, Hike, Strength, Other, plus custom types typed before), date + start time (D70), minutes, optional miles, effort 1–10, notes, "Zone 2 minutes (estimate)" and "Counts as a gym day" (on by default for Bike, Row, Elliptical, Stair stepper, Strength). Source manual (D16); edit and delete with Undo. They show in the workouts list ("Manual"), the Today tile, days since and the weekly chart (minutes); no HR numbers. Their Zone 2 estimate counts in the Zone 2 card and the consistency Zone 2 ("includes N min entered by hand"); the gym-day toggle counts toward gym days. Finished Phred sessions also show in the workouts list, Today tile and days since. New table, in backups (older ones restore), manual_workouts.csv.
- D81 Linking COROS workouts to Phred workouts: a Phred session links to any number of COROS workouts; each COROS workout links to at most one session. Suggestions (overlapping times, or starting within 30 minutes; absolute times) show on the session page ("Link to COROS Strength 12:05–1:10 PM?" Link / Not this one) and as a "N workouts to link" banner on Training until answered; never linked without a tap; "Not this one" stays dismissed. "Link a COROS workout" lists that day's unlinked ones; Unlink always available. A linked set is ONE workout everywhere (list shows the Phred session with the COROS details inside; days since, Today tile, weekly chart and gym days count it once); Zone 2 and training load still come from the COROS data. Links on the session (`corosIds`), dismissals in their own table, both in backups; sessions.csv gains coros_ids.
- D82 Phred is the only source of truth for lifting sets, reps and weights. COROS strength data (auto-counted reps, its set list, body-area names) is inaccurate and display only: it never feeds lb lifted, exercise history, "Last:", prefilled weights, add-weight hints, tests or goals. For strength workouts COROS supplies only time, heart rate, calories, HR zones and FIT charts. In a linked workout Phred's exercises and sets come first, COROS's time/HR/calories/zones/HR chart below, and COROS's own set list only in a closed, muted "COROS set detail (auto-counted, not accurate)". Unlinked COROS strength workouts still show their data, with the note "Reps auto-counted by the watch; log sets in Phred for accurate numbers". (workouts.csv keeps COROS's own sets/reps columns; sessions.csv and sets.csv are the real lifting data.)
- D83 Cardio logging: a cardio item in the lifting log has the checkbox, minutes (prefilled with the plan's, editable) and a machine picker (Bike, Elliptical, Rower, Incline walk, Stair stepper, Treadmill, Other = type a name, remembered and offered next time). Default machine: the plan item's name if it matches, else the machine used last time for that item. Stored with the session; shown in session history, sessions.csv and sets.csv. Zone 2 still comes only from COROS and manual estimates, never from these minutes.
- D84 Weekly time in zones: a Training card with a bar chart (uPlot) of minutes in Zones 1–5 for one Mon–Sun week, ‹ › through past weeks (back to the first week with data), same max-HR zones and FIT data as the Zone 2 card. Every workout with FIT heart rate counts, strength included; hand-entered Zone 2 is a lighter segment "entered by hand" on the Zone 2 bar. Under it "Zone 2 goal (cardio only): N of 120 min": N is the Zone 2 card's number (cardio + hand-entered), 120 is the program's editable Zone 2 goal (D80).
- D85 Drink barcodes: "Scan barcode" on Caffeine "+ Add" (D66's scanner). Lookup order: my drinks (offline too) → my foods → USDA Branded → Open Food Facts; the first source with a match wins. When it's a USDA food with no caffeine, Open Food Facts is also asked for just the caffeine (prefilled, editable, noted "Caffeine from Open Food Facts, check the can"; nothing there → empty and required). A saved drink goes straight to the Add sheet with its usual values. Otherwise a "New drink" review (name, brand, serving, fl oz, caffeine, date/time); caffeine is prefilled only from the data, else empty and required, never guessed. Saving stores the barcode on the drink and its food, links them (D65), leaves "Counts toward water" off unless switched on, and logs it. Not found → the same review with empty fields, and Scan label makes the linked food. Caffeine is never counted twice (D65).
- D86 Weight calculator: a button beside each weight box in the lifting log opens a keypad (digits, ., +, −, ×, ÷, delete, clear) with the expression, the result and "Use 155 lb". Barbell exercises also show plates per side for the chosen bar (45, 35, 25 EZ bar or custom, remembered per exercise) from my plates (default 45, 35, 25, 10, 5, 2.5 lb, editable in Settings), and the nearest loadable weights below and above when it can't be loaded exactly. The weight label is "lb each" on dumbbells and one-arm dumbbell exercises. The sheet never moves or changes size while open: fixed heights with reserved space for the expression, result and plates, and no iPhone keyboard (a custom bar is typed on the same keypad).
- D87 Stretch logging: a stretch item in the lifting log works like cardio (D83): the checkbox plus minutes prefilled with the plan's and editable, no machine picker. Actual minutes are stored with the session and shown in session history ("After-lift stretch 4 min"), sessions.csv (`stretch` column) and sets.csv; only ticked items count. Cardio and stretch minutes both start from the plan's number every session, never last session's.
- D88 "Paste from Claude": Claude (in the planning chat) writes nutrition estimates as "phred-food v1" CSV text; Add food and Quick estimate read it from the clipboard (paste box fallback) → preview (every item's numbers, unknown columns and bad values listed row by row, never guessed; meal, date and time for all items) → one normal entry per item with its own snapshot (D50), source "Claude estimate" (D16) and an "estimate" tag (quick estimates get it too), then Add another / Done (D71). "Save to my foods" per item (off by default) also saves it as a custom food. Entries count in totals, goals and upper limits like any food. Good rows can be added while bad ones are left out.
- D75 Night check-in "Grateful for…": an optional multi-line text box after the 1–5 scales and before the note (tags sit between them, as before), skippable and editable like the rest. Shown as a one-line preview on night check-ins in the Check-ins list and in full when opened. In backups and checkins.csv (`grateful` column); no schema bump (older backups restore without it). No reminders or prompts.
- D65 A caffeine drink can link to a food with a serving amount; logging it also creates a linked food entry so its nutrients count. The caffeine log is the source of truth for caffeine (excluded from the food entry). Edits/deletes stay in sync. Per-drink 'Counts toward water', off by default.
- D46 Bottom tab bar: Today · Food · Supplements · Training · Health. Today = compact snapshot (Readiness, then Water and Caffeine side by side with '+ Add' right under it (the most-used logging), check-in when due, then the other tiles). Food = the day's totals with Water and Caffeine right under them at the top, then the meals. Training = activity, workouts, later lifting. Health = sleep, heart, weight, check-ins, labs. Tapping the active tab returns to its top. Week/month/year views are parked for Insights.

### Other notes (not numbered)

- App name is Phred; repo is tjdawgy/phred; URL is https://tjdawgy.github.io/phred/
  (The IndexedDB database keeps the name "health"; the Shortcut is still named "Health Sync Test".)
- Siri is not used. Water, caffeine, food, check-ins, and supplements are logged directly in the app.
- A blank source is stored as "unknown" (D16).
- Backups are the only place data is written outside the phone's database (D17, D18).
- COROS connection details (D22): official MCP at https://mcp.coros.com/mcp.
  What we learned (Dec 2026): metadata at mcp.coros.com points to the US server
  https://mcpus.coros.com (resource `https://mcpus.coros.com/mcp`); CORS allows
  https://tjdawgy.github.io on discovery, registration, token and /mcp; dynamic
  client registration works for a public client (`token_endpoint_auth_method: none`);
  PKCE S256; scopes `openid mcp.tools offline_access`. Access tokens last 30 days,
  refresh tokens 180 days (rotated). Tool names: see the official guide
  https://github.com/coroslab/COROS-MCP/blob/main/docs/en/tools.md
  Dates are yyyyMMdd in the COROS account
  timezone; sleep dates are wake-up dates. No client secret; nothing secret in the repo.

## iPhone notes

- Bottom sheets: always use `Sheet` (with `still` when it has its own keypad and no text fields, D86). `vh` ignores the keyboard, so sheets are sized from `visualViewport`: with the keyboard up
  they fit the visible area, scroll inside, and keep the focused field in view.
- Don't use `window.confirm` / `window.alert` / `prompt`: they behave badly in
  iOS home-screen apps. Use in-page confirms.
- `navigator.clipboard.readText()` must be called directly inside the tap handler.
- The camera opens from a real `<input type="file" capture="environment">` inside a
  `<label>` (`PhotoInput`), so the tap itself opens it.
- The live barcode scanner uses `getUserMedia` (works in home-screen apps on iOS 13.4+; iOS may ask for
  camera permission again after the app is relaunched). The `<video>` needs `playsInline` and `muted`.
- The tab bar is fixed at the bottom (height `layout.tabBar` in `src/theme.ts`,
  `--tab-bar-h`) plus the home-indicator safe area; every `main` pads its bottom
  by both so content never sits under it. The toast sits just above it; bottom
  sheets (z-index 20) cover it.
- Respect safe areas (`env(safe-area-inset-*)`), tap targets ≥ 44px, inputs ≥ 16px font (prevents zoom). Always dark (see Design system).
