// End-to-end: getting the Python helper unstuck. A hung helper is replaced by the desktop icon; Stop and Restart
// Core Work Hub work from Windows; the page's "Restart the connection" starts a fresh helper. Run after `npm run build`.
const { chromium } = require('playwright');
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };

const root = path.resolve(__dirname, '../..');
const server = path.join(root, 'launcher/hub_server.py');
const hub = fs.mkdtempSync(path.join(os.tmpdir(), 'cwh-rhub-'));
fs.copyFileSync(path.join(root, 'dist/index.html'), path.join(hub, 'index.html'));
fs.copyFileSync(path.join(root, 'deploy/hub-config.json'), path.join(hub, 'hub-config.json'));
const LA = fs.mkdtempSync(path.join(os.tmpdir(), 'cwh-rla-'));
const env = { ...process.env, LOCALAPPDATA: LA, CWH_TEST_TEAMS: '1' };
const stateFile = path.join(LA, 'CoreWorkHub', 'launcher.json');
const state = () => { try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); } catch { return null; } };
const alive = (pid) => { try { process.kill(pid, 0); const st = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'); return st.split(')').pop().trim()[0] !== 'Z'; } catch { return false; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const procs = [];

/** Launch like the desktop icon (no --port), as `user`. Resolves with the URL it opened, or null if it reused one. */
function launch(user, extra = []) {
  return new Promise((resolve) => {
    const p = spawn('python3', [server, '--folder', hub, '--browser', 'none', '--user', user, ...extra], { env });
    procs.push(p);
    let done = false;
    p.stdout.on('data', (d) => { const m = String(d).match(/CWH_READY (\S+)/); if (m && !done) { done = true; resolve({ p, url: m[1] }); } });
    p.stderr.on('data', (d) => process.stderr.write(d));
    p.on('exit', () => { if (!done) { done = true; resolve({ p, url: null }); } });
  });
}
const run = (args) => spawnSync('python3', [server, '--folder', hub, ...args], { env, encoding: 'utf8', timeout: 30000 });
const ping = async (st) => { try { const r = await fetch(`http://127.0.0.1:${st.port}/api/ping`, { headers: { 'X-Hub-Key': st.key }, signal: AbortSignal.timeout(2000) }); return r.ok; } catch { return false; } };

(async () => {
  // 1. A running helper is reused by the icon.
  const a = await launch('nick');
  const sa = state();
  check(!!a.url && sa && sa.pid === a.p.pid, 'the icon starts a helper and records it');
  const again = await launch('nick');
  check(again.url === null && state().pid === a.p.pid, 'clicking the icon again reuses the running helper');

  // 2. A hung helper (stopped process, holds its port, never answers) is replaced by the icon.
  process.kill(a.p.pid, 'SIGSTOP');
  const b = await launch('nick');
  await sleep(300);
  check(!!b.url && b.url !== a.url, 'a hung helper doesn’t block the icon: a fresh one starts');
  check(!alive(a.p.pid), 'and the hung helper is ended');
  check(state().pid === b.p.pid && (await ping(state())), 'the fresh helper answers');

  // 3. Stop Core Work Hub.
  let r = run(['--user', 'nick', '--stop']);
  await sleep(300);
  check(/Stopped Core Work Hub \(1 helper\)/.test(r.stdout) && !alive(b.p.pid) && !state(), `Stop ends the helper (${r.stdout.trim()})`);
  r = run(['--user', 'nick', '--stop']);
  check(/wasn't running/.test(r.stdout), 'Stop when nothing is running says so');

  // 4. Restart Core Work Hub: stops the helper (even a stuck one) and starts a new one.
  const c = await launch('nick');
  process.kill(c.p.pid, 'SIGSTOP');
  const d = await launch('nick', ['--restart']);
  await sleep(300);
  check(!!d.url && !alive(c.p.pid) && state().pid === d.p.pid && (await ping(state())), 'Restart replaces a stuck helper with a fresh one');

  // 5. Someone else's helper on the same PC is left alone.
  const LA2 = fs.mkdtempSync(path.join(os.tmpdir(), 'cwh-rla2-'));
  const w = spawn('python3', [server, '--folder', hub, '--browser', 'none', '--user', 'wes', '--port', '0'], { env: { ...process.env, LOCALAPPDATA: LA2 } });
  procs.push(w);
  await new Promise((res) => w.stdout.on('data', (x) => /CWH_READY/.test(String(x)) && res()));
  r = run(['--user', 'nick', '--stop']);
  await sleep(300);
  check(!alive(d.p.pid) && alive(w.pid), 'Stop only ends your own helper, not another person’s');

  // 6. The page: "Restart the connection" starts a fresh helper and says a new window is coming.
  const e = await launch('nick');
  const before = state();
  const bw = await chromium.launch();
  const page = await bw.newPage({ viewport: { width: 1300, height: 900 } });
  const errs = []; page.on('pageerror', (x) => errs.push(x.message));
  await page.goto(e.url); await page.waitForSelector('.topbar');
  await page.locator('.profile-wrap .me-btn').click();
  await page.getByRole('menuitem', { name: 'Restart the connection' }).click();
  await page.waitForSelector('.restart-overlay');
  check(/Restarting the hub/.test(await page.locator('.restart-overlay').innerText()), 'Restart the connection says a new window is opening');
  let after = null;
  for (let k = 0; k < 40 && !(after && after.key !== before.key && (await ping(after))); k++) { await sleep(250); after = state(); }
  check(after && after.key !== before.key && after.pid !== before.pid && (await ping(after)), 'and a fresh helper is running');
  check(!alive(e.p.pid), 'the old helper has stopped');
  // With the helper gone, the page explains how to restart it from Windows.
  await page.getByRole('button', { name: 'Close' }).click();
  await page.locator('.profile-wrap .me-btn').click();
  await page.getByRole('menuitem', { name: 'Restart the connection' }).click();
  await page.waitForSelector('.restart-overlay');
  await page.waitForTimeout(300);
  check(/isn’t answering/.test(await page.locator('.restart-overlay').innerText()) && /Restart Core Work Hub/.test(await page.locator('.restart-overlay').innerText()), 'if this window’s helper is gone, it explains how to restart from the Start menu');
  console.log('errors', errs);
  if (errs.length) process.exitCode = 1;
  await bw.close();

  // 7. Teams channel posts go through the helper, to the webhook saved on this PC only.
  const http = require('http');
  let got = null;
  const fake = http.createServer((req, res) => { let b = ''; req.on('data', (c) => (b += c)); req.on('end', () => { got = JSON.parse(b); res.writeHead(200); res.end('1'); }); });
  await new Promise((r) => fake.listen(0, '127.0.0.1', r));
  const g = await launch('nick');
  const st = state();
  const hdr = { 'X-Hub-Key': st.key, 'Content-Type': 'application/json' };
  let tr = await (await fetch(`http://127.0.0.1:${st.port}/api/teams-status`, { headers: hdr })).json();
  check(tr.configured === false, 'without a webhook file, Teams posting is off');
  fs.writeFileSync(path.join(LA, 'CoreWorkHub', 'teams-webhook.txt'), `http://127.0.0.1:${fake.address().port}/hook\n`);
  tr = await (await fetch(`http://127.0.0.1:${st.port}/api/teams-status`, { headers: hdr })).json();
  check(tr.configured === true, 'with the webhook saved on this PC, it is on');
  const pr = await fetch(`http://127.0.0.1:${st.port}/api/teams-post`, { method: 'POST', headers: hdr, body: JSON.stringify({ text: 'IT Core: week of Dec 7\n- Closed 41 tickets' }) });
  check(pr.ok && got && /Closed 41 tickets/.test(got.text), 'Post to Teams sends the text to the channel webhook');
  const bad = await fetch(`http://127.0.0.1:${st.port}/api/teams-post`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: 'x' }) });
  check(bad.status === 403, 'nothing without the session key can post');
  fake.close();
  void g;

  run(['--user', 'nick', '--stop']);
  for (const p of procs) { try { process.kill(p.pid, 'SIGKILL'); } catch { /* gone */ } }
  try { process.kill(w.pid, 'SIGKILL'); } catch { /* gone */ }
  process.exit();
})();
