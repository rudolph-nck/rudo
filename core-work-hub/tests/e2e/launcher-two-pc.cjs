// End-to-end: "Safe on two computers" (features.twoPc). One person, two helpers standing in for two PCs, one folder.
// The second computer's page says which computer has the hub and is view-only; it takes over when the first closes.
// Run after `npm run build`: node tests/e2e/launcher-two-pc.cjs      (helper-level proof: python3 tests/two_pc_test.py)
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };

const root = path.resolve(__dirname, '../..');
const INDEX = path.resolve(__dirname, '../../dist/index.html');
const MSG = 'Core Work Hub is open on another computer (PC-ONE). This one is view-only until that one closes.';

function makeHub(twoPc) {
  const hub = fs.mkdtempSync(path.join(os.tmpdir(), 'cwh-2pc-'));
  fs.copyFileSync(INDEX, path.join(hub, 'index.html'));
  const cfg = JSON.parse(fs.readFileSync(path.join(root, 'deploy/hub-config.json'), 'utf8'));
  if (twoPc !== undefined) cfg.features = { ...(cfg.features || {}), twoPc };
  fs.writeFileSync(path.join(hub, 'hub-config.json'), JSON.stringify(cfg));
  fs.writeFileSync(path.join(hub, 'tickets.json'), JSON.stringify({ generatedAt: new Date().toISOString(), generatedBy: 'test', mode: 'csv', items: [] }));
  return hub;
}
const started = [];
function start(hub, user, port, machine) {
  return new Promise((resolve, reject) => {
    // lock wait 1s, marker refreshed every 1s, abandoned after 4s, tick 0.5s, page closed 1s (real use: 8, 20, 90, 5, 25)
    const env = { ...process.env, CWH_MACHINE: machine, CWH_TEST_TWOPC: '1,1,4,0.5,1', LOCALAPPDATA: fs.mkdtempSync(path.join(os.tmpdir(), `cwh-${user}-`)) };
    const p = spawn('python3', [path.join(root, 'launcher/hub_server.py'), '--folder', hub, '--browser', 'none', '--port', String(port), '--user', user], { env });
    started.push(p);
    p.stdout.on('data', (d) => { const m = String(d).match(/CWH_READY (\S+)/); if (m) resolve({ p, url: m[1], port, key: m[1].split('#key=')[1] }); });
    p.stderr.on('data', (d) => process.stderr.write(d));
    setTimeout(() => reject(new Error('launcher did not start')), 8000);
  });
}
const lines = (hub) => { try { return fs.readFileSync(path.join(hub, 'changes/wes.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
const poke = (pg) => pg.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); // the page refreshes now instead of in 20s
async function until(fn, ms = 12000) { const end = Date.now() + ms; for (;;) { if (await fn()) return true; if (Date.now() > end) return false; await new Promise((r) => setTimeout(r, 250)); } }
async function setColour(pg, colour) {
  await pg.locator('.profile-wrap .me-btn').click(); await pg.getByRole('menuitem', { name: 'Change my picture' }).click();
  await pg.getByRole('radio', { name: colour }).click();
  await pg.getByRole('button', { name: 'Save' }).click();
  await pg.waitForTimeout(400);
}

(async () => {
  const P = 46000 + Math.floor(Math.random() * 900) * 2;
  const b = await chromium.launch();
  const errs = [];
  const open = async (h) => { const ctx = await b.newContext({ viewport: { width: 1366, height: 768 } }); const pg = await ctx.newPage(); pg.on('pageerror', (e) => errs.push(e.message)); await pg.goto(h.url); await pg.waitForSelector('.sidebar'); return pg; };
  const banner = (pg) => pg.getByTestId('other-computer');
  const chip = (pg) => pg.locator('.sidebar-foot .chip', { hasText: 'Read-only' });

  // ---- switch off (as shipped): two computers behave exactly as before
  {
    const hub = makeHub(undefined);
    const one = await start(hub, 'wes', P, 'PC-ONE'); const two = await start(hub, 'wes', P + 1, 'PC-TWO');
    const p1 = await open(one); const p2 = await open(two);
    await p1.waitForTimeout(600);
    check(!(await banner(p1).count()) && !(await banner(p2).count()) && !(await chip(p2).count()), 'switch off: no message and no Read-only on either computer');
    await setColour(p2, 'Red');
    check(lines(hub).some((l) => l.type === 'profile.set'), 'switch off: the second computer saves as before');
    check(!fs.existsSync(path.join(hub, 'changes/wes.session')), 'switch off: no new file in the shared folder');
    await p1.context().close(); await p2.context().close(); one.p.kill(); two.p.kill();
  }

  // ---- switch on
  const hub = makeHub(true);
  const one = await start(hub, 'wes', P + 2, 'PC-ONE');
  const p1 = await open(one);
  await p1.waitForTimeout(600);
  check(!(await banner(p1).count()) && !(await chip(p1).count()), 'first computer: opens as usual, no message');
  await setColour(p1, 'Red');
  const n1 = lines(hub).length;
  check(n1 >= 1 && lines(hub).some((l) => l.type === 'profile.set'), 'first computer saves');

  const two = await start(hub, 'wes', P + 3, 'PC-TWO');
  const p2 = await open(two);
  await banner(p2).waitFor({ timeout: 8000 }).catch(() => {});
  check((await banner(p2).count()) === 1 && (await banner(p2).innerText()) === MSG, 'second computer: a clear message names the first computer');
  check((await chip(p2).count()) === 1, 'second computer: marked Read-only');
  if (process.env.SHOT) await p2.screenshot({ path: process.env.SHOT });
  check(/Wes/.test(await p2.locator('.topbar .me-btn').innerText()) && (await p2.locator('.topbar .me-btn .avatar').evaluate((e) => getComputedStyle(e).backgroundColor)) === 'rgb(180, 35, 24)', 'second computer still shows everything (the colour just saved on the first)');
  const refused = await p2.evaluate(async (key) => {
    const r = await fetch('/api/changes/append', { method: 'POST', headers: { 'X-Hub-Key': key }, body: JSON.stringify({ id: 'x1', ts: new Date().toISOString(), user: 'wes', type: 'item.comment', item: 'SD:INC-1', data: {} }) + '\n' });
    return { status: r.status, body: await r.json() };
  }, two.key);
  check(refused.status === 409 && refused.body.error === MSG && lines(hub).length === n1, 'a save from the second computer is refused by the helper with the same words; the file is untouched');
  await poke(p1); await p1.waitForTimeout(500);
  check(!(await banner(p1).count()) && !(await chip(p1).count()), 'first computer is not disturbed');

  // First computer closes its hub window (the helper keeps running for a while, as it does on a real PC)
  await p1.goto('about:blank'); // leaving the page is what tells the helper the window is gone
  await p1.context().close();
  const took = await until(async () => { await poke(p2); return !(await banner(p2).count()) && !(await chip(p2).count()); });
  check(took, 'first computer’s window closed: the second takes over by itself, message and Read-only gone');
  await setColour(p2, 'Green');
  const after = lines(hub);
  check(after.length > n1 && after[after.length - 1].type === 'profile.set', 'and it saves');
  check(after.every((l, i) => l._p === (i ? after[i - 1]._h : 'start')), 'the change file is one unbroken chain across both computers');

  // The first computer's window opens again: now it is the one that waits
  const p1b = await open(one);
  await banner(p1b).waitFor({ timeout: 8000 }).catch(() => {});
  check((await banner(p1b).count()) === 1 && /\(PC-TWO\)/.test(await banner(p1b).innerText()), 'first computer opened again: it is view-only now and names the second');

  console.log('errors', errs);
  if (errs.length) process.exitCode = 1;
  await b.close();
  one.p.kill(); two.p.kill();
})().catch((e) => { console.error(e); process.exitCode = 1; }).finally(() => { for (const p of started) { try { p.kill(); } catch { /* gone */ } } process.exit(); });
