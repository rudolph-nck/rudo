// Browser test: the mini player (Document Picture-in-Picture), as far as this Chromium allows.
// Pop out, the clock from the saved start time, Pause with all six reasons, Resume, Done and Stuck (hub brought forward,
// or the sheet in the small window when it can't be), closing, and the button hiding when the browser says no.
// What this cannot show: that the window really stays on top of other apps, its real size, and Edge policies. Those
// need the one-minute check on a team computer in real Edge.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
const note = (m) => console.log('note', m);
const SHOTS = process.env.PLAYER_SHOTS;
const lib = require('./player-lib.cjs');

let b;
(async () => {
  b = await chromium.launch();
  const errs = [];
  let ctx, p, scheme = 'light';
  const open = async (init) => {
    await ctx?.close();
    ({ ctx, p } = await lib.openHub(b, { size: { width: 1366, height: 768 }, scheme, onError: (e) => { errs.push(e.message); console.log('     pageerror:', e.message.slice(0, 300)); } }));
    if (init) await ctx.addInitScript(init);
    await p.goto(`${file}?demo&feat=player&as=wes#/mine`);
    await p.waitForSelector('[data-testid=player]');
    await p.evaluate(() => localStorage.setItem('cwh.demo.sdConnected', '1'));
    await p.reload();
    await p.waitForSelector('[data-testid=player]');
    await p.evaluate(() => { window.__cwhDemoSd.length = 0; });
  };
  const events = () => p.evaluate(() => (localStorage.getItem('cwh.demo.changes.wes') ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l)).filter((e) => !String(e.id).startsWith('demo-')));
  const clockState = () => p.evaluate(() => JSON.parse(localStorage.getItem('cwh.clock.wes') || '{}'));
  const sdLog = () => p.evaluate(() => window.__cwhDemoSd.map((x) => ({ ...x })));
  const popOut = async () => { const [m] = await Promise.all([ctx.waitForEvent('page'), p.click('[data-testid=pl-popout]')]); await m.waitForSelector('[data-testid=mini]'); return m; };

  await open();
  const has = await p.evaluate(() => 'documentPictureInPicture' in window && typeof window.documentPictureInPicture.requestWindow === 'function');
  note(`this browser: Chromium ${b.version()}, headless; Document Picture-in-Picture ${has ? 'is offered' : 'is NOT offered'}`);

  // Play a Service Desk ticket.
  await p.locator('[data-testid=pl-next-row]', { hasText: 'Mailbox over quota' }).click();
  if (await p.locator('[data-testid=pl-ask]').count()) await p.click('[data-testid=pl-play-now]');
  await p.waitForFunction(() => document.querySelector('[data-testid=pl-title]')?.textContent.includes('Mailbox'));
  await p.waitForFunction(() => JSON.parse(localStorage.getItem('cwh.clock.wes') || '{}').running?.item === 'SD:48149');

  if (!has) {
    check((await p.locator('[data-testid=pl-popout]').count()) === 0, 'no Document Picture-in-Picture here: the Pop out button is hidden');
    check(await p.locator('[data-testid=pl-pause-btn]').isVisible(), 'and the player works as before');
    note('nothing else could be exercised in this browser');
    await b.close();
    return;
  }

  // ------------------------------------------------------------ pop out
  const btn = p.locator('[data-testid=pl-popout]');
  check(await btn.isVisible() && (await btn.innerText()) === 'Pop out', 'a Pop out button sits beside the clock');
  check(/closes when this hub tab closes/.test(await btn.getAttribute('title')), 'its tooltip says the small window closes with the hub tab');
  check(ctx.pages().length === 1, 'nothing opens by itself');
  let m = await popOut();
  check(ctx.pages().length === 2, 'a click opens the small window');
  check((await m.locator('[data-testid=mini-title]').innerText()).includes('Mailbox over quota'), 'it shows the title');
  check((await m.locator('[data-testid=mini-pause], [data-testid=mini-done], [data-testid=mini-stuck]').count()) === 3, 'with Pause, Done and Stuck');
  const look = await m.evaluate(() => { const s = getComputedStyle(document.querySelector('[data-testid=mini]')); const bt = getComputedStyle(document.querySelector('[data-testid=mini-done]')); return { bg: s.backgroundColor, color: s.color, radius: bt.borderRadius, styles: document.head.querySelectorAll('style, link[rel=stylesheet]').length }; });
  check(look.styles > 0 && look.bg !== 'rgba(0, 0, 0, 0)' && look.color === 'rgb(255, 255, 255)' && look.radius !== '0px', `the hub’s styles came with it (${look.bg})`);
  check((await btn.innerText()) === 'Close the small window', 'the hub’s button now closes it');

  // The clock: from the saved start time, the same in both.
  await lib.advance(p, 7);
  await m.waitForTimeout(1100);
  const both = [await p.locator('[data-testid=pl-clock]').innerText(), await m.locator('[data-testid=mini-clock]').innerText()];
  check(/^7:0\d$/.test(both[0]) && /^7:0\d$/.test(both[1]), `seven minutes later both clocks say 7:0x (${both.join(' / ')})`);
  if (SHOTS) {
    await m.setViewportSize({ width: 340, height: 210 });
    await m.screenshot({ path: `${SHOTS}/mini-340x210-light.png` });
    await p.screenshot({ path: `${SHOTS}/mini-hub-1366x768-light.png` });
  }

  // ------------------------------------------------------------ pause and resume, in the small window
  await m.click('[data-testid=mini-pause]');
  await m.waitForSelector('[data-testid=pl-why-phone]');
  const why = await m.locator('[data-testid^=pl-why-]').allInnerTexts();
  check(why.join('|') === 'Teams message|Walk-up|Phone call|Email|Urgent ticket|Break|Skip the question', 'Pause asks “What came up?” with all six choices (and Skip), in the small window');
  if (SHOTS) { await m.setViewportSize({ width: 440, height: 640 }); await m.screenshot({ path: `${SHOTS}/mini-440x640-light-pause.png` }); await m.setViewportSize({ width: 340, height: 210 }); }
  await m.click('[data-testid=pl-why-phone]');
  await m.waitForSelector('[data-testid=mini-resume]');
  check(!(await clockState()).running && /Paused · Phone call/i.test(await p.locator('[data-testid=pl-label]').innerText()), 'a tap pauses the clock, and the hub shows it paused for a phone call');
  check((await events()).filter((e) => e.type === 'interrupt.log' && e.data.kind === 'phone').length === 1, 'the phone call is on the tally, once');
  check(/Paused/i.test(await m.locator('[data-testid=mini-label]').innerText()), 'the small window says Paused and offers Resume');
  await lib.advance(p, 3);
  await m.click('[data-testid=mini-resume]');
  await m.waitForSelector('[data-testid=mini-pause]');
  check((await clockState()).running?.item === 'SD:48149' && /^7:0\d$/.test(await m.locator('[data-testid=mini-clock]').innerText()), 'Resume starts it again; the three minutes away are not counted');
  await lib.advance(p, 6);

  // ------------------------------------------------------------ Done and Stuck
  // What this browser does by itself when the small window asks for the hub tab.
  await m.click('[data-testid=mini-done]');
  await p.waitForSelector('[data-testid=pl-done], [data-testid=pl-in-mini]');
  await m.waitForTimeout(600);
  const natural = (await m.locator('[data-testid=pl-done]').count()) ? 'in the small window' : 'in the hub tab';
  note(`unforced, in this headless browser, Done opened the sheet ${natural} (document.hasFocus() after window.focus() decides; headless has no real window focus, so this says nothing about Edge)`);
  await (natural === 'in the hub tab' ? p : m).click('[data-testid=pl-done] .pl-x');

  // The hub comes forward: the sheet opens there.
  await p.evaluate(() => { document.hasFocus = () => true; });
  await m.click('[data-testid=mini-stuck]');
  await p.waitForSelector('[data-testid=pl-stuck]');
  await m.waitForTimeout(500);
  check((await m.locator('[data-testid=pl-stuck]').count()) === 0 && (await p.locator('[data-testid=pl-in-mini]').count()) === 0, 'Stuck: when the hub tab comes forward, the sheet is open there and not in the small window');
  await p.click('[data-testid=pl-stuck] .pl-x');
  await m.click('[data-testid=mini-done]');
  await p.waitForSelector('[data-testid=pl-done]');
  await m.waitForTimeout(500);
  check((await m.locator('[data-testid=pl-done]').count()) === 0, 'Done: the same');
  await p.click('[data-testid=pl-done] .pl-x');

  // The hub can't be brought forward: the sheet shows in the small window, and only there.
  await p.evaluate(() => { document.hasFocus = () => false; });
  await m.click('[data-testid=mini-stuck]');
  await m.waitForSelector('[data-testid=pl-stuck]');
  check((await p.locator('[data-testid=pl-stuck]').count()) === 0 && (await p.locator('[data-testid=pl-in-mini]').count()) === 1, 'Stuck: when it can’t, the sheet is in the small window, and the hub says so instead of showing a second one');
  await m.click('[data-testid=pl-stuck] .pl-x');
  await m.waitForSelector('[data-testid=mini-done]');
  await m.click('[data-testid=mini-done]');
  await m.waitForSelector('[data-testid=pl-done]');
  check((await m.locator('[data-testid=pl-minutes]').innerText()) === '15 min', 'Done there starts from the clock: 7 + 6 minutes, rounded to 15');
  if (SHOTS) { await m.setViewportSize({ width: 440, height: 640 }); await m.screenshot({ path: `${SHOTS}/mini-440x640-light-done.png` }); }
  const words = await m.locator('[data-testid=pl-message]').inputValue();
  await m.evaluate(() => { const bt = document.querySelector('[data-testid=pl-send]'); bt.click(); bt.click(); });
  await p.waitForFunction(() => document.querySelector('[data-testid=pl-stage]')?.getAttribute('data-item') !== 'SD:48149');
  for (let i = 0; i < 40 && (await events()).filter((e) => e.type === 'time.log').length < 1; i++) await p.waitForTimeout(50);
  const log = await sdLog();
  check(log.filter((x) => x.action === 'status').length === 1 && log.find((x) => x.action === 'status').text.includes(words.slice(0, 30)), 'Send twice in the small window closed the ticket once, with the words shown');
  const tl = (await events()).filter((e) => e.type === 'time.log');
  check(tl.length === 1 && tl[0].item === 'SD:48149' && tl[0].data.hours === 0.25, 'and logged the 15 minutes once');
  await m.waitForFunction(() => document.querySelector('[data-testid=mini]')?.getAttribute('data-item') === 'hub-sp-migration');
  check((await m.locator('[data-testid=mini-title]').innerText()).includes('SharePoint') && (await m.locator('[data-testid=mini-pause]').count()) === 1, 'get next: the small window moves on to the next item, running');

  // ------------------------------------------------------------ closing
  await m.close();
  await p.waitForFunction(() => document.querySelector('[data-testid=pl-popout]')?.textContent === 'Pop out');
  check(true, 'closing the small window leaves the hub as it was, with Pop out offered again');
  check((await clockState()).running?.item === 'hub-sp-migration', 'and the clock keeps running');
  m = await popOut();
  await p.click('[data-testid=pl-popout]');
  await m.waitForEvent('close').catch(() => {});
  check(m.isClosed(), 'the hub’s button closes it too');
  m = await popOut();
  await p.close();
  for (let i = 0; i < 40 && !m.isClosed(); i++) await new Promise((r) => setTimeout(r, 100));
  check(m.isClosed(), 'closing the hub tab closes the small window');

  // ------------------------------------------------------------ dark
  if (SHOTS) {
    scheme = 'dark';
    await open();
    await p.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
    await p.click('[data-testid=pl-resume]');
    await lib.advance(p, 12);
    m = await popOut();
    await m.setViewportSize({ width: 340, height: 210 });
    await m.waitForTimeout(1100);
    await m.screenshot({ path: `${SHOTS}/mini-340x210-dark.png` });
    await p.screenshot({ path: `${SHOTS}/mini-hub-1366x768-dark.png` });
  }

  // ------------------------------------------------------------ the browser says no
  scheme = 'light';
  await open(() => { try { window.documentPictureInPicture.requestWindow = () => Promise.reject(new DOMException('Blocked by policy', 'NotAllowedError')); } catch { /* not offered */ } });
  await p.click('[data-testid=pl-resume]');
  await p.click('[data-testid=pl-popout]');
  await p.waitForFunction(() => !document.querySelector('[data-testid=pl-popout]'));
  check(ctx.pages().length === 1, 'when the browser refuses (a policy), the button goes away and nothing opens');
  await p.click('[data-testid=pl-pause-btn]'); await p.click('[data-testid=pl-why-break]');
  check(/Paused/i.test(await p.locator('[data-testid=pl-label]').innerText()), 'and everything else works without it');

  await open(() => { try { Object.defineProperty(window, 'documentPictureInPicture', { value: undefined, configurable: true }); } catch { /* fine */ } });
  await p.click('[data-testid=pl-resume]');
  await p.waitForSelector('[data-testid=pl-pause-btn]');
  check((await p.locator('[data-testid=pl-popout]').count()) === 0, 'a browser without it never shows the button');

  check(errs.length === 0, `no page errors${errs.length ? ': ' + errs.join(' | ') : ''}`);
  await b.close();
})().catch(async (e) => { console.log('FAIL', e.message.split('\n')[0], (e.stack || '').split('\n').find((l) => /mini|_player-x/.test(l)) ?? ''); process.exitCode = 1; try { await b?.close(); } catch { /* gone */ } });
