// Browser test: the small player that stays (behind its own "miniStay" switch), as far as this Chromium allows.
// Off: the small window is as it was (it closes when My work is left, no tick, no pause line). On: "Pop out when I
// start" is a per-person tick that opens the small window from the Start press; the window stays open and working on
// other hub pages; while paused for a reason it says what for and how long; and a browser that refuses never breaks
// Start. What this cannot show: that the window stays on top of other apps, and what real Edge or a company policy
// does with a window opened from Start. Those need the check on a team computer.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
const note = (m) => console.log('note', m);
const SHOTS = process.env.MINISTAY_SHOTS;
const lib = require('./player-lib.cjs');

const FIXED = new Date('2027-01-20T15:00:00Z'); // a Wednesday: the same on a weekend or a holiday
const skewTo = (hour) => { const d = new Date(FIXED); d.setHours(hour, 0, 0, 0); return d.getTime() - FIXED.getTime(); };

let b;
(async () => {
  b = await chromium.launch();
  const errs = [];
  let ctx, p;
  const open = async (feat, { init, flags = {} } = {}) => {
    await ctx?.close();
    ({ ctx, p } = await lib.openHub(b, { size: { width: 1366, height: 768 }, onError: (e) => { errs.push(e.message); console.log('     pageerror:', e.message.slice(0, 300)); } }));
    await ctx.clock.install({ time: FIXED });
    if (init) await ctx.addInitScript(init);
    await p.goto('about:blank');
    await p.evaluate((ms) => { window.name = `skew:${ms}`; }, skewTo(9));
    await p.goto(`${file}?demo&feat=${feat}&as=wes#/mine`);
    await p.waitForSelector('[data-testid=player], [data-testid=listview]');
    await p.evaluate((f) => { localStorage.setItem('cwh.demo.sdConnected', '1'); Object.entries(f).forEach(([k, v]) => localStorage.setItem(k, v)); }, flags);
    await p.reload();
    await p.waitForSelector('[data-testid=player], [data-testid=listview]');
    await p.evaluate(() => { window.__cwhDemoSd.length = 0; });
  };
  const events = () => p.evaluate(() => (localStorage.getItem('cwh.demo.changes.wes') ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => !String(e.id).startsWith('demo-')));
  const clockState = () => p.evaluate(() => JSON.parse(localStorage.getItem('cwh.clock.wes') || '{}'));
  const minis = () => ctx.pages().filter((x) => x !== p && !x.isClosed());
  const playMailbox = async () => {
    await p.locator('[data-testid=pl-next-row]', { hasText: 'Mailbox over quota' }).click();
    if (await p.locator('[data-testid=pl-ask]').count()) await p.click('[data-testid=pl-play-now]');
    await p.waitForFunction(() => JSON.parse(localStorage.getItem('cwh.clock.wes') || '{}').running?.item === 'SD:48149');
  };
  const goTo = async (view, sel) => { await p.evaluate((v) => { location.hash = '#/' + v; }, view); await p.waitForSelector(sel); await p.waitForTimeout(300); };
  const until = async (f, tries = 60) => { for (let i = 0; i < tries; i++) { if (await f()) return true; await p.waitForTimeout(50); } return false; };

  await open('player');
  const has = await p.evaluate(() => 'documentPictureInPicture' in window && typeof window.documentPictureInPicture.requestWindow === 'function');
  note(`this browser: Chromium ${b.version()}, headless; Document Picture-in-Picture ${has ? 'is offered' : 'is NOT offered'}`);
  if (!has) {
    await open('player,miniStay', { flags: { 'cwh.mini.auto.wes': '1' } });
    await playMailbox();
    check((await p.locator('[data-testid=pl-popout]').count()) === 0 && (await p.locator('[data-testid=pl-auto-pop]').count()) === 0, 'no Document Picture-in-Picture here: no Pop out, no tick, and Start works');
    note('nothing else could be exercised in this browser');
    await b.close();
    return;
  }

  // ------------------------------------------------------------ switch off: as it was
  await open('player', { flags: { 'cwh.mini.auto.wes': '1' } });
  await playMailbox();
  await p.waitForTimeout(400);
  check(minis().length === 0, 'switch off: Start opens nothing, even with the setting saved on this computer');
  check((await p.locator('[data-testid=pl-auto-pop]').count()) === 0 && (await p.locator('[data-testid=pl-popout]').count()) === 1, 'switch off: Pop out is there and the tick is not');
  let [m] = await Promise.all([ctx.waitForEvent('page'), p.click('[data-testid=pl-popout]')]);
  await m.waitForSelector('[data-testid=mini]');
  await m.click('[data-testid=mini-pause]'); await m.click('[data-testid=pl-why-phone]');
  await m.waitForSelector('[data-testid=mini-resume]');
  await lib.advance(p, 3);
  check((await m.locator('[data-testid=mini-since]').count()) === 0 && /Paused · Phone call/i.test(await m.locator('[data-testid=mini-label]').innerText()), 'switch off: the small window says Paused · Phone call as before, with no minutes');
  await goTo('board', '.board-page, .board');
  check(await until(async () => m.isClosed()), 'switch off: leaving My work closes the small window, as before');

  // ------------------------------------------------------------ switch on, setting off
  await open('player,miniStay');
  check((await p.evaluate(() => localStorage.getItem('cwh.mini.auto.wes'))) === null, 'the setting starts off');
  await playMailbox();
  await p.waitForTimeout(400);
  check(minis().length === 0, 'switch on, setting off: Start opens nothing');
  const tick = p.locator('[data-testid=pl-auto-pop]');
  check((await tick.count()) === 1 && !(await tick.isChecked()) && /Pop out when I start/.test(await p.locator('.pl-auto').innerText()), 'a "Pop out when I start" tick sits beside Pop out, unticked');
  await tick.check();
  check((await p.evaluate(() => localStorage.getItem('cwh.mini.auto.wes'))) === '1' && !JSON.stringify(await events()).includes('mini'), 'ticking it is saved on this computer only (nothing in the change file)');
  await p.waitForTimeout(300);
  check(minis().length === 0, 'ticking it opens nothing by itself');

  // ------------------------------------------------------------ setting on: Start opens the small player
  await p.click('[data-testid=pl-pause-btn]'); await p.click('[data-testid=pl-why-skip]');
  await p.waitForSelector('[data-testid=pl-resume]');
  [m] = await Promise.all([ctx.waitForEvent('page'), p.click('[data-testid=pl-resume]')]);
  await m.waitForSelector('[data-testid=mini]');
  check((await m.locator('[data-testid=mini-title]').innerText()).includes('Mailbox over quota') && (await clockState()).running?.item === 'SD:48149', 'setting on: Resume opens the small player from the same press, and the clock runs');
  await m.close();
  await p.waitForFunction(() => document.querySelector('[data-testid=pl-popout]')?.textContent === 'Pop out');
  [m] = await Promise.all([ctx.waitForEvent('page'), p.locator('[data-testid=pl-also-row]').first().click()]);
  await m.waitForSelector('[data-testid=mini-title]');
  await m.waitForFunction(() => document.querySelector('[data-testid=mini-title]')?.textContent.includes('SharePoint'));
  check((await clockState()).running?.item === 'hub-sp-migration', 'playing another item opens it too, on that item');
  await p.reload(); await p.waitForSelector('[data-testid=pl-auto-pop]');
  check(await p.locator('[data-testid=pl-auto-pop]').isChecked(), 'the tick is remembered after a reload');
  check(minis().length === 0, 'a reload does not open it (only a press does)');
  [m] = await Promise.all([ctx.waitForEvent('page'), p.click('[data-testid=pl-popout]')]);
  await m.waitForSelector('[data-testid=mini]');
  await lib.advance(p, 7);
  await m.waitForTimeout(1100);

  // ------------------------------------------------------------ it stays open on other hub pages
  await goTo('board', '.board-page, .board');
  check(!m.isClosed() && (await p.locator('[data-testid=player]').count()) === 0, 'on the Board the small window is still open');
  check((await m.locator('[data-testid=mini-title]').innerText()).includes('SharePoint') && /^7:0\d$/.test(await m.locator('[data-testid=mini-clock]').innerText()), `it still shows the item and the clock (${await m.locator('[data-testid=mini-clock]').innerText()})`);
  await lib.advance(p, 3);
  await m.waitForTimeout(1100);
  check(/^10:0\d$/.test(await m.locator('[data-testid=mini-clock]').innerText()), 'and the clock keeps ticking there');
  if (SHOTS) { await m.setViewportSize({ width: 340, height: 210 }); await m.screenshot({ path: `${SHOTS}/ministay-running.png` }); }
  // Pause with a reason, from the small window, on another page.
  await m.click('[data-testid=mini-pause]');
  await m.waitForSelector('[data-testid=pl-why-phone]');
  await m.click('[data-testid=pl-why-phone]');
  await m.waitForSelector('[data-testid=mini-resume]');
  check(!(await clockState()).running && (await events()).filter((e) => e.type === 'interrupt.log' && e.data.kind === 'phone').length === 1, 'Pause there stops the one clock and tallies the phone call once');
  check((await m.locator('[data-testid=mini-since]').innerText()) === 'Phone call · 0 min' && /^Paused$/i.test(await m.locator('[data-testid=mini-label]').innerText()), 'paused: it says "Phone call · 0 min"');
  await lib.advance(p, 6);
  await m.waitForTimeout(1100);
  check((await m.locator('[data-testid=mini-since]').innerText()) === 'Phone call · 6 min', 'six minutes later: "Phone call · 6 min"');
  check(await m.locator('[data-testid=mini-resume]').evaluate((e) => e.classList.contains('is-main')), 'Resume is the main button');
  if (SHOTS) { await m.setViewportSize({ width: 340, height: 210 }); await m.screenshot({ path: `${SHOTS}/ministay-paused.png` }); }
  check(!JSON.stringify(await p.evaluate(() => Object.entries(localStorage).filter(([k]) => /presence/i.test(k)))).includes('Phone'), 'nothing about the reason is in presence');
  // Back to My work and away again: still there.
  await goTo('mine', '[data-testid=player]');
  check(!m.isClosed() && /Paused · Phone call/i.test(await p.locator('[data-testid=pl-label]').innerText()) && (await m.locator('[data-testid=mini-since]').innerText()) === 'Phone call · 6 min', 'back on My work: the same small window, the player agrees it is paused for a phone call');
  await goTo('board', '.board-page, .board');
  check(!m.isClosed() && (await m.locator('[data-testid=mini-resume]').count()) === 1, 'and away again: still open');
  await m.click('[data-testid=mini-resume]');
  await m.waitForSelector('[data-testid=mini-pause]');
  check((await clockState()).running?.item === 'hub-sp-migration' && (await m.locator('[data-testid=mini-since]').count()) === 0, 'Resume there starts the clock again');
  check(ctx.pages().filter((x) => !x.isClosed()).length === 2, 'one hub tab and one small window: no second one opened');
  // Done there: My work opens with the sheet.
  await p.evaluate(() => { document.hasFocus = () => true; });
  await m.click('[data-testid=mini-done]');
  await p.waitForSelector('[data-testid=player] [data-testid=pl-done]');
  await m.waitForTimeout(600);
  check(/#\/mine/.test(p.url()) && (await m.locator('[data-testid=pl-done]').count()) === 0 && !m.isClosed(), 'Done pressed there takes the hub to My work with the Done sheet open (once, in the hub)');
  await p.click('[data-testid=pl-done] .pl-x');
  // "Open the hub" from another page goes to My work.
  await goTo('board', '.board-page, .board');
  await m.click('[data-testid=mini-hub]');
  await p.waitForSelector('[data-testid=player]');
  check(/#\/mine/.test(p.url()) && !m.isClosed(), '"Open the hub" there goes to My work');
  // The hub's own button still closes it, and closing the hub tab closes it.
  await p.click('[data-testid=pl-popout]');
  check(await until(async () => m.isClosed()), 'the hub’s button closes it');
  [m] = await Promise.all([ctx.waitForEvent('page'), p.click('[data-testid=pl-popout]')]);
  await p.close();
  for (let i = 0; i < 40 && !m.isClosed(); i++) await new Promise((r) => setTimeout(r, 100));
  check(m.isClosed(), 'closing the hub tab closes the small window');

  // ------------------------------------------------------------ the list view starts it too
  await open('player,miniStay,listView', { flags: { 'cwh.mini.auto.wes': '1', 'cwh.mywork.view.wes': 'list' } });
  [m] = await Promise.all([ctx.waitForEvent('page'), p.locator('[data-testid=lv-row]', { hasText: 'Mailbox over quota' }).locator('[data-testid=lv-start]').click()]);
  await m.waitForSelector('[data-testid=mini-title]');
  check((await m.locator('[data-testid=mini-title]').innerText()).includes('Mailbox over quota') && (await p.locator('[data-testid=lv-row][data-state=timing]').count()) === 1, 'Start on a List row opens the small player as well');
  check((await p.locator('[data-testid=lv-bar] [data-testid=pl-auto-pop]').count()) === 1, 'the tick is in the list’s clock bar');

  // ------------------------------------------------------------ the browser refuses: Start still works
  await open('player,miniStay', { flags: { 'cwh.mini.auto.wes': '1' }, init: () => { try { window.documentPictureInPicture.requestWindow = () => Promise.reject(new DOMException('Blocked by policy', 'NotAllowedError')); } catch { /* not offered */ } } });
  await playMailbox();
  await p.waitForTimeout(400);
  check(minis().length === 0 && (await clockState()).running?.item === 'SD:48149' && (await p.locator('[data-testid=pl-pause-btn]').count()) === 1, 'refused (simulated): Start still starts the item and the clock, and nothing opens');
  const said = (await p.locator('[role=alert], [role=alertdialog], .toast, .banner.error').allInnerTexts()).join(' | ');
  check(!/small window|pop out|picture|blocked|policy|not allowed/i.test(said) && (await p.locator('dialog[open]').count()) === 0, `and no error about it is shown (${said.slice(0, 80) || 'nothing'})`);
  check((await p.locator('[data-testid=pl-popout]').count()) === 1, 'Pop out is still offered (a refused Start is not held against it)');
  await open('player,miniStay', { flags: { 'cwh.mini.auto.wes': '1' }, init: () => { try { window.documentPictureInPicture.requestWindow = () => { throw new Error('boom'); }; } catch { /* not offered */ } } });
  await playMailbox();
  check((await clockState()).running?.item === 'SD:48149', 'a browser that throws (simulated): Start still works');
  await open('player,miniStay', { flags: { 'cwh.mini.auto.wes': '1' }, init: () => { try { Object.defineProperty(window, 'documentPictureInPicture', { value: undefined, configurable: true }); } catch { /* fine */ } } });
  await playMailbox();
  check((await clockState()).running?.item === 'SD:48149' && (await p.locator('[data-testid=pl-auto-pop]').count()) === 0 && (await p.locator('[data-testid=pl-popout]').count()) === 0, 'not offered at all (simulated): Start works, with no Pop out and no tick');

  check(errs.length === 0, `no page errors (${errs.length})`);
  await b.close();
})().catch(async (e) => { console.log('FAIL', e.message.split('\n')[0]); process.exitCode = 1; await b?.close(); });
