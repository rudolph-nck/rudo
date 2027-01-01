// Browser test: everything inside the ticket. As an analyst and as the manager: steps, Get approval (approve; not yet
// with a reason), Escalate (a decision, a higher priority, help getting an answer), ask to lower a priority, and the
// answers on the ticket and in the player. The desk switch is OFF throughout: this part stands on its own.
// Demo store only: "Service Desk" here is the demo's own log (window.__cwhDemoSd), and nothing is sent to it.
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const shots = process.env.TICKET_SHOTS; // a folder: the screenshots are saved there when it is set
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
const FEAT = 'inTicket,player';
const PROJ = 'hub-sp-migration', SD = 'SD:48149';

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1366, height: 768 } });
  const errs = [];
  const open = async (as, feat = FEAT, hash = 'mine', extra = '') => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(`${as}: ${e.message}`));
    await p.goto(`${file}?demo${extra}&feat=${feat}&as=${as}#/${hash}`);
    await p.waitForSelector('h1');
    await p.waitForTimeout(250);
    return p;
  };
  const again = async (p) => { await p.reload(); await p.waitForSelector('h1'); await p.waitForTimeout(300); };
  const lines = (p, user) => p.evaluate((u) => (localStorage.getItem('cwh.demo.changes.' + u) ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l)), user);
  const inject = (p, user, evs) => p.evaluate(([u, list]) => {
    const k = 'cwh.demo.changes.' + u;
    localStorage.setItem(k, (localStorage.getItem(k) ?? '') + list.map((e, n) => JSON.stringify({ id: `t-${Date.now()}-${n}`, ts: new Date().toISOString(), user: u, ...e })).join('\n') + '\n');
  }, [user, evs]);
  // The demo keeps its switches per browser profile, so another set of switches needs its own profile: same changes, copied over.
  const fresh = async (from, as, feat) => {
    const saved = await from.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith('cwh.demo.changes.')).map((k) => [k, localStorage.getItem(k)])));
    const c = await b.newContext({ viewport: { width: 1366, height: 768 } });
    const p = await c.newPage();
    p.on('pageerror', (e) => errs.push(`${as}: ${e.message}`));
    await p.goto(`${file}?demo&feat=${feat}&as=${as}#/mine`);
    await p.waitForSelector('h1');
    await p.evaluate((all) => { for (const [k, v] of Object.entries(all)) localStorage.setItem(k, v); }, saved);
    await again(p);
    return p;
  };
  const back = async (from, to) => { // bring what was saved in the other profile back
    const saved = await from.evaluate(() => Object.fromEntries(Object.keys(localStorage).filter((k) => k.startsWith('cwh.demo.changes.')).map((k) => [k, localStorage.getItem(k)])));
    await to.evaluate((all) => { for (const [k, v] of Object.entries(all)) localStorage.setItem(k, v); }, saved);
    await from.context().close();
  };
  const sdLog = (p) => p.evaluate(() => (window.__cwhDemoSd ?? []).slice());
  const shot = async (p, name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await p.screenshot({ path: path.join(shots, name + '.png') }); } };
  const dark = async (p, on) => { await p.evaluate((d) => { document.documentElement.dataset.theme = d ? 'dark' : 'light'; }, on); await p.waitForTimeout(120); };
  const tk = (p) => p.locator('[data-testid=ticket-inline]');
  const asks = async (p, user, need) => (await lines(p, user)).filter((e) => e.type === 'ask.add' && e.data.escalation && e.data.escalation.need === need);
  const answer = async (p, need, key, text) => {
    const box = p.locator(`[data-testid=it-answer][data-need=${need}]`).first();
    if (text) await box.locator('[data-testid=it-answer-text]').fill(text);
    await box.locator(`[data-testid=it-answer-${key}]`).click();
    await p.waitForTimeout(350);
  };

  // ---- a clean demo
  let w = await open('wes');
  await w.evaluate(() => { Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)); sessionStorage.clear(); });
  await again(w);
  await w.evaluate(() => localStorage.setItem('cwh.demo.sdConnected', '1'));
  await again(w);
  check(await w.locator('[data-testid=pl-stage]').getAttribute('data-item') === PROJ, 'the analyst’s player is on their project');

  // ---- steps: type, Enter, tick
  check(await tk(w).locator('[data-testid=it-steps]').count() === 1, 'the ticket beside the player has Steps');
  check(/None yet/.test(await tk(w).locator('[data-testid=it-steps-count]').innerText()), 'with none yet it says so');
  check(await w.locator('[data-testid=pl-steps]').count() === 0, 'and the player says nothing about steps');
  check(await tk(w).locator('[data-testid=it-need-bar]').count() === 1, 'the bar at the foot: Get approval, Escalate, Ask a teammate, Hand off');
  await shot(w, 'ticket-no-steps-1366-light');
  await dark(w, true); await shot(w, 'ticket-no-steps-1366-dark'); await dark(w, false);

  const add = async (t) => { await tk(w).locator('[data-testid=it-step-new]').fill(t); await w.keyboard.press('Enter'); await w.waitForTimeout(200); };
  await add('Copy the pilot folder');
  await add('Check the permissions match');
  await add('Ask the department to open three files');
  await add('Card 4111 1111 1111 1111 noted by mistake');
  await add('Switch the shortcut over');
  check(await tk(w).locator('[data-testid=it-step]').count() === 5, 'five steps, each added with Enter');
  check(await tk(w).locator('[data-testid=it-step-new]').inputValue() === '', 'the box clears for the next one');
  check(!/4111 1111/.test(await tk(w).locator('[data-testid=it-steps]').innerText()) && /••••1111/.test(await tk(w).locator('[data-testid=it-steps]').innerText()), 'a long number typed into a step is masked');
  await tk(w).locator('[data-testid=it-step] input').nth(0).check(); await w.waitForTimeout(150);
  await tk(w).locator('[data-testid=it-step] input').nth(1).check(); await w.waitForTimeout(200);
  check(/2 of 5 done/.test(await tk(w).locator('[data-testid=it-steps-count]').innerText()), 'tick two: the ticket says 2 of 5 done');
  check(/2 of 5/.test(await w.locator('[data-testid=pl-steps]').innerText()), 'and the player shows “2 of 5”');
  let ev = (await lines(w, 'wes')).filter((e) => e.type === 'item.update' && e.data.step);
  check(ev.length === 7 && ev.every((e) => Object.keys(e.data).join() === 'step'), 'each change is its own small event (five adds, two ticks)');
  check(ev.filter((e) => e.data.step.op === 'add').every((e) => e.data.step.text.length <= 80 && !/\d{8,}/.test(e.data.step.text)), 'what is saved is short and masked');
  check((await sdLog(w)).length === 0, 'nothing went to Service Desk');
  await shot(w, 'ticket-steps-1366-light');
  await dark(w, true); await shot(w, 'ticket-steps-1366-dark'); await dark(w, false);

  // ---- two people at once: the manager adds a step from another tab while the analyst ticks one
  await inject(w, 'nick', [{ type: 'item.update', item: PROJ, data: { step: { id: 'st-from-nick', op: 'add', text: 'Tell the department head' } } }]);
  await tk(w).locator('[data-testid=it-step] input').nth(2).check(); await w.waitForTimeout(200);
  await again(w);
  check(await tk(w).locator('[data-testid=it-step]').count() === 6, 'saved by two people at once: both are there (six steps)');
  check(/3 of 6 done/.test(await tk(w).locator('[data-testid=it-steps-count]').innerText()), 'and the tick made at the same moment was kept');
  await tk(w).locator('[data-testid=it-step] input').nth(2).uncheck(); await w.waitForTimeout(150);
  await tk(w).locator('[data-step=st-from-nick] .it-x').evaluate((el) => el.click()); await w.waitForTimeout(200);
  check(/2 of 5 done/.test(await tk(w).locator('[data-testid=it-steps-count]').innerText()), 'untick and remove work too');

  // ---- Done mentions what is left, and doesn't block
  await w.locator('[data-testid=pl-done-btn]').click(); await w.waitForTimeout(200);
  check(/3 steps still open\. You can finish anyway\./.test(await w.locator('[data-testid=pl-steps-left]').innerText()), 'Done: “3 steps still open. You can finish anyway.”');
  check(await w.locator('[data-testid=pl-done] [data-testid=pl-send]').isEnabled(), 'and the button to finish is not blocked');
  await w.keyboard.press('Escape'); await w.waitForTimeout(150);
  if (await w.locator('[data-testid=pl-done]').count()) await w.locator('[data-testid=pl-done] button', { hasText: /Cancel|Back|Not yet/ }).first().click();

  // ---- bigger than a checklist: the existing route
  check(/split it into tasks/.test(await tk(w).locator('[data-testid=it-steps-note]').innerText()), 'a project offers Split into tasks');
  await tk(w).locator('[data-testid=it-bigger]').click(); await w.waitForTimeout(250);
  check(await w.locator('.modal', { hasText: /Split/ }).count() >= 1, 'and it opens the existing Split into tasks');
  await w.keyboard.press('Escape'); await w.waitForTimeout(200);

  // ---- Get approval: the manager by default, one line, send
  await tk(w).locator('[data-testid=it-approval]').click();
  check(await tk(w).locator('[data-testid=it-who-nick]').getAttribute('aria-checked') === 'true', 'Get approval: the manager is picked by default');
  check(await tk(w).locator('[data-testid=it-who-wes]').count() === 0, 'you can’t pick yourself');
  check(await tk(w).locator('[data-testid=it-send]').isDisabled(), 'Send waits for the one line');
  check(/not a Service Desk change approval/.test(await tk(w).locator('[data-testid=it-form-note]').innerText()), 'it says a yes here is not a Service Desk change approval');
  await tk(w).locator('[data-testid=it-line]').fill('Move the Lending share this Thursday evening, so nobody is in it');
  await tk(w).locator('[data-testid=it-send]').dblclick(); await w.waitForTimeout(400);
  let sent = await asks(w, 'wes', 'approval');
  check(sent.length === 1 && sent[0].data.to === 'nick', 'pressed twice: one request, to the manager');
  check(/Waiting for Nick to approve/.test(await tk(w).locator('[data-testid=it-waiting]').innerText()), 'the ticket says “Waiting for Nick to approve”');
  check(/Keep going meanwhile, or press Stuck/.test(await tk(w).locator('[data-testid=it-waiting]').innerText()), 'and that you can keep going or press Stuck');
  check(await w.locator('[data-testid=pl-stage] [data-testid=pl-controls]').count() === 1, 'the player is not blocked while it waits');
  await tk(w).locator('[data-testid=it-approval]').click();
  await tk(w).locator('[data-testid=it-line]').fill('again');
  check(await tk(w).locator('[data-testid=it-send]').isDisabled() && /already asked/.test(await tk(w).locator('[data-testid=it-where]').innerText()), 'asking the same thing twice is stopped: it’s already waiting');
  await w.keyboard.press('Escape');

  // ---- an analyst can't approve their own request
  check(await tk(w).locator('[data-testid=it-answer]').count() === 0, 'the asker gets no Approve button');
  await inject(w, 'wes', [{ type: 'ask.update', item: PROJ, data: { id: sent[0].data.id, status: 'done', note: 'Approved', decision: { verdict: 'yes' } } }]);
  await again(w);
  check(await tk(w).locator('[data-testid=it-waiting]').count() === 1 && await tk(w).locator('[data-testid=it-answered]').count() === 0, 'an approval typed into the asker’s own file is refused: still waiting');

  // ---- the manager: Approve
  let n = await open('nick');
  check(await n.locator('[data-testid=pl-requests] [data-testid=pl-request-row]').count() === 1, 'the manager’s player lists it under “Waiting on your answer”');
  await n.locator('[data-testid=pl-request-row]').first().click(); await n.waitForTimeout(300);
  let box = n.locator('[data-testid=it-answer][data-need=approval]').first();
  check(/Wes needs your OK/.test(await box.innerText()) && /Thursday evening/.test(await box.innerText()), 'opened: who asks, and their line');
  check(await box.locator('[data-testid=it-answer-yes]').innerText() === 'Approve' && await box.locator('[data-testid=it-answer-no]').innerText() === 'Not yet', 'two buttons: Approve and Not yet');
  await shot(n, 'manager-approve-1366-light');
  await answer(n, 'approval', 'yes', 'Fine. Tell Lending first.');
  check(await n.locator('[data-testid=it-answer][data-need=approval]').count() === 0, 'Approve: it leaves the manager’s list');
  check((await sdLog(n)).length === 0, 'approving sent nothing to Service Desk');
  await n.close();

  await again(w);
  check(/Nick approved/.test(await tk(w).locator('[data-testid=it-answered]').innerText()) && /Tell Lending first/.test(await tk(w).locator('[data-testid=it-answered]').innerText()), 'the answer shows on the ticket');
  check(/Nick approved/.test(await w.locator('[data-testid=pl-answer]').innerText()), 'and in the player');
  await shot(w, 'analyst-approved-1366-light');
  await w.locator('[data-testid=pl-answer-ok]').click(); await w.waitForTimeout(150);
  check(await w.locator('[data-testid=pl-answer]').count() === 0, 'Got it puts the line away');

  // ---- Not yet, with a reason (and the work needs a change record)
  await tk(w).locator('[data-testid=it-approval]').click();
  await tk(w).locator('[data-testid=it-line]').fill('Turn off the old share the same night');
  await tk(w).locator('[data-testid=it-change]').check();
  check(/change record/.test(await tk(w).locator('[data-testid=it-form-note]').innerText()) && /Service Desk, not here/.test(await tk(w).locator('[data-testid=it-form-note]').innerText()), 'ticking “needs a change record” says it happens in Service Desk, not here');
  await tk(w).locator('[data-testid=it-send]').click(); await w.waitForTimeout(350);
  n = await open('nick');
  await n.locator('[data-testid=pl-request-row]').first().click(); await n.waitForTimeout(300);
  check(/change record/.test(await n.locator('[data-testid=it-answer] [data-testid=it-change-note]').innerText()), 'the manager sees it needs a change record');
  await n.locator('[data-testid=it-answer] [data-testid=it-answer-no]').click(); await n.waitForTimeout(200);
  check(await n.locator('[data-testid=it-answer-problem]').count() === 1 && await n.locator('[data-testid=it-answer]').count() === 1, 'Not yet without a reason is not sent: it asks for one line');
  await answer(n, 'approval', 'no', 'Keep the old share a week, in case.');
  check(await n.locator('[data-testid=it-answer][data-need=approval]').count() === 0, 'Not yet with the reason goes');
  await n.close();
  await again(w);
  const notYet = tk(w).locator('[data-testid=it-answered][data-verdict=no]');
  check(/Nick said not yet/.test(await notYet.innerText()) && /Keep the old share a week/.test(await notYet.innerText()), 'the ticket shows “Nick said not yet” with the reason');
  check(/Nick said not yet/.test(await w.locator('[data-testid=pl-answer]').innerText()), 'and so does the player');
  check(await w.locator('[data-testid=pl-stuck-btn], [data-testid=pl-controls] button:has-text("Stuck")').count() >= 1, 'Stuck is there if the work can’t go on');
  await w.locator('[data-testid=pl-answer-ok]').click();

  // ---- Escalate: a decision goes to the manager
  await tk(w).locator('[data-testid=it-escalate]').click();
  check(await tk(w).locator('.it-chips').first().locator('button').count() === 5, 'Escalate: one tap for what’s needed (five choices)');
  await tk(w).locator('[data-testid=it-need-pick-decision]').click();
  check(/Goes to Nick/.test(await tk(w).locator('[data-testid=it-where]').innerText()), 'a decision goes to the manager');
  await tk(w).locator('[data-testid=it-need-pick-answer]').click();
  check(/Goes to Trey on support first/.test(await tk(w).locator('[data-testid=it-where]').innerText()), 'help getting an answer goes to the dispatcher first');
  await tk(w).locator('[data-testid=it-need-pick-priority]').click();
  check(/answer or force the priority/.test(await tk(w).locator('[data-testid=it-where]').innerText()), 'a higher priority goes to the manager, who can answer or force it');
  await tk(w).locator('[data-testid=it-need-pick-decision]').click();
  await tk(w).locator('[data-testid=it-line]').fill('Keep the old drive letters, or move everyone to links?');
  await tk(w).locator('[data-testid=it-send]').click(); await w.waitForTimeout(350);
  check((await asks(w, 'wes', 'decision')).length === 1 && (await asks(w, 'wes', 'decision'))[0].data.to === 'nick', 'sent: one escalation, to the manager');
  check(/Waiting for a decision from Nick/.test(await tk(w).locator('[data-testid=it-waiting]').innerText()), 'the ticket says who it is waiting for');

  // ---- the SD ticket: steps, no split, a higher priority and help getting an answer
  await w.locator('[data-testid=pl-next-row]', { hasText: 'Mailbox' }).click(); await w.waitForTimeout(300);
  if (await w.locator('[data-testid=pl-play-now]').count()) { await w.locator('[data-testid=pl-play-now]').click(); await w.waitForTimeout(300); }
  check(await w.locator('[data-testid=pl-stage]').getAttribute('data-item') === SD, 'now on a Service Desk ticket');
  await add('Check the archive policy');
  check(await tk(w).locator('[data-testid=it-step]').count() === 1, 'a Service Desk ticket takes steps too');
  check(/isn’t split/.test(await tk(w).locator('[data-testid=it-steps-note]').innerText()) && /Wrike project/.test(await tk(w).locator('[data-testid=it-steps-note]').innerText()), 'bigger than a checklist: open it as a Wrike project; a Service Desk ticket isn’t split');
  check((await sdLog(w)).length === 0, 'the step stayed in the hub: nothing went to Service Desk');
  await tk(w).locator('[data-testid=it-escalate]').click();
  await tk(w).locator('[data-testid=it-need-pick-priority]').click();
  await tk(w).locator('[data-testid=it-line]').fill('Finance can’t send month-end statements');
  await tk(w).locator('[data-testid=it-send]').click(); await w.waitForTimeout(350);
  await tk(w).locator('[data-testid=it-escalate]').click();
  await tk(w).locator('[data-testid=it-need-pick-answer]').click();
  await tk(w).locator('[data-testid=it-line]').fill('The mail host hasn’t replied since Tuesday');
  await tk(w).locator('[data-testid=it-send]').click(); await w.waitForTimeout(350);
  check((await asks(w, 'wes', 'answer'))[0]?.data.to === 'trey', 'help getting an answer went to the dispatcher');
  const pr = (await asks(w, 'wes', 'priority'))[0];
  check(pr?.data.to === 'nick' && pr.data.escalation.priority === 'P2', 'a higher priority (P3 to P2) went to the manager');
  check(!(await lines(w, 'wes')).some((e) => e.type === 'item.reprioritize' || e.type === 'item.expedite'), 'the analyst changed no priority themselves');
  check(await tk(w).locator('[data-testid=it-force]').count() === 0, 'and has no Force priority');
  await shot(w, 'analyst-sd-waiting-1366-light');

  // ---- the dispatcher: sends the "answer" one on to the manager
  const t = await open('trey');
  check(await t.locator('[data-testid=pl-request-row]').count() === 1, 'the dispatcher has the request for help getting an answer');
  await t.locator('[data-testid=pl-request-row]').first().click(); await t.waitForTimeout(300);
  check(await t.locator('[data-testid=it-answer][data-need=answer] [data-testid=it-answer-pass]').innerText() === 'Send it to Nick', 'they can chase it, answer it, or send it to the manager');
  await answer(t, 'answer', 'pass');
  check((await asks(t, 'trey', 'answer')).some((e) => e.data.to === 'nick'), 'Send it to Nick: the manager has it now');
  await t.close();

  // ---- the manager answers: the decision, the priority (yes), the passed-on one; from the list on My work, player off
  n = await fresh(w, 'nick', 'inTicket');
  check(await n.locator('[data-testid=player]').count() === 0, 'this profile has the player off and the desk off');
  check(await n.locator('.dk-escs [data-testid=it-answer]').count() === 3, 'player off, desk off: My work lists the three waiting on the manager');
  check(/Asked from a ticket/.test(await n.locator('#dk-escs-h').innerText()), 'under “Asked from a ticket”');
  await shot(n, 'manager-list-1366-light');
  await dark(n, true); await shot(n, 'manager-list-1366-dark'); await dark(n, false);
  await answer(n, 'decision', 'done', 'Links. Drop the letters.');
  const pbox = n.locator('[data-testid=it-answer][data-need=priority]').first();
  check(/P3 to P2/.test(await pbox.innerText()) && await pbox.locator('[data-testid=it-force]').count() === 1, 'the priority one shows P3 to P2, and the manager has Force priority as now');
  check(await pbox.locator('[data-testid=it-answer-yes]').innerText() === 'Make it P2' && await pbox.locator('[data-testid=it-answer-no]').innerText() === 'Keep it at P3', 'or: Make it P2 / Keep it at P3');
  await answer(n, 'priority', 'yes', '');
  const re = (await lines(n, 'nick')).filter((e) => e.type === 'item.reprioritize' && e.item === SD);
  check(re.length === 1 && re[0].data.priority === 'P2' && /Wes asked/.test(re[0].data.reason), 'Make it P2: the hub’s own priority change, with the asker’s reason');
  await answer(n, 'answer', 'done', 'I rang their account manager. Reply due today.');
  check(await n.locator('[data-testid=it-answer]').count() === 0, 'all three answered: the list is empty');
  await back(n, w);

  await again(w);
  check(/P2/.test(await tk(w).locator('.dw-inline-head, .modal-head, header').first().innerText()), 'the ticket is P2 now');
  const got = await tk(w).locator('[data-testid=it-answered]').allInnerTexts();
  check(got.some((x) => /Nick made it P2/.test(x)), 'the ticket shows “Nick made it P2”');
  check(got.some((x) => /account manager/.test(x)), 'and the manager’s answer to the one the dispatcher passed on');
  check(await w.locator('[data-testid=pl-answers] [data-testid=pl-answer-row]').count() >= 1, 'the player lists “Answers for you”');
  check((await w.locator('[data-testid=pl-answers]').innerText()).includes('Nick answered'), 'with the decision on the other item');

  // ---- ask to lower a priority; the manager keeps it
  await tk(w).locator('[data-testid=it-escalate]').click();
  await tk(w).locator('[data-testid=it-need-pick-lower]').click();
  await tk(w).locator('[data-testid=it-line]').fill('Finance found a workaround');
  await tk(w).locator('[data-testid=it-send]').click(); await w.waitForTimeout(350);
  const lo = (await asks(w, 'wes', 'lower'))[0];
  check(lo?.data.to === 'nick' && lo.data.escalation.priority === 'P3' && lo.data.note === 'Finance found a workaround', 'ask to lower: P2 to P3 with the reason, to the manager');
  n = await open('nick');
  await n.locator('[data-testid=pl-request-row]').first().click(); await n.waitForTimeout(300);
  const lbox = n.locator('[data-testid=it-answer][data-need=lower]').first();
  check(await lbox.locator('[data-testid=it-answer-yes]').innerText() === 'Lower it to P3' && await lbox.locator('[data-testid=it-answer-no]').innerText() === 'Keep it at P2', 'the manager approves or keeps');
  await answer(n, 'lower', 'no', 'Month-end: keep it.');
  check(!(await lines(n, 'nick')).some((e) => e.type === 'item.reprioritize' && e.item === SD && e.data.priority === 'P3'), 'Keep: the priority did not change');
  await n.close();
  await again(w);
  check((await tk(w).locator('[data-testid=it-answered]').allInnerTexts()).some((x) => /kept the priority/.test(x) && /Month-end/.test(x)), 'the ticket shows it was kept, and why');

  // ---- nothing here touched Service Desk
  check((await sdLog(w)).length === 0, 'start to finish, nothing was sent to Service Desk');

  // ---- switched off: the ticket is as before
  const off = await fresh(w, 'wes', 'player');
  check(await off.locator('[data-testid=it-steps], [data-testid=it-need], [data-testid=it-reqs], [data-testid=pl-steps], [data-testid=pl-requests], [data-testid=pl-answers], [data-testid=pl-answer]').count() === 0, 'switch off: no steps, no bar, no requests, nothing in the player');
  await off.context().close();
  const offN = await fresh(w, 'nick', 'todos');
  check(await offN.locator('.dk-escs, [data-testid=it-answer]').count() === 0, 'switch off, as the manager: no list either');
  await offN.context().close();

  check(errs.length === 0, `no page errors${errs.length ? ': ' + errs.join(' | ') : ''}`);
  await b.close();
})().catch((e) => { console.log('FAIL', e.message.split('\n')[0]); process.exit(1); });
