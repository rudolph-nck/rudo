// Browser test: the Team room (posts, mentions, reactions, replies, taking a post down), presence and your own
// status, the unread badge, and pasting the Wrike sprint folder names into Settings.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('dialog', (d) => d.accept());
  await p.goto(file + '?demo&as=nick');
  await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));

  // Wes posts a win that mentions Michael
  await p.goto(file + '?demo&as=wes#/room'); await p.reload(); await p.waitForSelector('[data-testid="team-room"]');
  check(await p.locator('[data-testid="roster"] li').count() >= 6, 'everyone is in Who’s around');
  check(/Busy · On a vendor call/.test(await p.locator('[data-testid="roster-trey"]').innerText()), 'a teammate’s status and message show');
  await p.getByRole('radio', { name: /Win/ }).first().click();
  await p.getByLabel('Write a post').fill('Cutover went clean. Thanks @Michael for the runbook! Test card 4111 1111 1111 1111');
  await p.locator('[data-testid="feed-post"]').click(); await p.waitForTimeout(400);
  const first = p.locator('[data-testid="feed-card"]').first();
  check(/Win/.test(await first.innerText()) && /@Michael/.test(await first.innerText()), 'the post shows as a win with the mention');
  check(!/4111 1111 1111 1111/.test(await first.innerText()), 'card numbers are masked');

  // Michael sees it as new, reacts and replies; can't take Wes's post down
  await p.goto(file + '?demo&as=michael#/mine'); await p.reload(); await p.waitForSelector('.sidebar');
  const badge = p.locator('.sidebar [data-section="room"] .count');
  check(await badge.count() === 1, 'the Team menu shows something new for Michael');
  await p.locator('.sidebar [data-section="room"]').click(); await p.waitForSelector('[data-testid="feed-card"]');
  const card = p.locator('[data-testid="feed-card"]').first();
  check(await card.getByRole('button', { name: 'Take this post down' }).count() === 0, 'an analyst can’t take down someone else’s post');
  await card.getByRole('button', { name: 'Add a reaction' }).click();
  await card.getByRole('menuitem', { name: 'React 🎉' }).click(); await p.waitForTimeout(300);
  check(/🎉 1/.test(await card.innerText()), 'a reaction counts');
  await card.getByRole('button', { name: 'Reply' }).click();
  await card.getByLabel('Write a reply').fill('Happy to help');
  await card.getByLabel('Write a reply').press('Control+Enter'); await p.waitForTimeout(400);
  check(/Happy to help/.test(await card.innerText()), 'Ctrl+Enter sends a reply');
  check(await badge.count() === 0, 'opening the room clears the badge');

  // Michael sets his status: Do not disturb with a message
  check(await p.locator('[data-testid="my-status"]').getByRole('radio').count() === 0, 'the status editor stays shut until asked for');
  await p.locator('[data-testid="status-edit"]').click();
  await p.locator('[data-testid="my-status"]').getByRole('radio', { name: /Do not disturb/ }).click(); await p.waitForTimeout(300);
  await p.getByLabel('Status message').fill('Heads down on the Fiserv cert');
  await p.locator('[data-testid="status-save"]').click(); await p.waitForTimeout(400);
  check(/Do not disturb · Heads down on the Fiserv cert/.test(await p.locator('[data-testid="roster-michael"]').innerText()), 'your own status and message show in the list');
  await p.reload(); await p.waitForSelector('[data-testid="roster-michael"]'); await p.waitForTimeout(500);
  check(/Do not disturb/.test(await p.locator('[data-testid="roster-michael"]').innerText()), 'the status is kept after a reload');
  await p.locator('.topbar .me-btn').click();
  check(await p.locator('.profile-menu [data-testid="my-status"]').count() === 1, 'the profile menu has the status switch');
  await p.keyboard.press('Escape');

  // Nick (manager) can take a post down; the audit log keeps it
  await p.goto(file + '?demo&as=nick#/room'); await p.waitForSelector('[data-testid="feed-card"]');
  await p.locator('[data-testid="feed-card"]').first().getByRole('button', { name: 'Take this post down' }).click(); await p.waitForTimeout(400);
  check(await p.getByText(/Post taken down by Nick/).count() === 1, 'the manager can take a post down');
  await p.goto(file + '?demo&as=nick#/audit'); await p.waitForTimeout(600);
  check(/posted in the team room/.test(await p.locator('main').innerText()), 'the audit log keeps the post');

  // Sprint names and numbers from the Wrike folders
  // The pasted folders carry real dates, so pin the page's clock inside the last one (this check used to fail
  // on any day outside Dec 15-28).
  await p.clock.setFixedTime(new Date('2026-12-20T15:00:00'));
  await p.goto(file + '?demo&as=nick#/settings/sprints'); await p.waitForSelector('[data-testid="sprint-paste"]');
  await p.locator('[data-testid="sprint-paste"]').fill('Sprint 24 Farming (11-17 - 11-30)\nSprint 25 Expansion Pack (12-01 - 12-14)\nSprint 26 Invulnerability (12-15 - 12-28)');
  check(await p.locator('[data-testid="sprint-paste-preview"] tbody tr').count() === 3, 'the paste is previewed line by line');
  const lineUp = p.getByRole('button', { name: 'Line up with Wrike' });
  if (await lineUp.count()) { await lineUp.click(); await p.waitForTimeout(400); }
  check(await p.getByText('Lines up').count() === 3, 'after lining up, every line matches a hub sprint');
  await p.locator('[data-testid="sprint-paste-save"]').click(); await p.waitForTimeout(400);
  await p.goto(file + '?demo&as=nick#/sprint'); await p.waitForSelector('h1');
  check(/Sprint 26 · Invulnerability/.test(await p.locator('h1').innerText()), `the Sprint page shows Wrike’s number and name (${await p.locator('h1').innerText()})`);

  // Point at a ticket: "Discuss in the Team room" starts a post with its number, which becomes a link to the ticket.
  await p.goto(file + '?demo&as=nick#/tickets'); await p.waitForSelector('h1');
  await p.getByLabel('Search tickets').fill('Shared mailbox permissions');
  await p.locator('.tk-title', { hasText: 'Shared mailbox permissions' }).first().click(); await p.waitForSelector('dialog[open]');
  await p.locator('[data-testid=discuss-in-room]').click();
  await p.waitForSelector('[data-testid=team-room]');
  check(/^#48199 $/.test(await p.getByLabel('Write a post').inputValue()), 'Discuss in the Team room starts a post with the ticket number');
  await p.getByLabel('Write a post').fill('#48199 still waiting on Lending, can someone chase it? Also INC-99999 is not ours.');
  await p.locator('[data-testid=feed-post]').click(); await p.waitForTimeout(400);
  const ref = p.locator('[data-testid=feed-card]').first().locator('[data-testid=ticket-ref]');
  check(await ref.count() === 1 && /#48199 Shared mailbox/.test(await ref.innerText()), 'the ticket number in the post links to the ticket (an unknown number stays plain text)');
  await ref.click(); await p.waitForSelector('dialog[open]');
  check(/Shared mailbox permissions/.test(await p.locator('dialog[open]').innerText()), 'clicking it opens the ticket');
  await p.keyboard.press('Escape');

  check(errs.length === 0, `no page errors ${errs.join(' | ')}`);
  await b.close();
})();
