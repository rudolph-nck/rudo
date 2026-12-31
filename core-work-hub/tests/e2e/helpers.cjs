// Browser test: routine work and expiries, the monthly report, department updates, and the handoff note.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const errs = [];
  const n = await ctx.newPage(); n.on('pageerror', (e) => errs.push(e.message));
  await n.goto(file + '?demo&as=nick');
  await n.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));
  await n.goto(file + '?demo&as=nick#/routines'); await n.reload(); await n.waitForSelector('#rt-h');
  await n.getByRole('button', { name: 'Show 4 months' }).click();
  check((await n.locator('.section-tabs button[aria-current="page"]').innerText()) === 'Routine work', 'Routine work is a tab under Plan');
  check(/Experian certificate/.test(await n.locator('#rt-h').locator('..').locator('..').innerText()) && (await n.locator('.chip.bad', { hasText: 'Expiry' }).count()) > 0, 'upcoming routines and expiries are listed');

  // A new expiry due in 10 days, ticket 14 days ahead: it turns into a ticket straight away.
  await n.getByRole('button', { name: /Add routine or expiry/ }).click();
  await n.locator('.routine-form').getByPlaceholder('e.g. Experian certificate').fill('Equifax password');
  await n.locator('.routine-form select').first().selectOption('expiry');
  const due = new Date(); due.setDate(due.getDate() + 10);
  await n.locator('.routine-form input[type=date]').fill(iso(due));
  await n.locator('.routine-form').getByLabel('Ticket appears (days before)').fill('14');
  await n.locator('.routine-form').getByRole('button', { name: 'Save' }).click();
  await n.waitForTimeout(800);
  const row = n.locator('.rt-list li', { hasText: 'Equifax password' }).first();
  await n.locator('[data-testid="manage-routines"] > summary').click();
  check(/Every year/.test(await n.locator('.routine-list li', { hasText: 'Equifax password' }).innerText()), 'an expiry repeats yearly by default');
  check(/Ticket open/.test(await row.innerText()), 'an expiry that’s close turns into a ticket by itself');
  await n.goto(file + '?demo&as=nick#/triage'); await n.waitForSelector('.queue');
  check((await n.locator('.q-item', { hasText: 'Expires: Equifax password' }).count()) === 1, 'the ticket waits in Intake to be graded');

  // Monthly report
  await n.goto(file + '?demo&as=nick#/overview'); await n.waitForSelector('table.team-load');
  await n.getByRole('button', { name: 'Export' }).click();
  await n.getByRole('menuitem', { name: 'Monthly report' }).click();
  await n.waitForSelector('.rp-sheet');
  check(/tickets closed/.test(await n.locator('.rp-kpis').innerText()) && /Where tickets came from|Busiest systems/.test(await n.locator('.rp-sheet').innerText()) && !/Who closed them/.test(await n.locator('.rp-sheet').innerText()), 'the monthly report shows the headline numbers and where work came from, with no per-person counts');
  check((await n.locator('.section-tabs button[aria-current="page"]').count()) === 0 && (await n.locator('.nav button[aria-current="page"]').innerText()).startsWith('Today'), 'it sits under Today');
  const w = await ctx.newPage(); w.on('pageerror', (e) => errs.push(e.message));
  await w.goto(file + '?demo&as=wes#/report'); await w.waitForTimeout(400);
  check(/#\/mine$/.test(w.url()), 'the team can’t open the monthly report');

  // Department update
  await n.goto(file + '?demo&as=nick#/tickets'); await n.waitForSelector('.tk-table');
  await n.getByRole('button', { name: /^Filters/ }).click();
  const depts = await n.getByLabel('Department').locator('option').allInnerTexts();
  if (depts.length > 1) {
    await n.getByLabel('Department').selectOption({ index: 1 });
    await n.getByRole('button', { name: /^Copy update for/ }).click(); await n.waitForTimeout(300);
    check(/^Hi .+ team, (here's where|you have no open)/.test(await n.evaluate(() => navigator.clipboard.readText())), `a ready-to-send update for ${depts[1]}`);
  } else check(true, 'no departments in the demo data (department update skipped)');

  // Handoff note
  await n.goto(file + '?demo&as=nick#/rotation'); await n.waitForSelector('.timeline-shifts');
  await n.getByRole('button', { name: 'Copy handoff note' }).click(); await n.waitForTimeout(300);
  const note = await n.evaluate(() => navigator.clipboard.readText());
  check(/^Dispatch handoff:/.test(note) && /Open P1s: \d+/.test(note), 'Copy handoff note drafts the dispatcher handoff');

  console.log('errors', errs);
  if (errs.length) process.exitCode = 1;
  await b.close();
})();
