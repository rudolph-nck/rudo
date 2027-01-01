// Browser test: Alerts that reach people. The browser's Notification is replaced by a recorder, so the test sees
// exactly what would be raised: asked once, raised once, grouped, held during Focus and Do not disturb, a P1 getting
// through, a click opening the item, the switch in the profile menu, and no requester details in the words.
const { chromium } = require('playwright');
const path = require('path');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const shots = process.env.CWH_SHOTS; // a folder: also take the screenshots
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };

// What the page gets instead of the real Notification. The permission lives in window.name, which stays with the
// tab across reloads (localStorage can't be read safely from an init script on a file:// page).
const recorder = () => {
  window.__notes = [];
  window.__asked = 0;
  class N {
    constructor(title, o = {}) { this.title = title; this.body = o.body || ''; this.tag = o.tag; this.requireInteraction = !!o.requireInteraction; this.closed = false; window.__notes.push(this); }
    close() { this.closed = true; }
    static get permission() { return /notif:granted/.test(window.name) ? 'granted' : /notif:denied/.test(window.name) ? 'denied' : 'default'; }
    static requestPermission() { window.__asked++; if (!/notif:/.test(window.name)) window.name += ' notif:granted'; return Promise.resolve(N.permission); }
  }
  window.Notification = N;
};
const has = (n, text) => !!n && `${n.title}\n${n.body}`.includes(text); // alone, or as a line of a grouped alert
const LATE = /overdue|due:/; // a late-update step can come due while the test runs: not what these checks are about
const notes = (pg) => pg.evaluate(() => window.__notes.map((n) => ({ title: n.title, body: n.body, sticky: n.requireInteraction, tag: n.tag })));
const fresh = async (pg) => (await notes(pg)).filter((n) => !LATE.test(n.title));
const until = async (pg, n, ms = 6000) => { for (let t = 0; t < ms; t += 100) { if ((await fresh(pg)).length >= n) break; await pg.waitForTimeout(100); } return fresh(pg); };
/** Another person's change lands in the shared (demo) folder: written from a second tab, as another computer would. */
const put = (pg, user, ev) => pg.evaluate(([u, e]) => {
  const k = 'cwh.demo.changes.' + u;
  localStorage.setItem(k, (localStorage.getItem(k) || '') + JSON.stringify({ id: 't' + Math.random().toString(36).slice(2), ts: new Date().toISOString(), user: u, ...e }) + '\n');
}, [user, ev]);
const grade = (item, owner) => [{ type: 'item.grade', item, data: { bucket: 'Support', priority: 'P1', impact: 5, urgency: 5, effort: 1, owner } }, { type: 'item.move', item, data: { column: 'To Do' } }];

