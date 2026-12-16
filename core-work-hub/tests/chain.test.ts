// Audit trail: lines stamped by the real helper code (Python) verify in the page, and tampering shows.
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { verifyChains } from '../src/model/chain';

const py = (script: string) => execFileSync('python3', ['-c', `import sys, json; sys.path.insert(0, 'launcher'); from hub_server import stamp_lines, line_hash\n${script}`], { encoding: 'utf8' });
const ev = (n: number) => JSON.stringify({ id: `e${n}`, ts: '2020-01-01T00:00:00.000Z', user: 'wes', type: 'item.comment', item: 'SD:1', data: { text: `note ${n} – café` } });

// A legacy line, then three stamped lines in two appends; Trey's file vouches for Wes's latest line.
const legacy = ev(0);
const wes = py(`
legacy = ${JSON.stringify(legacy)}
a = stamp_lines([${JSON.stringify(ev(1))}, ${JSON.stringify(ev(2))}], line_hash(legacy), {})
b = stamp_lines([${JSON.stringify(ev(3))}], line_hash(a[-1]), {})
print("\\n".join([legacy] + a + b))`).trim();
const wesLast = wes.split('\n').at(-1)!;
const trey = py(`print(stamp_lines([${JSON.stringify(ev(9).replace('wes', 'trey'))}], None, {"wes": line_hash(${JSON.stringify(wesLast)})[:16]})[0])`).trim();

describe('audit trail chain', () => {
  it('verifies lines written by the helper, with its clock replacing the page clock', async () => {
    const r = await verifyChains([{ user: 'wes', text: wes + '\n' }, { user: 'trey', text: trey + '\n' }]);
    expect(r.problems).toEqual([]);
    expect(r.legacy).toBe(1);
    expect(r.stamped).toBe(4);
    expect(r.witnessed).toBe(1);
    expect(JSON.parse(wes.split('\n')[1])._t).not.toBe('2020-01-01T00:00:00.000Z');
  });
  it('catches an edited line', async () => {
    const r = await verifyChains([{ user: 'wes', text: wes.replace('note 2', 'note 5') }]);
    expect(r.problems.some((p) => /changed after it was saved/.test(p.what))).toBe(true);
  });
  it('catches a removed line', async () => {
    const lines = wes.split('\n');
    const r = await verifyChains([{ user: 'wes', text: [lines[0], lines[1], lines[3]].join('\n') }]);
    expect(r.problems.some((p) => /removed, changed or moved/.test(p.what))).toBe(true);
  });
  it('catches a hand-written line slipped in after stamped ones', async () => {
    const r = await verifyChains([{ user: 'wes', text: wes + '\n' + ev(4) }]);
    expect(r.problems.some((p) => /without the helper/.test(p.what))).toBe(true);
  });
  it('catches a whole file rewritten consistently, through the other files that vouched for it', async () => {
    const rewritten = py(`
a = stamp_lines([${JSON.stringify(ev(1))}, ${JSON.stringify(ev(2).replace('note 2', 'nothing'))}, ${JSON.stringify(ev(3))}], None, {})
print("\\n".join(a))`).trim();
    const r = await verifyChains([{ user: 'wes', text: rewritten }, { user: 'trey', text: trey }]);
    expect(r.problems.some((p) => p.user === 'wes' && /rewritten/.test(p.what))).toBe(true);
  });
  it('the helper drops chain fields the page tries to set', () => {
    const forged = JSON.stringify({ ...JSON.parse(ev(1)), _t: '2001-01-01T00:00:00Z', _h: 'x' });
    const out = JSON.parse(py(`print(stamp_lines([${JSON.stringify(forged)}], None, {})[0])`));
    expect(out._t).not.toBe('2001-01-01T00:00:00Z');
    expect(out._h).toMatch(/^[0-9a-f]{64}$/);
  });
});
