// Browser test: Dispatcher basics on Intake. Files Service Desk tickets with and without the first reply, checks that
// pressing twice posts once, that a reply that fails after filing is kept, and that nothing is sent by itself.
// The demo store records what would go to Service Desk in window.__cwhDemoSd. Nothing here touches the real thing.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
const ON = '?demo&feat=dispatch&as=trey';
// Made-up tickets for this test only, added to the demo's Service Desk snapshot.
const TICKETS = [
  ['49101', 'Badge printer jams on every second card', 'Robin Vale'],
  ['49102', 'Shared calendar shows the wrong time zone', 'Sam Okafor'],
  ['49103', 'Scanner in the mail room will not start', 'Lee Marsh'],
  ['49104', 'Label maker prints blank labels', 'Ana Ruiz'],
  ['49105', 'Conference phone has no dial tone', 'Kit Moreno'],
];
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1366, height: 768 }, permissions: ['clipboard-read', 'clipboard-write'] });
  const errs = [];
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('dialog', (d) => void d.accept());
  await ctx.route(/servicedesk\.example\.com/, (r) => r.abort()); // the demo's ticket links go nowhere
  await p.goto(file + ON);
  await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));
  await p.goto(file + ON + '#/triage'); await p.reload(); await p.waitForSelector('.queue');
  await p.evaluate((tickets) => {
    localStorage.setItem('cwh.demo.sdConnected', '1');
    const s = JSON.parse(localStorage.getItem('cwh.demo.snapshot'));
    const now = new Date().toISOString();
    for (const [id, title, requester] of tickets) s.items.push({ source: 'SD', source_id: id, source_url: 'https://servicedesk.example.com/WorkOrder.do?woMode=viewWO&woID=' + id, source_rid: '16043300000' + id, title, requester, source_status: 'Open', source_priority: 'Medium', group: 'IT Core', created: now });
    localStorage.setItem('cwh.demo.snapshot', JSON.stringify(s));
  }, TICKETS);
  await p.reload(); await p.waitForSelector('.queue');
  const notes = async () => (await p.evaluate(() => window.__cwhDemoSd)).filter((x) => x.action === 'note');
  const events = () => p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.demo.changes.')).flatMap((k) => localStorage.getItem(k).split('\n').filter(Boolean).map((l) => JSON.parse(l))));
  const pick = async (title) => { await p.locator('.q-item .q-btn', { hasText: title }).click(); await p.waitForTimeout(250); };
  const inIntake = (title) => p.locator('.q-item', { hasText: title }).count();
  const reply = p.locator('[data-testid=first-reply] textarea');
  const fileReply = p.locator('[data-testid=file-reply]');
  const filePlain = p.locator('[data-testid=file-plain]');
  const owed = p.locator('[data-testid=replies-owed]');
  const toastText = () => p.locator('.toast').evaluate((e) => (e.hidden ? '' : e.textContent || ''));
  const owedText = async () => ((await owed.count()) ? owed.innerText() : '');

  // ---- 1. The card shows the first reply before anything is filed.
  await pick('Badge printer');
  const draft = await reply.inputValue();
  const ownerName = (await p.locator('.q-item.sel .grade-last select').nth(1).evaluate((s) => s.selectedOptions[0].textContent)).replace(' (suggested)', '');
  check(/^Hello Robin Vale, this is Trey with IT Core\. Your ticket is #49101/.test(draft), 'the reply is written from the dispatcher and has the ticket number');
  check(ownerName.length > 1 && draft.includes(`${ownerName} has it`), `it names the owner (${ownerName}), not the dispatcher`);
  check(!/taken ownership/.test(draft) && /you'll hear from us (again today|by \w+day, \w+ \d+)\./.test(draft), 'it gives the date of the next update and never says “I’ve taken ownership”');
  check(/Robin hears/.test(await p.locator('[data-testid=first-reply]').innerText()), 'the card says who hears it');
  check(await fileReply.innerText() === 'File it and get next' || /File it and get next/.test(await fileReply.innerText()), 'the main button is “File it and get next”');
  check((await filePlain.evaluate((e) => e.className)).includes('ghost'), '“File without a reply” is there in the quieter style');
  check((await notes()).length === 0, 'nothing has gone to Service Desk yet');
  // Changing the owner rewrites the untouched draft.
  await p.locator('.q-item.sel .grade-last select').nth(1).selectOption('wes');
  await p.waitForTimeout(150);
  check((await reply.inputValue()).includes('Wes has it'), 'the draft follows the owner until someone edits it');
  for (const [w, h, scheme] of [[1366, 768, 'light'], [1366, 768, 'dark']]) {
    await p.emulateMedia({ colorScheme: scheme }); await p.setViewportSize({ width: w, height: h }); await p.waitForTimeout(150);
    if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/intake-card-${w}x${h}-${scheme}.png` });
    const box = await fileReply.boundingBox();
    check(!!box && box.y + box.height <= h && box.x + box.width <= w, `${w}x${h} ${scheme}: the reply and both buttons are on screen without scrolling the page`);
  }
  await p.emulateMedia({ colorScheme: 'light' });

  // ---- 2. File with the reply, edited. Pressing twice posts once.
  await reply.fill('Hello Robin, this is Trey with IT Core. Your ticket is #49101. Wes has it, and we will write again on Tuesday.');
  await fileReply.evaluate((el) => { el.click(); el.click(); });
  await p.waitForTimeout(900);
  const told = await toastText();
  let n = await notes();
  check(n.length === 1 && n[0].rid === '1604330000049101' && n[0].toRequester === true, 'pressing twice posts the reply once, to the requester');
  check(n.length === 1 && /we will write again on Tuesday/.test(n[0].text), 'what was posted is what the person edited');
  check((await inIntake('Badge printer')) === 0, 'the ticket is filed (it left Intake)');
  let evs = await events();
  check(evs.filter((e) => e.type === 'item.grade' && e.item === 'SD:49101').length === 1, 'it was filed once');
  check(evs.filter((e) => e.type === 'item.reply' && e.item === 'SD:49101' && e.data.kind === 'first' && /^\d{4}-\d\d-\d\d$/.test(e.data.nextUpdate)).length === 1, 'the first reply is recorded once, with the next-update date (this stops the first-response clock)');
  check(!/Badge printer/.test(await owedText()), 'it is not listed as owing a first reply');
  check(/Robin has the ticket number, the owner and the next update/.test(told), 'the message says the requester was told');
  check((await p.locator('.q-item.sel').count()) === 1, 'the next ticket is selected');

  // ---- 3. Second ticket with a reply; a priority different from the suggested one needs a reason first.
  await pick('Shared calendar');
  const sugP = await p.locator('.q-item.sel [role=radiogroup][aria-label=Priority] [aria-checked=true]').first().innerText();
  const other = sugP.trim() === 'P2' ? 'P3' : 'P2';
  await p.locator('.q-item.sel [role=radiogroup][aria-label=Priority]').getByRole('radio', { name: other, exact: true }).click();
  await p.waitForTimeout(150);
  const why = p.locator('.q-item.sel .dq-why input');
  check(await why.count() === 1 && await fileReply.isDisabled() && await filePlain.isDisabled(), `changing ${sugP.trim()} to ${other} asks why, and it can’t be filed until there is a reason`);
  await why.fill('Payroll run depends on it this week');
  check(await fileReply.isEnabled(), 'one short line is enough');
  await fileReply.click();
  await p.waitForTimeout(900);
  n = await notes();
  check(n.length === 2 && n[1].rid === '1604330000049102', 'the second ticket is filed with its reply');
  evs = await events();
  const g2 = evs.find((e) => e.type === 'item.grade' && e.item === 'SD:49102');
  check(!!g2 && g2.data.priority === other && g2.data.reason === 'Payroll run depends on it this week' && g2.data.suggested === sugP.trim(), 'the reason for the override is saved with the grade (it shows in the ticket’s history)');

  // ---- 4. Third ticket: filed without a reply. Nothing is sent, and it is listed as owing one.
  await pick('Scanner in the mail room');
  await filePlain.click();
  await p.waitForTimeout(900);
  check((await notes()).length === 2, '“File without a reply” sends nothing');
  check((await inIntake('Scanner in the mail room')) === 0, 'the third ticket is filed all the same');
  check(/Scanner in the mail room/.test(await owed.innerText()), 'it is listed under First replies owed');
  check(/No reply was sent/.test(await toastText()), 'the message says no reply was sent');

  // ---- 5. Filing works and the reply fails: say so, keep the words, don’t file twice.
  await pick('Label maker');
  await reply.fill('Hello Ana, this is Trey with IT Core. Your ticket is #49104. These are my own words.');
  await p.evaluate(() => { const log = window.__cwhDemoSd; log.__push = log.push; log.push = function (x) { if (x.action === 'note') throw new Error('Service Desk is not answering'); return Array.prototype.push.call(this, x); }; });
  await fileReply.click();
  await p.waitForTimeout(900);
  check(/Filed, but the reply didn’t go\. Service Desk said: Service Desk is not answering/.test(await toastText()), 'it says the ticket is filed and the reply didn’t go, with the reason');
  check((await inIntake('Label maker')) === 0 && (await notes()).length === 2, 'the ticket is filed and nothing was posted');
  const row = owed.locator('li', { hasText: 'Label maker' });
  check(await row.count() === 1 && /The reply didn’t go: Service Desk is not answering/.test(await row.innerText()), 'it is listed as owing a first reply, with why it failed');
  await row.getByRole('button', { name: 'Read it' }).click();
  check((await row.locator('textarea').inputValue()) === 'Hello Ana, this is Trey with IT Core. Your ticket is #49104. These are my own words.', 'the reply is kept word for word, ready to send again');
  // Still failing: trying again keeps it too.
  await row.getByRole('button', { name: 'Send again' }).click();
  await p.waitForTimeout(600);
  check(await owed.locator('li', { hasText: 'Label maker' }).count() === 1 && (await notes()).length === 2, 'a second failure keeps it in the list');
  // It survives a refresh (kept on this computer).
  await p.reload(); await p.waitForSelector('.queue'); await p.waitForTimeout(300);
  const row2 = owed.locator('li', { hasText: 'Label maker' });
  await row2.getByRole('button', { name: 'Read it' }).click();
  check((await row2.locator('textarea').inputValue()).endsWith('These are my own words.'), 'the kept reply survives a refresh');
  // Service Desk answers again: send it, twice in a row. One note.
  await row2.getByRole('button', { name: 'Send again' }).evaluate((el) => { el.click(); el.click(); });
  await p.waitForTimeout(900);
  n = await notes();
  check(n.length === 1 && /These are my own words\./.test(n[0].text), 'sending again posts the kept words once (the page reloaded, so the log starts over)');
  evs = await events();
  check(evs.filter((e) => e.type === 'item.grade' && e.item === 'SD:49104').length === 1 && evs.filter((e) => e.type === 'item.reply' && e.item === 'SD:49104').length === 1, 'filed once, replied once');
  check(await owed.locator('li', { hasText: 'Label maker' }).count() === 0, 'it leaves the list once the reply is on the ticket');

  // ---- 6. Not connected to Service Desk: it files, and offers Copy + open the ticket.
  await p.evaluate(() => localStorage.setItem('cwh.demo.sdConnected', '0'));
  await p.reload(); await p.waitForSelector('.queue');
  await pick('Conference phone');
  check(/not connected to Service Desk/.test(await p.locator('[data-testid=first-reply]').innerText()), 'not connected: the card says the hub can’t post it');
  const kept = await reply.inputValue();
  await fileReply.click();
  await p.waitForTimeout(900);
  check((await inIntake('Conference phone')) === 0 && (await notes()).length === 0, 'not connected: the ticket is filed and nothing is posted');
  const row3 = owed.locator('li', { hasText: 'Conference phone' });
  check(await row3.getByRole('button', { name: 'Copy and open the ticket' }).count() === 1 && await row3.getByRole('button', { name: /Send/ }).count() === 0, 'it stays listed as owing a first reply, with Copy and open the ticket');
  const [popup] = await Promise.all([ctx.waitForEvent('page', { timeout: 4000 }).catch(() => null), row3.getByRole('button', { name: 'Copy and open the ticket' }).click()]);
  await p.waitForTimeout(300);
  check((await p.evaluate(() => navigator.clipboard.readText())) === kept.trim(), 'Copy puts the reply on the clipboard');
  if (popup) await popup.close();
  check(await owed.locator('li', { hasText: 'Conference phone' }).count() === 1, 'copying does not mark it as sent: it stays listed until the sync sees the note');
  if (process.env.SHOTS) await p.screenshot({ path: `${process.env.SHOTS}/replies-owed-1366x768-light.png` });

  // ---- 7. Grade all as suggested sends nothing, and says which still owe a first reply.
  await p.evaluate(() => localStorage.setItem('cwh.demo.sdConnected', '1'));
  await p.reload(); await p.waitForSelector('.queue');
  const before = (await p.evaluate(() => window.__cwhDemoSd)).filter((x) => x.action === 'note').length;
  await p.locator('[data-testid=grade-all]').click();
  await p.waitForTimeout(1500);
  check((await notes()).length === before, 'Grade all as suggested sends nothing to requesters');
  check(/Nothing was sent to requesters\./.test(await toastText()), 'and says so');
  // The list keeps to one row so the Intake card stays on screen; Show all opens the rest.
  await owed.getByRole('button', { name: /^Show all/ }).click();
  check(/Printer on 2nd floor/.test(await owed.innerText()) && /Scanner in the mail room/.test(await owed.innerText()), 'First replies owed lists the ones that still owe a first reply');
  evs = await events();
  const graded = evs.filter((e) => e.type === 'item.grade' && new Date(e.ts) > new Date(Date.now() - 60000));
  const snapOwners = await p.evaluate(() => Object.fromEntries(JSON.parse(localStorage.getItem('cwh.demo.snapshot')).items.map((t) => [t.source + ':' + t.source_id, t.source_owner])));
  check(graded.length > 0 && graded.every((e) => e.data.owner || snapOwners[e.item]), `nothing was filed without an owner (${graded.length} filed)`);

  // ---- 8. Changing a priority asks for a reason both ways (raising too).
  await p.goto(file + ON + '#/tickets'); await p.waitForSelector('.tk-bar');
  await p.getByPlaceholder('Search number, title, requester, notes').fill('Scanner in the mail room');
  await p.waitForTimeout(300);
  await p.locator('button.tk-title', { hasText: 'Scanner in the mail room' }).first().click();
  await p.waitForTimeout(400);
  await p.locator('summary', { hasText: 'Priority and score' }).click();
  const cp = p.getByRole('button', { name: 'Change priority', exact: true });
  check(await cp.count() > 0, 'the ticket panel has Change priority');
  if (await cp.count()) {
    await cp.first().click();
    const dlg = p.locator('dialog[open]').last();
    await dlg.getByRole('radio', { name: 'P1' }).click();
    check(/required, one short line/.test(await dlg.innerText()), 'raising a priority says the reason is required');
    await dlg.getByRole('button', { name: 'Change to P1' }).click();
    await p.waitForTimeout(300);
    check(await p.getByRole('button', { name: 'Change to P1' }).count() === 1, 'raising without a reason does not save');
    await p.keyboard.press('Escape');
  }

  // ---- 8b. A project with a hard deadline: the hold form says it needs the manager's approval.
  const addProject = (pg) => pg.evaluate(() => {
    const mk = (type, data, n) => JSON.stringify({ id: 'e2e-dl-' + n, ts: new Date(Date.now() - 60000 + n).toISOString(), user: 'nick', type, item: 'hub-e2e-deadline', data });
    const k = 'cwh.demo.changes.nick';
    localStorage.setItem(k, (localStorage.getItem(k) || '') + [
      mk('item.create', { source: 'Hub', title: 'Replace the badge readers before the audit', due_by: '2027-03-31' }, 1),
      mk('item.grade', { bucket: 'Project', priority: 'P3', impact: 3, urgency: 3, effort: 3, owner: 'wes' }, 2),
      mk('item.move', { column: 'Doing' }, 3),
    ].join('\n') + '\n');
  });
  const holdLine = async (pg) => {
    await pg.waitForSelector('article.card');
    const card = pg.locator('article.card').filter({ has: pg.getByRole('button', { name: 'Replace the badge readers before the audit', exact: true }) });
    await card.getByRole('button', { name: /Actions for/ }).click();
    await pg.getByRole('menuitem', { name: 'On Hold' }).click();
    await pg.getByRole('heading', { name: 'Put on hold' }).waitFor();
    const dlg = pg.locator('dialog[open]').last();
    const line = (await dlg.locator('[data-testid=hold-approval]').count()) ? await dlg.locator('[data-testid=hold-approval]').innerText() : '';
    return { line, needsReason: await dlg.getByRole('button', { name: 'Put on hold' }).isDisabled() };
  };
  await addProject(p);
  await p.goto(file + '?demo&feat=dispatch&as=nick#/board'); await p.reload();
  const h = await holdLine(p);
  check(/hard deadline \(Mar 31\)/.test(h.line) && /needs Nick’s approval/.test(h.line) && h.needsReason, 'putting a hard-deadline project on hold shows that it needs the manager’s approval and asks for the reason');
  await p.keyboard.press('Escape');

  // ---- 9. Switch off: Intake is exactly the old card.
  await p.close(); // one tab at a time: the demo data lives in this browser and is reset below
  const q = await ctx.newPage(); q.on('pageerror', (e) => errs.push(e.message));
  await q.goto(file + '?demo&as=trey');
  await q.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));
  await q.goto(file + '?demo&as=trey#/triage'); await q.reload(); await q.waitForSelector('.queue');
  await q.locator('.q-item .q-btn', { hasText: 'Printer on 2nd floor' }).click(); await q.waitForTimeout(250);
  check(await q.locator('[data-testid=first-reply]').count() === 0 && await q.locator('[data-testid=replies-owed]').count() === 0 && await q.locator('[data-testid=file-reply]').count() === 0, 'switch off: no reply box, no owed list');
  check(await q.getByRole('button', { name: /^Send to To Do/ }).count() === 1 && /Enter/.test(await q.locator('.topbar-actions').innerText()), 'switch off: “Send to To Do” and the Enter shortcut, as before');

  await addProject(q);
  await q.goto(file + '?demo&as=nick#/board'); await q.reload();
  const h0 = await holdLine(q);
  check(h0.line === '' && h0.needsReason, 'switch off: the hold form is as before (no approval line)');

  check(errs.length === 0, `no page errors${errs.length ? ': ' + errs.join(' | ') : ''}`);
  await b.close();
})();
