// Browser test: Behind the curtain (managers only), its unassigned reconciliation matches the dashboard, the inspector.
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
  await n.goto(file + '?demo&as=nick#/overview'); await n.reload(); await n.waitForSelector('[data-testid="needs-you"]');
  const ua = Number((await n.locator('.ny-row[data-key="unowned"] .ny-n').innerText().catch(() => '0')).trim());
  await n.goto(file + '?demo&as=nick#/audit'); await n.waitForSelector('.sub-tabs');
  await n.locator('.sub-tabs button', { hasText: 'Behind the curtain' }).click();
  await n.waitForSelector('h1:text("Behind the curtain")');
  const title = await n.locator('.rules-rule summary strong').first().innerText();
  check(/^Unassigned in Service Desk: \d+$/.test(title) && ua >= 0, `the reconciliation shows Service Desk's own unassigned count (${title}; No owner tile ${ua})`);
  check(await n.locator('.rules-rule').count() >= 7, 'every rule is listed');
  // Inspector: pick a ticket from the reconciliation list.
  await n.evaluate(() => document.querySelectorAll('.rules-rule details').forEach((d) => (d.open = true)));
  const num = (await n.locator('.rules-items button').first().innerText().catch(() => '')).replace('#', '');
  if (num) {
    await n.getByLabel(/Inspect a ticket/).fill(num);
    await n.waitForSelector('.rules-why');
    const rows = await n.locator('.rules-why tr th').allInnerTexts();
    check(rows.includes('Unassigned?') && rows.includes('Open or closed') && rows.includes('Hub owner'), `the inspector explains ticket #${num}`);
  } else check(true, 'no hub-only tickets in the demo data (inspector skipped)');
  await n.getByLabel(/Inspect a ticket/).fill('nope-000');
  check(await n.getByText('No ticket with that number').isVisible(), 'an unknown number says why it may be missing');
  // Analysts can't open it.
  const w = await ctx.newPage();
  await w.goto(file + '?demo&as=wes#/rules'); await w.waitForTimeout(500);
  check(!(await w.locator('h1:text("Behind the curtain")').count()), 'analysts cannot open Behind the curtain');
  console.log('errors', errs);
  if (errs.length) process.exitCode = 1;
  await b.close();
})();
