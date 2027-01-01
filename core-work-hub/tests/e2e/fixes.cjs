// Browser test: Remember the fix (behind the "fixes" switch). Close a ticket with a fix, open a similar one and see
// it: on Intake and in the ticket beside the player. Then correct it, a P1 that uses the owner's line once, a
// skipped line, the switch off, and the player off. Demo data only; the pretend Service Desk's log is window.__cwhDemoSd.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
const SHOTS = process.env.FIXES_SHOTS; // a folder: also save screenshots there (FIXES_SCHEME=dark for the dark ones)
const lib = require('./player-lib.cjs');

(async () => {
  const b = await chromium.launch();
  const errs = [];
  const size = { width: 1366, height: 768 };
  const { ctx, p } = await lib.openHub(b, { size, scheme: process.env.FIXES_SCHEME || 'light', onError: (e) => { errs.push(e.message); console.log('     pageerror:', e.message.slice(0, 300)); } });
  const open = async (who, view = 'mine', wait = 'h1') => { await p.goto(`${file}?demo&as=${who}#/${view}`); await p.reload(); await p.waitForSelector(wait); await p.waitForTimeout(300); };
  const events = (who) => p.evaluate((u) => (localStorage.getItem('cwh.demo.changes.' + u) ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l)), who);
  const fixesBy = async (who) => (await events(who)).filter((e) => e.type === 'item.comment' && e.data.fix === true);
  const sdLog = () => p.evaluate(() => window.__cwhDemoSd.map((x) => ({ ...x })));
  const setFeatures = (f) => p.evaluate((f) => { const c = JSON.parse(localStorage.getItem('cwh.demo.config')); c.features = { ...c.features, ...f }; localStorage.setItem('cwh.demo.config', JSON.stringify(c)); }, f);
  /** What the next sync does: Service Desk now says the ticket is closed. */
  const syncClosed = (id) => p.evaluate((id) => { const s = JSON.parse(localStorage.getItem('cwh.demo.snapshot')); const t = s.items.find((x) => x.source === 'SD' && x.source_id === id); t.source_status = 'Closed'; t.closed = new Date().toISOString(); localStorage.setItem('cwh.demo.snapshot', JSON.stringify(s)); }, id);
  const addEvents = (who, list) => p.evaluate(([u, list]) => { const k = 'cwh.demo.changes.' + u; localStorage.setItem(k, (localStorage.getItem(k) ?? '') + list.map((e, i) => JSON.stringify({ id: `fx-${Date.now()}-${i}`, ts: new Date(Date.now() + i).toISOString(), user: u, ...e })).join('\n') + '\n'); }, [who, list]);
  const playFromNext = async (text) => {
    await p.locator('[data-testid=pl-next-row]', { hasText: text }).click();
    if (await p.locator('[data-testid=pl-ask]').count()) await p.click('[data-testid=pl-play-now]');
    await p.waitForFunction((t) => document.querySelector('[data-testid=pl-title]')?.textContent.includes(t), text);
  };
  /** Open any ticket, closed ones too, through the hub's search. */
  const openTicket = async (number) => {
    await p.click('[aria-label="Search (Ctrl+K)"]');
    await p.fill('.palette input', number);
    await p.locator('.palette-list li', { hasText: `#${number}` }).first().dispatchEvent('mousedown');
    await p.waitForSelector('dialog[open]');
    await p.waitForTimeout(200);
  };
  const shot = async (name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };

  // ------------------------------------------------------------ seed the demo with the player and the new switch on
  await p.goto(`${file}?demo&feat=player,fixes&as=wes#/mine`);
  await p.waitForSelector('[data-testid=player]');
  await p.evaluate(() => localStorage.setItem('cwh.demo.sdConnected', '1'));
  await p.reload();
  await p.waitForSelector('[data-testid=player]');
  await p.evaluate(() => { window.__cwhDemoSd.length = 0; });

  // ------------------------------------------------------------ 1. close a ticket with a fix
  await playFromNext('Mailbox over quota');
  await p.click('[data-testid=pl-done-btn]');
  await p.waitForSelector('[data-testid=pl-done]');
  const line = p.locator('[data-testid=fx-line]');
  check(await line.isVisible() && (await p.locator('[data-testid=pl-message]').count()) === 1, 'Done has the message to the requester and, apart from it, a “What fixed it?” line');
  check(/What fixed it\?/.test(await p.locator('.fx-field .pl-label').innerText()) && /optional/i.test(await p.locator('.fx-field .pl-label').innerText()), 'it is labelled “What fixed it?” and marked optional');
  const hint = await p.locator('[data-testid=fx-hint]').innerText();
  check(/requester doesn’t see/.test(hint) && /No member details/.test(hint), 'the sheet says the requester doesn’t see it, with a quiet “No member details”');
  check((await line.getAttribute('maxlength')) === '200', 'it takes up to 200 characters');
  await line.fill('x'.repeat(260));
  check((await line.inputValue()).length === 200, 'typing past 200 stops at 200');
  const FIX = 'Archived the 2024 mail for account 123456789 and raised the quota';
  const MASKED = 'Archived the 2024 mail for account ••••6789 and raised the quota';
  await line.fill(FIX);
  const message = await p.locator('[data-testid=pl-message]').inputValue();
  await shot('done-sheet');
  await p.click('[data-testid=pl-send]');
  for (let i = 0; i < 40 && (await fixesBy('wes')).length < 1; i++) await p.waitForTimeout(50);
  const saved = await fixesBy('wes');
  check(saved.length === 1 && saved[0].item === 'SD:48149' && saved[0].data.text === MASKED, 'one change is saved for the team, with the account number masked');
  const log = await sdLog();
  check(log.length === 1 && log[0].action === 'status' && log[0].text.includes(message.trim().slice(0, 30)) && !log[0].text.includes('Archived'), 'Service Desk got the close with the requester’s message only: the fix is not in it');
  check(!(await events('wes')).some((e) => e.type !== 'item.comment' && JSON.stringify(e.data).includes('Archived')), 'the line is in that one change and nowhere else');

  // ------------------------------------------------------------ 2. a similar ticket: Intake
  await syncClosed('48149');
  await open('trey', 'triage');
  await p.locator('.q-btn', { hasText: 'Shared mailbox permissions' }).click();
  const sel = p.locator('.q-item.sel');
  await sel.locator('.seen-before').waitFor();
  const li = sel.locator('.seen-before li', { hasText: 'Mailbox over quota' });
  check((await li.count()) === 1 && (await li.locator('[data-testid=fx-under]').innerText()).includes(MASKED), 'Intake: Seen this before shows the fix under the similar ticket');
  check(/solved by Wes/.test(await li.innerText()), 'with who solved it and when, as before');
  check(!(await li.innerText()).includes('123456789'), 'the number stays masked');
  await sel.locator('.seen-before').scrollIntoViewIfNeeded();
  await shot('intake');
  // someone who didn't write it can read it, not change it
  await li.locator('button.linkish').click();
  await p.waitForSelector('dialog[open] [data-testid=fx-note]');
  check((await p.locator('dialog[open] [data-testid=fx-text]').innerText()) === MASKED && (await p.locator('dialog[open] [data-testid=fx-correct]').count()) === 0, 'a teammate sees the fix on the closed ticket, with no way to change it');
  await open('nick', 'triage');
  await p.locator('.q-btn', { hasText: 'Shared mailbox permissions' }).click();
  await p.locator('.q-item.sel .seen-before li', { hasText: 'Mailbox over quota' }).locator('button.linkish').click();
  await p.waitForSelector('dialog[open] [data-testid=fx-note]');
  check((await p.locator('dialog[open] [data-testid=fx-correct]').count()) === 1, 'the manager can correct it');

  // ------------------------------------------------------------ 3. the similar ticket, beside the player
  await addEvents('nick', [
    { type: 'item.grade', item: 'SD:48199', data: { bucket: 'Support', priority: 'P3', impact: 3, urgency: 3, effort: 2, system: 'm365', owner: 'wes' } },
    { type: 'item.move', item: 'SD:48199', data: { column: 'To Do' } },
  ]);
  await open('wes', 'mine', '[data-testid=player]');
  await playFromNext('Shared mailbox permissions');
  const beside = p.locator('.pl-ticket .seen-before li', { hasText: 'Mailbox over quota' });
  await beside.waitFor();
  check((await beside.locator('[data-testid=fx-under]').innerText()).includes(MASKED), 'the ticket beside the player shows the fix under the similar ticket, before the owner starts');
  await beside.scrollIntoViewIfNeeded();
  await shot('beside-player');

  // ------------------------------------------------------------ 4. an older closed ticket with no fix looks as it does now
  const others = await p.evaluate(() => [...document.querySelectorAll('.pl-ticket .seen-before li')].map((l) => ({ text: l.textContent, fix: !!l.querySelector('[data-testid=fx-under]') })));
  check(others.filter((o) => o.fix).length === 1, 'only the ticket with a saved fix has a line under it');
  await openTicket('48120'); // closed long ago, Cathy's
  check((await p.locator('dialog[open] [data-testid=fx-note]').count()) === 0, 'an old closed ticket with no fix (someone else’s) shows nothing new');
  await p.keyboard.press('Escape');

  // ------------------------------------------------------------ 5. the writer corrects it; the history keeps the change
  await beside.locator('button.linkish').click();
  await p.waitForSelector('dialog[open] [data-testid=fx-correct]');
  await p.click('dialog[open] [data-testid=fx-correct]');
  const BETTER = 'Archived the 2024 mail and turned on auto-archive for the shared inbox';
  check((await p.locator('[data-testid=fx-edit]').inputValue()) === MASKED, 'Correct it opens the line as it was saved');
  await p.fill('[data-testid=fx-edit]', BETTER);
  await p.click('[data-testid=fx-save]');
  await p.waitForFunction((t) => document.querySelector('dialog[open] [data-testid=fx-text]')?.textContent === t, BETTER);
  check(/Earlier wording \(1\)/.test(await p.locator('dialog[open] [data-testid=fx-earlier] summary').innerText()), 'the ticket says it was corrected and keeps the earlier wording');
  await p.locator('dialog[open] [data-testid=fx-earlier] summary').click();
  check((await p.locator('dialog[open] [data-testid=fx-earlier] li').innerText()).includes(MASKED), 'the earlier wording is still readable');
  const comments = await p.locator('dialog[open]').innerText();
  check(comments.includes(`What fixed it: ${MASKED}`) && comments.includes(`What fixed it (corrected): ${BETTER}`), 'both versions are in the ticket’s comment history');
  await p.locator('dialog[open] [data-testid=fx-note]').scrollIntoViewIfNeeded();
  await shot('corrected');
  check((await fixesBy('wes')).length === 2, 'the correction is a second change; the first one is not rewritten');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(300);
  check((await beside.locator('[data-testid=fx-under]').innerText()).includes(BETTER), 'Seen this before now shows the corrected line');

  // ------------------------------------------------------------ 6. a skipped line saves nothing
  await p.click('[data-testid=pl-done-btn]');
  await p.waitForSelector('[data-testid=pl-done]');
  check((await p.locator('[data-testid=fx-line]').inputValue()) === '', 'the line starts empty');
  const n0 = (await sdLog()).length;
  await p.click('[data-testid=pl-send]');
  for (let i = 0; i < 40 && (await sdLog()).length === n0; i++) await p.waitForTimeout(50);
  await p.waitForTimeout(300);
  check((await sdLog()).length === n0 + 1 && (await fixesBy('wes')).length === 2, 'Done with the line left empty closes the ticket and saves no fix');

  // ------------------------------------------------------------ 7. a P1: the owner's line is used once, nothing is asked twice
  await open('tabitha', 'mine', '[data-testid=player]');
  if (!(await p.locator('[data-testid=pl-title]').innerText()).includes('Intune')) await playFromNext('Intune compliance');
  await p.click('[data-testid=pl-done-btn]');
  await p.waitForSelector('[data-testid=pl-done]');
  check((await p.locator('[data-testid=pl-line]').count()) === 1 && (await p.locator('[data-testid=fx-line]').count()) === 0, 'on a P1 the sheet has the one line for the person on support and no second question');
  const shared = await p.locator('[data-testid=fx-shared]').innerText();
  check(/kept for the team/.test(shared) && /requester doesn’t see/.test(shared) && /No member details/.test(shared), 'it says the line is also kept for the team, and “No member details”');
  await p.fill('[data-testid=pl-line]', 'Re-pushed the compliance policy after fixing the assignment group 4111 1111 1111 1111');
  await shot('done-p1');
  await p.click('[data-testid=pl-send]');
  for (let i = 0; i < 40 && (await fixesBy('tabitha')).length < 1; i++) await p.waitForTimeout(50);
  const tf = await fixesBy('tabitha');
  const relays = (await events('tabitha')).filter((e) => e.type === 'ask.add' && e.data.relay);
  check(tf.length === 1 && tf[0].item === 'SD:48166' && tf[0].data.text === 'Re-pushed the compliance policy after fixing the assignment group ••••1111', 'the owner’s line is saved once as the fix, masked');
  check(relays.length === 1 && relays[0].data.relay.what === 'done', 'and it still goes to the person on support, once');

  // ------------------------------------------------------------ 8. switch off: exactly as before
  await setFeatures({ fixes: false });
  await open('wes', 'mine', '[data-testid=player]');
  await p.waitForSelector('.pl-ticket');
  await openTicket('48199');
  await p.waitForSelector('dialog[open] .seen-before');
  check((await p.locator('dialog[open] .seen-before li', { hasText: 'Mailbox over quota' }).count()) === 1 && (await p.locator('[data-testid=fx-under]').count()) === 0, 'switch off: Seen this before lists the ticket with no fix line');
  await p.keyboard.press('Escape');
  await openTicket('48149');
  check((await p.locator('[data-testid=fx-note]').count()) === 0, 'switch off: nothing about the fix on the ticket');
  await p.keyboard.press('Escape');
  if (await p.locator('[data-testid=pl-next-row]').count()) {
    await p.locator('[data-testid=pl-next-row]').first().click();
    if (await p.locator('[data-testid=pl-ask]').count()) await p.click('[data-testid=pl-play-now]');
    await p.waitForTimeout(300);
  }
  await p.click('[data-testid=pl-done-btn]');
  await p.waitForSelector('[data-testid=pl-done]');
  check((await p.locator('[data-testid=fx-line]').count()) === 0 && (await p.locator('[data-testid=fx-shared]').count()) === 0, 'switch off: Done does not ask');

  // ------------------------------------------------------------ 9. the player off, the switch on: the line is on the finished ticket
  await setFeatures({ fixes: true, player: false });
  await open('michael', 'mine');
  check((await p.locator('[data-testid=player]').count()) === 0, 'the player is off');
  await openTicket('48140');
  await p.waitForSelector('dialog[open] [data-testid=fx-note]');
  check((await p.locator('dialog[open] [data-testid=fx-edit]').count()) === 1 && /No member details/.test(await p.locator('dialog[open] [data-testid=fx-note]').innerText()), 'without the player, the owner of a finished ticket is offered the line on the ticket');
  await p.fill('dialog[open] [data-testid=fx-edit]', 'Swapped the disk and let the array rebuild');
  await shot('player-off');
  await p.click('dialog[open] [data-testid=fx-save]');
  await p.waitForSelector('dialog[open] [data-testid=fx-text]');
  check((await p.locator('dialog[open] [data-testid=fx-text]').innerText()) === 'Swapped the disk and let the array rebuild' && (await fixesBy('michael')).length === 1, 'saving it there records the fix');
  await p.keyboard.press('Escape');
  await open('trey', 'mine');
  await openTicket('48140');
  check((await p.locator('dialog[open] [data-testid=fx-text]').count()) === 1 && (await p.locator('dialog[open] [data-testid=fx-correct]').count()) === 0, 'a teammate reads it and can’t change it');

  check(errs.length === 0, `no page errors${errs.length ? ': ' + errs[0] : ''}`);
  await ctx.close();
  await b.close();
})().catch((e) => { console.log('FAIL crashed:', e.message); process.exitCode = 1; process.exit(); });
