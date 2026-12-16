// Audit trail check. The desktop helper chains every line it writes: each carries the previous line's hash (_p),
// the latest hash of everyone else's file (_w) and its own hash (_h) over the exact bytes before it. Editing a line,
// removing or reordering lines, slipping in a hand-written line, or rewriting a whole file shows up here.
// Older lines written before the chain (or by the Edge fallback) are counted, not judged.

export interface ChainProblem { user: string; line: number; what: string }
export interface ChainReport {
  files: number;
  /** Lines with the helper's stamp, all checked. */
  stamped: number;
  /** Older lines from before the chain started. */
  legacy: number;
  problems: ChainProblem[];
  /** Line hashes other files vouch for that were found. */
  witnessed: number;
}

const TAIL = /,"_h":"([0-9a-f]{64})"\}$/;

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifyChains(files: { user: string; text: string }[]): Promise<ChainReport> {
  const report: ChainReport = { files: files.length, stamped: 0, legacy: 0, problems: [], witnessed: 0 };
  const hashes = new Map<string, Set<string>>(); // user -> every line hash (first 16 hex) in their file
  const vouches: { from: string; line: number; user: string; h: string }[] = [];
  for (const f of files) {
    const seen = new Set<string>();
    hashes.set(f.user, seen);
    let prev: string | undefined;
    let chained = false;
    let lastT = '';
    const lines = f.text.split('\n');
    for (let n = 0; n < lines.length; n++) {
      const line = lines[n].trim();
      if (!line) continue;
      const m = TAIL.exec(line);
      if (!m) {
        const h = await sha256(line);
        seen.add(h.slice(0, 16));
        if (chained) report.problems.push({ user: f.user, line: n + 1, what: 'a line without the helper’s stamp after stamped lines (written by hand?)' });
        else report.legacy++;
        prev = h;
        continue;
      }
      chained = true;
      report.stamped++;
      const body = line.slice(0, m.index) + '}';
      const h = await sha256(body);
      seen.add(m[1].slice(0, 16));
      if (h !== m[1]) { report.problems.push({ user: f.user, line: n + 1, what: 'the line was changed after it was saved' }); prev = m[1]; continue; }
      let o: { _p?: string; _t?: string; _w?: Record<string, string> };
      try { o = JSON.parse(body); } catch { report.problems.push({ user: f.user, line: n + 1, what: 'not valid JSON' }); prev = m[1]; continue; }
      const want = prev ?? 'start';
      if (o._p !== want) report.problems.push({ user: f.user, line: n + 1, what: prev ? 'a line before it was removed, changed or moved' : 'lines at the start of the file were removed' });
      if (o._t && lastT && o._t < lastT) report.problems.push({ user: f.user, line: n + 1, what: 'its time is earlier than the line before it' });
      if (o._t) lastT = o._t;
      for (const [user, wh] of Object.entries(o._w ?? {})) vouches.push({ from: f.user, line: n + 1, user, h: wh });
      prev = m[1];
    }
  }
  for (const v of vouches) {
    const set = hashes.get(v.user);
    if (!set) continue; // their file is gone: reported by whoever manages the folder, not a chain question
    if (set.has(v.h)) report.witnessed++;
    else report.problems.push({ user: v.user, line: 0, what: `${v.from}’s file (line ${v.line}) vouches for a line that’s no longer in this file: it was rewritten` });
  }
  return report;
}
