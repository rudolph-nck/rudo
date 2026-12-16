// Browser test: connect Service Desk, post an update and take a ticket "as you" (demo store records the calls).
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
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
  check(await p.getByRole('button', { name: /Updated them another way|I updated the requester/ }).count() === 1, 'not connected: copy-and-open plus “Updated them another way”');
  check(await p.getByRole('button', { name: 'Connect Service Desk' }).count() === 1, 'not connected: the dialog offers to connect');
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape');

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
  check(await p.getByRole('button', { name: 'Already updated them' }).count() === 1, 'connected: “Already updated them” is still there');
  await p.locator('dialog[open] textarea').first().fill('Hi Priya,\nPermissions are added. <b>Please</b> try again.');
  await post.click();
  await p.waitForTimeout(400);
  const notes = (await sdLog()).filter((x) => x.action === 'note');
  check(notes.length === 1 && notes[0].rid === '1604330000048199' && /Permissions are added/.test(notes[0].text) && notes[0].toRequester === true, 'the note went to the right Service Desk ticket, visible to the requester');
  check(/Posted on #48199 in Service Desk as you/.test(await p.locator('.toast').last().innerText()), 'toast confirms it posted');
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

  // A brand-new Service Desk ticket from the hub: in the team's group, filed under "New Work", then in Intake.
  await p.goto(file + '?demo&as=wes#/mine'); await p.waitForSelector('h1');
  await p.getByRole('button', { name: 'New work' }).first().click();
  const nw = p.locator('dialog[open]').last();
  await nw.getByLabel('Where it lives').selectOption('SDnew');
  check(/filed under New Work/.test(await nw.locator('[data-testid=sdnew-where]').innerText()), 'New work offers a new Service Desk ticket, filed under New Work');
  await nw.getByLabel('Title').fill('Replace the core switch in the data center');
  await nw.locator('[data-testid=new-submit]').click(); await p.waitForTimeout(500);
  const made = (await sdLog()).filter((x) => x.action === 'create').pop();
  check(made && made.under === 'New Work' && /Replace the core switch/.test(made.text), 'it is created in Service Desk under New Work');
  check(/Service Desk ticket #\d+ created.*under “New Work”.*Intake/.test(await p.locator('.toast').last().innerText()), 'the toast gives the new ticket number');
  await p.goto(file + '?demo&as=wes#/tickets'); await p.waitForSelector('h1');
  await p.getByLabel('Search tickets').fill('Replace the core switch');
  check(await p.locator('.tk-title', { hasText: 'Replace the core switch' }).count() === 1, 'and it shows once in the hub, as that Service Desk ticket');

  // Manager can switch it off for the team; then the hub goes back to the manual flow.
  const nick = await ctx.newPage(); nick.on('pageerror', (e) => errs.push(e.message));
  // Managers get Take it too (not just the owner dropdown).
  await nick.goto(file + '?demo&as=nick#/tickets'); await nick.waitForSelector('h1');
  await nick.getByLabel('Search tickets').fill('Shared mailbox permissions');
  await nick.locator('.tk-title', { hasText: 'Shared mailbox permissions' }).first().click();
  await nick.waitForSelector('dialog[open]');
  check(await nick.locator('dialog[open]').getByRole('button', { name: 'Take it' }).count() === 1, 'the manager sees Take it on an unassigned ticket');
  await nick.keyboard.press('Escape');
  await nick.goto(file + '?demo&as=nick#/settings'); await nick.waitForSelector('h1');
  const sw = nick.getByLabel(/Let people save to Service Desk from the hub/);
  check(await sw.isChecked(), 'team switch is on by default');
  await sw.uncheck(); await nick.waitForTimeout(300);
  await openTicket('Shared mailbox permissions');
  await p.locator('dialog[open]').getByRole('button', { name: 'Log update' }).click();
  check(await p.getByRole('button', { name: 'Post to Service Desk as you' }).count() === 0 && await p.getByRole('button', { name: /Updated them another way|I updated the requester/ }).count() === 1, 'switched off: back to the manual flow');
  await sw.check(); await nick.waitForTimeout(200);

  // Profile menu has the connection.
  await p.keyboard.press('Escape'); await p.keyboard.press('Escape');
  console.log('errors', errs);
  if (errs.length) process.exitCode = 1;
  await b.close();
})();
