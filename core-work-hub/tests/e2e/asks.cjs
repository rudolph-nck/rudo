// Browser test: Wes asks Cathy for a second look and @mentions her; it lands on her My work; she answers.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
// Sections of the ticket drawer are folded by default: open one before looking inside it.
const fold = async (pg, id) => { await pg.waitForSelector(`dialog[open] details[data-fold="${id}"]`, { state: 'attached' }); const s = pg.locator(`dialog[open] details[data-fold="${id}"]:not([open]) > summary`); if (await s.count()) await s.first().click(); };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1100 } });
  const errs = [];
  const w = await ctx.newPage(); w.on('pageerror', (e) => errs.push(e.message));
  await w.goto(file + '?demo&as=wes');
  await w.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));
  await w.goto(file + '?demo&as=wes#/mine'); await w.reload(); await w.waitForSelector('.mw-asks');
  check(/Cathy/.test(await w.locator('.mw-asks').innerText()), 'Wes sees Cathy asking him for help (demo)');
  // Open one of Wes's own tickets and ask Cathy.
  await w.getByRole('button', { name: /Everything else you own/ }).click(); 
  const title = (await w.locator('section[aria-labelledby="mw-all-h"] .mw-title').first().innerText()).trim();
  await w.locator('section[aria-labelledby="mw-all-h"] .mw-title').first().click();
  await fold(w, 'help');
  await w.waitForSelector('dialog[open] .ask-section');
  await w.getByRole('button', { name: 'Ask a teammate' }).click();
  await w.getByRole('radio', { name: 'Second look' }).click();
  await w.getByLabel('Who to ask').selectOption('cathy');
  await w.locator('.ask-form textarea').fill('Can you check my fix before I close it?');
  await w.getByRole('button', { name: /^Ask Cathy/ }).click();
  await w.waitForTimeout(300);
  check(/asked Cathy for a second look/.test(await w.locator('dialog[open] .ask-section').innerText()), 'the request shows on the ticket as Waiting');
  // The @ picker: type @ca, see Cathy in the list, pick her with Enter.
  const box = w.locator('dialog[open] textarea').last();
  await box.click(); await box.pressSequentially('@ca');
  await w.waitForSelector('dialog[open] .mention-list [role=option]');
  check(/Cathy/.test(await w.locator('dialog[open] .mention-list').innerText()), 'typing @ca lists Cathy to pick from');
  await w.keyboard.press('Enter');
  check((await box.inputValue()) === '@Cathy ', 'Enter puts @Cathy in the comment');
  check((await w.locator('dialog[open] .mention-list').count()) === 0, 'and the list closes');
  await box.pressSequentially('the logs are attached in SD.');
  await w.getByRole('button', { name: 'Post' }).click(); await w.waitForTimeout(300);
  check(await w.locator('dialog[open] .mention', { hasText: '@Cathy' }).count() === 1, 'the @mention is highlighted in the comment');
  await w.keyboard.press('Escape');

  const c = await ctx.newPage(); c.on('pageerror', (e) => errs.push(e.message));
  await c.goto(file + '?demo&as=cathy#/mine'); await c.waitForSelector('.mw-asks');
  const panel = c.locator('.mw-asks');
  check((await panel.locator('.ask-list li', { hasText: title }).count()) >= 1 && /needs a second look/.test(await panel.innerText()), 'Cathy sees Wes’s request on her My work');
  check(/Mentioned you/.test(await panel.innerText()) && /logs are attached/.test(await panel.innerText()), 'and the comment that mentions her');
  check(/\d/.test(await c.locator('.nav button', { hasText: 'My work' }).innerText()), 'My work in the menu shows a count');
  await panel.locator('.ask-list li', { hasText: title }).getByRole('button', { name: 'On it' }).click(); await c.waitForTimeout(300);
  check(/You’re on it/.test(await panel.innerText()), 'Cathy marks it On it');
  await panel.locator('.ask-list li', { hasText: title }).getByRole('button', { name: /Done/ }).click(); await c.waitForTimeout(300);
  check(!(await panel.locator('.ask-list li', { hasText: 'needs a second look' }).count()), 'Done takes it off her list');
  await panel.getByRole('button', { name: 'Mark read' }).click(); await c.waitForTimeout(200);
  check(!/Mentioned you/.test(await c.locator('.my-work').innerText()), 'Mark read clears the mention');

  await w.reload(); await w.waitForSelector('.mw-asks');
  const mine = w.locator('.ask-list.mine li', { hasText: title });
  check(/Done/.test(await mine.innerText()), 'Wes sees Cathy finished the second look');
  console.log('errors', errs);
  if (errs.length) process.exitCode = 1;
  await b.close();
})();
