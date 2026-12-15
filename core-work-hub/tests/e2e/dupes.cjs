// Browser test: the Duplicate work page finds the passkeys pair (Wrike card vs SD ticket), "Different work" hides a pair,
// "Same work" moves it to the marked list, and Undo brings it back.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1400, height: 1000 } })).newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(file + '?demo&as=nick');
  await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));
  await p.goto(file + '?demo&as=nick#/dupes'); await p.reload(); await p.waitForSelector('[data-testid="dup-pairs"]');
  const pairs = p.locator('.dup-list > li');
  const n0 = await pairs.count();
  const passkeys = pairs.filter({ hasText: /passkeys/i });
  check(n0 >= 1 && await passkeys.count() === 1, `finds the passkeys pair (${n0} pairs)`);
  await passkeys.getByRole('button', { name: 'Same work: keep the first' }).click(); await p.waitForTimeout(400);
  check(await pairs.filter({ hasText: /passkeys/i }).count() === 0, 'same work: the pair leaves the list');
  const marked = p.locator('section', { has: p.getByRole('heading', { name: 'Marked as the same work' }) });
  check(/passkeys/i.test(await marked.innerText()), 'it shows under Marked as the same work');
  await marked.getByRole('button', { name: 'Undo' }).first().click(); await p.waitForTimeout(400);
  check(await pairs.filter({ hasText: /passkeys/i }).count() === 1, 'undo brings the pair back');
  await pairs.filter({ hasText: /passkeys/i }).getByRole('button', { name: 'Different work' }).click(); await p.waitForTimeout(400);
  await p.reload(); await p.waitForSelector('[data-testid="dup-pairs"]');
  check(await pairs.filter({ hasText: /passkeys/i }).count() === 0, 'different work: stays hidden after a reload');
  const w = await b.newPage(); await w.goto(file + '?demo&as=wes#/dupes'); await w.waitForTimeout(800);
  check(await w.getByRole('button', { name: /Same work/ }).count() === 0, 'analysts cannot mark duplicates');
  check(errs.length === 0, 'no page errors ' + JSON.stringify(errs));
  await b.close();
})();
