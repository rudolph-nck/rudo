// Browser test: the player (My work behind the "player" switch). An analyst plays three items: one Done, one Stuck,
// one interrupted and resumed. Then: Service Desk refuses the close, no Service Desk connection, a P2, Send twice.
// Demo data only; the pretend Service Desk's log is window.__cwhDemoSd.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
const SHOTS = process.env.PLAYER_SHOTS; // a folder: also save screenshots there

let b;
(async () => {
  b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1536, height: 864 } });
  // The clock reads its "now" through window.__cwhClockSkew, kept across reloads (and windows) in localStorage for the test.
  await ctx.addInitScript(() => { try { window.__cwhClockSkew = Number(localStorage.getItem('test.skew') || 0); } catch { /* about:blank */ } });
  const errs = [];
  const p = await ctx.newPage();
  p.on('pageerror', (e) => { errs.push(e.message); console.log('     pageerror:', e.message.slice(0, 300)); });
  const url = (who, feat = 'player') => `${file}?demo${feat ? `&feat=${feat}` : ''}&as=${who}#/mine`;
  const fresh = async (who, flags = {}) => {
    await p.goto(url(who));
    await p.evaluate(() => { Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)); localStorage.removeItem('test.skew'); window.__cwhClockSkew = 0; });
    await p.reload(); await p.waitForSelector('[data-testid=player]');
    // After the demo reset (which clears its own flags).
    await p.evaluate((f) => Object.entries(f).forEach(([k, v]) => localStorage.setItem(k, v)), flags);
    await p.reload();
    await p.waitForSelector('[data-testid=player]');
    await p.evaluate(() => { window.__cwhDemoSd.length = 0; });
  };
  const events = (who) => p.evaluate((u) => (localStorage.getItem('cwh.demo.changes.' + u) ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l)), who);
  const sdLog = () => p.evaluate(() => window.__cwhDemoSd.map((x) => ({ ...x })));
  const stage = p.locator('[data-testid=pl-stage]');
  const title = () => p.locator('[data-testid=pl-title]').innerText();
  const label = () => p.locator('[data-testid=pl-label]').innerText();
  const current = () => stage.getAttribute('data-item');
  const plus = async (n) => { for (let i = 0; i < n; i++) await p.click('[aria-label="5 minutes more"]'); };
  const playFromNext = async (text, swapOut) => {
    await p.locator('[data-testid=pl-next-row]', { hasText: text }).click();
    if (await p.locator('[data-testid=pl-ask]').count()) await p.click('[data-testid=pl-play-now]');
    if (swapOut) {
      // Now is full: the hub's own swap applies (the limit is not the player's to bend).
      await p.waitForSelector('[data-testid=swap-list]');
      await p.locator('.swap-opt', { hasText: swapOut }).click();
      await p.fill('dialog[open] textarea', 'Switching to the one that is due first');
      await p.click('dialog[open] .btn.primary');
    }
    await p.waitForFunction((t) => document.querySelector('[data-testid=pl-title]')?.textContent.includes(t), text);
  };
  /** Time passes: in steps a heartbeat apart (a hub that is open and awake), unless `asleep` (nobody was watching). */
  const advance = async (minutes, asleep = false, page = p) => {
    for (let left = minutes; left > 0; left -= asleep ? left : Math.min(4, left)) {
      await page.evaluate((m) => {
        const v = (Number(localStorage.getItem('test.skew')) || 0) + m * 60000;
        localStorage.setItem('test.skew', String(v)); window.__cwhClockSkew = v;
        window.dispatchEvent(new Event('focus')); // a heartbeat
      }, asleep ? left : Math.min(4, left));
    }
    await page.waitForTimeout(1100); // the display ticks once a second
  };
  const clockText = (page = p) => page.locator('[data-testid=pl-clock]').innerText();
  const clockState = () => p.evaluate(() => JSON.parse(localStorage.getItem('cwh.clock.wes') || '{}'));
  const timeLogs = async (who) => (await events(who)).filter((e) => e.type === 'time.log' && !String(e.id).startsWith('demo-'));
  /** Wait until the time log has n entries (it's written just after the Service Desk answer). */
  const settled = async (who, n) => { for (let i = 0; i < 40 && (await timeLogs(who)).length < n; i++) await p.waitForTimeout(50); };

  // ------------------------------------------------------------ switch off: the page is the old one
  await p.goto(url('wes', ''));
  await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));
  await p.reload(); await p.waitForSelector('h1');
  check((await p.locator('[data-testid=player]').count()) === 0 && (await p.locator('.page.my-work').count()) === 1, 'switch off: My work is the page it was, no player');

  // ------------------------------------------------------------ the three-part screen
  await fresh('wes', { 'cwh.demo.sdConnected': '1' });
  check((await title()).includes('SharePoint'), 'the project Wes has in progress is on');
  check(/^paused$/i.test(await label()) && (await clockText()) === '0:00' && !(await clockState()).running, 'opening the hub shows it paused: the clock has not started');
  await p.waitForTimeout(1200);
  check((await clockText()) === '0:00', 'and it stays stopped until someone starts');
  check((await p.locator('[data-testid=pl-next-row]').count()) === 3, 'Up next shows the next three');
  check(await p.locator('[data-testid=ticket-inline]').isVisible(), 'the ticket is beside it, in the page (no pop-over)');
  check((await p.locator('dialog[open]').count()) === 0, 'no dialog is open');
  const noScroll = await p.evaluate(() => { const m = document.querySelector('.main'); return m.scrollHeight <= m.clientHeight + 1 && document.documentElement.scrollHeight <= window.innerHeight + 1; });
  check(noScroll, 'the page itself does not scroll');
  const inView = await p.evaluate(() => ['.pl-side', '.pl-stage', '.pl-ticket'].every((s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.width > 200 && r.top >= 0 && r.bottom <= window.innerHeight + 1; }));
  check(inView, 'all three parts are in view');
  check(await p.locator('[data-testid=pl-today]').innerText() === 'No time logged on it today', 'logged time comes from the hub’s time entries (nothing yet)');

  // ------------------------------------------------------------ 1. Done on a Service Desk ticket
  await playFromNext('Mailbox over quota');
  check((await current()) === 'SD:48149', 'picked from Up next after "Play this one now?"');
  check((await p.locator('[data-testid=pl-also-row]').count()) === 1, 'the project stays under Also in progress');
  check((await clockState()).running?.item === 'SD:48149', 'starting it starts the clock on it');
  await advance(15);
  check(/^15:0\d$/.test(await clockText()), 'fifteen minutes later the clock says 15:0x (worked out from the saved start, not counted)');
  // A second window on the same computer reads the same clock; a refresh keeps it.
  const p2 = await ctx.newPage();
  await p2.goto(url('wes')); await p2.waitForSelector('[data-testid=pl-clock]'); await p2.waitForTimeout(1100);
  check(/^15:0\d$/.test(await clockText(p2)) && (await p2.locator('[data-testid=pl-stage]').getAttribute('data-item')) === 'SD:48149', 'a second window shows the same item and the same clock');
  await p2.close();
  await p.reload(); await p.waitForSelector('[data-testid=pl-clock]'); await p.waitForTimeout(1100);
  check(/^15:0\d$/.test(await clockText()) && (await clockState()).running?.item === 'SD:48149', 'it survives a refresh, still running');
  check((await timeLogs('wes')).length === 0, 'nothing is logged while it runs');
  check(!JSON.stringify(await events('wes')).includes('cwh.clock') && !(await events('wes')).some((e) => /clock|start|stop/i.test(e.type) && e.type !== 'item.move'), 'the running clock is not in the change file');
  await p.click('[data-testid=pl-done-btn]');
  const doneMsg = await p.locator('[data-testid=pl-message]').inputValue();
  check(/#48149/.test(doneMsg) && /finished/.test(doneMsg) && !/undefined|\{|\[/.test(doneMsg), 'Done shows the message before anything is sent, with the facts filled in');
  check((await p.locator('[data-testid=pl-minutes]').innerText()) === '15 min', 'the sheet starts from the clock, rounded to 5');
  check((await sdLog()).length === 0, 'nothing is sent before Send');
  // Send twice, as fast as a double click.
  await p.evaluate(() => { const bt = document.querySelector('[data-testid=pl-send]'); bt.click(); bt.click(); });
  await p.waitForFunction(() => document.querySelector('[data-testid=pl-stage]')?.getAttribute('data-item') !== 'SD:48149');
  await settled('wes', 1);
  let log = await sdLog();
  check(log.filter((x) => x.action === 'status').length === 1, 'Send twice closed it once');
  check(log.filter((x) => x.action === 'note').length === 0, 'one thing reaches the requester: the close carries the message, no separate note');
  check(/^Closed: Hello/.test(log.find((x) => x.action === 'status')?.text ?? ''), 'the close carries the words that were shown');
  let tl = await timeLogs('wes');
  check(tl.length === 1 && tl[0].item === 'SD:48149' && tl[0].data.hours === 0.25 && tl[0].data.bucket === 'owner_tickets', 'logged once: 15 minutes, on that ticket, in the bucket the hub picks');
  check((await events('wes')).filter((e) => e.type === 'item.sdstatus').length === 1, 'the hub recorded the close once');
  check(/1 finished today/.test(await p.locator('[data-testid=pl-tally]').innerText()), 'finished today counts it');
  check((await current()) === 'hub-sp-migration', 'get next: the other item in progress comes up');
  await p.waitForFunction(() => JSON.parse(localStorage.getItem('cwh.clock.wes') || '{}').running?.item === 'hub-sp-migration');
  const cs1 = await clockState();
  check(cs1.running?.item === 'hub-sp-migration' && !Object.values(cs1.pending).some((d) => d['SD:48149']), 'and the clock moves to it: one clock, and the confirmed minutes are cleared');

  // ------------------------------------------------------------ 2. interrupted and resumed, then Done on a project part
  await advance(12);
  await p.click('[data-testid=pl-pause-btn]');
  check(/What came up\?/.test(await p.locator('[data-testid=pl-pause]').innerText()), 'Pause asks "What came up?"');
  for (const w2 of ['Teams message', 'Walk-up', 'Phone call', 'Email', 'Urgent ticket', 'Break']) check((await p.locator('[data-testid=pl-pause] .pl-chip', { hasText: w2 }).count()) === 1, `  offers ${w2}`);
  await p.click('[data-testid=pl-why-phone]');
  check(/Paused · Phone call/i.test(await label()), 'paused, and it says why');
  check((await events('wes')).filter((e) => e.type === 'interrupt.log' && e.data.kind === 'phone').length === 1, 'the phone call is on the interruption tally');
  check(/1 interruption\b/.test(await p.locator('[data-testid=pl-tally]').innerText()), 'the tally shows it');
  check(!(await clockState()).running && /^12:0\d$/.test(await clockText()), 'the clock stops at 12 minutes');
  // 20 minutes later.
  await advance(20);
  check(/^12:0\d$/.test(await clockText()), 'paused time is not counted');
  check((await timeLogs('wes')).length === 1, 'pausing logs nothing: the minutes wait for the sheet');
  await p.reload(); await p.waitForSelector('[data-testid=pl-resume]');
  if (!/Paused · Phone call/i.test(await label())) console.log('   dbg', await label(), JSON.stringify(await clockState()), new Date().toString(), await p.evaluate(() => window.__cwhClockSkew));
  check(/Paused · Phone call/i.test(await label()), 'still paused after a reload');
  await p.click('[data-testid=pl-resume]');
  check(/took 20 min\. Over 15 minutes\? Make it a ticket/.test(await p.locator('[data-testid=pl-offer]').innerText()), 'back after 20 minutes: it offers to make it a ticket');
  await p.click('[data-testid=pl-make-ticket]');
  await p.waitForSelector('dialog[open]');
  check((await p.locator('dialog[open] input').first().inputValue()).startsWith('Phone call, 20 minutes'), 'the new-ticket form opens with what it was and the minutes carried over');
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => !document.querySelector('dialog[open]'));
  check((await label()).toLowerCase() === 'now working on' && (await clockState()).running?.item === 'hub-sp-migration', 'resumed, and the clock runs again');
  await advance(14);
  // A break records nothing.
  await p.click('[data-testid=pl-pause-btn]'); await p.click('[data-testid=pl-why-break]');
  check((await events('wes')).filter((e) => e.type === 'interrupt.log').length === 1, 'a break adds nothing to the tally');
  await p.click('[data-testid=pl-resume]');
  check((await p.locator('[data-testid=pl-offer]').count()) === 0, 'and no ticket offer after a break');
  // Done on a project finishes the current part; the project stays open.
  const part = await p.locator('[data-testid=pl-task]').innerText();
  await p.click('[data-testid=pl-done-btn]');
  check(/The project stays open/.test(await p.locator('[data-testid=pl-done]').innerText()), 'Done on a project says it finishes this part only');
  check(/is done\./.test(await p.locator('[data-testid=pl-message]').inputValue()) && (await p.locator('[data-testid=pl-copy]').count()) === 1, 'the update is about that part, with Copy (the hub cannot post to Wrike)');
  check((await p.locator('[data-testid=pl-minutes]').innerText()) === '25 min', 'the sheet offers 25 minutes: 12 before the call and 14 after, rounded (the call itself is not counted)');
  await plus(1); // the person knows better: 30
  const before = (await sdLog()).length;
  await p.evaluate(() => { const bt = document.querySelector('[data-testid=pl-send]'); bt.click(); bt.click(); });
  await p.waitForFunction((t) => !document.querySelector('[data-testid=pl-done]') && document.querySelector('[data-testid=pl-task]')?.textContent !== t, part).catch(() => {});
  await settled('wes', 2);
  const ev3 = await events('wes');
  const kidMoves = ev3.filter((e) => e.type === 'item.move' && e.data.column === 'Done' && /^hub-sp-\d/.test(e.item) && !String(e.id).startsWith('demo-'));
  check(kidMoves.length === 1, 'one part was marked done, once');
  check(!ev3.some((e) => e.type === 'item.move' && e.item === 'hub-sp-migration' && e.data.column === 'Done'), 'the project itself stays open');
  check((await sdLog()).length === before, 'nothing went to Service Desk for a project');
  tl = await timeLogs('wes');
  check(tl.length === 2 && tl[1].item === 'hub-sp-migration' && tl[1].data.hours === 0.5 && tl[1].data.bucket === 'projects', 'logged what the person confirmed (30 minutes), as project time');
  await p.reload(); await p.waitForSelector('[data-testid=player]');
  if ((await current()) !== 'hub-sp-migration') await p.locator('[data-testid=pl-also-row], [data-testid=pl-next-row]', { hasText: 'SharePoint' }).first().click();
  if (await p.locator('[data-testid=pl-play-now]').count()) await p.click('[data-testid=pl-play-now]');
  await p.waitForFunction(() => document.querySelector('[data-testid=pl-stage]')?.getAttribute('data-item') === 'hub-sp-migration');
  check(/30 min logged on it today/.test(await p.locator('[data-testid=pl-today]').innerText()), 'the player shows the time logged on it today');

  // ------------------------------------------------------------ 3. Stuck on a Service Desk ticket
  await playFromNext('Veeam copy job', 'SharePoint');
  check((await current()) === 'SD:48088', 'with Now full, the hub’s own swap decides what comes out; then it plays');
  await advance(8);
  await p.click('[data-testid=pl-stuck-btn]');
  check((await p.locator('[data-testid=pl-minutes]').innerText()) === '10 min', 'Stuck starts from the clock too (8 minutes rounds to 10)');
  await p.click('[data-testid=pl-on-vendor]');
  await p.fill('[data-testid=pl-what]', 'A fixed build of the copy agent');
  check(/Changes to Waiting for vendor/.test(await p.locator('[data-testid=pl-status]').innerText()), 'Stuck shows the Service Desk status it will set: the one that names a vendor');
  const stuckMsg = await p.locator('[data-testid=pl-message]').inputValue();
  check(/waiting on a vendor \(A fixed build of the copy agent\)/.test(stuckMsg), 'the message to the requester is shown first');
  await p.evaluate(() => { const bt = document.querySelector('[data-testid=pl-send]'); bt.click(); bt.click(); });
  await p.waitForFunction(() => document.querySelector('[data-testid=pl-stage]')?.getAttribute('data-item') !== 'SD:48088');
  await settled('wes', 3);
  log = await sdLog();
  check(log.filter((x) => x.action === 'status' && x.text === 'Waiting for vendor').length === 1, 'Service Desk got the waiting status once');
  check(log.filter((x) => x.action === 'note' && x.toRequester === true).length === 1, 'and one update to the requester');
  const ev = await events('wes');
  const w = ev.filter((e) => e.type === 'item.update' && e.data.wait).map((e) => e.data.wait);
  check(w.length === 1 && w[0].on === 'vendor' && w[0].what === 'A fixed build of the copy agent' && /^\d{4}-\d\d-\d\d$/.test(w[0].until), 'who, what and when are saved as separate fields');
  check(!JSON.stringify(ev.filter((e) => e.type !== 'item.update')).includes('Hello'), 'the message text is not in the shared change file');
  tl = await timeLogs('wes');
  check(tl.length === 3 && tl[2].item === 'SD:48088' && tl[2].data.hours === 0.17, 'logged 10 minutes on it');
  check(tl.map((t) => Math.round(t.data.hours * 60)).join(',') === '15,30,10', 'logged minutes match what was confirmed on each sheet: 15, 30, 10');
  await p.locator('[data-testid=pl-waiting] summary').click();
  check(/Veeam copy job/.test(await p.locator('[data-testid=pl-waiting]').innerText()), 'it is listed under Waiting on others');

  // ------------------------------------------------------------ Service Desk refuses the close
  await fresh('wes', { 'cwh.demo.sdConnected': '1', 'cwh.demo.sdRefuse': '1' });
  await playFromNext('Mailbox over quota');
  await p.click('[data-testid=pl-done-btn]'); await plus(2);
  await p.click('[data-testid=pl-send]');
  await p.waitForSelector('[data-testid=pl-reason]');
  check(/Service Desk didn’t close it: .*required field/.test(await p.locator('[data-testid=pl-reason]').innerText()), 'Service Desk refuses: the reason shows');
  check((await current()) === 'SD:48149' && (await p.locator('[data-testid=pl-done]').count()) === 1, 'the ticket stays on');
  check((await p.locator('[data-testid=pl-copy]').count()) === 1 && (await p.locator('[data-testid=pl-open-src]').count()) === 1, 'it offers Copy message and Open ticket');
  check((await timeLogs('wes')).length === 0 && (await events('wes')).filter((e) => e.type === 'item.sdstatus').length === 0, 'nothing is logged or recorded as closed');
  // It goes through once Service Desk accepts it.
  await p.evaluate(() => localStorage.removeItem('cwh.demo.sdRefuse'));
  await p.click('[data-testid=pl-send]');
  await p.waitForFunction(() => document.querySelector('[data-testid=pl-stage]')?.getAttribute('data-item') !== 'SD:48149');
  await settled('wes', 1);
  check((await timeLogs('wes')).length === 1 && (await sdLog()).filter((x) => x.action === 'status').length === 1, 'trying again after the fix closes it once and logs once');

  // ------------------------------------------------------------ no Service Desk connection
  await fresh('wes');
  await playFromNext('Mailbox over quota');
  await p.click('[data-testid=pl-done-btn]');
  check(/not connected to Service Desk/.test(await p.locator('[data-testid=pl-reason]').innerText()), 'not connected: it says so');
  check(await p.locator('[data-testid=pl-send]').isDisabled(), 'Send is off');
  check((await p.locator('[data-testid=pl-copy]').count()) === 1 && (await p.locator('[data-testid=pl-open-src]').count()) === 1, 'Copy message and Open ticket are offered');
  check((await sdLog()).length === 0 && (await current()) === 'SD:48149', 'nothing is sent and the ticket stays');
  await p.click('[data-testid=pl-done] .pl-x');
  await p.click('[data-testid=pl-stuck-btn]'); await p.click('[data-testid=pl-on-requester]'); await p.fill('[data-testid=pl-what]', 'Which mailbox to archive');
  check(/not connected to Service Desk/.test(await p.locator('[data-testid=pl-reason]').innerText()) && await p.locator('[data-testid=pl-send]').isDisabled(), 'Stuck without a connection: same, nothing sent');
  await p.click('[data-testid=pl-stuck] .pl-x');

  // ------------------------------------------------------------ a P2: support tells the requester
  await fresh('michael', { 'cwh.demo.sdConnected': '1' });
  if ((await current()) !== 'SD:48180') {
    await p.locator('[data-testid=pl-also-row], [data-testid=pl-next-row]', { hasText: 'Patch Tuesday' }).first().click();
    if (await p.locator('[data-testid=pl-play-now]').count()) await p.click('[data-testid=pl-play-now]');
    await p.waitForFunction(() => document.querySelector('[data-testid=pl-stage]')?.getAttribute('data-item') === 'SD:48180');
  }
  await p.click('[data-testid=pl-done-btn]');
  check(/Trey is on support and sends the message/.test(await p.locator('[data-testid=pl-done]').innerText()), 'P2: the owner is told support sends the message');
  check((await p.locator('[data-testid=pl-message]').count()) === 0, 'the owner has no requester message to send');
  await p.fill('[data-testid=pl-line]', 'All of group B patched and restarted');
  await plus(1);
  await p.evaluate(() => { const bt = document.querySelector('[data-testid=pl-send]'); bt.click(); bt.click(); });
  await p.waitForFunction(() => document.querySelector('[data-testid=pl-stage]')?.getAttribute('data-item') !== 'SD:48180');
  await settled('michael', 1);
  check((await sdLog()).length === 0, 'the owner sent nothing to Service Desk');
  const mev = await events('michael');
  const relays = mev.filter((e) => e.type === 'ask.add' && e.data.relay);
  check(relays.length === 1 && relays[0].data.to === 'trey' && relays[0].data.relay.what === 'done' && relays[0].data.kind === 'help', 'support got one hand-off, with the facts (an older hub reads it as a help request)');
  check(mev.filter((e) => e.type === 'time.log' && !String(e.id).startsWith('demo-')).length === 1, 'the owner’s time is logged once');
  check(!(await p.locator('.pl-side').innerText()).includes('Patch Tuesday') || /Finished today/.test(await p.locator('.pl-side').innerText()), 'the owner’s screen has moved on');
  // Support sees it first and sends.
  await p.goto(url('trey')); await p.reload(); await p.waitForSelector('[data-testid=pl-relay]');
  await p.evaluate(() => { window.__cwhDemoSd.length = 0; });
  check((await stage.getAttribute('data-card')) === 'relay', 'the person on support sees the message to send first');
  const relayMsg = await p.locator('[data-testid=pl-message]').inputValue();
  check(/#48180/.test(relayMsg) && /All of group B patched and restarted/.test(relayMsg) && /Michael did the work/.test(relayMsg), 'it is written from the facts the owner left, for support to read first');
  check((await sdLog()).length === 0, 'nothing is sent until they press Send');
  await p.evaluate(() => { const bt = document.querySelector('[data-testid=pl-send]'); bt.click(); bt.click(); });
  await p.waitForFunction(() => !document.querySelector('[data-testid=pl-relay]'));
  log = await sdLog();
  check(log.filter((x) => x.action === 'status').length === 1 && log.filter((x) => x.action === 'note').length === 0 && /^Closed: Hello/.test(log[0].text), 'one message reaches the requester, from support: the close');
  check((await events('trey')).filter((e) => e.type === 'ask.update' && e.data.status === 'done').length === 1, 'the hand-off is closed once');

  // ------------------------------------------------------------ on support: new tickets to file come first
  await p.evaluate(() => localStorage.removeItem('cwh.player.trey'));
  await p.reload(); await p.waitForSelector('[data-testid=player]');
  check((await stage.getAttribute('data-card')) === 'intake' && /new tickets? to file/.test(await stage.innerText()), 'on a support shift, new tickets to file come first, with the count');
  await p.click('[data-testid=pl-intake-later]');
  check((await stage.getAttribute('data-card')) !== 'intake' && (await p.locator('[data-testid=pl-intake-link]').count()) === 1, '"Not now" puts it aside; the count stays on the left');
  await p.click('[data-testid=pl-intake-link]');
  await p.waitForFunction(() => location.hash.includes('triage'));
  check(true, 'it goes to Intake');

  // ------------------------------------------------------------ handed-over work: shown once, "Got it", then hub-only Done
  await fresh('cathy');
  check((await stage.getAttribute('data-card')) === 'handed' && /Create Lending SharePoint site/.test(await stage.innerText()), 'handed-over work is shown once between tasks');
  check(/Create Lending SharePoint site/.test(await p.locator('[data-testid=pl-next-row]').first().innerText()), 'it sits in Up next in its place (it did not jump the line)');
  await p.click('[data-testid=pl-gotit]');
  await p.waitForFunction(() => document.querySelector('[data-testid=pl-stage]')?.getAttribute('data-card') === 'item');
  check((await events('cathy')).filter((e) => e.type === 'item.ack' && e.item === 'hub-sp-2' && !String(e.id).startsWith('demo-')).length === 1, '"Got it" is the hub’s own acknowledge');
  await playFromNext('Create Lending SharePoint site');
  await p.click('[data-testid=pl-done-btn]');
  await plus(1);
  await p.evaluate(() => { const bt = document.querySelector('[data-testid=pl-send]'); bt.click(); bt.click(); });
  await p.waitForFunction(() => document.querySelector('[data-testid=pl-stage]')?.getAttribute('data-item') !== 'hub-sp-2');
  await settled('cathy', 1);
  const cev = (await events('cathy')).filter((e) => !String(e.id).startsWith('demo-'));
  check(cev.filter((e) => e.type === 'item.move' && e.item === 'hub-sp-2' && e.data.column === 'Done').length === 1 && (await p.locator('dialog[open]').count()) === 0, 'Done on hub-only work: the hub’s own move to Done, once, with no second dialog');
  check(cev.filter((e) => e.type === 'time.log').length === 1, 'and its time once');

  // ------------------------------------------------------------ a forced priority takes over
  await fresh('wes');
  await p.click('[data-testid=pl-resume]'); // the project is now the chosen one, and its clock runs
  await advance(6);
  await p.evaluate(() => {
    const k = 'cwh.demo.changes.nick';
    localStorage.setItem(k, (localStorage.getItem(k) ?? '') + JSON.stringify({ id: 'test-exp-1', ts: new Date().toISOString(), user: 'nick', type: 'item.expedite', item: 'SD:48088', data: { reason: 'Audit is tomorrow' } }) + '\n');
  });
  await p.reload(); await p.waitForSelector('[data-testid=player]');
  check((await stage.getAttribute('data-card')) === 'takeover' && (await current()) === 'SD:48088', 'a forced priority takes the player over');
  check(/This can’t wait/i.test(await label()) && (await stage.getAttribute('class')).includes('k-p1'), 'it says "This can’t wait", and the panel changes colour');
  check(/SharePoint/.test(await p.locator('[data-testid=pl-also]').innerText()), 'what was on stays under Also in progress');
  await p.waitForFunction(() => !JSON.parse(localStorage.getItem('cwh.clock.wes') || '{}').running);
  const tk = await clockState();
  check(!tk.running && Math.round(Object.values(tk.pending)[0]['hub-sp-migration'] / 60000) === 6, 'the clock on the other item pauses, and keeps its 6 minutes');
  await p.click('[data-testid=pl-start]');
  await p.waitForSelector('[data-testid=pl-done-btn]');
  await p.click('[data-testid=pl-also-row]');
  await p.waitForFunction(() => document.querySelector('[data-testid=pl-stage]')?.getAttribute('data-item') === 'hub-sp-migration');
  await p.waitForTimeout(300);
  check((await current()) === 'hub-sp-migration' && (await stage.getAttribute('data-card')) === 'item', 'switching back on purpose stands: it does not grab the player again');

  // ------------------------------------------------------------ the rest of My work, folded below
  await fresh('wes');
  check((await p.locator('.page.my-work').count()) === 0, 'the rest of My work is folded away');
  await p.click('[data-testid=pl-rest] summary');
  await p.waitForSelector('.page.my-work');
  check(await p.locator('.page.my-work h1').isVisible().catch(() => false) || (await p.locator('.page.my-work').count()) === 1, 'opening it shows the My work page as it was');
  await p.click('[data-testid=pl-rest] summary');

  // ------------------------------------------------------------ screenshots
  if (SHOTS) {
    const shot = async (name) => p.screenshot({ path: `${SHOTS}/${name}.png` });
    for (const theme of ['light', 'dark']) {
      for (const [w3, h3] of [[1366, 768], [1536, 864], [1920, 1080]]) {
        await p.setViewportSize({ width: w3, height: h3 });
        await p.emulateMedia({ colorScheme: theme });
        await fresh('wes', { 'cwh.demo.sdConnected': '1' });
        await p.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme);
        await p.waitForTimeout(250);
        await shot(`${w3}x${h3}-${theme}`);
        const ok = await p.evaluate(() => { const m = document.querySelector('.main'); return m.scrollHeight <= m.clientHeight + 1 && ['.pl-side', '.pl-stage', '.pl-ticket'].every((s) => { const r = document.querySelector(s).getBoundingClientRect(); return r.width > 200 && r.bottom <= window.innerHeight + 1; }); });
        check(ok, `${w3}x${h3} ${theme}: three parts, no page scroll`);
        if (w3 === 1366) {
          await playFromNext('Mailbox over quota');
          await p.click('[data-testid=pl-done-btn]'); await shot(`1366x768-${theme}-done`);
          await p.click('[data-testid=pl-done] .pl-x'); await p.click('[data-testid=pl-stuck-btn]'); await p.click('[data-testid=pl-on-vendor]'); await shot(`1366x768-${theme}-stuck`);
          await p.click('[data-testid=pl-stuck] .pl-x'); await p.click('[data-testid=pl-pause-btn]'); await shot(`1366x768-${theme}-pause`);
        }
      }
    }
    await p.emulateMedia({ colorScheme: 'light' });
    await p.setViewportSize({ width: 1000, height: 760 });
    await fresh('wes', { 'cwh.demo.sdConnected': '1' });
    check(!(await p.locator('.pl-ticket').isVisible()) && await p.locator('[data-testid=pl-open-ticket]').isVisible(), 'narrower: the ticket is behind "Open the ticket"');
    await shot('1000x760-light');
    await p.setViewportSize({ width: 420, height: 820 });
    await fresh('wes', { 'cwh.demo.sdConnected': '1' });
    const order = await p.evaluate(() => document.querySelector('.pl-stage').getBoundingClientRect().top < document.querySelector('.pl-side').getBoundingClientRect().top);
    check(order && await p.locator('[data-testid=pl-open-ticket]').isVisible(), 'narrow: the player alone, Up next under it');
    await p.screenshot({ path: `${SHOTS}/narrow-420.png`, fullPage: true });
    await p.click('[data-testid=pl-open-ticket]'); await p.waitForSelector('dialog.drawer[open]');
    check(true, 'narrow: "Open the ticket" opens the usual panel');
    await p.keyboard.press('Escape');
  }

  check(errs.length === 0, `no page errors${errs.length ? ': ' + errs.slice(0, 3).join(' | ') : ''}`);
  await b.close();
})().catch(async (e) => { console.log('FAIL', e.message.split('\n')[0], e.stack.split('\n').filter((l) => /cjs:\d+/.test(l)).slice(-1)[0]); process.exitCode = 1; await b?.close(); });
