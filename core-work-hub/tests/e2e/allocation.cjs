// Browser test: the Allocation page (who carries what in Service Desk and Wrike), splitting a Wrike item into tasks,
// Service Desk tickets refusing a split, confirming a sprint plan, and Service Desk vs Wrike on Leadership and the
// Monthly report.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
// Sections of the ticket drawer are folded by default: open one before looking inside it.
const fold = async (pg, id) => { await pg.waitForSelector(`dialog[open] details[data-fold="${id}"]`, { state: 'attached' }); const s = pg.locator(`dialog[open] details[data-fold="${id}"]:not([open]) > summary`); if (await s.count()) await s.first().click(); };
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(file + '?demo&as=nick');
  await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));

  // Allocation
  await p.goto(file + '?demo&as=nick#/alloc'); await p.reload(); await p.waitForSelector('[data-testid="allocation"]');
  const rows = p.locator('tr.alloc-row');
  check(await rows.count() >= 5, `one row per person (${await rows.count()})`);
  check(/Sprint over capacity/.test(await p.locator('[data-testid="allocation"]').innerText()), 'an over-full sprint is flagged');
  let wrikeRow = null;
  for (let k = 0; k < await rows.count(); k++) {
    const t = (await rows.nth(k).locator('td').nth(2).innerText()).trim(); // Person, Service Desk, Wrike
    if (t !== '–' && /\d/.test(t)) { wrikeRow = rows.nth(k); break; }
  }
  check(!!wrikeRow, 'someone carries Wrike work');
  await wrikeRow.locator('.alloc-person').click();
  const detail = p.locator('[data-testid="alloc-detail"]');
  check(await detail.isVisible(), 'opening a person shows their work');
  await p.waitForTimeout(500);
  check(await detail.evaluate((el) => { const r = el.getBoundingClientRect(); return r.top >= 0 && r.top < innerHeight - 40; }), 'and it is on screen, right under their row');
  check(await p.locator('section[aria-label="No owner"]').count() === 0, 'no “No owner yet” block: the No owner tile links to Assign');
  check(/Wrike · \d+/.test(await detail.innerText()), 'their work is grouped by platform');

  // Split a Wrike item from its drawer
  const wrikeBlock = detail.locator('div', { has: p.locator('h3', { hasText: /^Wrike/ }) }).last();
  await wrikeBlock.locator('.alloc-list li .linkish').first().click();
  await fold(p, 'tasks');
  await p.waitForSelector('[data-testid="split-open"]');
  await p.locator('[data-testid="split-open"]').click();
  await p.getByLabel('Task 1 name').fill('Get the vendor quote');
  const add = p.getByRole('button', { name: /Add a task/ });
  if (await add.count()) { await add.click(); await p.getByLabel('Task 2 name').fill('Schedule the cutover'); }
  await p.locator('[data-testid="split-save"]').click(); await p.waitForTimeout(500);
  check(await p.getByText('Wrike: next sync').count() >= 1, 'split tasks wait for the sync to become Wrike subtasks');
  check(await p.getByText('Get the vendor quote').count() >= 1, 'the task shows under its parent');
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);

  // A Service Desk ticket can't be split
  await p.goto(file + '?demo&as=nick#/alloc'); await p.reload(); await p.waitForSelector('[data-testid="allocation"]');
  await p.locator('tr.alloc-row').filter({ has: p.locator('td:nth-child(2) b') }).first().locator('.alloc-person').click();
  const sdBlock = p.locator('[data-testid="alloc-detail"] div', { has: p.locator('h3', { hasText: /^Service Desk/ }) }).last();
  await sdBlock.locator('.alloc-list li .linkish').first().click();
  await fold(p, 'tasks');
  check((await p.locator('dialog[open] [data-testid="split-open"]').count()) === 0 && await p.locator('[data-testid="split-sd"]').isVisible(), 'a Service Desk ticket has no Split button: it says to open it as a Wrike project first');

  // Leadership and Monthly report
  await p.goto(file + '?demo&as=nick#/leader'); await p.reload(); await p.waitForSelector('[data-testid="lead-charts"]');
  check(!(await p.locator('[data-testid="platform-compare"]').isVisible()), 'Leadership keeps its charts closed until asked');
  await p.locator('[data-testid="lead-charts"] > summary').click(); await p.waitForSelector('[data-testid="platform-compare"]');
  const cmp = await p.locator('[data-testid="platform-compare"]').innerText();
  check(/Coming in: Service Desk vs Wrike/.test(cmp) && /New a week/.test(cmp) && /Open now/.test(cmp), 'Leadership shows Service Desk and Wrike side by side');
  await p.goto(file + '?demo&as=nick#/report'); await p.waitForSelector('[data-testid="report-platforms"]');
  check(/New this month/.test(await p.locator('[data-testid="report-platforms"]').innerText()), 'the Monthly report has the comparison too');

  // An analyst confirms their sprint plan
  await p.goto(file + '?demo&as=michael#/sprint'); await p.waitForSelector('[data-testid="pickup-bin"]');
  if (!(await p.locator('.pickup-mine').count())) {
    await p.locator('.pickup-row[data-status="pick"]').first().getByRole('button', { name: 'Take it' }).click(); await p.waitForTimeout(300);
    const size = p.getByRole('group', { name: 'How big is it?' });
    if (await size.count()) { await size.getByRole('button', { name: '2.5 hours' }).click(); await p.waitForTimeout(400); }
  }
  await p.locator('[data-testid="plan-commit"]').click(); await p.waitForTimeout(400);
  check(await p.locator('[data-testid="plan-committed"]').isVisible(), 'Confirm my plan records the commitment');
  await p.goto(file + '?demo&as=nick#/alloc'); await p.waitForSelector('[data-testid="allocation"]');
  check(/Plan confirmed/.test(await p.locator('[data-testid="alloc-michael"]').innerText()), 'Nick sees the confirmed plan on Allocation');

  check(errs.length === 0, `no page errors ${errs.join(' | ')}`);
  await b.close();
})();
