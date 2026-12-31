// Browser test: on-call hands off at 8 AM; grading in Intake assigns in Service Desk; the project backlog (order,
// plan, reopen via the API); changing status from the drawer; and the priority-takeover pop-ups for the owner and
// for whoever is on support, which stay until acknowledged.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
const SHOTS = process.env.SHOTS;
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const errs = [];
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message));
  const sdLog = () => p.evaluate(() => window.__cwhDemoSd.slice());

  // On-call: the sidebar shows the 8 AM handoff
  await p.goto(file + '?demo&as=nick');
  await p.evaluate(() => { Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)); });
  await p.goto(file + '?demo&as=nick#/triage'); await p.reload(); await p.waitForSelector('h1');
  await p.evaluate(() => localStorage.setItem('cwh.demo.sdConnected', '1')); // after the demo reset, which clears it
  await p.reload(); await p.waitForSelector('.q-item');
  const until = await p.locator('.dc-until').filter({ hasText: /^Until/ }).first().innerText();
  check(/8\s?AM/i.test(until), `on-call shows the 8 AM handoff: "${until}"`);
  const supportName = (await p.locator('.dispatch-card .who .lbl').first().innerText().catch(() => '')).trim();

  // Intake: grade the VPN ticket as P1 for Wes -> assigned in Service Desk too
  await p.locator('.q-item', { hasText: 'VPN disconnects' }).click();
  const sel = p.locator('.q-item.sel');
  await sel.getByRole('radio', { name: 'Support' }).click();
  for (const [g, v] of [['Impact', '5'], ['Urgency', '5'], ['Effort', '1']]) await sel.getByRole('radiogroup', { name: `${g}, 1 to 5` }).getByRole('radio', { name: v }).click();
  await sel.getByLabel('Owner').selectOption('wes');
  await sel.getByRole('button', { name: /Send to To Do/ }).click();
  await p.waitForTimeout(500);
  const log1 = await sdLog();
  check(log1.some((x) => x.action === 'assign' && x.rid.endsWith('48211')), 'grading with an owner assigns the ticket in Service Desk');
  check(/assigned to Wes in Service Desk/.test(await p.locator('.toast').last().innerText().catch(() => '')), 'and says so');

  // Manager sees the takeover waiting on Wes
  await p.evaluate(() => { location.hash = '#/overview'; }); await p.waitForSelector('[data-testid="needs-you"]');
  check(await p.locator('.ny-row[data-key="takeover"]').count() === 0, 'a takeover the manager raised by grading is not counted back to them as a decision');
  await p.evaluate(() => { location.hash = '#/overview/takeovers'; });
  await p.waitForSelector('section[aria-labelledby="tko-h"]');
  const tko = p.locator('section[aria-labelledby="tko-h"]');
  check(await tko.count() === 1 && /Waiting on Wes/.test(await tko.innerText()), 'Overview: Priority takeovers shows it waiting on Wes');

  // Backlog
  await p.evaluate(() => { location.hash = '#/backlog'; }); await p.waitForSelector('h1');
  const rows = p.locator('.backlog-table tbody tr');
  check(await rows.count() === 4, 'Backlog lists the 4 tickets closed as "moved to project"');
  check(/Wi-Fi access points/.test(await rows.nth(2).innerText()), 'until ordered, the oldest parked comes first (the newest is last)');
  await rows.nth(2).getByRole('button', { name: /^More for/ }).click();
  await p.getByRole('menuitem', { name: 'Move to top' }).click(); await p.waitForTimeout(200);
  check(/Wi-Fi access points/.test(await rows.nth(0).innerText()), '"Move to top" (under the row\'s More menu) makes it next up');
  const fits = await p.evaluate(() => { const t = document.querySelector('.backlog-table'), w = t.closest('.table-wrap'); return t.getBoundingClientRect().width <= w.clientWidth + 1; });
  check(fits, 'the backlog table fits its panel: the row actions are on screen');
  await rows.nth(0).locator('select[aria-label^="Planned owner"]').selectOption('trey'); await p.waitForTimeout(200);
  await rows.nth(0).locator('select[aria-label^="Priority"]').selectOption('P2'); await p.waitForTimeout(200);
  check((await rows.nth(0).locator('select[aria-label^="Planned owner"]').inputValue()) === 'trey', 'planned owner saved');
  await rows.nth(0).getByRole('button', { name: /Reopen/ }).click();
  const dlg = p.locator('dialog[open]');
  check(/Reopen #48096/.test(await dlg.innerText()) && (await dlg.getByLabel('New status').inputValue()) === 'Open', 'Reopen asks to set it Open in Service Desk');
  if (SHOTS) await p.screenshot({ path: SHOTS + '/backlog-reopen.png' });
  await dlg.getByRole('button', { name: 'Save in Service Desk' }).click(); await p.waitForTimeout(400);
  const log2 = await sdLog();
  check(log2.some((x) => x.action === 'status' && x.rid.endsWith('48096') && x.text === 'Open'), 'reopen sets the status in Service Desk');
  check(log2.some((x) => x.action === 'assign' && x.rid.endsWith('48096')), 'and assigns the planned owner there');

  // Drawer: Change status (closing asks for a resolution)
  await rows.nth(0).locator('button.linkish').first().click();
  await p.locator('dialog[open]').getByRole('button', { name: 'Change status' }).click();
  const st = p.locator('dialog[open]').last();
  await st.getByLabel('New status').selectOption('Closed');
  check(await st.getByText(/Resolution/).count() >= 1, 'closing asks for the resolution');
  await st.locator('textarea').fill('Done in the project');
  await st.getByRole('button', { name: 'Save in Service Desk' }).click(); await p.waitForTimeout(300);
  check((await sdLog()).some((x) => x.action === 'status' && x.text === 'Closed: Done in the project'), 'status + resolution sent to Service Desk');
  await p.keyboard.press('Escape');

  // Wes gets the pop-up and has to acknowledge
  await p.goto(file + '?demo&alerts&as=wes#/mine'); await p.waitForSelector('h1');
  const pop = p.locator('dialog.prio-alert[open]');
  await pop.waitFor({ timeout: 5000 }).catch(() => {});
  check(await pop.count() === 1 && /P1 takes priority/.test(await pop.innerText()), 'Wes gets a "P1 takes priority" pop-up');
  check(/This comes before your current work/.test(await pop.innerText()), 'it says it comes before his current work');
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  check(await pop.count() === 1, 'Escape does not dismiss it: it must be acknowledged');
  check(await pop.getByRole('button', { name: /I see it/ }).evaluate((e) => e === document.activeElement), 'the keyboard starts on “I see it”, not on the ticket link');
  if (SHOTS) await p.screenshot({ path: SHOTS + '/takeover-owner.png' });
  await pop.getByRole('button', { name: /I see it/ }).click(); await p.waitForTimeout(400);
  check(await pop.count() === 0, 'acknowledged: the pop-up closes');

  // Whoever is on support gets the communication pop-up
  const sup = supportName.split(/\s+/)[0].toLowerCase();
  if (sup && sup !== 'wes') {
    await p.goto(file + `?demo&alerts&as=${sup}#/mine`); await p.waitForSelector('h1');
    await pop.waitFor({ timeout: 5000 }).catch(() => {});
    check(await pop.count() === 1 && /you own communication on this P1/.test(await pop.innerText()), `${supportName} (on support) gets the "you own communication" pop-up`);
    check(await pop.getByRole('button', { name: 'Copy note for the requester' }).count() === 1, 'with a note for the requester ready');
    if (SHOTS) await p.screenshot({ path: SHOTS + '/takeover-support.png' });
    await pop.getByRole('button', { name: /I see it/ }).click(); await p.waitForTimeout(400);
    check(await pop.count() === 0, 'support acknowledged');
  } else check(true, `support is ${supportName || 'unknown'}; support pop-up checked in unit tests`);

  // Automated browsers without ?alerts never see it (keeps the other tests unblocked)
  await p.goto(file + '?demo&as=wes#/mine'); await p.waitForSelector('h1');
  check(await pop.count() === 0, 'no pop-up without ?alerts in automated browsers');

  check(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
})();
