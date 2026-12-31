// The only way to make a release folder: type check, unit tests, build, then every end-to-end test.
// Anything fails → no release. On success it writes release/versions/<build>/ (see stage-release.mjs).
//   npm run release
import { execSync, spawn } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const run = (label, cmd) => {
  const t = Date.now();
  process.stdout.write(`\n=== ${label}\n`);
  execSync(cmd, { stdio: 'inherit' });
  return { label, seconds: Math.round((Date.now() - t) / 1000) };
};

// The build is named after the last commit, so what gets built has to BE that commit: uncommitted edits would
// ship under a name that doesn't describe them. (RELEASE_ALLOW_DIRTY=1 for a trial build that won't be handed out.)
const dirty = execSync('git status --porcelain -- . ":(exclude)release"', { encoding: 'utf8' }).trim();
if (dirty && !process.env.RELEASE_ALLOW_DIRTY) {
  console.error(`\nUncommitted changes:\n${dirty}\n\nCommit them first, then run the release again.`);
  process.exit(1);
}

const steps = [];
steps.push(run('Type check', 'npx tsc --noEmit'));
steps.push(run('Unit tests', 'npx vitest run'));
steps.push(run('Build', 'npx vite build'));

// A few end-to-end tests talk to a local preview server; start one for the run.
const preview = spawn('npx', ['vite', 'preview', '--port', '4173', '--strictPort'], { stdio: 'ignore', detached: true });
let previewDied = false;
preview.on('exit', () => { previewDied = true; });
try {
  await new Promise((r) => setTimeout(r, 3000));
  // If it couldn't start (port already taken), the tests would run against whatever is on that port.
  if (previewDied) throw new Error('The preview server did not start (is something already using port 4173?).');
  const e2e = JSON.parse(readFileSync('package.json', 'utf8')).scripts.e2e.split('&&').map((s) => s.trim());
  const t = Date.now();
  for (const cmd of e2e) {
    process.stdout.write(`\n=== ${cmd}\n`);
    execSync(cmd, { stdio: 'inherit' });
  }
  steps.push({ label: `End-to-end tests (${e2e.length} scripts)`, seconds: Math.round((Date.now() - t) / 1000) });
  // The PowerShell side (sync, version switch) against fakes, where PowerShell 7 is installed. Said plainly when not.
  const pwsh = process.env.PWSH || 'pwsh';
  let hasPwsh = true;
  try { execSync(`${pwsh} -NoProfile -Command "exit 0"`, { stdio: 'ignore' }); } catch { hasPwsh = false; }
  if (hasPwsh) {
    for (const f of ['sd-sync.ps1', 'update-hub.ps1', 'wrike-split.ps1']) steps.push(run(`PowerShell: ${f}`, `${pwsh} -NoProfile -File tests/sync/${f}`));
  } else {
    process.stdout.write('\n=== PowerShell tests SKIPPED: pwsh is not installed here (set PWSH to its path)\n');
    steps.push({ label: 'PowerShell tests (sync, version switch): SKIPPED, no pwsh', seconds: 0 });
  }
} finally {
  try { process.kill(-preview.pid); } catch { /* already gone */ }
}

mkdirSync('release', { recursive: true });
writeFileSync('release/.tests-passed.json', JSON.stringify({ at: new Date().toISOString(), steps }, null, 2));
execSync('node scripts/release.mjs && node scripts/stage-release.mjs', { stdio: 'inherit' });
