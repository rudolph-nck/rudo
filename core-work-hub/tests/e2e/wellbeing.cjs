// Browser test: focus blocks, interruption tally, thank-yous, the watch list, decisions-only audit, Ctrl+K search,
// and the closing checklist.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const errs = [];
  const w = await ctx.newPage(); w.on('pageerror', (e) => errs.push(e.message));
  await w.goto(file + '?demo&as=wes');
  await w.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));
  await w.goto(file + '?demo&as=wes#/mine'); await w.reload(); await w.waitForSelector('.my-work');

  // Focus
  await w.getByRole('button', { name: 'Focus', exact: true }).click();
  await w.getByRole('menuitem', { name: '2 hours' }).click(); await w.waitForTimeout(300);
  check(/Focus until/.test(await w.locator('.focus-on').innerText()), 'Wes starts a 2-hour focus block');
  const n = await ctx.newPage(); n.on('pageerror', (e) => errs.push(e.message));
  await n.goto(file + '?demo&as=nick#/team'); await n.waitForSelector('#give-h');
  check((await n.locator('.focus-chip').count()) >= 1, 'Nick sees Wes is heads-down on the Team page');

  // Interruptions
  for (const k of ['Teams ping', 'Teams ping', 'Walk-up']) await w.getByRole('button', { name: `Log a ${k}` }).click();
  await w.waitForTimeout(300);
  check(/3 today/.test(await w.locator('#it-h').locator('..').innerText()), 'the interruption tally counts clicks');

  // Thanks
  await w.goto(file + '?demo&as=wes#/team'); await w.waitForSelector('#kd-h');
  await w.getByRole('button', { name: 'Say thanks' }).click();
  await w.locator('dialog[open] select').selectOption('cathy');
  await w.locator('dialog[open]').getByPlaceholder(/covering my P1/).fill('Covered my P1 on Tuesday');
  await w.getByRole('button', { name: 'Send thanks' }).click(); await w.waitForTimeout(300);
  check(/Wes thanked Cathy/.test((await w.locator('.kudos-list').innerText()).replace(/\s+/g, ' ')), 'Wes thanks Cathy and it shows for the team');
  check((await w.locator('#wl-h').count()) === 0, 'the watch list is not shown to analysts');

  // Watch list (manager) and decisions-only audit
  await n.reload(); await n.waitForSelector('#wl-h');
  check(/Only you see this/.test(await n.locator('#wl-h').locator('..').innerText()), 'Nick has a private watch list');
  await n.goto(file + '?demo&as=nick#/audit'); await n.waitForSelector('table');
  const all = await n.locator('section.panel table tbody tr').count();
  await n.getByLabel('Decisions only').check(); await n.waitForTimeout(200);
  const dec = await n.locator('section.panel table tbody tr').count();
  check(dec < all, `Audit log can show decisions only (${all} → ${dec} rows)`);

  // Ctrl+K
  await n.goto(file + '?demo&as=nick#/board'); await n.waitForSelector('.card');
  await n.keyboard.press('Control+k');
  await n.waitForSelector('.palette');
  await n.waitForFunction(() => !!document.activeElement?.closest('.palette'));
  await n.keyboard.type('rotation');
  await n.keyboard.press('Enter'); await n.waitForTimeout(300);
  check(/#\/rotation$/.test(n.url()), 'Ctrl+K jumps to a page by name');
  await n.locator('button[aria-label="Search (Ctrl+K)"]').click();
  await n.waitForFunction(() => !!document.activeElement?.closest('.palette'));
  await n.keyboard.type('48149');
  await n.waitForFunction(() => /48149/.test(document.querySelector('.palette-list')?.textContent ?? ''), null, { timeout: 3000 }).catch(() => {});
  check((await n.locator('.palette-list li').first().innerText()).includes('48149') || /Mailbox/.test(await n.locator('.palette-list').innerText()), 'and finds a ticket by its number');
  await n.keyboard.press('Enter');
  await n.waitForSelector('dialog[open]');
  check(await n.locator('dialog[open]').count() === 1, 'opening it shows the ticket');
  await n.keyboard.press('Escape');

  // Closing checklist on a hub item
  await n.evaluate(() => localStorage.setItem('cwh.doneOpen', '1')); // Done is tucked away until opened
  await n.goto(file + '?demo&as=nick#/board'); await n.reload(); await n.waitForSelector('.card');
  const hubCard = n.locator('article.card').filter({ hasText: 'Clean up stale MFA methods' }).first();
  await hubCard.getByRole('button', { name: /Actions for/ }).click();
  await n.getByRole('menuitem', { name: 'Done' }).click();
  await n.waitForSelector('dialog[open]');
  check(/Before you close it/.test(await n.locator('dialog[open]').innerText()), 'closing hub work asks: requester told? documentation?');
  await n.locator('dialog[open]').getByRole('radio', { name: 'Still to do' }).click();
  await n.getByRole('button', { name: 'Mark done' }).click(); await n.waitForTimeout(400);
  check((await n.locator('.cell[aria-label^="Done"] article.card', { hasText: 'Clean up stale MFA methods' }).count()) === 1, 'it moves to Done');
  // Nobody is waiting to hear about work with no requester: it closes without the questions.
  const noReq = n.locator('article.card').filter({ hasText: 'Create Lending SharePoint site' }).first();
  await noReq.getByRole('button', { name: /Actions for/ }).click();
  await n.getByRole('menuitem', { name: 'Done' }).click(); await n.waitForTimeout(400);
  check((await n.locator('dialog[open]').count()) === 0 && (await n.locator('.cell[aria-label^="Done"] article.card', { hasText: 'Create Lending SharePoint site' }).count()) === 1, 'work with no requester closes without the checklist');
  await n.goto(file + '?demo&as=nick#/mine'); await n.waitForSelector('.td-card');
  check((await n.locator('.td-text', { hasText: 'Document: Clean up stale MFA methods' }).count()) === 1, '“Still to do” documentation goes on the to-do list');

  console.log('errors', errs);
  if (errs.length) process.exitCode = 1;
  await b.close();
})();
