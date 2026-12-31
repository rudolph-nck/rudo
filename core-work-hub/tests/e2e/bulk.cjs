// Browser test: Grade in bulk from Intake, the Unassigned KPI, and the Addition Financial theme as team default.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const errs = [];
  const n = await ctx.newPage(); n.on('pageerror', (e) => errs.push(e.message));
  await n.goto(file + '?demo&as=nick');
  await n.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));
  await n.goto(file + '?demo&as=nick#/triage'); await n.reload(); await n.waitForSelector('.queue');
  const waiting = await n.locator('.q-item').count();
  await n.getByRole('button', { name: /Grade in bulk/ }).click();
  await n.waitForSelector('.bulk-table');
  const rows = await n.locator('.bulk-table tbody tr').count();
  check(rows === waiting && rows > 3, `Grade in bulk lists every ticket in Intake with a suggestion (${rows})`);
  check((await n.locator('.bulk-why').first().innerText()).length > 3, 'each suggestion says why');
  // Leave one out, change one priority, grade the rest.
  const first = n.locator('.bulk-table tbody tr').first();
  const keepTitle = (await first.locator('.tk-title').innerText()).trim();
  await first.getByRole('checkbox').uncheck();
  const second = n.locator('.bulk-table tbody tr').nth(1);
  const changedTitle = (await second.locator('.tk-title').innerText()).trim();
  await second.locator('select.bulk-pri').selectOption('P1');
  await n.getByRole('button', { name: /^Grade \d+ into To Do/ }).click();
  await n.waitForTimeout(600);
  check((await n.locator('.bulk-table tbody tr').count()) === 1 && (await n.locator('.bulk-table .tk-title').innerText()).trim() === keepTitle, 'the graded tickets leave Intake; the unticked one stays');
  await n.goto(file + '?demo&as=nick#/board'); await n.waitForSelector('.card');
  const todo = await n.locator('.cell[aria-label^="To Do"] article.card').allInnerTexts();
  check(todo.some((t) => t.includes(changedTitle)), 'graded tickets are in To Do');
  const p1Card = n.locator('article.card', { hasText: changedTitle }).first();
  check((await p1Card.locator('.chip.p1').count()) === 1 && /#1/.test(await p1Card.locator('.rank').innerText()), 'the one changed to P1 is ranked #1 in its bucket');

  // No owner KPI: the tile and the Assign page agree
  await n.goto(file + '?demo&as=nick#/overview'); await n.waitForSelector('[data-testid="needs-you"]');
  const ua = Number((await n.locator('.ny-row[data-key="unowned"] .ny-n').innerText().catch(() => '0')).trim());
  await n.locator('.ny-row[data-key="unowned"]').click();
  await n.waitForSelector('[data-testid="assign-noowner"]');
  check(Number((await n.locator('[data-testid="assign-noowner"]').innerText()).replace(/\D/g, '')) === ua, `the No owner tile (${ua}) opens the Assign page with the same count`);

  // Brand theme as the team default
  await n.locator('.profile-wrap .me-btn').click();
  await n.getByRole('menuitem', { name: /Appearance/ }).click();
  await n.locator('.ap-grid button', { hasText: 'Addition Financial' }).click();
  await n.getByRole('button', { name: 'Make this the team default' }).click(); await n.waitForTimeout(300);
  await n.getByRole('button', { name: 'Cancel' }).click();
  const w = await b.newContext({ viewport: { width: 1200, height: 900 } }).then((c) => c.newPage());
  await w.goto(file + '?demo&as=wes'); await w.waitForTimeout(300);
  // a different PC: copy the shared demo data across
  const data = await n.evaluate(() => JSON.stringify(Object.fromEntries(Object.entries(localStorage).filter(([k]) => k.startsWith('cwh.demo.')))));
  await w.evaluate((d) => { for (const [k, v] of Object.entries(JSON.parse(d))) localStorage.setItem(k, v); }, data);
  await w.goto(file + '?demo&as=wes#/mine'); await w.reload(); await w.waitForSelector('.my-work'); await w.waitForTimeout(400);
  check((await w.evaluate(() => document.documentElement.dataset.palette)) === 'addition' && /Open Sans/.test(await w.evaluate(() => getComputedStyle(document.body).fontFamily)), 'on another PC, Wes sees the Addition Financial theme (team default) in Open Sans');

  console.log('errors', errs);
  if (errs.length) process.exitCode = 1;
  await b.close();
})();
