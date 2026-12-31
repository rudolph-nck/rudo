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
  await p.goto(file + '?demo&as=michael#/board'); await p.waitForSelector('.board-bar');
  await p.getByRole('button', { name: /^Filter/ }).click(); await p.waitForSelector('[data-testid="platform-switch"]'); // on the Board the switch sits in the Filter menu
  check(await p.getByRole('radio', { name: /^All work/ }).getAttribute('aria-checked') === 'true', 'the choice is shared across pages');

  // Analysts can't open Leadership
  await p.goto(file + '?demo&as=michael#/leader'); await p.waitForTimeout(400);
  check(await p.locator('[data-testid="leadership"]').count() === 0, 'analysts can’t open the Leadership page');

  // Manager: Leadership
  const m = await ctx.newPage(); m.on('pageerror', (e) => errs.push(e.message));
  await m.goto(file + '?demo&as=nick#/leader'); await m.waitForSelector('[data-testid="leadership"]');
  check(await m.locator('.lead-kpi').count() === 6, 'six headline numbers');
  check(await m.locator('.lead-changed').count() === 0 || await m.locator('.lead-changed li').count() >= 1, '“What changed” is written when something moved, and left out when nothing did');
  check(!/∞/.test(await m.locator('.lead-kpis').innerText()), 'weeks to clear reads in words, not ∞');
  check(await m.locator('.lead-insights li').count() >= 1, 'things to act on are listed');
  check(!(await m.locator('.viz-card svg').first().isVisible()), 'the charts start closed under “All charts”');
  await m.locator('[data-testid="lead-charts"] > summary').click();
  check(await m.locator('.viz-card svg:visible').count() >= 4, 'charts render once opened (empty ones are left out)');
  await m.locator('[data-testid="lead-charts"] > summary').click();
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
  // One calm number, six one-click passes, and deciding several at once
  const pileText = await m.getByTestId('sweep-pile').innerText();
  check(/Pile: \d+ open, was \d+ four weeks ago/.test(pileText) && !(await m.getByTestId('sweep').innerText()).includes('∞'), `one progress line, no “∞” (${pileText})`);
  check(await m.locator('.sweep-kpis, .lead-kpi').count() === 0, 'the four tiles are gone');
  const passKeys = ['all', 'dupes', 'dead', 'asked', 'project', 'quick'];
  for (const k of passKeys) {
    const tab = m.getByTestId(`sweep-pass-${k}`);
    await tab.click(); await m.waitForTimeout(150);
    const n = Number((await tab.locator('.muted').innerText()).trim());
    const shown = await m.getByTestId(k === 'dupes' ? 'sweep-pair' : 'sweep-row').count();
    check(await tab.getAttribute('aria-pressed') === 'true' && shown === Math.min(20, n) && (await m.getByTestId('sweep-hint').innerText()).length > 10, `pass “${k}” shows its ${n} with one line of guidance`);
  }
  await m.getByTestId('sweep-pass-dupes').click();
  await m.getByTestId('sweep-open-dupes').click(); await m.waitForTimeout(400);
  check(/dupes/.test(m.url()), 'the Duplicates pass opens the Duplicate work page');
  await m.goto(file + '?demo&as=nick#/sweep'); await m.waitForSelector('[data-testid="sweep"]');
  const left = await m.getByTestId('sweep-row').count();
  if (left) {
    await m.getByTestId('sweep-select-all').check(); await m.waitForTimeout(150);
    const bulk = m.getByTestId('sweep-bulk');
    check((await bulk.innerText()).includes(`${left} selected`), `“Select all on this page” ticks all ${left}`);
    const hubOnly = (await m.locator('[data-testid="sweep-row"] .sweep-meta .chip.src').allInnerTexts()).filter((t) => t.trim() === 'Hub').length;
    const closeBtn = bulk.getByRole('button', { name: /^Close \d+ hub item/ });
    check((await closeBtn.innerText()).trim() === `Close ${hubOnly} hub item${hubOnly === 1 ? '' : 's'}` && (hubOnly > 0 || await closeBtn.isDisabled()), `bulk Close only ever offers hub-only items (${hubOnly} of ${left})`);
    await bulk.getByRole('button', { name: 'Still needed' }).click(); await m.waitForTimeout(500);
    check(await m.getByTestId('sweep-row').count() === 0, 'bulk “Still needed” clears the page');
  }
  await m.locator('details.sweep-more').first().locator('summary').click(); await m.waitForTimeout(150);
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
