// Browser test: navigation by job + sub-tabs, quick add, hand off, commitments, phone layout, build number. Run after `npm run build`.
const { chromium, devices } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
  const p = await ctx.newPage();
  const errs = []; p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(file + '?demo&as=nick');
  await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.demo.')).forEach((k) => localStorage.removeItem(k)));
  await p.reload(); await p.waitForSelector('[data-testid="needs-you"]');

  // Navigation by job
  const top = (await p.locator('.sidebar button[data-section]').allInnerTexts()).map((t) => t.replace(/\d+/g, '').trim());
  console.log('     manager nav:', top.join(' | '));
  check(['Today', 'My work', 'Work', 'Plan', 'Insights'].every((t) => top.includes(t)), 'manager sections: Today, My work, Work, Plan, Insights');
  await p.locator('.sidebar button[data-section="board"]').click();
  await p.waitForSelector('.sub-tabs');
  await p.locator('.topbar [role=tab], .topbar .tab, .topbar button').filter({ hasText: /^Intake/ }).first().click();
  await p.waitForTimeout(200);
  const subs = await p.locator('nav.sub-tabs button, nav.sub-tabs a').allInnerTexts();
  check(subs.some((t) => /Assign/.test(t)) && subs.some((t) => /Intake/.test(t)), `Intake has Intake and Assign as sub-tabs (${subs.join(', ')})`);

  // Quick add from the search box
  await p.keyboard.press('Control+k');
  await p.locator('.palette input').fill('Renew the SFTP cert');
  await p.locator('.palette-list li', { hasText: 'to my to-do' }).click();
  await p.waitForTimeout(300);
  await p.goto(file + '?demo&as=nick#/mine'); await p.waitForSelector('h1');
  check(/Renew the SFTP cert/.test(await p.locator('main').innerText()), 'quick add put the line on my to-do');

  // Settings: build number
  await p.goto(file + '?demo&as=nick#/settings/about'); await p.waitForSelector('[data-testid="build-info"]');
  check(/Build \d+\.\d+\.\d+-\d{8}-\w+/.test(await p.locator('[data-testid="build-info"]').innerText()), 'Settings shows the build number');

  // Capacity: save a commitment
  await p.goto(file + '?demo&as=nick#/capacity'); await p.waitForSelector('[data-testid="cap-plan"]');
  check(await p.locator('[data-testid="commitments"]').count() === 0, 'no Commitments panel until there is one');
  await p.locator('[data-testid="cap-plan"] > summary').click(); // "Fit a project in" starts closed
  await p.locator('.cap-name input').fill('New core firewall');
  await p.getByRole('button', { name: 'Save as a commitment' }).click();
  await p.waitForSelector('[data-testid="commitments"] .cap-commit');
  const c = await p.locator('[data-testid="commitments"]').innerText();
  check(/New core firewall/.test(c) && /(Just started|On track|Not started)/i.test(c), 'saved commitment shows with its status');

  // Hand off: Trey hands an item to Wes with where it stands and the next step
  const t = await ctx.newPage(); t.on('pageerror', (e) => errs.push(e.message));
  await t.goto(file + '?demo&as=trey'); await t.waitForSelector('[data-testid="focus-plan"]');
  const row = t.locator('[data-testid="focus-plan"] .mw-row').first();
  const title = (await row.locator('.mw-title').innerText()).trim().slice(0, 30);
  await row.locator('button.menu-btn').click();
  await t.locator('.menu.floating [role=menuitem]', { hasText: 'Hand off' }).click();
  const dlg = t.locator('.modal', { hasText: 'Where it stands' });
  await dlg.locator('select').selectOption({ label: /Wes/ }).catch(async () => {
    const opts = await dlg.locator('select option').allInnerTexts();
    await dlg.locator('select').selectOption({ index: Math.max(0, opts.findIndex((o) => /Wes/.test(o))) });
  });
  await dlg.locator('textarea').fill('Vendor confirmed the patch; tested in QA.');
  await dlg.locator('input').fill('Schedule the prod change');
  await dlg.getByRole('button', { name: 'Hand it off' }).click();
  await t.waitForTimeout(400);
  const toast = await t.locator('.toast').last().innerText().catch(() => '');
  check(/Handed to Wes/.test(toast), `hand-off confirmed (${toast.replace(/\s+/g, ' ').trim()})`);
  // Service Desk decides who owns an SD ticket: without a Service Desk connection the owner moves at the next sync.
  if (!/Service Desk too/.test(toast)) {
    const w = await ctx.newPage(); w.on('pageerror', (e) => errs.push(e.message));
    await w.goto(file + '?demo&as=wes'); await w.waitForSelector('h1');
    check(/Handed to you · next: Schedule the prod change/.test(await w.locator('main').innerText()), `Wes sees “${title}…” handed over with the next step`);
  }
  if (/Service Desk too/.test(toast)) {
    await t.reload(); await t.waitForSelector('[data-testid="focus-plan"]');
    await t.locator('.mw-title', { hasText: title }).first().click();
    const note = await t.locator('[data-testid="handoff-note"]').innerText().catch(() => '');
    check(/Schedule the prod change/.test(note), 'the item shows where it stands and the next step');
  }

  // Phone
  const ph = await b.newContext({ ...devices['iPhone 13'] });
  const m = await ph.newPage(); m.on('pageerror', (e) => errs.push(e.message));
  await m.goto(file + '?demo&as=trey#/board'); await m.waitForSelector('.board-colpick');
  const sb = await m.locator('.sidebar').boundingBox();
  check(sb && sb.y > 600, 'phone: the sections are a bottom tab bar');
  check(await m.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), 'phone: no sideways scrolling on the board');
  const visibleCols = await m.locator('.col-head:not(.phone-hide)').count();
  check(visibleCols === 1, `phone: one board column at a time (${visibleCols})`);
  await m.goto(file + '?demo&as=trey#/tickets'); await m.waitForSelector('main table td');
  const lbl = await m.locator('main table td[data-label]').first().getAttribute('data-label');
  check(!!lbl, `phone: table rows show as labelled cards (${lbl})`);

  console.log('errors', errs);
  if (errs.length) process.exitCode = 1;
  await b.close();
})();
