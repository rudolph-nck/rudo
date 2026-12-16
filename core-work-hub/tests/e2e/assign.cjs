// Browser test: the Assign queue (unassigned tickets, round-robin recommendation, assign one / all).
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const errs = [];
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(file + '?demo&as=nick');
  await p.evaluate(() => { Object.keys(localStorage).filter((k) => k.startsWith('cwh.demo.')).forEach((k) => localStorage.removeItem(k)); localStorage.setItem('cwh.demo.sdConnected', '1'); });
  await p.goto(file + '?demo&as=nick#/board'); await p.reload(); await p.waitForSelector('h1');
  await p.evaluate(() => localStorage.setItem('cwh.demo.sdConnected', '1')); // after the demo reset, which clears it
  await p.reload(); await p.waitForSelector('h1');
  await p.locator('.section-tabs').getByRole('button', { name: 'Intake' }).click();
  await p.locator('.sub-tabs').getByRole('button', { name: 'Assign' }).click();
  await p.waitForSelector('h1:has-text("Assign")');
  const rows = p.locator('.assign-table tbody tr');
  const n = await rows.count();
  check(n >= 2, `unassigned tickets are listed (${n})`);
  const whys = await p.locator('.assign-why').allInnerTexts();
  check(whys.length === n && whys.every((t) => /rotation|Owns /.test(t)), 'every row explains its recommendation');
  const chosen = await p.locator('.assign-table select').evaluateAll((s) => s.map((x) => x.value));
  check(chosen.every(Boolean) && new Set(chosen).size >= Math.min(2, n), 'recommendations are spread across people');
  check(await p.locator('.assign-load .assign-person').count() >= 3, 'shows open work per person');
  // Override one row, assign it alone.
  const firstTitle = await rows.first().locator('.tk-title').innerText();
  const recVal = await rows.first().locator('select').inputValue();
  const other = await rows.first().locator('select option').evaluateAll((o, r) => o.map((x) => x.value).find((v) => v && v !== r), recVal);
  await rows.first().locator('select').selectOption(other);
  const otherName = (await rows.first().locator('select option:checked').innerText()).replace(/ \(.*$/, '').trim();
  check(/You changed it/.test(await rows.first().locator('.assign-why').innerText()), 'an override is called out');
  await rows.first().getByRole('button', { name: 'Assign' }).click();
  await p.waitForTimeout(300);
  check((await p.locator('.toast').last().innerText()).includes(`Assigned to ${otherName}`), `assigning one confirms who got it (${otherName})`);
  check(!(await p.locator('.assign-table .tk-title').allInnerTexts()).includes(firstTitle), 'the assigned ticket leaves the queue');
  // Assign the rest: Service Desk tickets get their technician set in Service Desk too.
  const sdLeft = await p.locator('.assign-table tbody tr', { hasText: 'SD #' }).count();
  await p.getByRole('button', { name: /Assign all \d+ as shown/ }).click();
  await p.waitForTimeout(600);
  const log = await p.evaluate(() => window.__cwhDemoSd);
  check(log.filter((x) => x.action === 'assign' || x.action === 'pickup').length >= sdLeft && sdLeft > 0, `Service Desk tickets are assigned in Service Desk too (${sdLeft})`);
  check(log.every((x) => /^\d+$/.test(x.rid)), 'uses the Service Desk request IDs');
  check(log.filter((x) => x.action === 'assign').every((x) => /^5000\d+$/.test(x.text)), 'assigns by Service Desk technician ID (learned from their other tickets)');
  check((await p.locator('.toast').allInnerTexts()).some((t) => /Assigned in Service Desk too/.test(t)), 'the toast says Service Desk was updated');
  check(await p.getByText('Nothing to assign').count() === 1, 'Assign all empties the queue');
  // A teammate who isn't dispatching can look but not assign.
  const w = await ctx.newPage(); w.on('pageerror', (e) => errs.push(e.message));
  await w.goto(file + '?demo&as=wes#/assign'); await w.waitForSelector('h1');
  check(/Assign/.test(await w.locator('h1').innerText()), 'teammates can open the Assign page');
  console.log('errors', errs);
  if (errs.length) process.exitCode = 1;
  await b.close();
})();
