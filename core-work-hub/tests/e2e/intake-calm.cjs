// Browser test: Intake on a small laptop screen (1366x640). The page opens at the top, a ticket arrives with a
// suggested grade and owner and can be sent as it is, the whole grade card fits, and one button grades everything.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1366, height: 640 } });
  const errs = [];
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message));
  const reset = async (view) => {
    await p.goto(file + '?demo&as=nick');
    await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));
    await p.goto(file + '?demo&as=nick#/' + view); await p.reload(); await p.waitForTimeout(800);
  };
  const box = async (l) => l.evaluate((e) => { const r = e.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, w: r.width, h: r.height }; });
  const pageScroll = () => p.evaluate(() => document.querySelector('.main').scrollTop + window.scrollY);

  await reset('triage');
  const sel = p.locator('.q-item.sel');
  const send = sel.getByRole('button', { name: /Send to To Do/ });
  check((await pageScroll()) === 0 && (await box(p.locator('h1'))).top > 0, 'Intake opens at the top: the title is in view');
  check((await box(send)).bottom <= 640 && (await box(sel)).bottom <= 640, 'the whole grade card, Send included, fits a 640px-high screen');
  check(await send.isEnabled() && /#\d+ in /.test(await send.innerText()), 'a ticket arrives with a suggested grade, ready to send');
  check((await sel.getByRole('radiogroup', { name: 'Impact, 1 to 5' }).locator('[aria-checked="true"]').count()) === 1 && /Suggested/.test(await sel.innerText()), 'the suggestion is filled in and marked Suggested');
  check((await p.getByText('Pick a value. Hover a number').count()) === 0, 'no helper lines under the scales');
  // Reply and Close sit behind the More menu.
  check(!(await sel.getByRole('button', { name: 'Reply to requester' }).isVisible()), 'Reply and Close are tucked away');
  await sel.locator('.q-more > summary').click();
  check(await sel.getByRole('button', { name: 'Reply to requester' }).isVisible() && await sel.getByRole('button', { name: /^Close/ }).isVisible(), 'the More menu has Reply and Close');
  await sel.locator('.q-more > summary').click();

  // J moves down without scrolling the page; the card still fits.
  const n0 = await p.locator('.q-item').count();
  const first = await sel.locator('.q-btn').innerText();
  await p.locator('h1').click();
  await p.keyboard.press('j'); await p.waitForTimeout(500);
  check((await sel.locator('.q-btn').innerText()) !== first && (await pageScroll()) === 0, 'J selects the next ticket and the page stays put');
  check((await box(sel)).top >= 0 && (await box(sel.getByRole('button', { name: /Send to To Do/ }))).bottom <= 640, 'the newly selected card is fully in view');
  // Enter sends it as suggested.
  await p.keyboard.press('Enter'); await p.waitForTimeout(500);
  check((await p.locator('.q-item').count()) === n0 - 1 && /Sent to .* To Do/.test(await p.locator('.toast').last().innerText()), 'Enter sends the ticket with its suggested grade');

  // Grade all: asks first, names the count, then grades and assigns everything waiting.
  const btn = p.getByTestId('grade-all');
  const left = Number((await btn.innerText()).replace(/\D/g, ''));
  let asked = '';
  p.once('dialog', (d) => { asked = d.message(); void d.dismiss(); });
  await btn.click(); await p.waitForTimeout(300);
  check(asked.includes(`all ${left} waiting tickets`) && (await p.locator('.q-item').count()) === n0 - 1, `Grade all asks first and names the count (${left}); saying no changes nothing`);
  p.once('dialog', (d) => void d.accept());
  await btn.click(); await p.waitForTimeout(900);
  check((await p.locator('.q-item').count()) === n0 - 1 - left, 'Grade all clears everything that was waiting');
  check((await p.locator('.toast').allInnerTexts()).some((t) => new RegExp(`Graded ${left} tickets into To Do`).test(t)), 'and says how many were graded');
  await p.goto(file + '?demo&as=nick#/assign'); await p.waitForSelector('h1');
  check((await p.locator('.assign-table tbody tr', { hasText: 'not graded yet' }).count()) === 0, 'they were given their suggested owners too: none are left on Assign as not graded');

  // Grade in bulk: an owner is suggested on every row, the tick boxes are easy to hit, the filter bar is one row.
  await reset('bulkgrade');
  await p.waitForSelector('.bulk-table');
  const owners = await p.locator('.bulk-table tbody tr td:last-child select').evaluateAll((s) => s.map((x) => x.value));
  check(owners.length > 3 && owners.every(Boolean), `every row has an owner filled in (${owners.length})`);
  const cb = p.locator('.bulk-table tbody tr').first().getByRole('checkbox');
  const cbBox = await box(cb);
  check(cbBox.w >= 18 && cbBox.h >= 18, 'tick boxes are 18px');
  const cell = await p.locator('.bulk-table tbody tr').first().locator('td.bulk-inc').boundingBox();
  await p.mouse.click(cell.x + 3, cell.y + cell.height - 4); // far corner of the first cell, not the box itself
  check(!(await cb.isChecked()), 'clicking anywhere in the first cell unticks the row');
  check((await box(p.locator('.bulk-bar'))).h <= 64, 'the filter bar is one row');
  await p.locator('.bulk-table tbody tr').first().locator('td:last-child select').selectOption('');
  check((await p.locator('.bulk-table tbody tr').first().locator('td:last-child select').inputValue()) === '', 'an owner can be cleared on a row');

  // Assign: short rows, and the numbers add up.
  await reset('assign');
  const rowH = await p.locator('.assign-table tbody tr').evaluateAll((r) => Math.max(...r.map((x) => x.getBoundingClientRect().height)));
  check(rowH <= 72, `Assign rows are short (${Math.round(rowH)}px)`);
  const total = Number((await p.getByRole('button', { name: /Assign all \d+ as shown/ }).innerText()).replace(/\D/g, ''));
  check((await p.locator('section[aria-label="Summary"]').innerText()).includes(`${total} to assign`), 'the summary and the Assign all button show the same number');

  console.log('errors', errs);
  if (errs.length) process.exitCode = 1;
  await b.close();
})();
