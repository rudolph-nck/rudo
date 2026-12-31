// Browser test: the Sprint page (the plan first, burndown and flow in "Sprint charts"), planning work into it, scope added mid-sprint,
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
  const top = async (sel) => (await p.locator(sel).first().boundingBox()).y;
  check(await top('[data-testid="planner"]') < 400, 'the planner sits right under the header and tiles');
  check(await p.getByRole('heading', { name: 'Burndown' }).count() === 0, 'the charts start closed');
  await p.locator('[data-testid="sprint-charts"] > summary').click();
  check(await p.getByRole('heading', { name: 'Burndown' }).count() === 1 && await p.locator('.viz-card svg').count() >= 2, 'burndown and flow charts render under “Sprint charts”');
  await p.locator('[data-testid="sprint-charts"] > summary').click();
  const wesHead = p.locator('.planner-lane', { has: p.locator('strong', { hasText: /^Wes$/ }) });
  check(/\d+(\.\d)?h of \d/.test(await wesHead.locator('[data-testid="lane-load-wes"]').innerText()), 'who has room: each person’s lane shows planned against project hours');
  const added = async () => (await p.locator('.mw-tile', { hasText: 'added mid-sprint' }).locator('.d').innerText());
  const before = await added();
  // Plan for… on a card in "Ready to plan" (the click alternative to dragging) puts it in the sprint.
  const row = p.locator('.planner-pool .planner-card').first();
  const pooled = (await row.locator('.planner-title').innerText()).trim();
  const forMichael = await row.locator('select.planner-for option', { hasText: 'Michael' }).getAttribute('value');
  await row.locator('select.planner-for').selectOption(forMichael);
  await p.locator('.planner-lanes', { hasText: pooled }).waitFor({ timeout: 8000 }).catch(() => {});
  check((await p.locator('.planner-lanes').innerText()).includes(pooled) && !(await p.locator('.planner-pool').innerText()).includes(pooled), `Plan for… puts “${pooled}” in the sprint`);
  // A hub card (Service Desk and Wrike decide their own owners): Move to… gives it to that person.
  const hubCard = p.locator('.planner-lane.no-owner .planner-card').first();
  const title = (await hubCard.locator('.planner-title').innerText()).trim();
  await hubCard.locator('select.planner-for').selectOption(forMichael); await p.waitForTimeout(400);
  const wesLane = p.locator('.planner-lane', { has: p.locator('strong', { hasText: /^Michael$/ }) });
  check((await wesLane.innerText()).includes(title), `planned “${title}” for Michael`);
  check(/of \d/.test(await wesLane.locator('[data-testid="lane-load-michael"]').innerText()), 'Michael’s lane shows hours planned against their project hours');
  // Drag a card from one person to another
  const card = wesLane.locator('.planner-card', { hasText: title });
  const trey = p.locator('.planner-lane', { has: p.locator('strong', { hasText: /^Tabitha$/ }) });
  await card.scrollIntoViewIfNeeded();
  const g = await card.locator('.planner-grip').boundingBox(); const t = await trey.boundingBox();
  await p.mouse.move(g.x + 5, g.y + 5); await p.mouse.down(); await p.mouse.move(g.x + 25, g.y + 25, { steps: 4 });
  await p.mouse.move(t.x + t.width / 2, t.y + 40, { steps: 10 }); await p.mouse.up(); await p.waitForTimeout(500);
  check((await trey.innerText()).includes(title) && !(await wesLane.innerText()).includes(title), 'dragging the card to Tabitha moves it (and makes Tabitha the owner)');
  // Suggest a plan, then keep it
  await p.getByRole('button', { name: 'Suggest a plan' }).click();
  await p.waitForSelector('[data-testid="plan-draft"]');
  const drafts = await p.locator('.planner-card.draft').count();
  check(/Suggested: \d+ item/.test(await p.locator('[data-testid="plan-draft"]').innerText()), `Suggest a plan drafts the sprint (${drafts} suggestion(s), nothing saved yet)`);
  if (drafts) {
    await p.getByRole('button', { name: 'Keep this plan' }).click(); await p.waitForTimeout(500);
    check((await p.locator('.planner-card.draft').count()) === 0 && (await p.locator('[data-testid="plan-draft"]').count()) === 0, 'Keep this plan saves the suggestions');
  }
  check(before !== await added(), `it counts as added mid-sprint (${before} → ${await added()})`);
  // Analysts see it read-only
  const w = await b.newPage(); await w.goto(file + '?demo&as=wes#/sprint'); await w.waitForSelector('.sprint-page');
  check(await w.getByRole('button', { name: /Suggest a plan/ }).count() === 0 && await w.locator('.planner-pool').count() === 0 && await w.locator('.planner-lane').count() > 0, 'analysts can see the sprint plan but not change it');
  await w.goto(file + '?demo&as=wes#/mine'); await w.waitForSelector('.sprint-chip');
  check(/^Sprint \d+ · .+ · ends /.test(await w.locator('.sprint-chip').innerText()), 'My work shows the current sprint');
  // Rename in Settings
  await p.goto(file + '?demo&as=nick#/settings/sprints'); await p.waitForSelector('[data-testid="sprint-paste"]');
  const n = h1.match(/Sprint (\d+)/)[1];
  await p.getByLabel(`Name of sprint ${n}`).fill('Snowbound');
  await p.getByLabel(`Theme of sprint ${n}`).fill('Winter');
  await p.getByRole('button', { name: 'Save names' }).click(); await p.waitForTimeout(300);
  await p.getByTestId('sprint-paste').fill(`${Number(n) - 1} Frostbite (Winter)`);
  await p.getByRole('button', { name: /Save 1 name/ }).click(); await p.waitForTimeout(300);
  await p.goto(file + '?demo&as=nick#/sprint'); await p.waitForSelector('.sprint-page');
  check((await p.locator('h1').innerText()) === `Sprint ${n} · Snowbound` && /Winter theme/i.test(await p.locator('.eyebrow').first().innerText()), 'renamed in Settings');
  await p.getByRole('button', { name: 'Previous sprint' }).click(); await p.waitForTimeout(200);
  check((await p.locator('h1').innerText()) === `Sprint ${Number(n) - 1} · Frostbite`, 'pasted past names show on earlier sprints');
  check(errs.length === 0, 'no page errors' + (errs.length ? ': ' + errs.join(' | ') : ''));
  await b.close();
})();