(async () => {
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1366, height: 768 } });
  await ctx.addInitScript(recorder);
  const errs = [];
  const said = []; // every word raised in this run
  const keep = async (pg) => { for (const n of await notes(pg)) said.push(n.title, n.body); };
  const w = await ctx.newPage(); w.on('pageerror', (e) => errs.push(e.message));
  const wipe = (pg) => pg.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));
  const menu = async (pg) => { await pg.locator('.me-btn').click(); await pg.waitForSelector('.profile-menu'); };

  // ---- switch off: exactly as before
  await w.goto(file + '?demo&as=wes#/mine'); await wipe(w);
  await w.goto(file + '?demo&as=wes#/mine'); await w.reload(); await w.waitForSelector('.my-work');
  await w.waitForTimeout(600);
  check((await w.locator('.alerts-ask').count()) === 0, 'switch off: the hub does not ask about desktop alerts');
  await menu(w);
  check((await w.locator('.profile-menu .alerts-switch').count()) === 0, 'switch off: no alert switch in the profile menu');
  check((await notes(w)).length === 0 && (await w.evaluate(() => window.__asked)) === 0, 'switch off: nothing raised, the browser is not asked');
  await w.keyboard.press('Escape');

  // ---- switch on: asked once, in one line
  const url = file + '?demo&feat=alerts&as=wes#/mine';
  await wipe(w); await w.goto(url); await w.reload(); await w.waitForSelector('.alerts-ask');
  const box = await w.locator('.alerts-ask').boundingBox();
  check(box.height <= 52 && /desktop alert/.test(await w.locator('.alerts-ask').innerText()), `on first open the hub asks, in one line (${Math.round(box.height)} px high)`);
  check((await w.evaluate(() => window.__asked)) === 0 && (await notes(w)).length === 0, 'it waits for the answer: the browser is not asked yet and nothing is raised');
  if (shots) {
    for (const [size, scheme] of [[{ width: 1366, height: 768 }, 'light'], [{ width: 1366, height: 768 }, 'dark'], [{ width: 1920, height: 1080 }, 'light'], [{ width: 1920, height: 1080 }, 'dark']]) {
      await w.setViewportSize(size); await w.emulateMedia({ colorScheme: scheme }); await w.waitForTimeout(150);
      await w.screenshot({ path: path.join(shots, `ask-${size.width}-${scheme}.png`) });
    }
    await w.setViewportSize({ width: 1366, height: 768 }); await w.emulateMedia({ colorScheme: 'light' });
  }
  await w.locator('.alerts-ask').getByRole('button', { name: 'Turn on' }).click();
  await w.waitForSelector('.alerts-ask', { state: 'detached' });
  check((await w.evaluate(() => window.__asked)) === 1 && (await w.evaluate(() => Notification.permission)) === 'granted', 'Turn on asks the browser once and the line goes away');
  await w.waitForTimeout(800);
  check((await notes(w)).length === 0, 'what was already in the hub is not announced when alerts are switched on');
  await w.reload(); await w.waitForSelector('.my-work'); await w.waitForTimeout(800);
  check((await w.locator('.alerts-ask').count()) === 0 && (await w.evaluate(() => window.__asked)) === 0, 'the next open does not ask again');

  // The tickets the test uses: open Service Desk tickets from the demo, and the names that must never be in an alert.
  const demo = await w.evaluate(() => JSON.parse(localStorage.getItem('cwh.demo.snapshot')).items.filter((t) => t.source === 'SD' && !/closed|resolved/i.test(t.source_status)).map((t) => ({ id: 'SD:' + t.source_id, no: t.source_id, title: t.title, requester: t.requester })));
  const T = demo.slice(0, 12);
  check(T.length === 12, 'the demo has tickets to work with');
  const c = await ctx.newPage(); c.on('pageerror', (e) => errs.push(e.message));
  await c.goto(file + '?demo&feat=alerts&as=cathy#/mine'); await c.waitForSelector('.my-work');

  // ---- mentioned: raised once, with the ticket number and no requester
  await put(c, 'cathy', { type: 'item.comment', item: T[0].id, data: { text: `@wes ${T[0].requester || 'the requester'} is waiting on this` } });
  let got = await until(w, 1);
  check(got.length === 1 && got[0].title === `Cathy mentioned you on #${T[0].no}.`, `a mention raises one alert: “${got[0]?.title}”`);
  await put(c, 'cathy', { type: 'todo.add', data: { id: 'td-alerts-1', text: 'nothing to do with Wes' } }); // the hub reads the folder again
  await w.waitForTimeout(1200);
  check((await fresh(w)).length === 1, 'reading the folder again does not raise it a second time');
  await keep(w);
  await w.reload(); await w.waitForSelector('.my-work'); await w.waitForTimeout(1200);
  check((await fresh(w)).length === 0, 'and neither does opening the hub again: once only');

  // ---- asked for help: a click opens that item
  await put(c, 'cathy', { type: 'ask.add', item: T[1].id, data: { id: 'ask-alerts-1', to: 'wes', kind: 'help', note: 'Can you look at this with me?' } });
  got = await until(w, 1);
  check(got.length === 1 && got[0].title === `Cathy asked for help on #${T[1].no}.`, `asked for help raises one: “${got[0]?.title}”`);
  await w.evaluate(() => window.__notes[window.__notes.length - 1].onclick());
  await w.waitForSelector('dialog[open]');
  check((await w.locator('dialog[open]').first().innerText()).includes(T[1].no), 'clicking the alert opens that ticket');
  check(await w.evaluate(() => window.__notes[window.__notes.length - 1].closed), 'and the alert closes');
  await keep(w);
  await w.keyboard.press('Escape'); await w.waitForTimeout(200);

  // ---- several at once (the hub was closed): grouped into one
  await w.goto('about:blank');
  await put(c, 'cathy', { type: 'item.comment', item: T[2].id, data: { text: '@wes one more thing' } });
  await put(c, 'cathy', { type: 'ask.add', item: T[3].id, data: { id: 'ask-alerts-2', to: 'wes', kind: 'review', note: 'Second look please' } });
  await put(c, 'cathy', { type: 'feed.post', data: { id: 'fp-alerts-1', text: '@wes thanks for yesterday' } });
  await w.goto(url); await w.waitForSelector('.my-work');
  got = await until(w, 1); await w.waitForTimeout(800); got = await fresh(w);
  check(got.length === 1 && got[0].title === '3 things need you in the hub', `three things that came in while the hub was closed are one alert: “${got[0]?.title}”`);
  check(got[0] && got[0].body.split('\n').length === 3 && got[0].body.includes(`#${T[2].no}`) && got[0].body.includes(`#${T[3].no}`) && /team room/.test(got[0].body), 'its lines say what they are');
  await keep(w);

  // ---- Focus holds them until after, except a P1
  await w.reload(); await w.waitForSelector('.my-work'); await w.waitForTimeout(800);
  await put(c, 'wes', { type: 'focus.set', data: { until: new Date(Date.now() + 3600e3).toISOString() } });
  await w.waitForSelector('.focus-on');
  await put(c, 'cathy', { type: 'item.comment', item: T[4].id, data: { text: '@wes when you are free' } });
  await put(c, 'cathy', { type: 'ask.add', item: T[5].id, data: { id: 'ask-alerts-3', to: 'wes', kind: 'pair', note: 'Pair on this?' } });
  await w.waitForTimeout(1500);
  check((await fresh(w)).length === 0, 'during Focus a mention and a request for help are held');
  for (const e of grade(T[6].id, 'wes')) await put(c, 'nick', e);
  got = await until(w, 1); await w.waitForTimeout(600); got = await fresh(w);
  check(got.length === 1 && got[0].title.startsWith(`P1 takes priority: #${T[6].no}.`) && got[0].sticky, `a P1 gets through Focus, alone, and stays until clicked: “${got[0]?.title}”`);
  await put(c, 'wes', { type: 'focus.set', data: { until: null } });
  got = await until(w, 2); await w.waitForTimeout(600); got = await fresh(w);
  check(got.length === 2 && got[1].title === '2 things need you in the hub' && got[1].body.includes(`#${T[4].no}`) && got[1].body.includes(`#${T[5].no}`), `when Focus ends the two held ones come as one alert: “${got[1]?.title}”`);
  await keep(w);

  // ---- Do not disturb does the same
  // (Set while Wes's hub is shut: a closing hub writes its own status last.)
  await w.goto('about:blank');
  await c.evaluate(() => localStorage.setItem('cwh.demo.presence.wes', JSON.stringify({ activity: 'active', seen: new Date().toISOString(), manual: 'dnd' })));
  await w.goto(url); await w.waitForSelector('.my-work'); await w.waitForTimeout(1200);
  await put(c, 'cathy', { type: 'item.comment', item: T[7].id, data: { text: '@wes no rush' } });
  await w.waitForTimeout(1500);
  check((await fresh(w)).length === 0, 'during Do not disturb a mention is held');
  for (const e of grade(T[8].id, 'wes')) await put(c, 'nick', e);
  got = await until(w, 1); await w.waitForTimeout(600); got = await fresh(w);
  check(got.length === 1 && got[0].title.startsWith(`P1 takes priority: #${T[8].no}.`), 'a P1 gets through Do not disturb');
  await keep(w);
  await w.goto('about:blank');
  await c.evaluate(() => localStorage.setItem('cwh.demo.presence.wes', JSON.stringify({ activity: 'active', seen: new Date().toISOString() })));
  await w.goto(url); await w.waitForSelector('.my-work');
  got = await until(w, 1); await w.waitForTimeout(600); got = await fresh(w);
  check(got.length === 1 && got[0].title === `Cathy mentioned you on #${T[7].no}.`, 'after Do not disturb the held one is raised, and the P1 is not repeated');
  await keep(w);

  // ---- each person can turn them off in their profile menu
  await menu(w);
  const sw = w.locator('.profile-menu .alerts-switch');
  check((await sw.getAttribute('aria-checked')) === 'true' && /Desktop alerts\s*On/.test((await sw.innerText()).replace(/\n/g, ' ')), 'the profile menu shows Desktop alerts: On');
  if (shots) {
    await w.waitForTimeout(400);
    await w.screenshot({ path: path.join(shots, 'profile-menu-1366-light.png') });
    await w.emulateMedia({ colorScheme: 'dark' }); await w.waitForTimeout(200); await w.screenshot({ path: path.join(shots, 'profile-menu-1366-dark.png') }); await w.emulateMedia({ colorScheme: 'light' });
  }
  await sw.click(); await w.waitForTimeout(200);
  check((await w.locator('.profile-menu .alerts-switch').getAttribute('aria-checked')) === 'false', 'one click turns them off');
  await w.keyboard.press('Escape');
  await put(c, 'cathy', { type: 'item.comment', item: T[9].id, data: { text: '@wes while your alerts are off' } });
  await w.waitForTimeout(1500);
  check((await fresh(w)).length === 1, 'off: a new mention raises nothing');
  await w.goto(file + '?demo&feat=alerts&as=wes#/notifications'); await w.reload(); await w.waitForSelector('.page'); // (only the # changed: reload for a fresh recorder)
  const btn = w.getByRole('button', { name: /Desktop alerts: / });
  check(/Off/.test(await btn.innerText()), 'the Notifications page shows the same switch: Off');
  await btn.click(); await w.waitForTimeout(300);
  check(/On/.test(await btn.innerText()), 'and turns it back on (one switch for the old alerts and the new ones)');
  await menu(w);
  check((await w.locator('.profile-menu .alerts-switch').getAttribute('aria-checked')) === 'true', 'the profile menu agrees');
  await w.keyboard.press('Escape'); await w.waitForTimeout(1200);
  check((await fresh(w)).length === 0, 'what came in while they were off does not pile up');

  // ---- whoever is on support hears when a P1 comes in, and gets through with the ticket number only
  const t = await ctx.newPage(); t.on('pageerror', (e) => errs.push(e.message));
  await t.goto(file + '?demo&feat=alerts&as=trey#/mine'); await t.waitForSelector('.alerts-ask');
  check(true, 'each person is asked for themselves (Trey, on support in the demo, sees the line too)');
  await t.locator('.alerts-ask').getByRole('button', { name: 'Turn on' }).click(); await t.waitForTimeout(800);
  for (const e of grade(T[10].id, 'wes')) await put(c, 'nick', e);
  got = await until(t, 1); await t.waitForTimeout(600); got = await fresh(t);
  check(got.length === 1 && has(got[0], `A P1 came in: #${T[10].no}.`) && got[0].sticky, `support gets the P1: “${got[0]?.title}”`);
  await keep(t);
  got = await until(w, 1); await w.waitForTimeout(600); got = await fresh(w);
  // (An old demo ticket made a P1 owes its hourly update at once: that comes in the same alert.)
  check(got.length === 1 && has(got[0], `P1 takes priority: #${T[10].no}.`) && got[0].sticky, `and so does its owner, in one alert: “${got[0]?.title}”`);
  await keep(w);
  // "Not now" is an answer too.
  const n = await ctx.newPage(); n.on('pageerror', (e) => errs.push(e.message));
  await n.goto(file + '?demo&feat=alerts&as=noelle#/mine'); await n.waitForSelector('.alerts-ask');
  await n.locator('.alerts-ask').getByRole('button', { name: 'Not now' }).click();
  await n.reload(); await n.waitForSelector('.my-work'); await n.waitForTimeout(600);
  check((await n.locator('.alerts-ask').count()) === 0 && (await n.evaluate(() => window.__asked)) === 0, '“Not now” is remembered: not asked again, and the browser was never asked');
  await put(c, 'cathy', { type: 'item.comment', item: T[11].id, data: { text: '@noelle hello' } });
  await n.waitForTimeout(1200);
  check((await notes(n)).length === 0, 'and nothing is raised for them');

  // ---- nothing about a requester, and no ticket titles, in anything that was raised
  const words = said.join('\n');
  const leaked = demo.filter((x) => (x.requester && words.includes(x.requester)) || words.includes(x.title));
  check(said.length >= 16 && leaked.length === 0, `no requester and no ticket title in ${said.length / 2} alerts`);
  check(said.every((s) => s.split('\n').every((l) => l.length <= 90)), 'every line is short');

  console.log('errors', errs);
  if (errs.length) process.exitCode = 1;
  await b.close();
})();
