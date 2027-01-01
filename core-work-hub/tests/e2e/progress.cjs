// Browser test: first-run welcome, getting-started checklist, the focus fence, weekly wins, and team feedback.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const errs = [];
  const w = await ctx.newPage(); w.on('pageerror', (e) => errs.push(e.message));
  await w.goto(file + '?demo&as=wes');
  await w.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));
  await w.goto(file + '?demo&as=wes&welcome#/mine'); await w.reload(); await w.waitForSelector('.welcome-card');
  check(/What changes for you/.test(await w.locator('.welcome-card').innerText()), 'first run: “What changes for you”');
  await w.getByRole('button', { name: 'Next' }).click();
  await w.getByRole('button', { name: 'Next' }).click();
  check(/What you no longer have to do/.test(await w.locator('.welcome-card').innerText()), 'and what they no longer have to do');
  await w.getByRole('button', { name: 'Get started' }).click();
  check((await w.locator('.welcome').count()) === 0 && /#\/mine$/.test(w.url()), 'Get started lands on My work');
  await w.goto(file + '?demo&as=wes#/mine'); await w.waitForSelector('.my-work');
  check((await w.locator('.welcome').count()) === 0, 'the welcome shows once');
  // Well under way (3+ steps done) it's folded to its progress line; one click opens the list.
  if ((await w.locator('.gs-list').count()) === 0) await w.locator('.gs-toggle').click();
  check(/Getting started/.test(await w.locator('.gs-card').innerText()) && (await w.locator('.gs-list li').count()) === 6, 'My work shows a getting-started checklist');
  const before = await w.locator('.gs-list li.ok').count();
  await w.getByLabel('New to-do').fill('Try the hub'); await w.getByLabel('New to-do').press('Enter'); await w.waitForTimeout(300);
  check((await w.locator('.gs-list li.ok').count()) === before + 1, 'it ticks itself off (added a to-do)');
  check((await w.locator('.my-work .focus-fence').count()) === 0 && (await w.locator('.dispatch-card').count()) === 1, 'who has support this week is in the sidebar, not a banner on My work');
  const t = await ctx.newPage(); t.on('pageerror', (e) => errs.push(e.message));
  await t.goto(file + '?demo&as=trey#/mine'); await t.waitForSelector('.my-work');
  check(/You’re on support until/.test(await t.locator('[data-testid=on-support]').innerText()), 'the person on support is told so, with a way into Intake');

  // Feedback
  await w.locator('.profile-wrap .me-btn').click();
  await w.getByRole('menuitem', { name: /Something annoying/ }).click();
  await w.getByLabel('Your feedback').fill('Acknowledging tickets I already answered is a double step');
  await w.getByRole('button', { name: /^Send to/ }).click();
  await w.waitForTimeout(300);
  const n = await ctx.newPage(); n.on('pageerror', (e) => errs.push(e.message));
  await n.goto(file + '?demo&as=nick#/settings/feedback'); await n.waitForSelector('#fb-h');
  check(/1 new/.test(await n.locator('#fb-h').innerText()) && /double step/.test(await n.locator('.fb-list').innerText()), 'Nick sees the feedback in Settings, with who sent it');
  await n.getByLabel('Reply', { exact: true }).fill('Replying in Service Desk now counts');
  await n.getByRole('button', { name: 'Mark handled' }).click(); await n.waitForTimeout(300);
  check(!/new/.test(await n.locator('#fb-h').innerText()), 'and marks it handled');

  // Weekly wins
  await n.goto(file + '?demo&as=nick#/overview'); await n.waitForSelector('[data-testid="ov-also"]');
  await n.locator('[data-testid="ov-also"] > summary').click(); await n.waitForSelector('.wins');
  check(/closed this week/.test(await n.locator('.wins').innerText()), 'the Overview shows this week’s wins');
  await n.getByRole('button', { name: 'Copy weekly wins for Teams' }).click(); await n.waitForTimeout(300);
  const clip = await n.evaluate(() => navigator.clipboard.readText());
  check(/^IT Core: week of/.test(clip) && /Closed \d+ tickets/.test(clip), 'Copy weekly wins puts a ready-to-post recap on the clipboard');

  console.log('errors', errs);
  if (errs.length) process.exitCode = 1;
  await b.close();
})();
