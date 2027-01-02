// Browser test: the dispatcher's desk, rest of the day and the handoff note (behind the "desk" switch).
// The list ticks and unticks, pressing twice ticks once, and a tick carries a day and a key only. On the last
// afternoon the note fills itself in, Hand over pressed twice saves one note with no ticket titles in it, and the
// incoming dispatcher sees it first, presses Got it, and can still read it. Demo data only.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
const SHOTS = process.env.DESKDAY_SHOTS; // a folder: also save screenshots there
const lib = require('./player-lib.cjs');

// The whole test runs on a fixed Wednesday, so it reads the same on a weekend, a holiday or the day a demo shift ends.
const FIXED = new Date('2027-01-20T15:00:00Z');
/** Milliseconds from the fixed start to `hour:min` that day. */
const skewTo = (hour, min = 0) => {
  const d = new Date(FIXED);
  d.setHours(hour, min, 0, 0);
  return d.getTime() - FIXED.getTime();
};

let b;
(async () => {
  b = await chromium.launch();
  const errs = [];
  let ctx, p;
  /** A clean browser profile, with the hub's clock at `hour:min` on a workday. */
  const open = async (query, hour, min = 0, { size = { width: 1366, height: 768 }, scheme = 'light', who = 'trey' } = {}) => {
    await ctx?.close();
    ({ ctx, p } = await lib.openHub(b, { size, scheme, onError: (e) => { errs.push(e.message); console.log('     pageerror:', e.message.slice(0, 300)); } }));
    await ctx.clock.install({ time: FIXED });
    await p.goto('about:blank');
    await p.evaluate((ms) => { window.name = `skew:${ms}`; }, skewTo(hour, min));
    await p.goto(`${file}?demo&${query}&as=${who}#/mine`);
    await p.waitForSelector('.app, [data-testid=player], [data-testid=desk-day], main');
    await p.waitForTimeout(400);
  };
  const events = (who = 'trey') => p.evaluate((u) => (localStorage.getItem('cwh.demo.changes.' + u) ?? '').split('\n').filter(Boolean).map((l) => JSON.parse(l)), who);
  const of = async (type, who) => (await events(who)).filter((e) => (type === 'desk.tick' ? e.type === 'profile.set' && e.data.tick : e.type === type)).map((e) => (type === 'desk.tick' ? { ...e, data: e.data.tick } : e));
  const has = (sel) => p.locator(sel).count().then((n) => n > 0);
  const shot = async (name) => { if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}.png` }); };
  const row = (key) => p.locator(`[data-testid=dd-${key}]`).first();
  const ON = 'feat=desk,player,dispatch';

  // ---- Off: nothing of this shows, on any day.
  await open('feat=player,dispatch&handoff=out', 14);
  check(!(await has('[data-testid=desk-day]')) && !(await has('[data-testid=desk-handoff]')), 'switch off: no list and no handoff note, even on the last afternoon');
  await open('feat=player,dispatch&handoff=in', 8, 5);
  check(!(await has('[data-testid=desk-handoff]')), 'switch off: the incoming note does not show either');

  // ---- Rest of the day, a workday morning.
  await open(ON, 10);
  await p.waitForSelector('[data-testid=desk-day]');
  check(await has('[data-testid=desk-day]'), 'on support with the desk on: Rest of the day shows');
  const labels = await p.locator('[data-testid=desk-day] .dd-label').allInnerTexts();
  check(['Stand-up with Nick', 'Core run sheet', 'Core mailbox', 'One aged ticket moved to Ready', 'Updates sent'].every((l) => labels.includes(l)), `the five things are listed (${labels.join(' | ')})`);
  check(!labels.includes('Handoff note'), 'no handoff row on an ordinary morning');
  check(!(await has('[data-testid=dh-out]')), 'no handoff note to write on an ordinary morning');
  check((await row('updates').locator('small').innerText()).length > 0, `updates sent ticks by itself (${await row('updates').locator('small').innerText()})`);
  check(!(await has('[data-testid=dd-tick-updates]')), 'updates sent has no button: the hub can tell');
  await shot('day-1366-light');

  // One tap; pressing twice ticks once; the tick is a day and a key.
  await p.locator('[data-testid=dd-tick-runsheet]').dblclick();
  await p.waitForSelector('[data-testid=dd-runsheet][data-done=yes]');
  let ticks = await of('desk.tick');
  check(ticks.length === 1, `run sheet pressed twice: one tick saved (${ticks.length})`);
  check(JSON.stringify(Object.keys(ticks[0].data).sort()) === '["day","key"]' && ticks[0].data.key === 'runsheet' && /^\d{4}-\d\d-\d\d$/.test(ticks[0].data.day), 'the tick carries the day and which thing, nothing else');
  await p.click('[data-testid=dd-mail1]');
  await p.waitForSelector('[data-testid=dd-mail1][aria-pressed=true]');
  check(await p.locator('[data-testid=dd-mail2]').isDisabled() && await p.locator('[data-testid=dd-mail3]').isDisabled(), 'midday and end of day wait for their time');
  await p.click('[data-testid=dd-tick-standup]');
  await p.waitForSelector('[data-testid=dd-standup][data-done=yes]');
  check((await p.locator('[data-testid=desk-day] .dd-n').innerText()).includes(' of '), `the count moves (${await p.locator('[data-testid=desk-day] .dd-n').innerText()})`);

  // An aged ticket: the hub offers the oldest one and ticks the row when it moves.
  if (await has('[data-testid=dd-open-aged]')) {
    await p.click('[data-testid=dd-open-aged]');
    const offered = await p.locator('[data-testid=dd-offer] .linkish').innerText();
    await shot('day-aged-offer-1366-light');
    await p.click('[data-testid=dd-move]');
    await p.waitForSelector('[data-testid=dd-aged][data-done=yes]');
    const moved = (await of('item.move')).filter((e) => e.data.column === 'Ready');
    check(moved.length === 1, `“${offered.slice(0, 40)}” moved to Ready, and the row ticked itself`);
    check(!(await of('desk.tick')).some((e) => e.data.key === 'aged'), 'no hand tick was needed for it');
  } else {
    await p.click('[data-testid=dd-tick-aged]');
    await p.waitForSelector('[data-testid=dd-aged][data-done=yes]');
    check(true, 'no aged ticket to offer in the demo today: one tap ticked it');
  }

  // Untick, and it survives a reload.
  await p.click('[data-testid=dd-untick-runsheet]');
  await p.waitForSelector('[data-testid=dd-runsheet][data-done=no]');
  await p.click('[data-testid=dd-tick-runsheet]');
  await p.waitForSelector('[data-testid=dd-runsheet][data-done=yes]');
  await p.reload();
  await p.waitForSelector('[data-testid=dd-runsheet][data-done=yes]');
  check(await p.locator('[data-testid=dd-mail1]').getAttribute('aria-pressed') === 'true', 'ticks are still there after a reload');
  await shot('day-ticked-1366-light');

  // Midday arrives.
  await lib.advance(p, 100, true);
  await p.waitForFunction(() => !document.querySelector('[data-testid=dd-mail2]').disabled);
  check(true, 'the midday mailbox check opens up at 11:30');

  // Someone who isn't on support has no list.
  await open(ON, 10, 0, { who: 'wes' });
  check(!(await has('[data-testid=desk-day]')) && !(await has('[data-testid=desk-handoff]')), 'not on support: no list, no handoff note');

  // ---- The last afternoon: the note fills itself in; Hand over.
  await open(`${ON}&handoff=out`, 10);
  check(!(await has('[data-testid=dh-out]')), 'last day, morning: the note isn’t asked for yet');
  await open(`${ON}&handoff=out`, 14);
  await p.waitForSelector('[data-testid=dh-out]');
  const bar = await p.locator('[data-testid=dh-out]').innerText();
  check(/Your shift hands over .* 8:00/.test(bar) && /filled itself in/.test(bar), `last afternoon: the bar says so (${bar.replace(/\s+/g, ' ').slice(0, 110)})`);
  check(await row('handoff').getAttribute('data-done') === 'no', 'the list gains a Handoff note row, not done yet');
  await shot('handoff-out-bar-1366-light');
  await p.click('[data-testid=dh-open]');
  await p.waitForSelector('[data-testid=dh-out-modal]');
  const heads = await p.locator('[data-testid=dh-out-modal] h3').allInnerTexts();
  check(['Open P1s and P2s', 'Not filed or assigned', 'Updates promised', 'Waiting on a vendor'].every((h) => heads.some((x) => x.startsWith(h))), 'the note has its four parts');
  const titles = (await p.locator('[data-testid=dh-out-modal] .dh-t').allInnerTexts()).map((t) => t.replace(/^#\S+\s+/, '').trim()).filter((t) => t.length > 8);
  check(titles.length > 0, `it filled itself in (${titles.length} tickets named)`);
  await p.fill('[data-testid=dh-add]', 'Vendor calls back Tuesday morning.');
  await shot('handoff-out-note-1366-light');
  await p.locator('[data-testid=dh-handover]').dblclick();
  await p.waitForSelector('[data-testid=dh-out-modal]', { state: 'detached' });
  await p.waitForFunction(() => /Handed over/.test(document.querySelector('[data-testid=dh-out]')?.textContent ?? ''));
  const posts = (await of('feed.post')).filter((e) => e.data.handoff);
  check(posts.length === 1, `Hand over pressed twice: one note saved (${posts.length})`);
  const saved = JSON.stringify(posts[0] ?? {});
  check(titles.every((t) => !saved.includes(t)), 'no ticket title is in what was saved');
  check(saved.includes('Vendor calls back Tuesday morning.') && posts[0].data.handoff.to === 'tabitha', 'the added line and who takes over are');
  check(JSON.stringify(Object.keys(posts[0].data.handoff).sort()) === JSON.stringify(['day', 'line', 'open', 'promised', 'to', 'unassigned', 'unfiled', 'vendor']), 'the saved note holds ids, owners, dates and the line only');
  check(/Tabitha sees it first/.test(await p.locator('[data-testid=dh-out]').innerText()), 'the bar says who sees it first, and when');
  check(await row('handoff').getAttribute('data-done') === 'yes', 'the Handoff note row ticked itself');
  await shot('handoff-out-done-1366-light');
  await p.click('[data-testid=dh-open]');
  await p.waitForSelector('[data-testid=dh-out-modal]');
  check(!(await has('[data-testid=dh-handover]')), 'handed over and nothing changed: no second Hand over button');
  await p.keyboard.press('Escape');

  // ---- Handoff morning: the incoming dispatcher sees it first, presses Got it, and can still read it.
  await open(`${ON}&handoff=in`, 8, 5);
  await p.waitForSelector('[data-testid=dh-in-first]');
  const box = await p.locator('[data-testid=desk-handoff]').boundingBox();
  const others = await p.evaluate(() => [...document.querySelectorAll('[data-testid=desk-day], [data-testid=player], .dk-player')].map((e) => e.getBoundingClientRect().top).filter((t) => t > 0));
  check(others.every((t) => t >= box.y), 'the note is the first thing on the desk');
  check((await p.locator('[data-testid=dh-line]').innerText()).includes('certificate authority'), 'the line the outgoing dispatcher added is shown');
  check((await p.locator('[data-testid=dh-in-first] .dh-t').count()) >= 3, 'with the tickets, titles looked up on this computer');
  await shot('handoff-in-1366-light');
  await p.locator('[data-testid=dh-gotit]').dblclick();
  await p.waitForSelector('[data-testid=dh-in-bar]');
  const got = (await of('feed.reply')).filter((e) => e.data.post === 'ho-demo');
  check(got.length === 1 && got[0].data.id === 'got-trey', `Got it pressed twice: recorded once (${got.length})`);
  check(/You pressed Got it/.test(await p.locator('[data-testid=dh-in-bar]').innerText()), 'the note folds to one line that says so');
  check(!(await has('[data-testid=dh-in-modal]')), 'the second press did not open the note by accident');
  await p.waitForTimeout(800);
  await p.click('[data-testid=dh-read]');
  await p.waitForSelector('[data-testid=dh-in-modal]');
  check((await p.locator('[data-testid=dh-in-modal] [data-testid=dh-line]').innerText()).includes('certificate authority'), 'Read it: the note is still readable');
  await shot('handoff-in-read-1366-light');
  await p.keyboard.press('Escape');
  await p.reload();
  await p.waitForSelector('[data-testid=dh-in-bar]');
  check(!(await has('[data-testid=dh-in-first]')), 'after a reload it stays folded and readable');

  // ---- Screenshots at the other sizes and in dark.
  if (SHOTS) {
    for (const [w, h] of [[1366, 768], [1920, 1080]]) for (const scheme of ['light', 'dark']) {
      const tag = `${w}-${scheme}`;
      await open(ON, 12, 0, { size: { width: w, height: h }, scheme });
      await p.waitForSelector('[data-testid=desk-day]');
      await p.click('[data-testid=dd-tick-runsheet]'); await p.click('[data-testid=dd-mail1]');
      await p.waitForSelector('[data-testid=dd-mail1][aria-pressed=true]');
      await p.locator('[data-testid=desk-day]').scrollIntoViewIfNeeded();
      await shot(`all-day-${tag}`);
      await p.locator('[data-testid=desk-day]').screenshot({ path: `${SHOTS}/all-day-card-${tag}.png` });
      await open(`${ON}&handoff=out`, 14, 0, { size: { width: w, height: h }, scheme });
      await p.waitForSelector('[data-testid=dh-out]');
      await shot(`all-out-bar-${tag}`);
      await p.click('[data-testid=dh-open]'); await p.waitForSelector('[data-testid=dh-out-modal]');
      await shot(`all-out-note-${tag}`);
      await open(`${ON}&handoff=in`, 8, 5, { size: { width: w, height: h }, scheme });
      await p.waitForSelector('[data-testid=dh-in-first]');
      await shot(`all-in-${tag}`);
    }
    await open(`${ON}&handoff=in`, 8, 5, { size: { width: 420, height: 800 } });
    await p.waitForSelector('[data-testid=dh-in-first]');
    await p.screenshot({ path: `${SHOTS}/all-in-narrow.png`, fullPage: true });
  }

  check(errs.length === 0, `no page errors (${errs.length})`);
  await b.close();
})().catch(async (e) => { console.error(e); process.exitCode = 1; await b?.close(); });
