// Browser test: the Sprint page (burndown, who has room, flow), planning work into it, scope added mid-sprint,
// renaming sprints in Settings, and the sprint chip on My work.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1400, height: 1000 } })).newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(file + '?demo&as=nick');
  await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));
  await p.goto(file + '?demo&as=nick#/sprint'); await p.reload(); await p.waitForSelector('.sprint-page');
  const h1 = await p.locator('h1').innerText();
  check(/^Sprint \d+ · \S/.test(h1), `the page names the sprint (${h1})`);
  check(await p.getByRole('heading', { name: 'Burndown' }).count() === 1 && await p.locator('.viz-card svg').count() >= 2, 'burndown and flow charts render');
  check(/Wes/.test(await p.locator('.sprint-people').innerText()) && /planned of/.test(await p.locator('.sprint-people').innerText()), 'who has room: planned against project hours');
  const added = async () => (await p.locator('.mw-tile', { hasText: 'Added mid-sprint' }).locator('.d').innerText());
  const before = await added();
  await p.getByRole('button', { name: /Add project work/ }).click();
  const row = p.locator('[data-testid="sprint-add"] li').first();
  const title = (await row.locator('.sp-title').innerText()).trim();
  await row.getByRole('button', { name: 'Add' }).click(); await p.waitForTimeout(400);
  check((await p.locator('.sprint-work .sp-group').allInnerTexts()).join(' ').includes(title), `added “${title}” to the sprint`);
  check(before !== await added(), `it counts as added mid-sprint (${before} → ${await added()})`);
  // Analysts see it read-only
  const w = await b.newPage(); await w.goto(file + '?demo&as=wes#/sprint'); await w.waitForSelector('.sprint-page');
  check(await w.getByRole('button', { name: /Add project work/ }).count() === 0, 'analysts can see the sprint but not plan it');
  await w.goto(file + '?demo&as=wes#/mine'); await w.waitForSelector('.sprint-chip');
  check(/^Sprint \d+ · .+ · ends /.test(await w.locator('.sprint-chip').innerText()), 'My work shows the current sprint');
  // Rename in Settings
  await p.goto(file + '?demo&as=nick#/settings'); await p.waitForSelector('[data-testid="sprint-settings"]');
  const n = h1.match(/Sprint (\d+)/)[1];
  await p.getByLabel(`Name of sprint ${n}`).fill('Snowbound');
  await p.getByLabel(`Theme of sprint ${n}`).fill('Winter');
  await p.getByRole('button', { name: 'Save names' }).click(); await p.waitForTimeout(300);
  await p.getByPlaceholder(/48 Snowbound/).fill(`${Number(n) - 1} Frostbite (Winter)`);
  await p.getByRole('button', { name: /Save 1 name/ }).click(); await p.waitForTimeout(300);
  await p.goto(file + '?demo&as=nick#/sprint'); await p.waitForSelector('.sprint-page');
  check((await p.locator('h1').innerText()) === `Sprint ${n} · Snowbound` && /Winter theme/i.test(await p.locator('.eyebrow').first().innerText()), 'renamed in Settings');
  await p.getByRole('button', { name: 'Previous sprint' }).click(); await p.waitForTimeout(200);
  check((await p.locator('h1').innerText()) === `Sprint ${Number(n) - 1} · Frostbite`, 'pasted past names show on earlier sprints');
  check(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
})();
