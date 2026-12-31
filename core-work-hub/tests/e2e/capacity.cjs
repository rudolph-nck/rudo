// Browser test: Capacity (who has room, the planner) and Routine work (by week, make a ticket now and have it
// created in Service Desk, skip one with a reason, take turns).
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1400, height: 1000 } })).newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(file + '?demo&as=nick');
  await p.evaluate(() => { Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)); localStorage.setItem('cwh.demo.sdConnected', '1'); });
  await p.goto(file + '?demo&as=nick#/capacity'); await p.reload(); await p.waitForSelector('[data-testid="cap-plan"]');
  check(await p.locator('.cap-table tbody tr').count() >= 6, 'who has room: a row per person');
  check(await p.locator('.cap-table tbody td.lover').count() >= 1, 'over-booked people show in red');
  check(await p.locator('.cap-table .chip', { hasText: 'Support' }).count() >= 3, 'support weeks are marked');
  check(!(await p.locator('.cap-name input').isVisible()), '“Fit a project in” starts closed');
  await p.locator('[data-testid="cap-plan"] > summary').click();
  const answer = p.locator('.cap-answer');
  check(/Fits by the end of Sprint \d+/.test(await answer.innerText()), 'a medium project fits: ' + (await answer.innerText()).slice(0, 60));
  check(!/Nick/.test(await p.locator('.cap-take').innerText()), 'the planner leans on the team, not the manager, by default');
  await p.getByRole('button', { name: /Extra large/ }).click();
  await p.locator('.cap-plan select').nth(2).selectOption('0.5');
  const people = p.locator('.cap-people input');
  for (let i = 2; i < await people.count(); i++) await people.nth(i).uncheck();
  check(/Doesn’t fit|Fits by the end/.test(await answer.innerText()), 'bigger and fewer people: ' + (await answer.innerText()).slice(0, 70));
  await p.getByRole('button', { name: 'Show 12 sprints' }).click();
  check(await p.locator('.cap-table thead th').count() === 13, '12 sprints on request');

  // Routine work
  await p.evaluate(() => localStorage.setItem('cwh.demo.sdConnected', '1'));
  await p.goto(file + '?demo&as=nick#/routines'); await p.reload(); await p.waitForSelector('.rt-weeks');
  check((await p.locator('.rt-list li').count()) < 4, 'Coming up starts with the next 30 days only');
  await p.getByRole('button', { name: 'Show 4 months' }).click();
  await p.locator('[data-testid="manage-routines"] > summary').click();
  check(/2nd Tuesday of every month/.test(await p.locator('.routine-list').innerText()), 'Patch Tuesday repeats on the 2nd Tuesday');
  const patch = p.locator('.rt-list li', { hasText: 'Patch Tuesday' });
  const first = patch.first();
  const owner1 = await first.locator('.rt-owner').innerText();
  const owner2 = await patch.nth(1).locator('.rt-owner').innerText();
  check(owner1.split('\n')[0] !== owner2.split('\n')[0] && /taking turns/.test(owner1), `taking turns: ${owner1.split('\n')[0]} then ${owner2.split('\n')[0]}`);
  await first.getByRole('button', { name: /^Actions for/ }).click();
  await first.getByRole('menuitem', { name: 'Make ticket now' }).click();
  await p.waitForTimeout(1500);
  const log = await p.evaluate(() => window.__cwhDemoSd);
  check(log.some((x) => x.action === 'create' && /Patch Tuesday/.test(x.text)), 'routine marked for Service Desk: the ticket is created there too');
  check(/SD #\d+/.test(await p.locator('.rt-list li', { hasText: 'Patch Tuesday' }).first().innerText()), 'the routine shows the Service Desk ticket number');
  p.once('dialog', (d) => d.accept('Change freeze over the holidays'));
  await p.locator('.rt-list li', { hasText: 'Quarterly access review' }).first().getByRole('button', { name: /^Actions for/ }).click();
  await p.locator('.rt-list li', { hasText: 'Quarterly access review' }).first().getByRole('menuitem', { name: 'Skip this one' }).click();
  await p.waitForTimeout(400);
  check(/skipped: “Change freeze/.test(await p.locator('.rt-list li', { hasText: 'Quarterly access review' }).first().innerText()), 'skip one with a reason');
  await p.locator('.rt-list li', { hasText: 'Quarterly access review' }).first().getByRole('button', { name: 'Undo skip' }).click();
  await p.waitForTimeout(300);
  await p.locator('.rt-list li', { hasText: 'Quarterly access review' }).first().getByRole('button', { name: /^Actions for/ }).click();
  check(await p.locator('.rt-list li', { hasText: 'Quarterly access review' }).first().getByRole('menuitem', { name: 'Skip this one' }).count() === 1, 'undo the skip');
  await p.keyboard.press('Escape');
  // Make a new one that takes turns
  await p.getByRole('button', { name: /Add routine or expiry/ }).click();
  await p.getByLabel('What').fill('Backup restore test');
  await p.getByLabel('Who does it').selectOption('rotate');
  await p.getByLabel('Takes about (hours)').fill('3');
  await p.getByRole('button', { name: 'Save' }).click();
  check(await p.locator('.routine-form').count() === 1, 'take turns needs people picked');
  await p.locator('.rt-turns input').nth(0).check(); await p.locator('.rt-turns input').nth(1).check();
  await p.getByRole('button', { name: 'Save' }).click(); await p.waitForTimeout(300);
  check(/Backup restore test[\s\S]*takes turns/.test(await p.locator('.routine-list').innerText()), 'saved with its turn list');
  // Analysts see it but can't change it
  const w = await b.newPage(); await w.goto(file + '?demo&as=wes#/routines'); await w.waitForSelector('.rt-weeks');
  check(await w.locator('.rt-act .pg-menu-btn').count() === 0 && await w.locator('[data-testid="manage-routines"]').count() === 0 && await w.getByRole('button', { name: 'Edit' }).count() === 0, 'analysts can see routine work, not change it');
  check(errs.length === 0, 'no page errors ' + JSON.stringify(errs));
  await b.close();
})();
