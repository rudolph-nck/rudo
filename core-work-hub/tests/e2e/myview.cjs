// Browser test: the manager's view. As the manager: one decision at a time, each kind of card answered with its own
// buttons, and Talk first coming back the next business day. Then: the answer in the analyst's player, and a viewer
// and an analyst never seeing the too-much mark, on the page or in the exports. Last: 400 items, still one card.
// Demo store only (?demo&myview=N adds invented tickets and one of each kind of decision).
const { chromium } = require('playwright');
const path = require('path');
const fs = require('fs');
const { openHub } = require('./player-lib.cjs');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const shots = process.env.MYVIEW_SHOTS; // a folder: the screenshots are saved there when it is set
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
const FEAT = 'myView,desk,dispatch,player,inTicket';

(async () => {
  const b = await chromium.launch();
  const errs = [];
  const { ctx, p: first } = await openHub(b, { size: { width: 1366, height: 768 }, onError: (e) => errs.push(e.message) });
  const url = (as, hash = 'overview', feat = FEAT, n = 60) => `${file}?demo&myview=${n}&feat=${feat}&as=${as}#/${hash}`;
  const open = async (as, hash, feat, n) => {
    const p = await ctx.newPage();
    p.on('pageerror', (e) => errs.push(`${as}: ${e.message}`));
    await p.goto(url(as, hash, feat, n));
    await p.waitForSelector('h1');
    await p.waitForTimeout(300);
    return p;
  };
  const again = async (p) => { await p.reload(); await p.waitForSelector('h1'); await p.waitForTimeout(300); };
  const lines = (p, user) => p.evaluate((u) => (localStorage.getItem('cwh.demo.changes.' + u) ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l)), user);
  const card = (p) => p.locator('[data-testid=mv-card]');
  const kind = (p) => card(p).getAttribute('data-kind');
  const shot = async (p, name) => { if (shots) { fs.mkdirSync(shots, { recursive: true }); await p.screenshot({ path: path.join(shots, name + '.png') }); } };
  /** "Show the next one" until a card of this kind is up. */
  const until = async (p, want) => {
    for (let n = 0; n < 60 && (await kind(p)) !== want; n++) { await p.locator('[data-testid=mv-next]').click(); await p.waitForTimeout(60); }
    return (await kind(p)) === want;
  };
  const press = async (p, id) => { await p.locator(`[data-testid=${id}]`).click(); await p.waitForTimeout(350); };

  // ---- a clean demo
  await first.goto(url('nick'));
  await first.waitForSelector('h1');
  await first.evaluate(() => { Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)); sessionStorage.clear(); });
  await first.close();

  // ---- the switch off: Overview is as it was
  // (The demo keeps its first set of switches for the browser profile, so this is a profile of its own.)
  {
    const c0 = await b.newContext({ viewport: { width: 1366, height: 768 } });
    const off = await c0.newPage();
    await off.goto(url('nick', 'overview', 'desk,dispatch,player,inTicket'));
    await off.waitForSelector('h1');
    check(await off.locator('[data-testid=needs-you]').count() === 1 && await off.locator('[data-testid=myview]').count() === 0, 'switch off: the manager sees Needs you, and no manager’s view');
    await c0.close();
  }

  // ---- as the manager
  const m = await open('nick');
  await m.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return null; }; });
  check(await m.locator('[data-testid=myview]').count() === 1 && await m.locator('[data-testid=needs-you]').count() === 0, 'switch on: the manager’s view takes the place of Needs you');
  check(await card(m).count() === 1, 'one decision on the screen');
  const total = Number(await m.locator('[data-testid=mv-count]').getAttribute('data-count'));
  check(total >= 7, `there are ${total} decisions waiting, and still one card`);
  check(/more after this/.test(await m.locator('[data-testid=mv-more]').innerText()), 'the card says how many come after it');
  check(await kind(m) === 'push', 'an escalation plays first');
  check(await m.locator('[data-testid=mv-history] li').count() >= 3 && /nudged/.test(await m.locator('[data-testid=mv-history]').innerText()), 'with its history: when it was missed and each nudge');
  check(await m.locator('[data-testid=mv-yes]').isVisible() && await m.locator('[data-testid=mv-no]').isVisible() && await m.locator('[data-testid=mv-talk]').isVisible(), 'a yes, a no and Talk first are on the card');
  check(/^Dispatcher \(Trey\) has \d+ to file, oldest /.test(await m.locator('[data-testid=mv-dispatcher]').innerText()), 'one line for what the dispatcher has to file');
  check(/Service Desk changes? waits? for your approval/.test(await m.locator('[data-testid=mv-changes]').innerText()) && /^https:\/\/servicedesk\.example\.com\//.test(await m.locator('[data-testid=mv-changes-sd]').getAttribute('href')), 'Service Desk changes keep their own line, with a link to Service Desk');
  check(/first repl(y|ies) owed · \d+ updates? late · sent today/.test(await m.locator('[data-testid=mv-comms]').innerText()), 'Communication today is one line');
  const quiet = await m.locator('[data-testid=mv-quiet]').innerText();
  check(/Ready to close/.test(quiet) && /Possible duplicates/.test(quiet) && !/To grade|No owner|Asked from a ticket|Escalated from the desk/.test(quiet), 'ready to close and duplicates are quiet counts; to grade and no owner are not listed for the manager');
  check(await m.locator('[data-testid=mv-person]').count() >= 6, 'Your team right now: one row per person');
  check(await m.locator('[data-testid=mv-toomuch]').count() >= 1 && (await m.locator('[data-testid=mv-toomuch-why]').first().innerText()).length > 5, 'the manager sees the too-much mark with its reason');
  check(!/\b\d+\s*(min|minutes)\b/i.test(await m.locator('[data-testid=mv-team]').innerText()), 'no minutes in the team rows');
  check(/My own work · \d+ of \d+ in progress/.test(await m.locator('[data-testid=mv-own]').innerText()), 'the manager’s own work is one tap away, with their own limit');
  await shot(m, 'myview-1366-light');

  // ---- an escalation: the answer is needed, and pressing twice sends once
  const pushAsk = (await card(m).getAttribute('data-key')).slice(4);
  await press(m, 'mv-yes');
  check(await m.locator('[data-testid=mv-missing]').count() === 1 && !(await lines(m, 'nick')).some((e) => e.type === 'ask.update'), 'Send my answer with no answer: it asks for the line and sends nothing');
  await m.locator('[data-testid=mv-line]').fill('I spoke to Wes. He sends the update today.');
  await m.locator('[data-testid=mv-yes]').dblclick();
  await m.waitForTimeout(400);
  let mine = await lines(m, 'nick');
  check(mine.filter((e) => e.type === 'ask.update' && e.data.id === pushAsk && e.data.decision?.verdict === 'done').length === 1, 'escalation: pressed twice, answered once');
  check(await card(m).count() === 1 && await kind(m) === 'decision', 'the next one comes up by itself: a request for a decision');

  // ---- a decision, answered
  const decAsk = (await card(m).getAttribute('data-key')).slice(4);
  const decFrom = await card(m).getAttribute('data-person');
  check((await m.locator('[data-testid=mv-quote]').innerText()).length > 10, 'the asker’s own line is on the card');
  await m.locator('[data-testid=mv-line]').fill('Wait for the patch.');
  await press(m, 'mv-yes');
  mine = await lines(m, 'nick');
  check(mine.some((e) => e.type === 'ask.update' && e.data.id === decAsk && e.data.decision?.verdict === 'done' && e.data.note === 'Wait for the patch.'), 'decision: the answer is saved for the person who asked');
  check(await m.evaluate(() => document.activeElement?.getAttribute('data-testid')) === 'mv-title', 'after an answer the keyboard lands on the next card');

  // ---- Talk first: a Teams message opens, the card goes away and comes back the next business day
  const talkKey = await card(m).getAttribute('data-key');
  const before = Number(await m.locator('[data-testid=mv-count]').getAttribute('data-count'));
  await press(m, 'mv-talk');
  const opened = await m.evaluate(() => window.__opened);
  check(opened.length === 1 && /^https:\/\/teams\.microsoft\.com\/l\/chat\/0\/0\?users=[a-z]+%40example\.com&message=/.test(opened[0]), 'Talk first opens a Teams message to that person');
  check(await card(m).getAttribute('data-key') !== talkKey && Number(await m.locator('[data-testid=mv-count]').getAttribute('data-count')) === before - 1, 'the card leaves and the next one plays');
  check(/One to talk through first/.test(await m.locator('[data-testid=mv-talking]').innerText()), 'a quiet line says one is put off');
  check((await lines(m, 'nick')).length === mine.length, 'Talk first writes nothing to the shared changes');
  await again(m);
  check(await card(m).getAttribute('data-key') !== talkKey && await m.locator('[data-testid=mv-talking]').count() === 1, 'after a reload it is still put off');
  const wait = await m.evaluate((k) => new Date(JSON.parse(localStorage.getItem('cwh.myview.nick')).later[k]).getTime() - (Date.now() + (window.__cwhClockSkew || 0)), talkKey);
  check(wait > 0 && wait < 5 * 864e5, 'it is due the next business day');
  await m.evaluate((ms) => { window.__cwhClockSkew = (window.__cwhClockSkew || 0) + ms; window.name = `skew:${window.__cwhClockSkew}`; window.dispatchEvent(new Event('focus')); }, wait - 60e3);
  await m.waitForTimeout(200);
  check(await m.locator('[data-testid=mv-talking]').count() === 1, 'a minute before the next business day opens: still put off');
  await m.evaluate(() => { window.__cwhClockSkew += 2 * 60e3; window.name = `skew:${window.__cwhClockSkew}`; window.dispatchEvent(new Event('focus')); });
  await m.waitForTimeout(250);
  check(await m.locator('[data-testid=mv-talking]').count() === 0, 'the next business morning: nothing is put off any more');
  for (let n = 0; n < 60 && (await card(m).getAttribute('data-key')) !== talkKey; n++) { await m.locator('[data-testid=mv-next]').click(); await m.waitForTimeout(60); }
  check(await m.locator(`[data-testid=mv-card][data-key="${talkKey}"]`).count() === 1 && /you wanted to talk first/i.test(await m.locator('[data-testid=mv-eyebrow]').innerText()), 'Talk first came back, in its place, marked');
  await m.evaluate(() => { window.__opened = []; window.open = (u) => { window.__opened.push(String(u)); return null; }; });

  // ---- “I’ll step in”: the asker is told, and the card waits behind the others until it is handled
  const stepAsk = talkKey.slice(4);
  const waiting = Number(await m.locator('[data-testid=mv-count]').getAttribute('data-count'));
  await press(m, 'mv-step');
  check((await lines(m, 'nick')).some((e) => e.type === 'ask.update' && e.data.id === stepAsk && e.data.status === 'on-it' && e.data.decision?.verdict === 'taken'), 'I’ll step in: saved for the person who asked');
  check(Number(await m.locator('[data-testid=mv-count]').getAttribute('data-count')) === waiting && await card(m).getAttribute('data-key') !== talkKey, 'it stays open, and the next one plays');

  // ---- a lower priority: yes changes it in the same commit
  check(await until(m, 'lower'), 'a request to lower a priority is in the queue');
  const lowItem = await card(m).getAttribute('data-item');
  const lowAsk = (await card(m).getAttribute('data-key')).slice(4);
  check(/^Lower it to P3$/.test(await m.locator('[data-testid=mv-yes]').innerText()) && /^Keep it at P\d$/.test(await m.locator('[data-testid=mv-no]').innerText()), 'lower: the buttons say what each does');
  check(/If you lower it/.test(await m.locator('[data-testid=mv-facts]').innerText()), 'lower: the facts show now and what it would become');
  await press(m, 'mv-yes');
  mine = await lines(m, 'nick');
  const re = mine.findIndex((e) => e.type === 'item.reprioritize' && e.item === lowItem && e.data.priority === 'P3');
  check(re >= 0 && mine[re + 1]?.type === 'ask.update' && mine[re + 1].data.id === lowAsk && mine[re + 1].data.decision?.verdict === 'yes' && mine[re + 1].data.decision?.priority === 'P3', 'lower, yes: the priority change and the answer go together');

  // ---- a higher priority: no keeps it
  check(await until(m, 'priority'), 'a request for a higher priority is in the queue');
  const upItem = await card(m).getAttribute('data-item');
  const upAsk = (await card(m).getAttribute('data-key')).slice(4);
  await press(m, 'mv-no');
  mine = await lines(m, 'nick');
  check(mine.some((e) => e.type === 'ask.update' && e.data.id === upAsk && e.data.decision?.verdict === 'no') && !mine.some((e) => e.type === 'item.reprioritize' && e.item === upItem), 'higher, no: the answer is no and the priority is untouched');

  // ---- an approval: Not yet needs its reason
  check(await until(m, 'approval'), 'an approval is in the queue');
  const apAsk = (await card(m).getAttribute('data-key')).slice(4);
  check(/not a Service Desk change approval/.test(await card(m).innerText()), 'approval: it says a yes here is not a Service Desk change approval');
  await press(m, 'mv-no');
  check(await m.locator('[data-testid=mv-missing]').count() === 1 && !(await lines(m, 'nick')).some((e) => e.type === 'ask.update' && e.data.id === apAsk), 'Not yet with no reason: it asks for one and sends nothing');
  await m.locator('[data-testid=mv-line]').fill('Not during month end.');
  await press(m, 'mv-no');
  check((await lines(m, 'nick')).some((e) => e.type === 'ask.update' && e.data.id === apAsk && e.data.decision?.verdict === 'no' && e.data.note === 'Not during month end.'), 'approval, Not yet: saved with the reason');

  // ---- a takeover with paused work
  check(await until(m, 'takeover'), 'a priority takeover to sort out is in the queue');
  check(/Paused/.test(await m.locator('[data-testid=mv-facts]').innerText()), 'takeover: the paused work is on the card');
  await press(m, 'mv-yes');
  check((await lines(m, 'nick')).some((e) => e.type === 'priority.followup' && /^Stays with /.test(e.data.note)), 'takeover, yes: recorded with the existing follow-up');

  // ---- work that rolled over twice
  check(await until(m, 'rolled'), 'work that rolled over twice is in the queue');
  const rollItem = await card(m).getAttribute('data-item');
  await press(m, 'mv-yes');
  check(await m.locator('[data-testid=mv-missing]').count() === 1, 'Keep going with no reason: it asks why it will finish this time');
  await press(m, 'mv-no');
  check((await lines(m, 'nick')).some((e) => e.type === 'item.rollover' && e.item === rollItem && e.data.action === 'backlog'), 'rolled over, no: back to the backlog, with the existing decision');
  check(await m.locator(`[data-testid=mv-card][data-key="roll:${rollItem}"]`).count() === 0, 'and the card is gone');

  // ---- the team rows open the ticket review
  await m.locator('[data-testid=mv-person] .mv-name').nth(1).click();
  await m.waitForTimeout(250);
  check(/#\/review\//.test(m.url()), 'a name in Your team right now opens Ticket review for that person');
  await m.goBack(); await m.waitForTimeout(250);
  await m.locator('[data-testid=mv-own]').click(); await m.waitForTimeout(250);
  check(/#\/mine/.test(m.url()), 'My own work opens the manager’s own My work');

  // ---- the answers reach the people who asked
  const a1 = await open(decFrom, 'mine');
  const answers = await a1.locator('[data-testid=pl-answers]').innerText().catch(() => '');
  const playing = await a1.locator('[data-testid=pl-answer]').innerText().catch(() => '');
  check(/Wait for the patch\./.test(answers + playing), 'the analyst who asked for a decision sees the answer in their player');
  await shot(a1, 'analyst-answer-1366');
  const a2 = await open('tabitha', 'mine');
  check(/lowered it to P3/i.test((await a2.locator('[data-testid=pl-answers]').innerText().catch(() => '')) + (await a2.locator('[data-testid=pl-answer]').innerText().catch(() => ''))), 'the analyst who asked for a lower priority sees that it was lowered');
  await a2.close();

  // ---- an analyst and a viewer never see the too-much mark: on the page or in the exports
  const reasons = /open tickets \(team middle|in Doing \(limit|off their platforms|requesters owed a late update|interruptions logged this week|On support with a project|Too much/;
  const exportsOf = async (p) => {
    let text = '';
    for (const label of ['Items CSV', 'Weekly CSV', 'Team CSV']) {
      await p.locator('button[aria-haspopup=menu]', { hasText: 'Export' }).click();
      const [dl] = await Promise.all([p.waitForEvent('download'), p.locator('[role=menuitem]', { hasText: label }).click()]);
      text += fs.readFileSync(await dl.path(), 'utf8');
    }
    return text;
  };
  for (const [who, what] of [['wes', 'an analyst'], ['matt', 'a viewer']]) {
    const v = await open(who, 'overview');
    check(await v.locator('[data-testid=myview]').count() === 0 && await v.locator('[data-testid=mv-toomuch]').count() === 0, `${what} gets no manager’s view on Overview`);
    check(!reasons.test(await v.locator('main, .page').first().innerText()), `${what}: no too-much mark or reason anywhere on the page`);
    if (await v.locator('button[aria-haspopup=menu]', { hasText: 'Export' }).count()) {
      const csv = await exportsOf(v);
      check(csv.length > 500 && !reasons.test(csv), `${what}: nothing of it in the Items, Weekly or Team exports`);
    } else {
      check(!/#\/overview/.test(v.url()) || await v.locator('h1', { hasText: 'Overview' }).count() === 0, `${what} has no Overview, so no exports from it`);
    }
    if (who === 'matt') check(await v.locator('[data-testid=needs-you]').count() === 1, 'a viewer’s Overview is what it was: Needs you, unchanged');
    await v.close();
  }
  const mcsv = await (async () => { await m.goto(url('nick')); await m.waitForSelector('[data-testid=myview]'); return exportsOf(m); })();
  check(!reasons.test(mcsv), 'the manager’s exports don’t carry it either');
  await a1.close();

  // ---- 400 items: still one decision at a time
  for (const [w, h, scheme] of [[1366, 768, 'light'], [1920, 1080, 'light'], [1366, 768, 'dark'], [1920, 1080, 'dark']]) {
    const c2 = await b.newContext({ viewport: { width: w, height: h }, colorScheme: scheme });
    const big = await c2.newPage();
    big.on('pageerror', (e) => errs.push(`400: ${e.message}`));
    await big.goto(url('nick', 'overview', FEAT, 400));
    await big.waitForSelector('[data-testid=myview]');
    await big.waitForTimeout(400);
    if (w === 1366 && scheme === 'light') {
      await big.locator('button[aria-haspopup=menu]', { hasText: 'Export' }).click();
      const [dl] = await Promise.all([big.waitForEvent('download'), big.locator('[role=menuitem]', { hasText: 'Items CSV' }).click()]);
      const rows = fs.readFileSync(await dl.path(), 'utf8').trim().split('\n').length - 1;
      check(rows >= 400, `the demo holds ${rows} items`);
      check(Number(await big.locator('[data-testid=mv-count]').getAttribute('data-count')) >= 15, 'with many decisions waiting');
    }
    check(await big.locator('[data-testid=mv-card]').count() === 1, `400 items at ${w}x${h} ${scheme}: one decision on the screen`);
    const box = await big.locator('[data-testid=mv-yes]').boundingBox();
    check(!!box && box.y + box.height <= h, `400 items at ${w}x${h} ${scheme}: the buttons are on the first screen`);
    check(await big.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), `400 items at ${w}x${h} ${scheme}: no sideways scrolling`);
    await shot(big, `myview-400-${w}x${h}-${scheme}`);
    await c2.close();
  }

  check(errs.length === 0, `no page errors${errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''}`);
  await b.close();
})();
