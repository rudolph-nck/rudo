// Browser test: celebrations. Logging the last update owed today -> "All caught up" with confetti;
// finishing work -> "Done!" pop; nothing fires on page load; "Off" turns it off.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const errs = [];
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(file + '?demo&as=cathy');
  await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));
  await p.goto(file + '?demo&as=cathy#/mine'); await p.reload(); await p.waitForSelector('.upd-ring');
  check(/0 of 1/.test(await p.locator('.upd-ring').innerText()), 'My work shows "0 of 1 requester updates today"');
  await p.waitForTimeout(600);
  check((await p.locator('.cele').count()) === 0, 'nothing celebrates on page load');
  await p.locator('.my-work').getByRole('button', { name: /^Log update/ }).first().click();
  await p.getByRole('button', { name: /Updated them another way|I updated the requester|Already told them/ }).click();
  await p.waitForSelector('.cele-big', { timeout: 3000 }).catch(() => {});
  check(/All caught up on updates/.test(await p.locator('.cele').innerText().catch(() => '')), 'logging the last update owed today: "All caught up on updates!"');
  check((await p.locator('.cele-confetti').count()) === 1, 'with confetti');
  if (process.env.SHOT_DIR) { await p.waitForTimeout(450); await p.screenshot({ path: process.env.SHOT_DIR + '/celebrate-big.png' }); }
  check(/All caught up/.test(await p.locator('.upd-ring').innerText()), 'the ring now says All caught up');
  await p.locator('.cele').click();
  check((await p.locator('.cele').count()) === 0, 'click dismisses it');

  // Finish something: a smaller "Done!" pop.
  await p.getByRole('button', { name: /Everything else you own/ }).click(); 
  const t = p.locator('section[aria-labelledby="mw-all-h"] .mw-title').first();
  await t.click(); await p.waitForSelector('dialog[open]');
  // From Doing the footer's "Mark done" is the way; elsewhere "Move to…" has it.
  const markDone = p.locator('dialog[open]').getByRole('button', { name: 'Mark done' });
  if (await markDone.count()) await markDone.first().click(); else await p.locator('dialog[open]').getByLabel('Move to').selectOption('Done');
  const confirm = p.locator('dialog[open]').last().getByRole('button', { name: /^(Move to Done|Done|Close it|Mark done|Confirm)/ });
  if (await confirm.count()) await confirm.first().click().catch(() => {});
  await p.waitForSelector('.cele', { timeout: 3000 }).catch(() => {});
  const txt = await p.locator('.cele').innerText().catch(() => '');
  check(/Done!|plate is clear|Nothing needs your focus/.test(txt), 'finishing work pops a celebration (' + txt.replace(/\s+/g, ' ').slice(0, 60) + ')');
  if (process.env.SHOT_DIR) await p.screenshot({ path: process.env.SHOT_DIR + '/celebrate-done.png' });
  await p.keyboard.press('Escape'); await p.waitForTimeout(300);
  check(!/Something went wrong/.test(await p.locator('body').innerText()) && (await p.locator('.mw-tiles').count()) === 1, 'My work still works after finishing something this week (regression)');

  // Off means off.
  await p.evaluate(() => localStorage.setItem('cwh.celebrate.trey', 'off'));
  await p.goto(file + '?demo&as=trey#/mine'); await p.waitForSelector('.mw-row');
  await p.locator('.my-work').getByRole('button', { name: /^Log update/ }).first().click();
  await p.getByRole('button', { name: /Updated them another way|I updated the requester|Already told them/ }).click(); await p.waitForTimeout(800);
  check((await p.locator('.cele').count()) === 0, 'with Celebrations off, nothing pops');
  check(/1 of|3 of|2 of|of \d/.test(await p.locator('.upd-ring').innerText()), 'the ring still counts');

  // Reduced motion: message, no confetti.
  const r = await b.newContext({ viewport: { width: 1200, height: 900 }, reducedMotion: 'reduce' });
  const q = await r.newPage(); q.on('pageerror', (e) => errs.push(e.message));
  await q.goto(file + '?demo&as=noelle#/mine'); await q.waitForSelector('.mw-row');
  await q.locator('.my-work').getByRole('button', { name: /^Log update/ }).first().click();
  await q.getByRole('button', { name: /Updated them another way|I updated the requester|Already told them/ }).click();
  await q.waitForSelector('.cele', { timeout: 3000 }).catch(() => {});
  check((await q.locator('.cele').count()) === 1 && (await q.locator('.cele-confetti').count()) === 0, 'reduce motion: the message shows, no confetti');
  check(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
})();
