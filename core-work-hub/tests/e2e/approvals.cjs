// Browser test: change approvals (CAB) waiting on Nick show on his My work with a link to Service Desk.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1100 } });
  const errs = [];
  const p = await ctx.newPage(); p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(file + '?demo&as=nick');
  await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));
  await p.goto(file + '?demo&as=nick#/mine'); await p.reload(); await p.waitForSelector('.mw-approvals');
  const panel = p.locator('.mw-approvals');
  const text = await panel.innerText();
  check(/Waiting on your approval/.test(text), 'Nick sees "Waiting on your approval"');
  check((await panel.locator('.appr-list li').count()) === 2, 'two changes are waiting (the approved one is not listed)');
  check(/CH-214/.test(text) && /CH-219/.test(text) && !/CH-201/.test(text), 'right changes listed (approved and other-team ones are not)');
  check(text.indexOf('CH-214') < text.indexOf('CH-219'), 'oldest first');
  check(!/CH-220/.test(text) && /1 more raised outside the team.* is left off/.test(text), 'a change raised outside the team is left off (and counted)');
  const link = panel.locator('.appr-list li', { hasText: 'CH-214' }).getByRole('link', { name: /Open change CH-214 in Service Desk/ });
  check((await link.getAttribute('href')) === 'https://servicedesk.example.com/app/itdesk/ChangeDetails.cc?CHANGEID=9001', 'Open in Service Desk links to the change');
  check(/Raised by Wes/.test(await panel.locator('.appr-list li', { hasText: 'CH-214' }).innerText()), 'each change says who raised it');
  check((await link.getAttribute('target')) === '_blank', 'opens in a new tab');
  check(/change.* to approve/.test((await p.locator('.nav button', { hasText: 'My work' }).getAttribute('title')) ?? '') || /\d/.test(await p.locator('.nav button', { hasText: 'My work' }).innerText()), 'My work in the menu counts them');
  check(!/approve<\/button>|Reject/.test(await panel.innerHTML()), 'read-only: no approve/reject buttons in the hub');

  // Settings: also show changes raised by someone outside the team.
  await p.goto(file + '?demo&as=nick#/settings/data'); await p.waitForSelector('text=CAB approvals: also show changes raised by');
  await p.getByLabel(/CAB approvals: also show changes raised by/).fill('Dana');
  await p.locator('.row', { has: p.getByLabel(/CAB approvals: also show/) }).getByRole('button', { name: 'Save' }).click(); await p.waitForTimeout(300);
  await p.goto(file + '?demo&as=nick#/mine'); await p.waitForSelector('.mw-approvals');
  check(/CH-220/.test(await p.locator('.mw-approvals').innerText()), 'after adding Dana in Settings, her change shows too');

  const w = await ctx.newPage(); w.on('pageerror', (e) => errs.push(e.message));
  await w.goto(file + '?demo&as=wes#/mine'); await w.waitForSelector('.mw-col-main');
  check((await w.locator('.mw-approvals').count()) === 0, 'Wes (not an approver) sees no approvals panel');

  const m = await b.newPage({ viewport: { width: 390, height: 844 } }); m.on('pageerror', (e) => errs.push(e.message));
  await m.goto(file + '?demo&as=nick#/mine'); await m.waitForSelector('.mw-approvals');
  const over = await m.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check(over <= 0, 'no sideways scroll on a phone');
  await m.locator('.mw-approvals').screenshot({ path: process.env.SHOT_DIR ? process.env.SHOT_DIR + '/approvals-phone.png' : '/dev/null' }).catch(() => {});
  if (process.env.SHOT_DIR) await panel.screenshot({ path: process.env.SHOT_DIR + '/approvals.png' });
  check(!errs.length, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
})();
