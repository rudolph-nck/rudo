// Browser test: interruption remarks + the team Interruptions page, the Off-path tabs (No system, Stay within 10%),
// platform owners on Assign, and stepping away (the dispatcher's backup covers).
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
const SHOTS = process.env.SHOTS;
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const errs = [];
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message));

  // Interruption remark
  await p.goto(file + '?demo&as=wes#/mine'); await p.waitForSelector('h1');
  await p.getByRole('button', { name: 'Log a Walk-up' }).click();
  const form = p.locator('.it-remark');
  check(await form.isVisible(), 'after a click, the card asks who it was (optional)');
  await form.locator('select[aria-label="Who"]').selectOption('nick');
  await form.getByLabel('Note').fill('printer question');
  await form.getByRole('button', { name: 'Save' }).click();
  await p.waitForTimeout(200);
  check(/Nick/.test(await p.locator('.it-recent').innerText()) && /printer question/.test(await p.locator('.it-recent').innerText()), 'the remark shows under the card');
  await p.getByRole('button', { name: 'Log a Teams ping' }).click();
  await p.locator('.it-remark input[aria-label="Department or who"]').fill('Lending');
  await p.locator('.it-remark').getByRole('button', { name: 'Save' }).click();
  await p.waitForTimeout(200);
  check(/Lending/.test(await p.locator('.it-recent').innerText()), 'a department can be typed instead');
  await p.getByRole('button', { name: 'Log a Email' }).click();
  await p.locator('.it-remark').getByRole('button', { name: 'Skip' }).click();
  check(await p.locator('.it-remark').count() === 0, 'Skip keeps it one click');

  // Stepping away
  await p.getByRole('button', { name: 'Step away' }).click();
  await p.getByRole('menuitem', { name: 'Lunch · 30 min' }).click();
  check(await p.getByRole('button', { name: /At lunch until .* I’m back/ }).count() === 1, 'Step away → lunch shows “At lunch until … · I’m back”');
  await p.getByRole('button', { name: /I’m back/ }).click();
  check(await p.getByRole('button', { name: 'Step away' }).count() === 1, 'I’m back ends it');

  // Manager: Interruptions page (same demo session)
  await p.evaluate(() => { location.hash = '#/interrupts'; });
  await p.goto(file + '?demo&as=nick#/interrupts');
  await p.waitForSelector('[data-testid="interruptions"]').catch(() => {});
  const ip = p.locator('[data-testid="interruptions"]');
  check(await ip.count() === 1, 'managers have an Interruptions page');
  const itext = await ip.innerText().catch(() => '');
  check(/By person/.test(itext) && /Who interrupts/.test(itext) && /Each week/.test(itext) && /Time of day/.test(itext), 'it shows by person, who interrupts, each week and time of day');
  check(await ip.locator('.viz-card svg').count() >= 3, 'charts render');
  if (SHOTS) await p.screenshot({ path: SHOTS + '/interruptions.png', fullPage: true });

  const p2 = await ctx.newPage(); p2.on('pageerror', (e) => errs.push(e.message));
  await p2.goto(file + '?demo&as=wes#/interrupts'); await p2.waitForSelector('h1');
  check(await p2.locator('[data-testid="interruptions"]').count() === 0, 'analysts don’t get the team Interruptions page');
  await p2.close();

  // Off-path tabs
  await p.goto(file + '?demo&as=nick#/offpath'); await p.waitForSelector('.op-tabs');
  check(await p.getByRole('tab', { name: /No system/ }).count() === 1 && await p.getByRole('tab', { name: /Stay within 10%/ }).count() === 1, 'Off-path has No system and Stay within 10% tabs');
  await p.getByRole('tab', { name: /No system/ }).click();
  await p.waitForSelector('[data-testid="nosystem"]');
  const ns = await p.locator('[data-testid="nosystem"]').innerText();
  check(/By Service Desk category/.test(ns), 'No system groups tickets by Service Desk category');
  const setBtn = p.locator('[data-testid="nosystem"] .tk-table button', { hasText: /^Set$/ });
  if (await setBtn.count()) {
    const row = p.locator('[data-testid="nosystem"] .tk-table tbody tr').first();
    const sel = row.locator('select');
    const v = await sel.locator('option').nth(1).getAttribute('value');
    await sel.selectOption(v);
    const before = await p.locator('[data-testid="nosystem"] .tk-table tbody tr').count();
    await row.getByRole('button', { name: 'Set' }).click();
    await p.waitForTimeout(300);
    const after = await p.locator('[data-testid="nosystem"] .tk-table tbody tr').count();
    check(after === before - 1, 'setting a system takes the ticket off the No system list');
  } else check(true, '(no unmapped tickets in the demo)');
  if (SHOTS) await p.screenshot({ path: SHOTS + '/nosystem.png', fullPage: true });

  await p.getByRole('tab', { name: /Stay within/ }).click();
  await p.waitForSelector('[data-testid="ontarget"]');
  const ot = await p.locator('[data-testid="ontarget"]').innerText();
  check(/Team off-path now/.test(ot) && /After these moves/.test(ot) && /By person/.test(ot), 'Stay within 10% shows the team now, after the moves, and per person');
  await p.evaluate(() => localStorage.setItem('cwh.demo.sdConnected', '1'));
  await p.reload(); await p.waitForSelector('[data-testid="ontarget"]');
  const moveBtn = p.locator('[data-testid="ontarget"] .tk-table button', { hasText: /^Move$/ });
  check(await moveBtn.count() > 0, 'the demo has a ticket to move (Wes on Backup & DR)');
  if (await moveBtn.count()) {
    const row = p.locator('[data-testid="ontarget"] .tk-table tbody tr').first();
    const title = (await row.locator('.tk-title').innerText()).trim();
    const toName = (await row.locator('select option:checked').innerText()).replace(' (recommended)', '').trim();
    await row.getByRole('button', { name: 'Move' }).click();
    await p.waitForTimeout(400);
    const log = await p.evaluate(() => window.__cwhDemoSd || []);
    check(log.some((x) => x.action === 'assign'), 'Move reassigns in Service Desk');
    const left = await p.locator('[data-testid="ontarget"] .tk-table .tk-title', { hasText: title }).count();
    check(left === 0, 'the moved ticket leaves the plan (it is back on its platform owner)');
    await p.goto(file + `?demo&as=${toName.toLowerCase()}#/mine`); await p.waitForSelector('h1');
    await p.getByRole('button', { name: /Everything else you own/ }).click(); 
    const open = p.getByRole('button', { name: title, exact: true }).first();
    check(await open.count() === 1, `the moved ticket is on ${toName}'s My work`);
    if (await open.count()) {
      await open.click(); await p.waitForTimeout(300);
      const own = await p.locator('.own-head').first().innerText();
      check(/You own this/.test(own), `${toName} owns the card now (${own.split('\n')[0]})`);
      check(/next sync confirms it/.test(await p.locator('body').innerText()), 'the card says the next sync confirms the move');
    }
    await p.goto(file + '?demo&as=nick#/offpath'); await p.waitForSelector('h1');
    await p.getByRole('tab', { name: /Stay within/ }).click();
    await p.waitForSelector('[data-testid="ontarget"]');
  } else check(true, '(nobody over tolerance in the demo)');
  await p.locator('#tol').fill('15');
  await p.locator('[data-testid="ontarget"]').getByRole('button', { name: 'Save' }).click();
  await p.waitForTimeout(200);
  check(/Stay within 15%/.test(await p.locator('[data-testid="ontarget"] h1').innerText()), 'the manager can change the tolerance');
  if (SHOTS) await p.screenshot({ path: SHOTS + '/ontarget.png', fullPage: true });

  // Assign shows platform owners
  await p.goto(file + '?demo&as=nick#/assign'); await p.waitForSelector('h1');
  const plat = await p.locator('.assign-plat').count();
  const rows = await p.locator('.assign-table tbody tr').count();
  check(!rows || plat >= rows, 'every Assign row says which platform it is and who is listed for it');
  if (SHOTS) await p.screenshot({ path: SHOTS + '/assign.png', fullPage: true });

  await p.setViewportSize({ width: 390, height: 900 });
  await p.goto(file + '?demo&as=nick#/offpath'); await p.waitForSelector('.op-tabs');
  check(!(await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1)), 'no sideways scroll on a phone');
  check(errs.length === 0, 'no page errors ' + JSON.stringify(errs));
  await b.close();
})();
