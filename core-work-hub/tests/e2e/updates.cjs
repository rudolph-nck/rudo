// Browser test: requester updates play first (the "updatesFirst" switch, with the player on).
// An analyst sends two owed updates and lands on real work; a failed post stays in the queue; pressing twice posts
// once; with 60 late tickets, three go out in a row and then one piece of real work comes first.
// Demo data only; the late tickets are made up here, in the test. The pretend Service Desk's log is window.__cwhDemoSd.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
const SHOTS = process.env.UPDATES_SHOTS; // a folder: also save screenshots there
const lib = require('./player-lib.cjs');

let b;
(async () => {
  b = await chromium.launch();
  const errs = [];
  let ctx, p, size = { width: 1366, height: 768 }, scheme = 'light';
  const url = (who, feat) => `${file}?demo&feat=${feat}&as=${who}#/mine`;
  /** A clean profile, the demo seeded, connected to the pretend Service Desk, then `tweak` applied to the ticket snapshot. */
  const open = async (who, feat, tweak, arg) => {
    await ctx?.close();
    ({ ctx, p } = await lib.openHub(b, { size, scheme, onError: (e) => { errs.push(e.message); console.log('     pageerror:', e.message.slice(0, 300)); } }));
    await p.goto(url(who, feat));
    await p.waitForSelector('[data-testid=player]');
    await p.evaluate(() => localStorage.setItem('cwh.demo.sdConnected', '1'));
    if (tweak) await p.evaluate(tweak, arg);
    await p.reload();
    await p.waitForSelector('[data-testid=player]');
    await p.evaluate(() => { window.__cwhDemoSd.length = 0; });
  };
  const events = (who) => p.evaluate((u) => (localStorage.getItem('cwh.demo.changes.' + u) ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => !String(e.id).startsWith('demo-')), who);
  const sdLog = () => p.evaluate(() => window.__cwhDemoSd.map((x) => ({ ...x })));
  const stage = () => p.locator('[data-testid=pl-stage]');
  const card = () => stage().getAttribute('data-card');
  const onItem = () => stage().getAttribute('data-item');
  const message = () => p.locator('[data-testid=pl-message]').inputValue();
  const side = async () => (await p.locator('.pl-side').innerText()).replace(/\n+/g, ' / ');
  const sendTwice = () => p.evaluate(() => { const bt = document.querySelector('[data-testid=pl-send]'); bt.click(); bt.click(); });

  // Two of Wes's tickets last heard from IT well over a week ago: both owe an update.
  const twoLate = () => {
    const s = JSON.parse(localStorage.getItem('cwh.demo.snapshot'));
    const ago = (d) => new Date(Date.now() - d * 864e5).toISOString();
    for (const t of s.items) {
      if (t.source_id === '48149') Object.assign(t, { responded: ago(16), last_note: ago(12) });
      if (t.source_id === '48088') Object.assign(t, { responded: ago(16), last_note: ago(10) });
      if (t.source_id === '48093') Object.assign(t, { last_note: ago(0.01) }); // heard from this morning: nothing owed
    }
    localStorage.setItem('cwh.demo.snapshot', JSON.stringify(s));
  };

  // ------------------------------------------------------------ the player alone: nothing changes
  await open('wes', 'player', twoLate);
  check((await card()) !== 'update' && (await p.locator('[data-testid=pl-update]').count()) === 0, 'with only the player on, owed updates don’t play');
  await p.click('[data-testid=pl-rest] summary'); await p.waitForSelector('.page.my-work');
  check(/Mailbox over quota/.test(await p.locator('.mw-waiting').innerText()), 'and “Requesters waiting on you” lists the late one, as before');

  // ------------------------------------------------------------ updates play first
  await open('wes', 'player,updatesFirst', twoLate);
  check((await card()) === 'update', 'an owed update comes up first, before the work that’s in progress');
  check(/^Update owed to Finance, last heard /.test(await p.locator('[data-testid=pl-update-title]').innerText()), 'it says who is owed and when they last heard: “Update owed to Finance, last heard …”');
  check((await onItem()) === 'SD:48149' && /Mailbox over quota/.test(await p.locator('.pl-ticket').innerText()), 'most overdue first, with its ticket open on the right');
  const s0 = await side();
  check(/UPDATES OWED\s*2/i.test(s0), 'the side says how many are owed (2)');
  const upNext = await p.locator('[data-testid=pl-upnext]').innerText().catch(() => '');
  const also = await p.locator('[data-testid=pl-also]').innerText().catch(() => '');
  check(!/Mailbox over quota|Veeam copy job/.test(upNext + also), 'the same tickets don’t also show as work while their update is up');
  check(/Laptop keyboard/.test(upNext), 'the rest of the queue is still there');
  await p.click('[data-testid=pl-rest] summary'); await p.waitForSelector('.page.my-work');
  check(!/Mailbox over quota|Veeam copy job/.test(await p.locator('.mw-waiting').innerText().catch(() => '')), '“Requesters waiting on you” no longer lists what the queue is showing');
  await p.click('[data-testid=pl-rest] summary');
  check((await sdLog()).length === 0 && (await events('wes')).length === 0, 'nothing has been sent or saved yet');

  // One tap picks the line; each keeps the next-update date; the person can edit.
  const lines = await p.locator('[data-testid^=pl-line-]').allInnerTexts();
  check(lines.join('|') === 'Working on it now|In the queue, not started yet|Waiting on a vendor|Need your reply|Is this still needed?', 'five one-tap lines');
  check(/we haven’t started it yet/.test(await message()) && /Next update by /.test(await message()) && !/</.test(await message()), 'the draft is filled in with the line that fits (not started yet), with no blank left');
  const day = await p.evaluate(() => { const d = new Date(); d.setDate(d.getDate() + 6); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; });
  await p.fill('[data-testid=pl-next-date]', day);
  const words = await p.evaluate((d) => new Date(d + 'T12:00:00').toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' }), day);
  check((await message()).includes(`Next update by ${words}`), 'changing the date changes it in the draft');
  for (const [k, re] of [['vendor', /waiting on a vendor/], ['reply', /need your reply/], ['needed', /still needed/], ['now', /working on it now/]]) {
    await p.click(`[data-testid=pl-line-${k}]`);
    const m = await message();
    check(re.test(m) && m.includes(`Next update by ${words}`), `“${k}” refills the draft and keeps the next-update date`);
  }
  await p.fill('[data-testid=pl-message]', `${await message()} The archive job is half way.`);
  const shown = await message();

  // A failed post stays in the queue.
  await p.evaluate(() => { const log = window.__cwhDemoSd; log.push = (x) => { if (x.action === 'note' && window.__failNote) throw new Error('Service Desk is not answering'); return Array.prototype.push.call(log, x); }; window.__failNote = true; });
  await p.click('[data-testid=pl-send]');
  await p.waitForSelector('[data-testid=pl-reason]');
  check(/Not posted\. Service Desk said: Service Desk is not answering/.test(await p.locator('[data-testid=pl-reason]').innerText()), 'Service Desk refuses the post: the reason shows');
  check((await card()) === 'update' && (await onItem()) === 'SD:48149' && (await message()) === shown, 'the update stays in the queue, words intact');
  check((await events('wes')).length === 0 && (await sdLog()).length === 0, 'nothing was recorded as sent');
  check(await p.locator('[data-testid=pl-copy]').isVisible(), 'and the words can be copied to send from the ticket');
  await p.evaluate(() => { window.__failNote = false; });

  // Pressing twice posts once.
  await sendTwice();
  await p.waitForFunction(() => document.querySelector('[data-testid=pl-stage]')?.getAttribute('data-item') === 'SD:48088');
  let log = await sdLog();
  check(log.filter((x) => x.action === 'note').length === 1 && log[0].toRequester === true && log[0].text === shown, 'Send twice posted once, to the requester, with exactly the words shown');
  let ev = await events('wes');
  const replies = ev.filter((e) => e.type === 'item.reply');
  check(replies.length === 1 && replies[0].item === 'SD:48149' && replies[0].data.via === 'hub' && replies[0].data.kind === 'update' && replies[0].data.nextUpdate === day, 'the hub recorded one reply, with the next-update date that was chosen');
  check(!JSON.stringify(ev).includes('archive job'), 'the words are not in the shared change file');
  check(ev.every((e) => e.type === 'item.reply'), 'and nothing else was saved (no time, no move)');

  // The second one, then real work.
  check((await card()) === 'update' && /^Update owed to Operations/.test(await p.locator('[data-testid=pl-update-title]').innerText()), 'Send and get next: the next owed update comes up');
  check(/Last one for now/.test(await p.locator('[data-testid=pl-update-count]').innerText()), 'a quiet count: this is the last one for now');
  await sendTwice();
  await p.waitForFunction(() => document.querySelector('[data-testid=pl-stage]')?.getAttribute('data-card') === 'item');
  check((await onItem()) === 'hub-sp-migration', 'two updates sent: it lands on real work');
  await p.waitForFunction(() => JSON.parse(localStorage.getItem('cwh.clock.wes') || '{}').running?.item === 'hub-sp-migration');
  check(/Now working on/i.test(await p.locator('[data-testid=pl-label]').innerText()), 'and the clock starts on it (get next)');
  log = await sdLog();
  check(log.filter((x) => x.action === 'note').length === 2 && log.every((x) => x.action === 'note'), 'two notes in all, nothing else sent');
  const s1 = await side();
  check(!/UPDATES OWED/i.test(s1) && /Mailbox over quota/.test(s1) && /Veeam copy job/.test(s1), 'the two tickets are back in their normal place in the queue');
  check((await events('wes')).filter((e) => e.type === 'time.log').length === 0, 'sending updates logs no time');

  // ------------------------------------------------------------ not connected to Service Desk: copy, or say it's been told
  await open('wes', 'player,updatesFirst', twoLate);
  await p.evaluate(() => localStorage.removeItem('cwh.demo.sdConnected'));
  await p.reload(); await p.waitForSelector('[data-testid=pl-update]');
  check(/not connected to Service Desk/.test(await p.locator('[data-testid=pl-reason]').innerText()) && await p.locator('[data-testid=pl-send]').isDisabled(), 'not connected: the reason shows and Send is off');
  await p.click('[data-testid=pl-update-later]');
  await p.waitForFunction(() => document.querySelector('[data-testid=pl-stage]')?.getAttribute('data-item') === 'SD:48088');
  check(true, 'Later puts it off and the next one comes up');
  await p.evaluate(() => { const bt = document.querySelector('[data-testid=pl-update-told]'); bt.click(); bt.click(); });
  await p.waitForFunction(() => document.querySelector('[data-testid=pl-stage]')?.getAttribute('data-card') !== 'update');
  ev = await events('wes');
  check(ev.filter((e) => e.type === 'item.reply').length === 1 && ev[0].data.via === 'Service Desk' && (await sdLog()).length === 0, '“Already told them” records it once and posts nothing');
  check(/UPDATES OWED\s*1/i.test(await side()) && /put off for now/.test(await side()), 'the one put off is still counted');

  // ------------------------------------------------------------ 60 late tickets for one person
  const sixty = (count) => {
    const s = JSON.parse(localStorage.getItem('cwh.demo.snapshot'));
    const base = s.items.find((t) => t.source_id === '48149');
    const what = ['Shared drive folder access', 'Label printer offline', 'New starter laptop', 'Report export fails', 'Password reset loop', 'Scanner profile missing', 'Calendar not syncing', 'Desk phone swap', 'Badge reader fault', 'VPN drops at lunch'];
    const where = ['Lending', 'Finance', 'Branch 3', 'Branch 5', 'Call Center', 'Facilities', 'HR Operations', 'Audit', 'Marketing', 'Collections'];
    const ago = (d) => new Date(Date.now() - d * 864e5).toISOString();
    for (let n = 0; n < count; n++) {
      const id = String(49001 + n);
      s.items.push({ ...base, source_id: id, source_rid: `16043300000${id}`, source_url: base.source_url.replace('48149', id), title: `${what[n % 10]} (${where[(n * 3) % 10]})`, requester: where[(n * 3) % 10], source_priority: 'Low', created: ago(50 + n), responded: ago(49 + n), last_note: ago(15 + (n % 25)) });
    }
    Object.assign(s.items.find((t) => t.source_id === '48093'), { last_note: ago(0.01) });
    localStorage.setItem('cwh.demo.snapshot', JSON.stringify(s));
  };
  for (const theme of SHOTS ? ['dark', 'light'] : ['light']) {
    scheme = theme;
    await open('wes', 'player,updatesFirst', sixty, 60);
    if (SHOTS) { await p.evaluate((t) => { document.documentElement.dataset.theme = t; }, theme); await p.waitForTimeout(250); await p.screenshot({ path: `${SHOTS}/60-late-1366x768-${theme}.png` }); }
  }
  check((await card()) === 'update', '60 late tickets: what they see first is one update to send');
  check(/UPDATES OWED\s*60/i.test(await side()) && /and 57 more, after one piece of work/.test(await side()), 'three in the list, and a quiet count of the rest (57)');
  check((await p.locator('[data-testid=pl-updates] li').count()) === 3, 'never more than three showing');
  check(/2 more after this · 57 more waiting/.test(await p.locator('[data-testid=pl-update-count]').innerText()), 'the card counts quietly too');
  const fits = await p.evaluate(() => { const m = document.querySelector('.main'); const s = document.querySelector('.pl-stage'); const r = document.querySelector('[data-testid=pl-send]').getBoundingClientRect(); return m.scrollHeight <= m.clientHeight + 1 && r.bottom <= s.getBoundingClientRect().bottom + 1 && r.bottom <= innerHeight; });
  check(fits, '1366x768: the whole card shows without scrolling the page');
  for (let n = 1; n <= 3; n++) {
    const was = await onItem();
    await sendTwice();
    await p.waitForFunction((x) => document.querySelector('[data-testid=pl-stage]')?.getAttribute('data-item') !== x, was);
  }
  check((await card()) === 'item' && (await onItem()) === 'hub-sp-migration', 'after three in a row, one piece of real work comes up');
  check((await sdLog()).filter((x) => x.action === 'note').length === 3, 'three notes went out, one each');
  check(/Three sent in a row\. 57 more after this piece of work/.test(await side()), 'the side says what’s left, quietly');
  if (SHOTS) await p.screenshot({ path: `${SHOTS}/60-late-after-three-1366x768-light.png` });
  // The piece of work is done (one part of the project): more updates.
  await p.click('[data-testid=pl-done-btn]');
  await p.click('[data-testid=pl-send]');
  await p.waitForFunction(() => document.querySelector('[data-testid=pl-stage]')?.getAttribute('data-card') === 'update');
  check(/and 54 more, after one piece of work/.test(await side()), 'once that piece of work is done, the next three updates play');

  // ------------------------------------------------------------ on support: a P2 update shows the owner's last line
  await open('trey', 'player,updatesFirst');
  if ((await card()) === 'intake') await p.click('[data-testid=pl-intake-later]');
  check((await card()) !== 'update' && /P1/.test(await stage().innerText()), 'a P1 (or forced work) still comes before any update');
  // The P1 has had its turn (on this PC the player remembers it took over once): now the updates come before normal work.
  await p.evaluate(() => {
    const d = new Date(); const day = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const id = document.querySelector('[data-testid=pl-stage]').getAttribute('data-item');
    localStorage.setItem('cwh.player.trey', JSON.stringify({ ...JSON.parse(localStorage.getItem('cwh.player.trey') || '{}'), tookOver: [id], day }));
  });
  await p.reload();
  await p.waitForFunction(() => document.querySelector('[data-testid=pl-stage]')?.getAttribute('data-card') === 'update');
  const lineCount = await p.locator('[data-testid=pl-owner-line]').count();
  const eyebrow = await p.locator('[data-testid=pl-update] .pl-eyebrow').innerText();
  check(lineCount === 1 && /on support/i.test(eyebrow), 'on support, a P1 or P2 update for someone else’s ticket plays for me, with the owner’s last line (or a plain line saying there is none)');

  check(errs.length === 0, `no page errors${errs.length ? ': ' + errs.join(' | ') : ''}`);
  await b.close();
})().catch(async (e) => { console.log('FAIL', e.message.split('\n')[0], (e.stack || '').split('\n').find((l) => /updates|_player-x/.test(l)) ?? ''); process.exitCode = 1; try { await b?.close(); } catch { /* gone */ } });
