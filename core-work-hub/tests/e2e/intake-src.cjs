// Browser test: Intake switches between Service Desk and Wrike; Wrike work only outsiders are on is hidden and
// counted on the Overview.
const { chromium } = require('playwright');
const path = require('path');
const file = 'file://' + path.resolve(__dirname, '../../dist/index.html');
let fail = 0;
const check = (ok, msg) => { console.log(`${ok ? 'ok  ' : 'FAIL'} ${msg}`); if (!ok) fail++; };
(async () => {
  const b = await chromium.launch();
  const n = await b.newPage({ viewport: { width: 1280, height: 900 } });
  await n.goto(file + '?demo&as=nick#/triage');
  await n.waitForSelector('.q-item');
  const all = await n.locator('.q-item').count();
  const sw = n.getByTestId('intake-src');
  await sw.getByRole('radio', { name: /^Wrike/ }).click();
  const wr = await n.locator('.q-item').count();
  check(wr === 1 && (await n.locator('.q-item', { hasText: 'SFTP folder for the new card vendor' }).count()) === 1, `Wrike shows only the Wrike request (${wr})`);
  check((await n.locator('.q-item', { hasText: 'Network closet cleanup' }).count()) === 0, 'work only an outsider is on is not in Intake');
  await sw.getByRole('radio', { name: /^Service Desk/ }).click();
  const sd = await n.locator('.q-item').count();
  check(sd === all - 1 && sd > 0, `Service Desk shows the rest (${sd} of ${all})`);
  await n.reload(); await n.waitForSelector('.q-item');
  check((await n.getByTestId('intake-src').getByRole('radio', { checked: true }).innerText()).startsWith('Service Desk'), 'the choice is remembered');
  await n.getByTestId('intake-src').getByRole('radio', { name: /^All/ }).click();
  check((await n.locator('.q-item').count()) === all, 'All shows everything again');

  await n.goto(file + '?demo&as=nick#/bulkgrade');
  await n.waitForSelector('.bulk-table');
  await n.getByTestId('intake-src').getByRole('radio', { name: /^Wrike/ }).click();
  check((await n.locator('.bulk-table tbody tr').count()) === 1, 'Grade in bulk has the same switch');

  await n.goto(file + '?demo&as=nick#/overview');
  await n.locator('[data-testid="ov-also"] > summary').click();
  const o = n.getByTestId('outside-wrike');
  await o.waitFor();
  check(/2 items in your Wrike folder belong to people outside the team \(Riley Outside 2\)/.test(await o.locator('summary').innerText()), 'Overview counts outsider-only Wrike work');
  await o.locator('summary').click();
  check((await o.locator('li a', { hasText: 'Quote for replacement door badge readers' }).count()) === 1, 'opening it lists them with Wrike links');
  await b.close();
  console.log(fail ? `${fail} FAILED` : 'all ok');
  process.exit(fail ? 1 : 0);
})();
