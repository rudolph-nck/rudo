// Browser test: connect Service Desk, post an update and take a ticket "as you" (demo store records the calls).
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
// Sections of the ticket drawer are folded by default: open one before looking inside it.
const fold = async (pg, id) => { await pg.waitForSelector(`dialog[open] details[data-fold="${id}"]`, { state: 'attached' }); const s = pg.locator(`dialog[open] details[data-fold="${id}"]:not([open]) > summary`); if (await s.count()) await s.first().click(); };
(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1440, height: 1000 } });
  const errs = [];
  const p = await ctx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(file + '?demo&as=wes');
  await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.demo.') || k.startsWith('cwh.sdNudge')).forEach((k) => localStorage.removeItem(k)));
  await p.goto(file + '?demo&as=wes#/mine'); await p.reload(); await p.waitForSelector('h1');
  const sdLog = () => p.evaluate(() => window.__cwhDemoSd);

  // Not connected yet: the Log update dialog keeps the paste-it-yourself flow and offers to connect.
  const openTicket = async (q) => {
    await p.goto(file + '?demo&as=wes#/mine'); await p.reload(); await p.waitForSelector('h1');
    await p.goto(file + '?demo&as=wes#/tickets'); await p.waitForSelector('h1');
    await p.getByLabel('Search tickets').fill(q);
    await p.locator('.tk-title', { hasText: q }).first().click();
    await p.waitForSelector('dialog[open]');
  };
  await openTicket('Shared mailbox permissions');
  await p.locator('dialog[open]').getByRole('button', { name: 'Log update' }).click();
  check(await p.getByRole('button', { name: /Already told them|I updated the requester/ }).count() === 1, 'not connected: copy-and-open plus “Already told them”');
  check(await p.getByRole('button', { name: 'Connect Service Desk' }).count() === 1, 'not connected: the dialog offers to connect');
  // Typing starts in the note with the blank selected; the note can't go out with the blank still in it.
  const noteBox = p.locator('dialog[open]').last().locator('textarea').first();
  check(await noteBox.evaluate((e) => e === document.activeElement && e.value.slice(e.selectionStart, e.selectionEnd) === '<what changed>'), 'the dialog opens with the cursor in the note, on “<what changed>”');
  check(await p.getByRole('button', { name: 'Copy note and open the ticket' }).isDisabled(), 'the note can’t go on the ticket while it still says “<what changed>”');
  check(await p.locator('dialog[open]').last().evaluate((d) => d.scrollHeight <= d.clientHeight + 1 && d.querySelector('.modal-foot').scrollWidth <= d.clientWidth), 'the dialog fits without scrolling and its buttons aren’t clipped');
  await p.keyboard.press('Escape'); await p.waitForTimeout(200);
  check(await p.locator('dialog.drawer[open]').count() === 1 && await p.locator('dialog[open]').count() === 1, 'Escape closes the dialog only: the ticket stays open');
  await p.keyboard.press('Escape');

  // My work nudges once; connecting from it works.
  await p.goto(file + '?demo&as=wes#/mine'); await p.waitForSelector('h1');
  const nudge = p.getByRole('region', { name: 'Connect Service Desk' });
  check(await nudge.count() === 1, 'My work shows the connect prompt');
  await nudge.getByRole('button', { name: 'Connect' }).click();
  await p.locator('dialog[open]').getByRole('button', { name: 'Connect Service Desk' }).click();
  await p.waitForTimeout(300);
  check(/Connected/.test(await p.locator('dialog[open]').innerText()), 'the dialog says Connected');
  await p.locator('dialog[open]').getByRole('button', { name: 'Close', exact: true }).last().click();
  await p.waitForTimeout(200);
  check(await p.getByRole('region', { name: 'Connect Service Desk' }).count() === 0, 'the prompt goes away once connected');

  // Post an update as me.
  await openTicket('Shared mailbox permissions');
  await p.locator('dialog[open]').getByRole('button', { name: 'Log update' }).click();
  const post = p.getByRole('button', { name: 'Post to Service Desk as you' });
  check(await post.count() === 1, 'connected: the main button posts to Service Desk');
  check(await p.getByRole('button', { name: 'Already told them' }).count() === 1, 'connected: “Already told them” is still there');
  await p.locator('dialog[open] textarea').first().fill('Hi Priya,\nPermissions are added. <b>Please</b> try again.');
  await post.click();
  await p.waitForTimeout(400);
  const notes = (await sdLog()).filter((x) => x.action === 'note');
  check(notes.length === 1 && notes[0].rid === '1604330000048199' && /Permissions are added/.test(notes[0].text) && notes[0].toRequester === true, 'the note went to the right Service Desk ticket, visible to the requester');
  check(/Posted on #48199 in Service Desk as you/.test(await p.locator('.toast').last().innerText()), 'toast confirms it posted');
  await fold(p, 'comm');
  check(/Wes .*logged an update/i.test(await p.locator('dialog[open]').innerText()), 'the update is logged in the hub too');
  await p.keyboard.press('Escape');

  // Take an unassigned ticket: it's assigned in Service Desk too.
  await openTicket('Printer on 2nd floor');
  const take = p.locator('dialog[open]').getByRole('button', { name: 'Take it' });
  check(await take.count() === 1, 'unassigned ticket offers Take it');
  await take.click();
  await p.waitForTimeout(400);
  const picks = (await sdLog()).filter((x) => x.action === 'pickup');
  check(picks.length === 1 && picks[0].rid === '1604330000048190', 'Take it assigns the ticket in Service Desk');
  check(/Assigned to you in Service Desk too/.test(await p.locator('.toast').last().innerText()), 'toast says it is assigned in Service Desk too');

  // The ticket's Service Desk notes and history, read live; and a one-click Close.
  await openTicket('Shared mailbox permissions');
  const hist = p.locator('[data-testid=sd-history]');
  await fold(p, 'sdhist');
  await hist.getByRole('button', { name: 'Show' }).click(); await p.waitForTimeout(300);
  const ht = await hist.innerText();
  check(/Notes \(2\)/.test(ht) && /Requester sees it/.test(ht) && /Private/.test(ht) && /Members can’t log in/.test(ht), 'details show the Service Desk notes, emails and changes');
  check(!/4111 1111/.test(ht) && /••••1111/.test(ht), 'card numbers in Service Desk notes are masked');
  await p.locator('[data-testid=sd-close]').click();
  const cd = p.locator('dialog[open]').last();
  check(/Close #48199/.test(await cd.innerText()) && (await cd.getByLabel('New status').inputValue()) === 'Closed', 'Close ticket opens the close dialog with Closed picked');
  await cd.locator('textarea').fill('Permissions granted.');
  await cd.getByRole('button', { name: 'Save in Service Desk' }).click(); await p.waitForTimeout(400);
  check((await sdLog()).some((x) => x.action === 'status' && x.text === 'Closed: Permissions granted.'), 'Close ticket closes it in Service Desk with the resolution');
  check(/now “Closed” in Service Desk/.test(await p.locator('.toast').last().innerText()), 'and says so');
  await p.keyboard.press('Escape');

  // A brand-new Service Desk ticket from the hub: the incident form's fields, filed under "New Work", then in Intake,
  // with a link and a message for the requester.
  await p.goto(file + '?demo&as=wes#/mine'); await p.waitForSelector('h1');
  await p.getByRole('button', { name: 'New work' }).first().click();
  // New work opens on the Service Desk form when this person can create tickets; pick it if it didn't.
  if (!(await p.locator('dialog[open] [data-testid=new-ticket]').count())) await p.locator('dialog[open]').last().getByRole('radio', { name: 'Service Desk ticket' }).click();
  const nt = p.locator('dialog[open]').last();
  check(await nt.locator('[data-testid=new-ticket]').count() === 1 && (await nt.getByLabel('Description').inputValue()) === '' && /Detailed description of issue/.test(await nt.getByLabel('Description').getAttribute('placeholder')), 'New Service Desk ticket opens the incident form: the description starts empty, with the template as the hint');
  check(await nt.getByLabel(/Subject/).evaluate((e) => e === document.activeElement), 'typing starts in Subject');
  check(await nt.locator('[data-testid=new-ticket-sd]').evaluate((e) => !e.open) && /Incident · General Support Request · Web Form · Open/.test(await nt.locator('[data-testid=new-ticket-sd] summary').innerText()), 'Service Desk’s own fields are folded away, with their values on the fold');
  await nt.locator('[data-testid=new-ticket-save]').click(); await p.waitForTimeout(200);
  check(/Still needed: Subject, Requester name, Category, Sub Category, Description/.test(await nt.locator('[data-testid=new-ticket-error]').innerText()), 'Create with fields missing says which ones (the description too), next to the button');
  await nt.getByRole('button', { name: 'Use the incident template' }).click();
  check(/Detailed description of issue[\s\S]*Replication Steps/.test(await nt.getByLabel('Description').inputValue()), '“Use the incident template” fills in the template');
  await nt.getByLabel(/Requester name/).fill('Jo Teller');
  await nt.getByLabel(/^Category/).fill('Core Systems');
  await nt.getByLabel(/Sub Category/).fill('Symitar Quest');
  check(await nt.getByLabel('Request type').inputValue() === 'Incident' && await nt.getByLabel('Mode').inputValue() === 'Web Form' && await nt.getByLabel('Status').inputValue() === 'Open' && await nt.getByLabel('Service category').inputValue() === 'General Support Request', 'Service Desk’s required fields start on Incident, General Support Request, Web Form and Open');
  await nt.locator('[data-testid=new-ticket-sd] summary').click();
  await nt.getByLabel('Service category').selectOption('IT Services');
  await nt.getByLabel(/Subject/).fill('REFUSE this one');
  await nt.locator('[data-testid=new-ticket-save]').click(); await p.waitForTimeout(400);
  check(/Service Desk didn’t create it: Requester “Nobody Real”/.test(await nt.locator('[data-testid=new-ticket-error]').innerText()) && await nt.locator('[data-testid=new-ticket]').count() === 1, 'when Service Desk refuses, the reason shows in the dialog and the form stays filled in');
  await nt.getByLabel(/Subject/).fill('Teller drawer won’t open at Branch 2');
  check(await nt.locator('select[aria-label=Group] option').count() >= 3, 'Group is a list of Service Desk’s own groups');
  check(/send to Intake/.test(await nt.locator('[data-testid=new-ticket-save]').innerText()) && !/Grade it now/.test(await nt.innerText()), 'an analyst can’t grade: it goes to Intake');
  await nt.locator('[data-testid=new-ticket-save]').click(); await p.waitForTimeout(500);
  const made = (await sdLog()).filter((x) => x.action === 'create').pop();
  check(made && made.service_category === 'IT Services' && made.mode === 'Web Form' && made.request_type === 'Incident' && made.status === 'Open' && made.under === 'New Work' && made.requester === 'Jo Teller' && made.category === 'Core Systems' && made.subcategory === 'Symitar Quest', 'it is created in Service Desk with the form’s fields, under New Work');
  const done = p.locator('[data-testid=new-ticket-done]');
  check(/ui\/requests\/9\d+\/details/.test(await done.getByLabel('Ticket link').inputValue()) && /Hi Jo,[\s\S]*ticket #\d+[\s\S]*ui\/requests/.test(await done.getByLabel('Message for the requester').inputValue()), 'then it gives the link and a message to send the requester');
  await p.keyboard.press('Escape');
  await p.goto(file + '?demo&as=wes#/tickets'); await p.waitForSelector('h1');
  await p.getByLabel('Search tickets').fill('Teller drawer');
  check(await p.locator('.tk-title', { hasText: 'Teller drawer' }).count() === 1, 'and it shows once in the hub, as that Service Desk ticket');

  // Nick grades it while making it: it skips Intake and the owner is the technician in Service Desk.
  await p.goto(file + '?demo&as=nick#/mine'); await p.reload(); await p.waitForSelector('h1');
  await p.getByRole('button', { name: 'New work' }).first().click();
  // New work opens on the Service Desk form when this person can create tickets; pick it if it didn't.
  if (!(await p.locator('dialog[open] [data-testid=new-ticket]').count())) await p.locator('dialog[open]').last().getByRole('radio', { name: 'Service Desk ticket' }).click();
  const ng = p.locator('dialog[open]').last();
  await ng.getByLabel(/Requester name/).fill('pat.member.services@corp.example');
  await ng.getByLabel(/^Category/).fill('Core Systems');
  await ng.getByLabel(/Sub Category/).fill('Symitar Quest');
  check(await ng.getByLabel('Service category').inputValue() === 'IT Services', 'the last service category is remembered');
  await ng.getByLabel(/Subject/).fill('Batch posting job failed overnight');
  await ng.getByLabel('Description').fill('The overnight batch posting job stopped at step 4.');
  check(/Grade it now/.test(await ng.innerText()), 'Nick can grade it in the same form');
  await ng.getByRole('radio', { name: 'Support' }).click();
  for (const g of ['Impact', 'Urgency', 'Effort']) await ng.getByRole('radiogroup', { name: `${g}, 1 to 5` }).getByRole('radio', { name: '3', exact: true }).click();
  await ng.locator('[data-testid=new-ticket-save]').click(); await p.waitForTimeout(500);
  check(/graded and in To Do/.test(await p.locator('[data-testid=new-ticket-done]').innerText()), 'graded on the spot: straight to To Do');
  const mk = (await sdLog()).filter((x) => x.action === 'create').pop();
  check(mk && mk.requester === 'pat.member.services@corp.example', 'requester by email');
  await p.keyboard.press('Escape');

  // Manager can switch it off for the team; then the hub goes back to the manual flow.
  const nick = await ctx.newPage(); nick.on('pageerror', (e) => errs.push(e.message));
  // Managers get Take it too (not just the owner dropdown).
  await nick.goto(file + '?demo&as=nick#/tickets'); await nick.waitForSelector('h1');
  await nick.getByLabel('Search tickets').fill('Shared mailbox permissions');
  await nick.locator('.tk-title', { hasText: 'Shared mailbox permissions' }).first().click();
  await nick.waitForSelector('dialog[open]');
  check(await nick.locator('dialog[open]').getByRole('button', { name: 'Take it' }).count() === 1, 'the manager sees Take it on an unassigned ticket');
  await nick.keyboard.press('Escape');
  await nick.goto(file + '?demo&as=nick#/settings/data'); await nick.waitForSelector('h1');
  const sw = nick.getByLabel(/Let people save to Service Desk from the hub/);
  check(await sw.isChecked(), 'team switch is on by default');
  await sw.uncheck(); await nick.waitForTimeout(300);
  await openTicket('Shared mailbox permissions');
  await p.locator('dialog[open]').getByRole('button', { name: 'Log update' }).click();
  check(await p.getByRole('button', { name: 'Post to Service Desk as you' }).count() === 0 && await p.getByRole('button', { name: /Already told them|I updated the requester/ }).count() === 1, 'switched off: back to the manual flow');
  await sw.check(); await nick.waitForTimeout(200);

  // Profile menu has the connection.
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
  console.log('errors', errs);
  if (errs.length) process.exitCode = 1;
  await b.close();
})();
