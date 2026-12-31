// Browser test: ticket review. Nick goes through Cathy's tickets before she's out: one to close (left for her),
// one reassigned now. Cathy sees the close on her My work and closes it in Service Desk; Wes gets the hand-off note.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1400, height: 1000 } });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write']);
  const errs = [];
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(file + '?demo&as=nick#/overview');
  await p.evaluate(() => { Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)); });
  await p.reload(); await p.waitForSelector('h1');
  await p.evaluate(() => localStorage.setItem('cwh.demo.sdConnected', '1'));

  // Recommendations skip Cathy: she's out from tomorrow.
  await p.goto(file + '?demo&as=nick#/review'); await p.waitForSelector('[data-testid="review"]');
  check(await p.locator('header, nav, .topbar').getByText('Ticket review', { exact: true }).count() > 0, 'managers have a Ticket review tab under Team');
  await p.getByLabel('Whose tickets').selectOption('cathy');
  await p.waitForSelector('.review-item');
  const bar = await p.locator('.review-bar').innerText();
  check(/Out .* – /.test(bar), `it shows when she is out (${bar.match(/Out [^\n]*/)?.[0]})`);
  const items = p.locator('.review-item');
  const n = await items.count();
  check(n >= 2, `all of Cathy's open tickets are listed (${n})`);

  // 1: close, left for Cathy
  const first = items.nth(0);
  const firstTitle = (await first.locator('.tk-title').innerText()).trim();
  check((await first.getByLabel(/^Decision for /).inputValue()) === 'keep' && (await first.getByRole('button').count()) === 1, 'each ticket starts on "Keep working it" with one compact choice (no row of buttons)');
  await p.getByRole('button', { name: 'Done, rest unchanged' }).scrollIntoViewIfNeeded();
  await first.getByLabel(/^Decision for /).selectOption('close');
  await p.getByRole('button', { name: 'Done, rest unchanged' }).click(); await p.waitForTimeout(200);
  check(/#\/review\/cathy$/.test(p.url()) && /isn’t saved yet/.test(await p.locator('.toast').last().innerText()), '"Done" will not drop a choice that is not saved yet');
  await first.getByRole('textbox').fill('Requester confirmed. Close with the usual resolution.');
  await first.getByRole('button', { name: /Leave it for Cathy to close/ }).click();
  await p.waitForTimeout(300);
  check(/Close it/.test(await first.locator('.review-decision').innerText()), 'the close decision is saved on the row');

  // 2: reassign now (recommended person is not Cathy)
  const second = items.nth(1);
  const secondTitle = (await second.locator('.tk-title').innerText()).trim();
  await second.getByLabel(/^Decision for /).selectOption('reassign');
  const sel = second.getByLabel(/^Reassign .* to$/);
  const recLabel = await sel.locator('option:checked').innerText();
  check(/recommended/.test(recLabel) && !/Cathy/.test(recLabel), `a recommended owner is picked (${recLabel})`);
  const toName = recLabel.replace(/ \(recommended\).*/, '').trim();
  await second.getByRole('textbox').fill('Site is half built; finish the groups.');
  await second.getByRole('button', { name: /Reassign to .* now/ }).click();
  await p.waitForTimeout(400);
  check(/Reassigned to/.test(await p.locator('.review-item.moved').first().innerText()), 'the reassigned ticket shows as moved');
  check(/1 open|[0-9]+ open/.test(await p.locator('.review-bar').innerText()), 'counts update');
  await p.getByRole('button', { name: 'Copy summary' }).click();
  await p.waitForTimeout(200);
  const clip = await p.evaluate(() => navigator.clipboard.readText()).catch(() => '');
  check(clip.includes('Ticket review with Cathy') && clip.includes(firstTitle) && clip.includes('Close it'), 'Copy summary lists each decision');

  const audited = async () => { await p.goto(file + '?demo&as=nick#/audit'); await p.waitForSelector('table'); const n = await p.locator('section.panel table tbody tr').count(); await p.goto(file + '?demo&as=nick#/review/cathy'); await p.waitForSelector('.review-item'); return n; };
  const evBefore = await audited();
  await p.getByRole('button', { name: 'Done, rest unchanged' }).click(); await p.waitForTimeout(300);
  check(/#\/review$/.test(p.url()), '"Done, rest unchanged" ends the review');
  check((await audited()) === evBefore, 'and records nothing for the tickets left alone');

  // Cathy's My work
  const c = await ctx.newPage(); c.on('pageerror', (e) => errs.push(e.message));
  await c.goto(file + '?demo&as=cathy#/mine'); await c.waitForSelector('h1');
  const mine = c.locator('[data-testid="my-directives"]');
  check(await mine.count() === 1 && /From your ticket review with Nick/.test(await mine.innerText()), 'Cathy sees "From your ticket review with Nick" on My work');
  check(/Ready to close · 1/.test(await mine.innerText()) && (await mine.innerText()).includes(firstTitle) && /Requester confirmed/.test(await mine.innerText()), 'it lists the ticket to close with Nick\'s note');
  check(!(await mine.innerText()).includes(secondTitle), 'the reassigned ticket is not on her list');
  await mine.getByRole('button', { name: 'Close it' }).click();
  const dlg = c.locator('dialog[open]');
  await dlg.getByRole('button', { name: 'Save in Service Desk' }).click();
  await c.waitForTimeout(400);
  const log = await c.evaluate(() => window.__cwhDemoSd.slice());
  check(log.some((x) => x.action === 'status' && /^Closed/.test(x.text || x.status || '')), 'Close it closes the ticket in Service Desk');
  check(await c.locator('[data-testid="my-directives"]').count() === 0, 'and it comes off her list');

  // The new owner gets the hand-off note
  const w = await ctx.newPage(); w.on('pageerror', (e) => errs.push(e.message));
  await w.goto(file + `?demo&as=${toName.toLowerCase()}#/mine`); await w.waitForSelector('h1');
  const theirs = w.locator('[data-testid="my-directives"]');
  check(await theirs.count() === 1 && /Handed to you from Cathy/.test(await theirs.innerText()) && /half built/.test(await theirs.innerText()), `${toName} sees the hand-off note from the review`);
  await theirs.getByRole('button', { name: 'Got it' }).click(); await w.waitForTimeout(300);
  check(await w.locator('[data-testid="my-directives"]').count() === 0, 'Got it clears it');

  // Analysts don't get the review page
  const a = await ctx.newPage();
  await a.goto(file + '?demo&as=wes#/review/cathy'); await a.waitForTimeout(600);
  check(await a.locator('[data-testid="review"]').count() === 0, 'analysts can\'t open Ticket review');

  check(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
})();
