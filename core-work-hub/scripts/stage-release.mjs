// Puts this build in its own folder with checksums: release/versions/<build>/
//   index.html, app/hub_server.py, RELEASE.json (what, when, which tests passed), SHA256SUMS.txt
// Copy the whole versions\<build> folder to the hub's versions\ folder, then run "Switch Core Work Hub version.bat".
// Refuses unless the release gate's tests passed against this very build (npm run release does both).
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const html = readFileSync('dist/index.html', 'utf8');
const build = /<meta name="cwh-build" content="([^"]+)"/.exec(html)?.[1];
if (!build) throw new Error('dist/index.html has no build stamp: run `npm run build` first.');
const gate = existsSync('release/.tests-passed.json') ? JSON.parse(readFileSync('release/.tests-passed.json', 'utf8')) : null;
const fresh = gate && new Date(gate.at) >= statSync('dist/index.html').mtime;
if (!fresh && !process.argv.includes('--untested')) {
  console.error('No passing test run for this build. Use `npm run release` (tests first), or add --untested for a trial build.');
  process.exit(1);
}
const [version, , commit] = build.split('-');
const dir = join('release', 'versions', build);
rmSync(dir, { recursive: true, force: true });
mkdirSync(join(dir, 'app'), { recursive: true });
cpSync('dist/index.html', join(dir, 'index.html'));
cpSync('launcher/hub_server.py', join(dir, 'app', 'hub_server.py'));
writeFileSync(join(dir, 'RELEASE.json'), JSON.stringify({ build, version, commit, built: new Date().toISOString(), tests: fresh ? gate.steps : 'NOT RUN (trial build)' }, null, 2) + '\n');
const files = ['index.html', 'app/hub_server.py', 'RELEASE.json'];
const sums = files.map((f) => `${createHash('sha256').update(readFileSync(join(dir, f))).digest('hex')}  ${f}`).join('\n') + '\n';
writeFileSync(join(dir, 'SHA256SUMS.txt'), sums);
console.log(`${dir}  (${fresh ? 'tests passed' : 'UNTESTED trial build'})\n${sums}`);
