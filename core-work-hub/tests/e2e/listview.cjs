// Browser test: My work as a list with the timer (behind the "listView" switch), and how long interruptions took.
// Off: no choice and the player as it was. On: the choice is remembered on the computer, Start moves the one clock,
// Pause / Resume / Done go through the player's own sheets, an owed update opens its card and nothing goes out
// without a press, and an interruption's minutes are saved when the person comes back. Demo data only, on a fixed
// Wednesday, so it reads the same on a weekend or a holiday.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
const SHOTS = process.env.LISTVIEW_SHOTS; // a folder: also save screenshots there
const lib = require('./player-lib.cjs');

const FIXED = new Date('2027-01-20T15:00:00Z');
const skewTo = (hour, min = 0) => { const d = new Date(FIXED); d.setHours(hour, min, 0, 0); return d.getTime() - FIXED.getTime(); };
const ON = 'player,updatesFirst,listView';

let b;
(async () => {
  b = await chromium.launch();
  const errs = [];
  let ctx, p;
  /** A clean browser profile with the hub's clock at 9:00 on a workday. `flags` are set after the demo has seeded itself. */
  const open = async (feat, { who = 'wes', size = { width: 1366, height: 768 }, scheme = 'light', flags = {}, hour = 9, wait = '[data-testid=player], [data-testid=listview], [data-testid=desk]' } = {}) => {
    await ctx?.close();
    ({ ctx, p } = await lib.openHub(b, { size, scheme, onError: (e) => { errs.push(e.message); console.log('     pageerror:', e.message.slice(0, 300)); } }));
    await ctx.clock.install({ time: FIXED });
    await p.goto('about:blank');
    await p.evaluate((ms) => { window.name = `skew:${ms}`; }, skewTo(hour));
    await p.goto(`${file}?demo&feat=${feat}&as=${who}#/mine`);
    await p.waitForSelector(Object.keys(flags).length ? '[data-testid=player], [data-testid=listview], [data-testid=desk]' : wait);
    if (Object.keys(flags).length) {
      await p.evaluate((f) => Object.entries(f).forEach(([k, v]) => localStorage.setItem(k, v)), flags);
      await p.reload();
      await p.waitForSelector(wait);
    }
    await p.evaluate(() => { window.__cwhDemoSd.length = 0; });
  };
  const events = (who = 'wes') => p.evaluate((u) => (localStorage.getItem('cwh.demo.changes.' + u) ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l)), who);
  const mine = async (type, who = 'wes') => (await events(who)).filter((e) => e.type === type && !String(e.id).startsWith('demo-'));
  const sdLog = () => p.evaluate(() => window.__cwhDemoSd.map((x) => ({ ...x })));
  const has = (sel) => p.locator(sel).count().then((n) => n > 0);
  const shot = async (name, full = false) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: full }); };
  const clockState = (who = 'wes') => p.evaluate((u) => JSON.parse(localStorage.getItem('cwh.clock.' + u) || '{}'), who);
  const bar = (a) => p.locator('[data-testid=lv-bar]').getAttribute(a);
  const row = (text) => p.locator('[data-testid=lv-row]', { hasText: text });
  const timing = () => p.locator('[data-testid=lv-row][data-state=timing]');
  const split = (k) => p.locator(`[data-testid=lv-split-${k}] b`).innerText();
  const toList = async () => { await p.click('[data-testid=lv-choose-list]'); await p.waitForSelector('[data-testid=listview]'); };
  const noSideScroll = () => p.evaluate(() => { const m = document.querySelector('.main'); return document.documentElement.scrollWidth <= window.innerWidth + 1 && (!m || m.scrollWidth <= m.clientWidth + 1); });
  const until = async (f, tries = 60) => { for (let i = 0; i < tries; i++) { if (await f()) return true; await p.waitForTimeout(50); } return false; };

  // ------------------------------------------------------------ switch off: no choice, the player as it was
  await open('player', { flags: { 'cwh.mywork.view.wes': 'list' } });
  check((await has('[data-testid=player]')) && !(await has('[data-testid=listview]')) && !(await has('[data-testid=lv-choice]')), 'switch off: no Player | List choice, and My work is the player (even with "list" saved on this computer)');
  check((await p.locator('.pl-head > *').count()) === 2 && (await has('.pl-side')) && (await has('[data-testid=pl-stage]')) && (await has('.pl-ticket')), 'switch off: the player has its three parts and its heading as before');
  check(!(await has('.lv-bar')) && !(await has('[data-testid=lv-day]')), 'switch off: no clock bar and no Where today went');
  // An interruption with the switch off is counted, as before, and nothing more is saved about it.
  await p.locator('[data-testid=pl-next-row]').first().click();
  if (await has('[data-testid=pl-ask]')) await p.click('[data-testid=pl-play-now]');
  await p.waitForSelector('[data-testid=pl-pause-btn]');
  await lib.advance(p, 3);
  await p.click('[data-testid=pl-pause-btn]'); await p.click('[data-testid=pl-why-phone]');
  await lib.advance(p, 6);
  await p.click('[data-testid=pl-resume]');
  await p.waitForSelector('[data-testid=pl-pause-btn]');
  check((await mine('interrupt.log')).length === 1 && (await mine('interrupt.note')).length === 0, 'switch off: a phone call is tallied once and no minutes are saved');
  check(!('intr' in (await p.evaluate(() => JSON.parse(localStorage.getItem('cwh.player.wes') || '{}')))), 'switch off: nothing new is kept on the computer either');

  // ------------------------------------------------------------ switch on: the choice, and it is remembered
  await open(ON, { flags: { 'cwh.demo.sdConnected': '1' } });
  check((await has('[data-testid=player]')) && (await p.locator('[data-testid=lv-choose-player]').getAttribute('aria-pressed')) === 'true', 'switch on: the choice shows, and Player is the default');
  const before = (await events()).length;
  await toList();
  check((await p.evaluate(() => localStorage.getItem('cwh.mywork.view.wes'))) === 'list', 'choosing List is saved on this computer');
  check((await events()).length === before, 'and nothing about the choice goes into the change file');
  await p.reload(); await p.waitForSelector('[data-testid=listview]');
  check((await p.locator('[data-testid=lv-choose-list]').getAttribute('aria-pressed')) === 'true', 'after a reload it is still the list');

  // ------------------------------------------------------------ the list
  check((await bar('data-mode')) === 'idle' && /Nothing is being timed\./.test(await p.locator('[data-testid=lv-idle]').innerText()), 'nothing started yet: the bar says "Nothing is being timed."');
  check(/Press Start on a row/.test(await p.locator('[data-testid=lv-idle]').innerText()) && (await p.locator('dialog[open]').count()) === 0 && !(await has('.pl-sheet')), 'it invites picking a row, with no pop-up and no sheet');
  check(!(await clockState()).running, 'opening the list starts no clock');
  const heads = await p.locator('.lv-main h2').evaluateAll((l) => l.map((h) => h.firstChild.textContent.trim()));
  check(heads.join('|') === 'Owed first|In progress|Up next', `sections in order: ${heads.join(', ')}`);
  check((await p.locator('[data-testid=lv-row] .pl-art svg').count()) === (await p.locator('[data-testid=lv-row]').count()) && (await p.locator('[data-testid=lv-row]').count()) >= 3, 'every row has its picture');
  check(/^Waiting \d+ · Finished today 0$/.test((await p.locator('[data-testid=lv-counts]').innerText()).trim()), 'one line counts waiting and finished today');
  await shot('list-1366-light-idle');

  // Start moves the clock; exactly one row is timing.
  await row('Mailbox over quota').locator('[data-testid=lv-start]').click();
  await p.waitForSelector('[data-testid=lv-row][data-state=timing]');
  check((await timing().count()) === 1 && (await timing().getAttribute('data-item')) === 'SD:48149' && (await bar('data-item')) === 'SD:48149' && (await bar('data-mode')) === 'timing', 'Start on a row puts the clock on it, and the bar says what is timed');
  check((await clockState()).running?.item === 'SD:48149' && (await p.evaluate(() => JSON.parse(localStorage.getItem('cwh.player.wes')).pin)) === 'SD:48149', 'it is the player’s own clock and choice (which is what the team’s "on" dot reads)');
  check((await row('Mailbox over quota').getAttribute('data-section')) === 'doing', 'the row moved to In progress');
  await lib.advance(p, 12);
  check(/^12:0\d$/.test(await p.locator('[data-testid=pl-clock]').innerText()), 'twelve minutes later the bar’s clock says 12:0x');
  check((await row('Mailbox over quota').locator('[data-testid=lv-time]').innerText()) === '0h 12m today', 'the row shows 0h 12m today');
  check((await split('owner_tickets')) === '0h 12m' && (await p.locator('[data-testid=lv-total]').innerText()) === '0h 12m', 'Where today went: 0h 12m, under Owner tickets');
  await shot('list-1366-light');

  // Start on another row: the clock moves, the first one stops, nothing is counted twice.
  await row('SharePoint').locator('[data-testid=lv-start]').click();
  await p.waitForFunction(() => document.querySelector('[data-testid=lv-row][data-state=timing]')?.dataset.item === 'hub-sp-migration');
  let cs = await clockState();
  const pend = Object.values(cs.pending)[0] ?? {};
  check((await timing().count()) === 1 && cs.running?.item === 'hub-sp-migration', 'Start on another row: one row is timing, and it is the new one');
  check(Math.round(pend['SD:48149'] / 60000) === 12 && Object.keys(pend).length === 1, 'the first one stopped and kept its 12 minutes');
  check((await row('Mailbox over quota').locator('[data-testid=lv-start]').count()) === 1, 'its row offers Start again');
  await lib.advance(p, 10);
  check((await split('projects')) === '0h 10m' && (await split('owner_tickets')) === '0h 12m' && (await p.locator('[data-testid=lv-total]').innerText()) === '0h 22m', 'ten minutes on the project: 0h 10m Projects, 0h 12m Owner tickets, 0h 22m in all (no double counting)');
  check((await mine('time.log')).length === 0, 'nothing is logged while the clock runs');

  // The bar stays at the top while scrolling.
  await p.setViewportSize({ width: 1366, height: 500 });
  await p.evaluate(() => { document.querySelector('.main').scrollTop = 260; });
  await p.waitForTimeout(100);
  const stuck = await p.evaluate(() => { const m = document.querySelector('.main'), r = document.querySelector('.lv-bar').getBoundingClientRect(); return { scrolled: m.scrollTop, top: r.top - m.getBoundingClientRect().top, bottom: r.bottom }; });
  check(stuck.scrolled > 100 && stuck.top >= -1 && stuck.top < 20 && stuck.bottom < 500, `the clock bar stays at the top while the list scrolls (scrolled ${stuck.scrolled}, bar top ${Math.round(stuck.top)})`);
  await p.evaluate(() => { document.querySelector('.main').scrollTop = 0; });
  await p.setViewportSize({ width: 1366, height: 768 });

  // ------------------------------------------------------------ Pause with a reason, and how long it took
  await p.click('[data-testid=pl-pause-btn]');
  check(/What came up\?/.test(await p.locator('[data-testid=pl-pause]').innerText()), 'Pause asks "What came up?", the player’s own sheet');
  await p.click('[data-testid=pl-why-phone]');
  await p.waitForSelector('[data-testid=pl-resume]');
  check((await bar('data-mode')) === 'paused' && /Paused · Phone call/i.test(await p.locator('[data-testid=pl-label]').innerText()), 'paused, and the bar says why');
  check(await p.locator('.lv-bar').evaluate((e) => e.classList.contains('paused') && e.classList.contains('k-calm')), 'the bar looks paused (the calm colour)');
  check((await row('SharePoint').locator('[data-testid=lv-resume]').count()) === 1 && (await timing().count()) === 0, 'its row says Resume and no row is timing');
  check(!(await clockState()).running, 'the clock is stopped');
  const logs = await mine('interrupt.log');
  check(logs.length === 1 && logs[0].data.kind === 'phone' && !('minutes' in logs[0].data), 'the phone call is tallied once, as before');
  check((await mine('interrupt.note')).length === 0, 'no minutes yet: it has not ended');
  await shot('list-1366-light-paused');
  await lib.advance(p, 6);
  check(/^10:0\d$/.test(await p.locator('[data-testid=pl-clock]').innerText()), 'paused time is not counted on the item');
  await p.reload(); await p.waitForSelector('[data-testid=pl-resume]');
  check((await bar('data-mode')) === 'paused', 'still paused after a reload');
  await row('SharePoint').locator('[data-testid=lv-resume]').click();
  await p.waitForSelector('[data-testid=lv-row][data-state=timing]');
  check(await until(async () => (await mine('interrupt.note')).length === 1), 'Resume saves how long it took');
  const note = (await mine('interrupt.note'))[0];
  check(note?.data.id === logs[0].data.id && note.data.minutes === 6 && Object.keys(note.data).sort().join() === 'id,minutes', `in the change file: the same interruption, 6 whole minutes, nothing else (${JSON.stringify(note?.data)})`);
  check((await split('interruptions')) === '0h 06m' && /1 interruption today, 1 timed/.test(await p.locator('[data-testid=lv-intr-note]').innerText()), 'Where today went shows Interruptions 0h 06m');
  check((await p.locator('[data-testid=lv-total]').innerText()) === '0h 22m', 'the interruption is not added to the time tracked');
  check(!JSON.stringify(await p.evaluate(() => Object.entries(localStorage).filter(([k]) => /presence/i.test(k)))).includes('"minutes"'), 'no minutes in presence');
  // A break is not an interruption: nothing is tallied and nothing is saved.
  await p.click('[data-testid=pl-pause-btn]'); await p.click('[data-testid=pl-why-break]');
  await lib.advance(p, 7);
  await p.click('[data-testid=pl-resume]');
  await p.waitForSelector('[data-testid=pl-pause-btn]');
  await p.waitForTimeout(200);
  check((await mine('interrupt.log')).length === 1 && (await mine('interrupt.note')).length === 1, 'a break is neither tallied nor timed');

  // ------------------------------------------------------------ an owed update: the card opens, nothing goes out unpressed
  check((await p.locator('[data-testid=lv-update-row]').count()) >= 1, 'Owed first lists the update owed');
  const owedItem = await p.locator('[data-testid=lv-update-row]').first().getAttribute('data-item');
  await p.locator('[data-testid=lv-write]').first().click();
  await p.waitForSelector('[data-testid=lv-card] [data-testid=pl-update]');
  const words = await p.locator('[data-testid=pl-message]').inputValue();
  check(words.length > 20 && !/undefined/.test(words), 'Write it opens the player’s update card with the words to read first');
  check((await sdLog()).length === 0 && (await mine('item.reply')).length === 0, 'nothing has been sent');
  await shot('list-1366-light-update');
  await p.click('[data-testid=pl-update-later]');
  check(!(await has('[data-testid=lv-card]')) && (await sdLog()).length === 0 && (await p.locator(`[data-testid=lv-update-row][data-item="${owedItem}"]`).count()) === 1, 'Later closes the card: nothing sent, and it is still owed');
  await p.locator('[data-testid=lv-write]').first().click();
  await p.waitForSelector('[data-testid=pl-send]');
  await p.click('[data-testid=pl-send]');
  check(await until(async () => (await mine('item.reply')).length === 1), 'Send posts it');
  const sent = await sdLog();
  check(sent.filter((x) => x.action === 'note').length === 1 && sent.length === 1 && (await mine('item.reply'))[0].item === owedItem, 'one note reached the requester, after the press');
  check(await until(async () => !(await has('[data-testid=lv-card]'))), 'the card closes');
  check((await clockState()).running?.item === 'hub-sp-migration' && (await timing().count()) === 1, 'the clock stayed where it was');

  // ------------------------------------------------------------ opening a row's title opens the ticket
  await row('Mailbox over quota').locator('[data-testid=lv-open]').click();
  await p.waitForSelector('dialog.drawer[open]');
  check(/Mailbox over quota/.test(await p.locator('dialog.drawer[open]').innerText()), 'a row’s title opens the ticket, as on the rest of My work');
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => !document.querySelector('dialog.drawer[open]'));

  // ------------------------------------------------------------ Done from the clock bar: the player's sheet
  await row('Mailbox over quota').locator('[data-testid=lv-start]').click();
  await p.waitForFunction(() => document.querySelector('[data-testid=lv-row][data-state=timing]')?.dataset.item === 'SD:48149');
  await lib.advance(p, 3);
  await p.evaluate(() => { window.__cwhDemoSd.length = 0; });
  await p.click('[data-testid=pl-done-btn]');
  await p.waitForSelector('[data-testid=lv-bar] [data-testid=pl-done]');
  check(/#48149/.test(await p.locator('[data-testid=pl-message]').inputValue()), 'Done opens the player’s Done sheet in the bar, message first');
  check((await p.locator('[data-testid=pl-minutes]').innerText()) === '15 min', 'the minutes come from the same clock: 12 + 3, rounded to 5');
  check((await sdLog()).length === 0 && (await mine('time.log')).length === 0, 'nothing is sent or logged before Send');
  await shot('list-1366-light-done');
  await p.evaluate(() => { const bt = document.querySelector('[data-testid=pl-send]'); bt.click(); bt.click(); });
  check(await until(async () => (await mine('time.log')).length === 1), 'Send logs the time');
  const tl = await mine('time.log');
  check(tl.length === 1 && tl[0].item === 'SD:48149' && tl[0].data.hours === 0.25 && tl[0].data.bucket === 'owner_tickets', 'logged once: 15 minutes on that ticket');
  check((await sdLog()).filter((x) => x.action === 'status').length === 1, 'Send twice closed it once');
  check(await until(async () => /Finished today 1$/.test((await p.locator('[data-testid=lv-counts]').innerText()).trim())), 'Finished today counts it');
  check((await row('Mailbox over quota').count()) === 0, 'and it left the list');
  await p.waitForFunction(() => JSON.parse(localStorage.getItem('cwh.clock.wes') || '{}').running?.item === 'hub-sp-migration');
  cs = await clockState();
  check(cs.running?.item === 'hub-sp-migration' && !Object.values(cs.pending).some((d) => d['SD:48149']) && (await timing().count()) === 1, 'get next: the clock is on the other item in progress, and the confirmed minutes are cleared (no orphan time)');
  check((await split('owner_tickets')) === '0h 15m', 'the panel now counts the 15 logged minutes under Owner tickets');
  check(/logged in the team’s shared folder/.test(await p.locator('[data-testid=lv-privacy]').innerText()) && /stays on this computer/.test(await p.locator('[data-testid=lv-privacy]').innerText()), 'the panel says what stays on the computer and what is logged');

  // Back to the player: the same item is on, same clock.
  await p.click('[data-testid=lv-choose-player]');
  await p.waitForSelector('[data-testid=player]');
  check((await p.locator('[data-testid=pl-stage]').getAttribute('data-item')) === 'hub-sp-migration' && (await has('[data-testid=pl-pause-btn]')), 'switching to Player shows the same item, still running');
  // The interruption minutes are saved from the player too.
  await p.click('[data-testid=pl-pause-btn]'); await p.click('[data-testid=pl-why-teams]');
  await lib.advance(p, 4);
  await p.click('[data-testid=pl-resume]');
  check(await until(async () => (await mine('interrupt.note')).length === 2), 'in the player too, Resume saves how long the interruption took');
  check((await mine('interrupt.note'))[1].data.minutes === 4, '4 minutes for the Teams message');

  // ------------------------------------------------------------ the Interruptions page: who sees the minutes
  // (The page is the manager's; an analyst's own minutes show in Where today went. A leadership viewer sees counts only.)
  for (const who of ['cathy', 'matt']) {
    await p.goto(`${file}?demo&feat=${ON}&as=${who}#/interrupts`); await p.waitForSelector('.app, main'); await p.waitForTimeout(500);
    check(!(await has('[data-testid=ir-time-row]')) && !/0h 10m/.test(await p.locator('body').innerText()), `${who} sees no minutes of Wes’s on the Interruptions page`);
  }
  await p.goto(`${file}?demo&feat=${ON}&as=nick#/interrupts`); await p.waitForSelector('[data-testid=interruptions]');
  check((await p.locator('[data-testid=ir-time-row][data-user=wes]').innerText()).includes('0h 10m'), 'the manager sees it');
  await shot('interruptions-manager', true);
  // Switch off, with minutes already in the change file (written while it was on, or by another computer): not shown.
  await open('player', { who: 'nick' });
  await p.evaluate(() => {
    const at = new Date(Date.now() - 3600000).toISOString();
    const lines = [{ id: 't-1', ts: at, user: 'wes', type: 'interrupt.log', data: { kind: 'phone', id: 'i-test' } }, { id: 't-2', ts: at, user: 'wes', type: 'interrupt.note', data: { id: 'i-test', minutes: 9 } }];
    localStorage.setItem('cwh.demo.changes.wes', (localStorage.getItem('cwh.demo.changes.wes') ?? '') + lines.map((l) => JSON.stringify(l)).join('\n') + '\n');
  });
  await p.goto(`${file}?demo&feat=player&as=nick#/interrupts`); await p.reload(); await p.waitForSelector('[data-testid=interruptions]');
  check(!(await has('[data-testid=ir-time]')) && !/0h 09m/.test(await p.locator('[data-testid=interruptions]').innerText()), 'switch off: the Interruptions page has no time section, even with minutes in the change file');

  // ------------------------------------------------------------ the dispatcher's desk keeps My work; "My own work" follows the choice
  await open('desk,dispatch,' + ON, { who: 'trey' });
  check((await has('[data-testid=desk]')) && !(await has('[data-testid=lv-choice]')), 'on support with the desk on: the desk is still what My work shows');
  await p.click('[data-testid=dk-to-mine]');
  await p.waitForSelector('[data-testid=player]');
  await toList();
  check((await has('[data-testid=dk-to-desk]')) && (await has('[data-testid=lv-bar]')), '"My own work" can be the list, with the way back to the desk');
  await p.click('[data-testid=dk-to-desk]');
  await p.waitForSelector('[data-testid=desk]');
  await p.click('[data-testid=dk-to-mine]');
  check(await until(() => has('[data-testid=listview]')), 'and it comes back as the list');

  // ------------------------------------------------------------ sizes, dark, and the brand theme
  for (const [w, h] of [[1366, 768], [1536, 864], [1000, 720], [420, 800]]) {
    for (const scheme of w === 1366 || w === 420 ? ['light', 'dark'] : ['light']) {
      await open(ON, { size: { width: w, height: h }, scheme, flags: { 'cwh.mywork.view.wes': 'list' }, wait: '[data-testid=listview]' });
      await row('Mailbox over quota').locator('[data-testid=lv-start]').click();
      await p.waitForSelector('[data-testid=lv-row][data-state=timing]');
      await lib.advance(p, 5);
      check(await noSideScroll(), `${w}x${h} ${scheme}: no sideways scroll`);
      const g = await p.evaluate(() => {
        const r = (s) => document.querySelector(s).getBoundingClientRect();
        const btns = [...document.querySelectorAll('.lv-bar-btns .pl-btn')].map((x) => x.getBoundingClientRect());
        return { list: r('[data-testid=lv-list]'), day: r('[data-testid=lv-day]'), bar: r('.lv-bar'), btnsIn: btns.length === 3 && btns.every((x) => x.left >= 0 && x.right <= window.innerWidth && x.width > 40), w: window.innerWidth };
      });
      check(g.btnsIn && g.bar.height < h * 0.45, `${w}x${h} ${scheme}: Pause, Stuck and Done are all on screen in the bar`);
      if (w >= 1366) check(g.day.left >= g.list.right - 1, `${w}x${h}: Where today went sits to the right of the list`);
      if (w <= 1000) check(g.day.top >= g.list.bottom - 1 && g.day.width > 250, `${w}x${h}: Where today went drops below the list`);
      await shot(`list-${w}-${scheme}`, w <= 1000);
      if (w === 420) {
        await p.click('[data-testid=pl-done-btn]');
        await p.waitForSelector('[data-testid=pl-done]');
        check(await noSideScroll(), `${w}x${h} ${scheme}: the Done sheet fits too`);
        await shot(`list-${w}-${scheme}-done`);
      }
    }
  }
  // Addition Financial: the bar wears the brand's panel colour, as the player does.
  for (const scheme of ['light', 'dark']) {
    await open(ON, { scheme, flags: { 'cwh.mywork.view.wes': 'list', 'cwh.appearance': JSON.stringify({ palette: 'addition' }) }, wait: '[data-testid=listview]' });
    if ((await p.evaluate(() => document.documentElement.dataset.palette)) !== 'addition') {
      await p.locator('.profile-wrap .me-btn').click();
      await p.getByRole('menuitem', { name: /Appearance/ }).click();
      await p.locator('.ap-grid button', { hasText: 'Addition Financial' }).click();
      await p.getByRole('button', { name: 'Save' }).click();
      await p.waitForTimeout(300);
    }
    await row('Mailbox over quota').locator('[data-testid=lv-start]').click();
    await p.waitForSelector('[data-testid=lv-row][data-state=timing]');
    await lib.advance(p, 5);
    const bg = await p.evaluate(() => getComputedStyle(document.querySelector('.lv-bar')).backgroundColor);
    check((await p.evaluate(() => document.documentElement.dataset.palette)) === 'addition' && bg === (scheme === 'light' ? 'rgb(0, 83, 139)' : 'rgb(0, 74, 124)'), `Addition Financial, ${scheme}: the clock bar is the brand blue (${bg})`);
    check(await noSideScroll(), `Addition Financial, ${scheme}: no sideways scroll`);
    await shot(`list-1366-${scheme}-addition`);
  }

  check(errs.length === 0, `no page errors (${errs.length})`);
  await b.close();
})().catch(async (e) => { console.log('FAIL', e.message.split('\n')[0]); process.exitCode = 1; await b?.close(); });
