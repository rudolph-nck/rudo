// Browser test: bad data doesn't stop the hub. Lines that aren't proper changes, a setting with a date that isn't a
// date and a routine with no date are put straight into the shared data; every main page must still open, the bad
// lines must show in the audit log, and a team-room post clicked twice must be posted once.
const { chromium } = require('playwright');
const file = 'file://' + require('path').resolve(__dirname, '../../dist/index.html');
const check = (c, m) => { console.log(c ? 'ok  ' : 'FAIL', m); if (!c) process.exitCode = 1; };
(async () => {
  const b = await chromium.launch();
  const p = await (await b.newContext({ viewport: { width: 1400, height: 1000 } })).newPage();
  const errs = [];
  p.on('pageerror', (e) => errs.push(e.message));
  await p.goto(file + '?demo&as=nick');
  await p.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('cwh.')).forEach((k) => localStorage.removeItem(k)));
  await p.goto(file + '?demo&as=nick#/overview'); await p.reload(); await p.waitForSelector('main h1');
  await p.evaluate(() => {
    const now = new Date().toISOString();
    const line = (o) => JSON.stringify({ id: 'bad-' + Math.random().toString(36).slice(2), ts: now, user: 'nick', ...o });
    const bad = [
      { type: 'sprint.commit' },
      { type: 'item.split', data: {} },
      { type: 'feed.post', data: null },
      { type: 'item.comment', data: { text: 'no item' } },
      { type: 'config.rotation', data: { order: ['wes'], shift: '2weeks', current: { analyst: 'wes', until: 'Jan 10' }, out: [] } },
      { type: 'config.routine', data: { id: 'r-bad', title: 'No date', kind: 'task', every: 'week', first: '', leadDays: 3 } },
      { type: 'config.timeoff', data: { id: 't-bad', username: 'wes', from: '', to: '2026-12-01', kind: 'pto' } },
      { type: 'config.dispatch', data: {} },
      { type: 'config.system', data: { id: 'zz' } },
      { type: 'made.up.later', data: { x: 1 } },
    ];
    const k = 'cwh.demo.changes.nick';
    localStorage.setItem(k, (localStorage.getItem(k) || '') + bad.map(line).join('\n') + '\n' + JSON.stringify({ id: 'bad-ts', ts: '31/12/2026 10:00', user: 'nick', type: 'item.comment', item: 'SD:1', data: { text: 'x' } }) + '\nnot json at all\n');
  });
  for (const view of ['overview', 'board', 'mine', 'triage', 'team', 'rotation', 'timeoff', 'priorities', 'standup', 'teamscore', 'notifications', 'projects', 'tickets', 'trends', 'report', 'routines', 'sprint', 'backlog', 'review', 'sweep', 'alloc', 'assign', 'bulkgrade', 'mystats', 'dupes', 'pandahq', 'settings', 'room', 'capacity', 'leader', 'list']) {
    await p.goto(file + `?demo&as=nick#/${view}`); await p.reload(); await p.waitForTimeout(700);
    const gate = await p.getByText('Something went wrong').count();
    const h1 = await p.locator('main h1').count();
    check(gate === 0 && h1 > 0, `${view} opens with the bad data in place${gate ? ': ' + (await p.locator('.gate-card pre').first().innerText()).slice(0, 120) : h1 ? '' : ' (no heading)'}`);
  }
  await p.goto(file + '?demo&as=nick#/audit'); await p.reload(); await p.waitForTimeout(700);
  await p.getByLabel('Only ignored changes').check(); await p.waitForTimeout(400);
  const audit = await p.locator('main').innerText();
  check(/Unreadable change/.test(audit), `the audit log shows the lines that were skipped (${(audit.match(/Ignored: [^\n]+/g) || []).slice(0, 3).join(' / ')})`);
  check(errs.length === 0, `no page errors (${errs.slice(0, 2).join(' | ')})`);

  // A double-click on Post makes one post.
  await p.goto(file + '?demo&as=nick#/room'); await p.reload(); await p.waitForSelector('main h1');
  const before = await p.locator('[data-testid="feed-card"]').count();
  await p.getByLabel('Write a post').fill('Posted once, clicked twice');
  const post = p.getByRole('button', { name: /^Post/ }).first();
  await post.dblclick(); await p.waitForTimeout(600);
  const after = await p.locator('[data-testid="feed-card"]', { hasText: 'Posted once, clicked twice' }).count();
  check(after === 1, `a double-click posts once (${after}; ${before} cards before)`);
  await b.close();
})();
