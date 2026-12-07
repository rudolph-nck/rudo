// Browser test: personal to-dos and scratch notes on My work; a manager giving someone a to-do; privacy.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1100 } });
  const errs = [];
  const w = await ctx.newPage(); w.on('pageerror', (e) => errs.push(e.message));
  await w.goto(file + '?demo&as=wes');
  await w.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.demo.')).forEach((k) => localStorage.removeItem(k)));
  await w.goto(file + '?demo&as=wes#/mine'); await w.reload(); await w.waitForSelector('.td-card');

  // Wes's own list
  await w.getByLabel('New to-do').fill('Call Jack Henry about the cert');
  await w.getByRole('button', { name: 'Add', exact: true }).click();
  await w.getByLabel('New to-do').fill('Tidy the OpCon runbook');
  await w.getByLabel('New to-do').press('Enter');
  await w.waitForTimeout(300);
  const list = w.locator('section[aria-labelledby="td-h"] .td-list').first();
  check((await list.locator('.td-row').count()) === 2, 'Wes adds two to-dos (button and Enter)');
  await w.getByRole('checkbox', { name: 'Done: Tidy the OpCon runbook' }).click();
  await w.waitForTimeout(300);
  check((await list.locator('.td-row').count()) === 1 && /Done \(1\)/.test(await w.locator('.td-done summary').innerText()), 'ticking one off moves it to Done');
  await w.locator('.td-text', { hasText: 'Call Jack Henry' }).click();
  await w.locator('.td-edit input').first().fill('Call Jack Henry about the TLS cert');
  await w.locator('.td-edit').getByRole('button', { name: 'Save' }).click();
  await w.waitForTimeout(300);
  check(await w.locator('.td-text', { hasText: 'TLS cert' }).count() === 1, 'clicking a to-do edits it');

  // Scratch notes
  await w.getByRole('textbox', { name: 'Scratch notes' }).fill('Vendor line: 555-0100');
  await w.getByRole('textbox', { name: 'Scratch notes' }).blur();
  await w.waitForTimeout(500);
  await w.reload(); await w.waitForSelector('.td-card');
  check((await w.getByRole('textbox', { name: 'Scratch notes' }).inputValue()) === 'Vendor line: 555-0100' && (await w.locator('.td-text', { hasText: 'TLS cert' }).count()) === 1, 'notes and to-dos are still there after a reload');

  // Nick gives Wes a to-do from the Team page
  const n = await ctx.newPage(); n.on('pageerror', (e) => errs.push(e.message));
  await n.goto(file + '?demo&as=nick#/team'); await n.waitForSelector('#give-h');
  await n.locator('.give-form select').selectOption('wes');
  await n.locator('.give-form').getByPlaceholder('e.g. Renew the Experian certificate').fill('Renew the Experian certificate');
  await n.locator('.give-form').getByRole('button', { name: 'Add to-do' }).click();
  await n.waitForTimeout(300);
  check(/Renew the Experian certificate/.test(await n.locator('section[aria-labelledby="give-h"] table').innerText()), 'Nick gives Wes a to-do and sees it in his list');
  check(!/Call Jack Henry|OpCon runbook/.test(await n.locator('section[aria-labelledby="give-h"]').innerText()), 'Nick does not see Wes’s own to-dos');

  await w.reload(); await w.waitForSelector('.td-card');
  const given = w.locator('.td-row', { hasText: 'Renew the Experian certificate' });
  check((await given.count()) === 1 && /From Nick/.test(await given.innerText()), 'it shows on Wes’s list, marked From Nick');
  check((await given.locator('.td-del').count()) === 0 && (await given.locator('button.td-text').count()) === 0, 'Wes can’t edit or remove a to-do Nick gave him');
  await w.getByRole('checkbox', { name: 'Done: Renew the Experian certificate' }).click();
  await w.waitForTimeout(300);
  await n.reload(); await n.waitForSelector('#give-h');
  await n.getByRole('button', { name: 'Show done' }).click();
  check(/Done/.test(await n.locator('tr', { hasText: 'Renew the Experian certificate' }).innerText()), 'Nick sees when Wes ticks it off');

  // Privacy: View as Wes, and the audit log
  await n.locator('.profile-wrap .me-btn').click();
  await n.getByRole('menuitem', { name: /View as/ }).click();
  await n.getByRole('menuitemradio', { name: /Wes/ }).click();
  await n.waitForSelector('.preview-bar'); await n.waitForSelector('.td-card');
  const rail = await n.locator('.mw-rail').innerText();
  check(!/Call Jack Henry|555-0100/.test(rail) && /private/.test(rail), 'View as Wes hides his own to-dos and notes');
  check((await n.locator('.td-done summary').count()) === 1 && (await n.locator('.td-card').count()) === 1, 'it shows only what a manager gave him (and no notes pad)');
  await n.getByRole('button', { name: 'Exit preview' }).click();
  await n.goto(file + '?demo&as=nick#/audit'); await n.waitForSelector('table');
  const audit = await n.locator('main').innerText();
  check(!/Call Jack Henry|OpCon runbook|555-0100/.test(audit), 'personal to-dos and notes never show in the audit log');
  check(/gave Wes a to-do: “Renew the Experian certificate”/.test(audit), 'a to-do Nick gave is logged');

  console.log('errors', errs);
  if (errs.length) process.exitCode = 1;
  await b.close();
})();
