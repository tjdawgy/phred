// Real-browser check of the weight calculator sheet (D86): `npm run check:calc`.
// Opens it on iPhone-sized screens, presses keys and fails if the sheet, a key or any other fixed
// part moves by even 0.1 px, if the page or sheet scrolls, or if anything that opens the iPhone
// keyboard gets focus. Needs Playwright with Chromium (preinstalled in Claude Code cloud sessions).
import { createRequire } from 'node:module';
import { createServer } from 'vite';

const { chromium } = createRequire(import.meta.url)('playwright');
const server = await createServer({ server: { port: 5199 }, logLevel: 'error' });
await server.listen();
const url = server.resolvedUrls.local[0];
const browser = await chromium.launch();
const problems = [];

const CSV = `kind,phase,weeks,weekday,day_name,order,name,sets,reps_low,reps_high,unit,per_side,load,pair,step_lb,reps_left,minutes,optional,easy,swap,notes
exercise,1,1-4,Mon,Day,1,Back squat,2,5,8,,,barbell,,,,,,,,
exercise,1,1-4,Mon,Day,2,One-arm dumbbell row,2,5,8,,yes,dumbbell,,,,,,,,`;

/** Everything that must hold still: the sheet, each key, each fixed area, and the scroll positions. */
const measure = (page) =>
  page.evaluate(() => {
    const out = {};
    const box = (name, el) => {
      const r = el.getBoundingClientRect();
      out[name] = [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10).join(' ');
    };
    const sheet = document.querySelector('.sheet');
    box('sheet', sheet);
    sheet.querySelectorAll('.calc-key').forEach((k, i) => box(`key ${i}`, k));
    sheet.querySelectorAll('.calc-actions .button').forEach((k, i) => box(`action ${i}`, k));
    sheet.querySelectorAll('.plates .chips > *').forEach((k, i) => box(`bar ${i}`, k));
    for (const c of ['.sheet-head', '.calc-display', '.calc-expr', '.calc-result', '.plates', '.plate-info']) {
      const el = sheet.querySelector(c);
      if (el) box(c, el);
    }
    out.scroll = `${window.scrollY} ${sheet.scrollTop}`;
    const a = document.activeElement;
    out.keyboard = String(Boolean(a && (a.matches('input,textarea,select') || a.isContentEditable)));
    return out;
  });

async function run(width, height, name, index) {
  const context = await browser.newContext({ viewport: { width, height }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  await page.goto(url);
  const id = await page.evaluate(async (csv) => {
    const { db } = await import('/src/db.ts');
    const { parseProgramCsv } = await import('/src/workouts/program.ts');
    const s = await import('/src/workouts/store.ts');
    const parsed = parseProgramCsv(csv);
    const pid = await db.programs.add({ name: 'Check', startDate: '2026-01-05', status: 'active', rows: parsed.rows, csv, retiredAt: null, source: 'import', createdAt: '', updatedAt: '' });
    return s.startSession(db, await db.programs.get(pid), 1);
  }, CSV);
  await page.goto(`${url}#/training/session/${typeof id === 'object' ? id.id : id}`);
  await page.reload();
  const buttons = page.locator('.set-calc');
  await buttons.first().waitFor();

  {
    // With the weight box focused first, as when its keyboard is up.
    await page.locator('.set-main .set-input').first().focus();
    await buttons.nth(index).tap();
    await page.locator('.sheet').waitFor();
    const first = await measure(page);
    const check = async (step) => {
      // Right away and after two frames; after opening also once the saved plates have loaded.
      for (const settle of [0, step === 'just opened' ? 400 : 1]) {
        if (settle > 1) await page.waitForTimeout(settle);
        if (settle) await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        const now = await measure(page);
        for (const k of new Set([...Object.keys(first), ...Object.keys(now)]))
          if (first[k] !== now[k]) problems.push(`${width}×${height} ${name}, ${step}: ${k} was ${first[k]}, now ${now[k]}`);
      }
    };
    await check('just opened');
    const key = (k) => page.locator('.sheet .calc-key', { hasText: k }).first().tap();
    const type = async (keys) => {
      for (const k of keys) {
        await key(k);
        await check(`typed ${keys} (at ${k})`);
      }
    };
    await type('135+20'); // lighter than the bar → nearest → exact
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${width}-exact.png` });
    await type('.3'); // can't be loaded: nearest below and above
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${width}-nearest.png` });
    await type('×99999÷0'); // too heavy, then an error
    await type('1234567890+1234567890+1234567890'); // longer than the line
    if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${width}-long.png` });
    await page.getByRole('button', { name: 'Clear', exact: true }).tap();
    await check('Clear');
    if (name === 'barbell') {
      await type('155');
      await page.getByRole('button', { name: '35', exact: true }).tap();
      await check('35 lb bar');
      await page.locator('.plates .chips > *').nth(3).tap();
      await check('Custom bar');
      if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${name}-${width}-bar.png` });
      if (await page.locator('.sheet input').count()) problems.push('the custom bar is a text box (opens the keyboard)');
      else {
        await type('22.5');
        await page.getByRole('button', { name: 'Set bar 22.5 lb' }).tap();
        await check('Set bar');
        if (!(await page.locator('.plate-info').innerText()).includes('22.5 lb bar')) problems.push('the custom bar isn’t used');
      }
    }
    await page.getByRole('button', { name: 'Close' }).tap();
  }
  await context.close();
}
await Promise.all(
  [[430, 932], [375, 667]].flatMap(([w, h]) => [
    run(w, h, 'barbell', 0),
    run(w, h, 'dumbbell', 2),
  ]),
);
await browser.close();
await server.close();
if (problems.length) {
  console.error(`${problems.length} problems:\n${problems.slice(0, 40).join('\n')}`);
  process.exit(1);
}
console.log('The calculator sheet, its keys and the page never moved.');
process.exit(0);
