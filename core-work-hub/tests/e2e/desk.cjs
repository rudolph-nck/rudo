// Browser test: the dispatcher's desk through a morning. A P1, three new tickets, a pasted Teams message, a nudge
// answered with a date, a nudge ignored, Escalate now and the manager's answer. Also: a nudge never takes the place of
// what an analyst is typing, pressing twice sends once, and it works with the player off.
// Demo store only: "Service Desk" here is the demo's own log (window.__cwhDemoSd).
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const shots = process.env.DESK_SHOTS; // a folder: the screenshots are saved there when it is set
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
const FEAT = 'desk,alerts,player,dispatch';
const W = 'SD:48149', W2 = 'SD:48088', M = 'SD:48118', PASTED = 'zebra-crossing printer tray 7 jams';

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1366, height: 768 } });
  const errs = [];
  const open = async (as, feat = FEAT, hash = 'mine', extra = '') => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(`${as}: ${e.message}`));
    await p.goto(`${file}?demo&desk=morning${extra}&feat=${feat}&as=${as}#/${hash}`);
    await p.waitForSelector('h1');
    return p;
  };
  const again = async (p) => { await p.reload(); await p.waitForSelector('h1'); await p.waitForTimeout(250); };
  const lines = (p, user) => p.evaluate((u) => (localStorage.getItem('cwh.demo.changes.' + u) ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l)), user);
  const inject = (p, user, evs) => p.evaluate(([u, list]) => {
    const k = 'cwh.demo.changes.' + u;
    localStorage.setItem(k, (localStorage.getItem(k) ?? '') + list.map((e, n) => JSON.stringify({ id: `t-${Date.now()}-${n}`, ts: new Date().toISOString(), user: u, ...e })).join('\n') + '\n');
  }, [user, evs]);
  const sdLog = (p) => p.evaluate(() => window.__cwhDemoSd.slice());
  const stage = (p) => p.locator('[data-testid=dk-stage]');
  const pick = async (p, key) => { await p.locator(`[data-testid=dk-row][data-key="${key}"]`).click(); await p.waitForTimeout(150); };
  const shot = async (p, name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await p.screenshot({ path: path.join(shots, name + '.png') }); } };

  // ---- a clean demo, connected to the demo's Service Desk
  let t = await open('trey');
  await t.evaluate(() => { Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)); sessionStorage.clear(); });
  await again(t);
  await t.evaluate(() => localStorage.setItem('cwh.demo.sdConnected', '1'));
  // Two of the team get stuck with no date to look again (what the player's Stuck sheet saves).
  await inject(t, 'wes', [{ type: 'item.ack', item: W, data: {} }, { type: 'item.update', item: W, data: { wait: { on: 'vendor' } } }, { type: 'item.ack', item: W2, data: {} }, { type: 'item.update', item: W2, data: { wait: { on: 'vendor' } } }]);
  await inject(t, 'michael', [{ type: 'item.ack', item: M, data: {} }, { type: 'item.update', item: M, data: { wait: { on: 'teammate' } } }]);
  await again(t);

  // ---- the screen
  check(await t.locator('[data-testid=desk]').count() === 1, 'on support: My work opens on the desk');
  check(/on support/i.test(await t.locator('[data-testid=dk-seat]').innerText()), 'it says why: you’re on support');
  check(/tickets only/.test(await t.locator('[data-testid=dk-note]').innerText()) && /mailbox or Teams/.test(await t.locator('[data-testid=dk-note]').innerText()), 'it says the hub shows tickets only and can’t see the core mailbox or Teams');
  check(await t.locator('[data-testid=dk-standing] li').count() >= 5, 'where everything stands: one line per person');
  check(!/\d+\s*(min|minutes|m)\b/i.test(await t.locator('[data-testid=dk-standing]').innerText()), 'no minutes anywhere in those lines');
  await shot(t, 'desk-1366-light');

  // ---- a P1 comes first
  check(await stage(t).getAttribute('data-card') === 'new' && /Online banking/.test(await t.locator('[data-testid=dk-title]').innerText()), 'the P1 that just came in plays first');
  check(/Urgent, just came in/i.test(await stage(t).innerText()), 'it says “Urgent, just came in”');
  check(/P1/.test(await t.locator('[data-testid=dk-pri]').innerText()), 'the hub suggests P1');
  check((await sdLog(t)).length === 0, 'nothing has gone to Service Desk before a button is pressed');
  check(await t.locator('[data-testid=first-reply] textarea').count() === 1, 'the first reply is there to read before it goes');
  await t.locator('[data-testid=dk-file]').dblclick(); // pressed twice
  await t.waitForTimeout(500);
  let log = await sdLog(t);
  check(log.filter((x) => x.action === 'note' && /48230/.test(x.rid)).length === 1, 'File it, pressed twice: one first reply on the P1, not two');
  check((await lines(t, 'trey')).filter((e) => e.type === 'item.grade' && e.item === 'SD:48230').length === 1, 'and it was filed once');
  check(await stage(t).getAttribute('data-item') !== 'SD:48230', 'the next one comes up by itself');

  // ---- three new tickets: file one, change the owner on one, fix one yourself
  await pick(t, 'new:SD:48211');
  await t.locator('[data-testid=dk-file]').click(); await t.waitForTimeout(400);
  check((await lines(t, 'trey')).some((e) => e.type === 'item.grade' && e.item === 'SD:48211'), 'a new ticket: File it and get next files it');

  await pick(t, 'new:SD:48207');
  await t.locator('[data-testid=dk-change]').click();
  const ownerSel = stage(t).locator('select').filter({ has: t.locator('option', { hasText: 'Cathy' }) }).last();
  await ownerSel.selectOption({ label: await ownerSel.locator('option', { hasText: 'Michael' }).first().innerText() });
  check(/Michael/.test(await t.locator('[data-testid=dk-owner]').innerText()), 'Change owner: the card shows the new owner');
  await t.locator('[data-testid=dk-file]').click(); await t.waitForTimeout(400);
  check((await lines(t, 'trey')).some((e) => e.type === 'item.grade' && e.item === 'SD:48207' && e.data.owner === 'michael'), 'and it is filed for them');

  await pick(t, 'new:SD:48190');
  const before = (await sdLog(t)).length;
  await t.locator('[data-testid=dk-fixed]').click();
  check(await t.locator('[data-testid=dk-fix-note]').count() === 1 && (await sdLog(t)).length === before, 'I fixed it myself: the closing note shows first, and nothing has been sent');
  await t.evaluate(() => localStorage.setItem('cwh.demo.sdRefuse', '1'));
  await t.locator('[data-testid=dk-fix-send]').click(); await t.waitForTimeout(400);
  check(/didn’t close it/.test(await t.locator('[data-testid=dk-reason]').innerText()) && await stage(t).getAttribute('data-item') === 'SD:48190', 'Service Desk refuses: the ticket stays and the reason shows');
  await t.evaluate(() => localStorage.setItem('cwh.demo.sdRefuse', '0'));
  await t.locator('[data-testid=dk-fix-send]').click(); await t.waitForTimeout(500);
  log = await sdLog(t);
  check(log.some((x) => /status|close/i.test(x.action) && /48190/.test(x.rid)), 'then it closes through Service Desk with the note');
  check(await stage(t).getAttribute('data-item') !== 'SD:48190', 'and the next one comes up');

  // ---- a pasted Teams message
  await t.locator('[data-testid=dk-add-btn]').click();
  await t.locator('[data-testid=dk-add-text]').fill(`${PASTED}\nsecond line`);
  await t.locator('[data-testid=dk-add-who]').fill('Dana Ortiz');
  await t.locator('[data-testid=dk-add-open]').click(); await t.waitForTimeout(300);
  const form = t.locator('dialog[open]').last();
  const values = await form.locator('input, textarea').evaluateAll((els) => els.map((e) => e.value).join(' | '));
  check(values.includes(PASTED) && values.includes('Dana Ortiz') && /teams message/i.test(values), 'Add one: the existing new-ticket form opens filled in (what was pasted, who asked, where from)');
  check(!(await sdLog(t)).some((x) => x.action === 'create'), 'no ticket is made until the form is saved');
  await t.keyboard.press('Escape'); await t.waitForTimeout(200);
  if (await t.locator('dialog[open]').count()) { await t.keyboard.press('Escape'); await t.waitForTimeout(200); }
  const tally = (await lines(t, 'trey')).filter((e) => e.type === 'interrupt.log').length;
  if (!(await t.locator('[data-testid=dk-add]').count())) await t.locator('[data-testid=dk-add-btn]').click();
  await t.locator('[data-testid=dk-add-text]').fill(PASTED);
  await t.locator('[data-testid=dk-handled]').dblclick(); await t.waitForTimeout(300);
  const after = await lines(t, 'trey');
  check(after.filter((e) => e.type === 'interrupt.log').length === tally + 1, 'Handled, no ticket (pressed twice): one more on the interruption count');
  check(after.filter((e) => e.type === 'interrupt.log').pop().data.kind === 'teams', 'counted as a Teams interruption');
  const everything = await t.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.demo.changes.') || k.startsWith('cwh.demo.presence.')).map((k) => localStorage.getItem(k)).join('\n'));
  check(!everything.includes('zebra-crossing'), 'the pasted words are nowhere in the shared files');

  // ---- an analyst is typing when the nudge arrives (the player, an item on, the Stuck sheet open)
  const w = await open('wes');
  for (let k = 0; k < 3 && await w.locator('[data-testid=pl-gotit]').count(); k++) { await w.locator('[data-testid=pl-gotit]').click(); await w.waitForTimeout(200); }
  if (await w.locator('[data-testid=pl-start]').count()) { await w.locator('[data-testid=pl-start]').click(); await w.waitForTimeout(400); }
  if (await w.locator('[data-testid=pl-resume]').count()) { await w.locator('[data-testid=pl-resume]').click(); await w.waitForTimeout(300); }
  await w.locator('[data-testid=pl-stuck-btn]').click();
  const typed = w.locator('.pl-sheet input.pl-input:not([type=date]), .pl-sheet textarea').first();
  await typed.click(); await typed.pressSequentially('waiting on the firmware');
  const onItem = await w.locator('[data-testid=pl-stage]').getAttribute('data-item');

  // ---- Keep it moving: nudge Wes (pressed twice), nudge Michael
  await pick(t, `push:${W}`);
  check(await stage(t).getAttribute('data-card') === 'push' && /Needs a push/i.test(await stage(t).innerText()), 'a stuck ticket with no date is under Needs a push');
  check(/never pops up over their work/.test(await stage(t).innerText()), 'the card says the nudge never pops up over their work');
  await t.locator('[data-testid=dk-nudge]').dblclick(); await t.waitForTimeout(300);
  const nudgesW = (await lines(t, 'trey')).filter((e) => e.type === 'ask.add' && e.item === W && e.data.nudge);
  check(nudgesW.length === 1, 'Nudge, pressed twice: one nudge sent');
  check(await t.locator('[data-testid=dk-nudge]').isDisabled(), 'the button then says they’ve been nudged');
  check(await t.locator('[data-testid=dk-waiting]').count() === 1 && /Wes/.test(await t.locator('[data-testid=dk-waiting]').innerText()), 'Nudged and waiting lists it');
  await pick(t, `push:${M}`);
  await t.locator('[data-testid=dk-nudge]').click(); await t.waitForTimeout(300);

  // ---- Wes, still typing: the nudge did not take the place of his sheet
  await w.waitForFunction(() => document.querySelectorAll('[data-testid=pl-nudge-row]').length > 0, null, { timeout: 15000 }); // it arrives by itself, from the other window
  await typed.pressSequentially(' update');
  check(await typed.inputValue() === 'waiting on the firmware update', 'the analyst’s typing is untouched when the nudge arrives');
  check(await w.locator('[data-testid=pl-stage]').getAttribute('data-card') !== 'nudge' && await w.locator('[data-testid=pl-stage]').getAttribute('data-item') === onItem, 'the item that is on stays on: no nudge card over it');
  check(await w.locator('[data-testid=pl-nudge-row]').count() === 1, 'the nudge waits in the list on the left: “Dispatch is asking”');
  await w.locator('[data-testid=pl-nudge-row]').click(); await w.waitForTimeout(200);
  check(await w.locator('[data-testid=pl-stage]').getAttribute('data-card') === 'nudge', 'one tap opens it');
  check(/is asking about this\. Where is it\?/.test(await w.locator('[data-testid=dk-nudge-form]').innerText()), 'it asks “… is asking about this. Where is it?”');
  check(await w.locator('[data-testid=dk-state-on]').count() === 1 && await w.locator('[data-testid=dk-state-stuck]').count() === 1 && await w.locator('[data-testid=dk-state-done]').count() === 1, 'On it / Stuck / Done');
  await shot(w, 'nudge-analyst-1366-light');
  await w.locator('[data-testid=dk-state-on]').click();
  await w.locator('[data-testid=dk-nudge-form] [role=radiogroup]').nth(1).locator('button').nth(1).click(); // the next business day
  await w.locator('[data-testid=dk-nudge-answer]').dblclick(); await w.waitForTimeout(400);
  const answers = (await lines(w, 'wes')).filter((e) => e.type === 'ask.update' && e.data.id === nudgesW[0].data.id);
  check(answers.length === 1 && answers[0].data.answer.state === 'on' && /^\d{4}-\d\d-\d\d$/.test(answers[0].data.answer.until), 'Answer, pressed twice: one answer, with the date');
  check(await w.locator('[data-testid=pl-stage]').getAttribute('data-card') !== 'nudge' && await w.locator('[data-testid=pl-nudge-row]').count() === 0, 'and the nudge is gone from the player');
  await w.close();

  // ---- Cathy, between tasks and typing in a box: the nudge waits; when he stops, it plays. 
  const m = await open('cathy');
  await m.locator('[data-testid=pl-rest] > summary').click(); await m.waitForTimeout(300);
  const box = m.locator('[data-testid=pl-rest] input[type=text], [data-testid=pl-rest] input[type=search], [data-testid=pl-rest] input:not([type]), [data-testid=pl-rest] textarea').first();
  const canType = await box.count() > 0;
  if (canType) {
    await box.click(); await box.pressSequentially('notes to self');
    await inject(t, 'trey', [{ type: 'ask.add', item: 'SD:48155', data: { id: 'ng-test-2', to: 'cathy', kind: 'help', note: 'Dispatch is asking: where is it?', nudge: { why: 'update' } } }]);
    await m.waitForFunction(() => document.querySelectorAll('[data-testid=pl-nudge-row]').length > 0, null, { timeout: 15000 }); // it arrives by itself, from the other window
    await box.pressSequentially(' more');
    check(await m.locator('[data-testid=pl-stage]').getAttribute('data-card') !== 'nudge' && /notes to self more/.test(await box.inputValue()), 'between tasks but typing in a box: the nudge does not play over it');
    await m.locator('.pl-head h1').click(); await m.waitForTimeout(400); // he stops typing
    check(await m.locator('[data-testid=pl-stage]').getAttribute('data-card') === 'nudge', 'when he stops, it plays between tasks');
  } else check(false, 'a text box to type in on the rest of My work');
  check(await m.locator('[data-testid=pl-nudge-row]').count() >= 1, 'the nudge is in the list on the left too');
  await m.close();

  // ---- the answer came back to the desk, with the note drafted
  await again(t);
  await pick(t, `answer:${nudgesW[0].data.id}`);
  check(await stage(t).getAttribute('data-card') === 'answer' && /Wes answered: on it/i.test(await t.locator('[data-testid=dk-answer-line]').innerText()), 'an answer came back: “Wes answered: on it”');
  const draft = await t.locator('[data-testid=dk-answer-note]').inputValue();
  check(/Wes is working on it/.test(draft) && /hear from us again/.test(draft), 'the note to the requester is drafted from the answer, with the date');
  const notesBefore = (await sdLog(t)).filter((x) => x.action === 'note').length;
  check(notesBefore === 0 || !(await sdLog(t)).some((x) => x.action === 'note' && x.text === draft), 'the draft has not been sent');
  await t.locator('[data-testid=dk-send]').dblclick(); await t.waitForTimeout(500);
  log = await sdLog(t);
  check(log.filter((x) => x.action === 'note' && x.text === draft.trim()).length === 1, 'Send and get next, pressed twice: the note goes once, as the dispatcher');
  check(await t.locator(`[data-testid=dk-row][data-key="answer:${nudgesW[0].data.id}"]`).count() === 0, 'and the answer leaves the desk');
  check(await t.locator('[data-testid=dk-held]').count() === 1, 'the ticket is held until the date Wes gave: no more pushes for it');
  await shot(t, 'desk-after-1366-light');

  // ---- the ignored nudge: Escalate now, with the history
  await pick(t, `push:${M}`);
  check(await t.locator('[data-testid=dk-nudge]').isDisabled() && /nudged/.test(await t.locator('[data-testid=dk-nudge]').innerText()), 'the ignored one still shows as nudged');
  check(await t.locator('[data-testid=dk-escalate]').count() === 1, 'Escalate now is always there');
  check(/nudged Michael/.test(await t.locator('[data-testid=dk-history]').innerText()), 'So far: the nudge is in the history');
  await t.locator('[data-testid=dk-escalate]').click();
  check(await t.locator('[data-testid=dk-esc-sure]').count() === 1 && !(await lines(t, 'trey')).some((e) => e.data && e.data.escalation), 'it asks first and says what goes with it');
  await t.locator('[data-testid=dk-esc-send]').dblclick(); await t.waitForTimeout(400);
  const escs = (await lines(t, 'trey')).filter((e) => e.type === 'ask.add' && e.data.escalation);
  check(escs.length === 1 && escs[0].data.to === 'nick' && escs[0].data.escalation.nudges.length >= 1, 'Escalate now, pressed twice: one escalation to the manager, with the nudges in it');
  const title = await t.locator('[data-testid=dk-title]').innerText();
  check(!JSON.stringify(escs[0]).includes(title) && !/description|requester/i.test(JSON.stringify(escs[0].data.escalation)), 'only times, people and states travel: no ticket text');
  check(await stage(t).getAttribute('data-item') !== M || await t.locator('[data-testid=dk-push]').getAttribute('data-step') === 'escalated', 'the desk shows it is with the manager');

  // ---- the manager: top of Needs you, answerable there
  const n = await open('nick', FEAT, 'overview');
  const rows = n.locator('[data-testid=needs-you] .ny-row');
  check(await rows.first().getAttribute('data-key') === 'desk-esc', 'the manager’s Needs you list: the escalation is at the top');
  await rows.first().click(); await n.waitForSelector('[data-testid=dk-escs-dialog]');
  check(/nudged Michael/.test(await n.locator('[data-testid=dk-esc-history]').first().innerText()) && /No answer to the last nudge/.test(await n.locator('[data-testid=dk-esc-history]').first().innerText()), 'it opens with the history: each nudge, and that nobody answered');
  await shot(n, 'escalation-manager-1366-light');
  await n.locator('[data-testid=dk-esc-text]').first().fill('I will call Michael now.');
  await n.locator('[data-testid=dk-esc-done]').first().dblclick(); await n.waitForTimeout(400);
  check((await lines(n, 'nick')).filter((e) => e.type === 'ask.update' && e.data.id === escs[0].data.id).length === 1, 'the manager answers there, once');
  await n.close();
  await again(t);
  await pick(t, `reply:${escs[0].data.id}`);
  check(/I will call Michael now\./.test(await t.locator('[data-testid=dk-reply-text]').innerText()), 'the answer comes back to the desk');
  await t.locator('[data-testid=dk-reply-ok]').click(); await t.waitForTimeout(200);
  check(await t.locator(`[data-testid=dk-row][data-key="reply:${escs[0].data.id}"]`).count() === 0, 'read once, it leaves the desk');

  // ---- their own player is one tap away, and the desk one tap back
  await t.locator('[data-testid=dk-to-mine]').click(); await t.waitForTimeout(300);
  check(await t.locator('[data-testid=player]').count() === 1 && await t.locator('[data-testid=desk]').count() === 0, 'My own work: one tap to the dispatcher’s own player');
  await t.locator('[data-testid=dk-to-desk]').first().click(); await t.waitForTimeout(300);
  check(await t.locator('[data-testid=desk]').count() === 1, 'and one tap back to the desk');

  // ---- screenshots of the desk at both sizes, light and dark
  if (shots) {
    for (const [wd, ht] of [[1366, 768], [1920, 1080]]) for (const scheme of ['light', 'dark']) {
      const c2 = await b.newContext({ viewport: { width: wd, height: ht }, colorScheme: scheme });
      const state = await t.evaluate(() => Object.fromEntries(Object.keys(localStorage).map((k) => [k, localStorage.getItem(k)])));
      const p2 = await c2.newPage();
      await p2.goto(`${file}?demo&desk=morning&feat=${FEAT}&as=trey#/mine`);
      await p2.evaluate((s) => { for (const [k, v] of Object.entries(s)) localStorage.setItem(k, v); localStorage.setItem('cwh.demo.presence.wes', JSON.stringify({ activity: 'active', seen: new Date().toISOString(), item: 'SD:48088', state: 'stuck' })); localStorage.setItem('cwh.demo.presence.michael', JSON.stringify({ activity: 'active', seen: new Date().toISOString(), item: 'SD:48180', state: 'on' })); localStorage.setItem('cwh.demo.presence.tabitha', JSON.stringify({ activity: 'active', seen: new Date().toISOString(), item: 'SD:48166', state: 'paused' })); }, state);
      await p2.reload(); await p2.waitForSelector('[data-testid=desk]'); await p2.waitForTimeout(500);
      await p2.screenshot({ path: path.join(shots, `desk-${wd}x${ht}-${scheme}.png`) });
      await p2.locator(`[data-testid=dk-row][data-key="push:${W2}"]`).click(); await p2.waitForTimeout(200);
      await p2.screenshot({ path: path.join(shots, `desk-push-${wd}x${ht}-${scheme}.png`) });
      await c2.close();
    }
  }
  await t.close();

  // ---- with the player off: the desk still works, the nudge shows on My work, status comes from Doing and Waiting.
  // (The demo keeps its settings once seeded, so each set of switches gets its own clean browser profile.)
  const fresh = async (as, feat, hash = 'mine') => {
    const c = await b.newContext({ viewport: { width: 1366, height: 768 } });
    const p = await c.newPage();
    p.on('pageerror', (e) => errs.push(`${as}/${feat}: ${e.message}`));
    const url = `${file}?demo&desk=morning&feat=${feat}&as=${as}#/${hash}`;
    await p.goto(url); await p.waitForSelector('h1');
    return { c, p, go: async (who, h = 'mine') => { await p.goto(`${file}?demo&desk=morning&feat=${feat}&as=${who}#/${h}`); await p.reload(); await p.waitForSelector('h1'); await p.waitForTimeout(250); } };
  };
  const off = await fresh('trey', 'desk,dispatch');
  await inject(off.p, 'wes', [{ type: 'item.ack', item: W2, data: {} }, { type: 'item.update', item: W2, data: { wait: { on: 'vendor' } } }]);
  await off.go('trey');
  const t2 = off.p;
  check(await t2.locator('[data-testid=desk]').count() === 1, 'player off: the desk is still My work for whoever is on support');
  const stand = await t2.locator('[data-testid=dk-standing]').innerText();
  check(/On it/.test(stand) && !/Between tasks/.test(stand), 'player off: where everything stands comes from Doing and Waiting');
  await pick(t2, `push:${W2}`);
  await t2.locator('[data-testid=dk-nudge]').click(); await t2.waitForTimeout(300);
  await t2.locator('[data-testid=dk-to-mine]').click(); await t2.waitForTimeout(300);
  check(await t2.locator('[data-testid=player]').count() === 0 && await t2.locator('[data-testid=dk-back-line]').count() === 1, 'player off: “My own work” is plain My work, with the way back to the desk');
  await off.go('wes');
  check(await t2.locator('[data-testid=player]').count() === 0 && await t2.locator('[data-testid=dk-nudges]').count() === 1, 'player off: the nudge shows at the top of plain My work');
  check(!/Dispatch is asking: /.test(await t2.locator('section[aria-labelledby=mw-asks-h]').innerText().catch(() => '')), 'and not a second time as a plain help request');
  await shot(t2, 'nudge-analyst-player-off-1366-light');
  await t2.locator('[data-testid=dk-state-stuck]').click();
  await t2.locator('[data-testid=dk-nudge-answer]').dblclick(); await t2.waitForTimeout(400);
  check((await lines(t2, 'wes')).filter((e) => e.type === 'ask.update' && e.data.answer && e.item === W2).length === 1, 'answered there, pressed twice: one answer');
  check(await t2.locator('[data-testid=dk-nudges]').count() === 0, 'and the panel goes away');
  await off.c.close();

  // ---- the switches
  const a = await fresh('trey', 'desk,player');
  check(await a.p.locator('[data-testid=desk]').count() === 0 && await a.p.locator('[data-testid=player]').count() === 1, 'the desk needs Dispatcher basics: without it My work is the player, as before');
  await a.c.close();
  const c = await fresh('trey', 'player,dispatch');
  await inject(c.p, 'trey', [{ type: 'ask.add', item: W, data: { id: 'ng-off-1', to: 'wes', kind: 'help', note: 'Dispatch is asking: where is it?', nudge: { why: 'stuck' } } }]);
  await c.go('trey');
  check(await c.p.locator('[data-testid=desk]').count() === 0 && await c.p.locator('[data-testid=dk-to-desk]').count() === 0, 'desk off: no desk and no way to it');
  await c.go('wes');
  check(await c.p.locator('[data-testid=player]').count() === 1 && await c.p.locator('[data-testid=pl-nudges]').count() === 0 && await c.p.locator('[data-testid=dk-nudges]').count() === 0, 'desk off: a nudge left in the files is no card in the player');
  await c.go('nick', 'overview');
  check(await c.p.locator('[data-testid=needs-you]').count() === 1 && await c.p.locator('[data-testid=needs-you] .ny-row[data-key=desk-esc]').count() === 0, 'desk off: no desk row in Needs you');
  await c.c.close();

  check(errs.length === 0, `no page errors${errs.length ? ': ' + errs.slice(0, 3).join(' / ') : ''}`);
  await b.close();
})().catch((e) => { console.log('FAIL', e.message.split('\n').slice(0, 6).join(' | ')); process.exit(1); });
