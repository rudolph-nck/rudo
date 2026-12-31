// Browser test: the close-out policy. Wes sees his unresponsive-requester ticket as ready to close; the manager
// sees the team list, edits the policy, and closing sends the close status + resolution to Service Desk.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const errs = [];
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(file + '?demo&as=wes');
  await p.evaluate(() => { Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)); });
  await p.goto(file + '?demo&as=wes#/mine'); await p.reload(); await p.waitForSelector('h1');
  await p.evaluate(() => localStorage.setItem('cwh.demo.sdConnected', '1'));
  await p.reload(); await p.waitForSelector('h1');

  const mine = p.locator('section[aria-labelledby="co-mine-h"]');
  check(await mine.count() === 1 && /#48093/.test(await mine.innerText()), 'Wes: "Ready to close" lists his ticket with no reply after 2 follow-ups');
  check(/2 follow-ups/.test(await mine.innerText()), 'it shows the attempts');

  await p.goto(file + '?demo&as=nick#/overview'); await p.waitForSelector('[data-testid="ov-also"]');
  await p.locator('[data-testid="ov-also"] > summary').click();
  const team = p.locator('section[aria-labelledby="co-team-h"]');
  check(await team.count() === 1 && /#48093/.test(await team.innerText()) && /Wes/.test(await team.innerText()), 'Manager: the team list shows it with the owner');
  await team.getByRole('button', { name: 'Policy' }).click();
  const dlg = p.locator('dialog[open]');
  check((await dlg.getByLabel('Follow-up attempts first').inputValue()) === '2', 'policy: 2 attempts by default');
  await dlg.getByLabel('Close them automatically').check();
  await dlg.getByRole('button', { name: 'Save policy' }).click(); await p.waitForTimeout(300);
  check(/Auto-close is on/.test(await team.innerText()), 'auto-close can be turned on');
  await team.getByRole('button', { name: 'Close it' }).first().click(); await p.waitForTimeout(500);
  const log = await p.evaluate(() => window.__cwhDemoSd.slice());
  const st = log.find((x) => x.action === 'status' && x.rid.endsWith('48093'));
  check(!!st && /^Closed - Requester Unresponsive: Closed after 2 attempts/.test(st.text), 'closing sends the close status and resolution to Service Desk');

  check(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
})();
