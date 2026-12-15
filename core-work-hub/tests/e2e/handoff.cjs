// Browser test: a Service Desk ticket graded as a Project leaves Service Desk ("Closed - Moved to Project", with a
// resolution naming the Wrike folder) so the sync can make it a Wrike project. Other buckets don't touch the status.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1440, height: 1000 } })).newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(file + '?demo&as=nick');
  await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));
  await p.goto(file + '?demo&as=nick#/triage'); await p.reload(); await p.waitForSelector('.queue');
  await p.evaluate(() => localStorage.setItem('cwh.demo.sdConnected', '1'));
  await p.reload(); await p.waitForSelector('.queue');
  await p.getByRole('button', { name: /Grade in bulk/ }).click();
  await p.waitForSelector('.bulk-table');
  const rows = p.locator('.bulk-table tbody tr');
  // Only the first two: the first as a Project, the second as Support.
  const n = await rows.count();
  for (let i = 2; i < n; i++) await rows.nth(i).getByRole('checkbox').uncheck();
  const t1 = (await rows.nth(0).locator('.tk-title').innerText()).trim();
  await rows.nth(0).getByLabel(`Bucket for ${t1}`).selectOption('Project');
  const t2 = (await rows.nth(1).locator('.tk-title').innerText()).trim();
  await rows.nth(1).getByLabel(`Bucket for ${t2}`).selectOption('Support');
  await p.getByRole('button', { name: /^Grade \d+ into To Do/ }).click();
  await p.waitForTimeout(800);
  const log = await p.evaluate(() => window.__cwhDemoSd.slice());
  const st = log.filter((x) => x.action === 'status');
  check(st.length === 1 && /^Closed - Moved to Project: Moved to a project in Wrike \(IT Core → Projects\)/.test(st[0].text), `the Project one is closed in Service Desk as moved to project (${JSON.stringify(st)})`);
  check(/moved to project; the next sync makes them Wrike projects/.test(await p.locator('.toast').last().innerText()), 'the toast says what happens next');
  check(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
})();
