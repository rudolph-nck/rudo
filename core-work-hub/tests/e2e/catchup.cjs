// Browser test: analysts pick up sprint work from the bin, the Service Desk / Wrike switch, search that reaches
// comments, the Wrike link on a ticket, the Leadership page (managers only) and the Catch-up sweep.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1400, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(file + '?demo&as=michael');
  await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));

  // Pick-up bin
  await p.goto(file + '?demo&as=michael#/sprint'); await p.reload(); await p.waitForSelector('[data-testid="pickup-bin"]');
  check(/free/.test(await p.locator('[data-testid="my-room"]').innerText()), 'the bin shows how much project time is free');
  const picks = p.locator('.pickup-row[data-status="pick"]');
  check(await picks.count() >= 1 && await picks.count() <= 5, `up to five items can be taken (${await picks.count()})`);
  const row = picks.first();
  const title = (await row.locator('.planner-title').innerText()).trim();
  await row.getByRole('button', { name: 'Take it' }).click(); await p.waitForTimeout(300);
  const size = p.getByRole('group', { name: 'How big is it?' });
  if (await size.count()) { await size.getByRole('button', { name: '2.5 hours' }).click(); await p.waitForTimeout(400); }
  check((await p.locator('.pickup-mine').innerText()).includes(title), `taking “${title}” puts it in my sprint`);
  await p.locator('.pickup-mine .planner-card', { hasText: title }).getByRole('button', { name: 'Hand back' }).click(); await p.waitForTimeout(400);
  check(!(await p.locator('.pickup-mine').count()) || !(await p.locator('.pickup-mine').innerText()).includes(title), 'Hand back takes it out again');

  // Platform switch and search
  await p.goto(file + '?demo&as=michael#/tickets'); await p.waitForSelector('[data-testid="platform-switch"]');
  const rowsCount = async () => p.locator('table.table tbody tr, .ticket-row').count();
  const all = await rowsCount();
  await p.getByRole('radio', { name: /^Wrike/ }).click(); await p.waitForTimeout(300);
  const wr = await rowsCount();
  await p.getByRole('radio', { name: /^Service Desk/ }).click(); await p.waitForTimeout(300);
  const sdN = await rowsCount();
  check(wr < all && sdN < all, `the switch narrows the list (all ${all}, Wrike ${wr}, SD ${sdN})`);
  await p.getByRole('radio', { name: /^All work/ }).click();
  await p.goto(file + '?demo&as=michael#/board'); await p.waitForSelector('[data-testid="platform-switch"]');
  check(await p.getByRole('radio', { name: /^All work/ }).getAttribute('aria-checked') === 'true', 'the choice is shared across pages');

  // Analysts can't open Leadership
  await p.goto(file + '?demo&as=michael#/leader'); await p.waitForTimeout(400);
  check(await p.locator('[data-testid="leadership"]').count() === 0, 'analysts can’t open the Leadership page');

  // Manager: Leadership
  const m = await ctx.newPage(); m.on('pageerror', (e) => errs.push(e.message));
  await m.goto(file + '?demo&as=nick#/leader'); await m.waitForSelector('[data-testid="leadership"]');
  check(await m.locator('.lead-kpi').count() === 6, 'six headline numbers');
  check(await m.locator('.lead-changed li').count() >= 1, '“What changed” is written');
  check(await m.locator('.lead-insights li').count() >= 1, 'things to act on are listed');
  check(await m.locator('.viz-card svg').count() >= 5, 'charts render');
  await m.getByTestId('copy-summary').click(); await m.waitForTimeout(200);
  const clip = await m.evaluate(() => navigator.clipboard.readText()).catch(() => '');
  check(/Open work: \d+/.test(clip), 'Copy summary puts a plain-text summary on the clipboard');
  const act = m.getByRole('button', { name: 'Start a backlog sweep' });
  if (await act.count()) { await act.first().click(); await m.waitForSelector('[data-testid="sweep"]'); check(true, 'an action button opens the page it names'); }

  // Catch-up sweep
  await m.goto(file + '?demo&as=nick#/sweep'); await m.waitForSelector('[data-testid="sweep"]');
  const before = await m.getByTestId('sweep-row').count();
  check(before >= 1, `old open work is listed (${before})`);
  const first = (await m.getByTestId('sweep-row').first().locator('.sweep-title').innerText()).trim();
  await m.getByTestId('sweep-row').first().getByRole('button', { name: 'Still needed' }).click(); await m.waitForTimeout(400);
  check(!(await m.locator('.sweep-list').innerText().catch(() => '')).includes(first), `“Still needed” takes “${first}” out of the sweep`);
  const ask = m.getByTestId('sweep-row').first().getByRole('button', { name: 'Ask requester' });
  if (await ask.count()) { await ask.click(); await m.waitForTimeout(400); check(/requester asked/.test(await m.getByTestId('sweep-row').first().innerText()), 'Ask requester marks the row and copies a message'); }
  const add = m.getByTestId('routine-starter').filter({ has: m.getByRole('button', { name: 'Add it' }) }).first();
  const starter = (await add.locator('b').innerText()).trim();
  await add.getByRole('button', { name: 'Add it' }).click(); await m.waitForTimeout(500);
  check(/routines/.test(m.url()) && await m.locator('input.input[placeholder^="e.g."]').count() === 1, `“Add it” opens a filled-in routine (${starter})`);

  // Wrike link on a Service Desk ticket
  await m.goto(file + '?demo&as=nick#/tickets'); await m.waitForSelector('[data-testid="platform-switch"]');
  await m.getByRole('radio', { name: /^Service Desk/ }).click(); await m.waitForTimeout(300);
  await m.locator('.tk-title').first().click(); await m.waitForTimeout(500);
  check(await m.getByTestId('wrike-link').count() === 1, 'a Service Desk ticket offers “Open it as a Wrike project” / link');

  check(errs.length === 0, `no page errors ${errs.join(' | ')}`);
  await b.close();
})();
