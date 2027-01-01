// Browser test: a calmer hub. Rollout stages, simple cards, counts only for what you can act on, My work as home.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const errs = [];
  const n = await ctx.newPage(); n.on('pageerror', (e) => errs.push(e.message));
  await n.goto(file + '?demo&as=nick');
  await n.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));
  await n.goto(file + '?demo&as=nick#/board'); await n.reload(); await n.waitForSelector('.card');

  // Counts
  const bell = await n.locator('.topbar .bell .count').innerText().catch(() => '');
  check(/^(\d|9\+)$/.test(bell), `the bell shows a small, capped number (${bell})`);
  check((await n.locator('.nav button[data-section="board"] .count').count()) === 0, 'the intake count is not on the Board menu for someone who isn’t on dispatch');
  check(/^Data /.test(await n.locator('.data-asof').innerText()), 'the top bar says how fresh the ticket data is');

  // Simple cards by default
  await n.getByRole('button', { name: 'View', exact: true }).click(); // card detail lives in the View menu
  check((await n.getByRole('radio', { name: 'Simple' }).getAttribute('aria-checked')) === 'true', 'cards start simple');
  const simpleChips = await n.locator('.card .chip').count();
  await n.getByRole('radio', { name: 'Detailed' }).click();
  const detailedChips = await n.locator('.card .chip').count();
  check(detailedChips > simpleChips, `detailed cards show more (${simpleChips} → ${detailedChips} chips)`);
  await n.getByRole('radio', { name: 'Simple' }).click();
  check((await n.locator('.card .more-sig').count()) > 0, 'a simple card says how many more signals it has (+N)');

  // Rollout: stage 1 hides stand-up, Panda HQ, priorities, team score
  await n.goto(file + '?demo&as=nick#/settings'); await n.waitForSelector('#ro-h');
  await n.getByRole('button', { name: /Stage 1: the basics/ }).click();
  await n.waitForTimeout(300);
  await n.locator('.nav button[data-section="today"]').click();
  await n.waitForSelector('h1', { timeout: 5000 }); await n.waitForTimeout(300);
  const tabs = (await n.locator('.section-tabs button').allInnerTexts()).join('|');
  await n.locator('.nav button[data-section="insights"]').click();
  await n.waitForSelector('.section-tabs button:text("Trends"), .section-tabs button:text("Interruptions")', { timeout: 5000 }).catch(() => {});
  const itabs = (await n.locator('.section-tabs button').allInnerTexts()).join('|');
  check(!/Stand-up/.test(tabs) && !/Panda HQ/.test(itabs), `stage 1 hides Stand-up and Panda HQ (${tabs} / ${itabs})`);
  await n.locator('.nav button[data-section="board"]').click();
  check(!/By priority/.test((await n.locator('.sub-tabs button, .sub-tabs a').allInnerTexts()).join('|')), 'and By priority');
  check((await n.locator('.card .chip', { hasText: /Day \d+ of/ }).count()) === 0, 'cards show no “Day N of M” targets');
  const w = await ctx.newPage(); w.on('pageerror', (e) => errs.push(e.message));
  await w.goto(file + '?demo&as=wes#/mine'); await w.waitForSelector('.my-work');
  check((await w.locator('.pts-chip').count()) === 0 && !/Past target/.test(await w.locator('.my-work').innerText()), 'My work drops points and target warnings in stage 1');
  check((await w.locator('.nav button[data-section="plan"]').count()) === 1, 'the Plan area is still there');
  await w.goto(file + '?demo&as=wes#/pandahq'); await w.waitForTimeout(400);
  check(/#\/mine$/.test(w.url()), 'a link to a switched-off page goes to My work');
  await n.goto(file + '?demo&as=nick#/settings'); await n.waitForSelector('#ro-h');
  await n.getByRole('button', { name: /^Everything/ }).click();
  await n.waitForTimeout(300);
  await n.locator('.nav button[data-section="today"]').click();
  await n.waitForSelector('.section-tabs button:text("Stand-up")', { timeout: 5000 }).catch(() => {});
  const back = (await n.locator('.section-tabs button').allInnerTexts()).join('|');
  await n.locator('.nav button[data-section="insights"]').click();
  await n.waitForSelector('.section-tabs button:text("Panda HQ")', { timeout: 5000 }).catch(() => {});
  const iback = (await n.locator('.section-tabs button').allInnerTexts()).join('|');
  check(/Stand-up/.test(back) && /Panda HQ/.test(iback), `Everything brings it all back (${back} / ${iback})`);

  // My work: requesters waiting
  // The demo's late updates depend on the day and hour, so this check runs on a fixed Monday afternoon.
  const fixed = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const w2 = await fixed.newPage(); w2.on('pageerror', (e) => errs.push(e.message));
  await w2.clock.install({ time: new Date('2027-01-04T15:00:00Z') });
  await w2.goto(file + '?demo&as=trey#/mine'); await w2.waitForSelector('.my-work');
  check((await w2.locator('.mw-waiting .mw-wait-list li').count()) > 0 && (await w2.locator('.mw-waiting').getByRole('button', { name: 'Log update' }).count()) > 0, 'My work lists requesters waiting, with Log update');

  console.log('errors', errs);
  if (errs.length) process.exitCode = 1;
  await b.close();
})();
