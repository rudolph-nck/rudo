// Monthly report: one printable page for leadership. Volume, timeliness, backlog, where work comes from, who did it,
// what was decided, and what next month probably brings.
import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { Icon } from '../components/ui';
import { closes } from '../model/fun';
import { findPerson } from '../model/logic';
import { forecast, isClosedItem, closedAtOf } from '../model/trends';
import { listedOwners } from '../model/offpath';
import { businessMinutesBetween, standardOf, workdayMinutes } from '../model/comms';
import { describeEvent } from '../components/describe';

const monthLabel = (d: Date) => d.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });
const pct = (a: number, b: number) => (b ? Math.round((a / b) * 100) : 0);
const median = (v: number[]) => { if (!v.length) return 0; const s = [...v].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const DECISIONS = new Set(['item.reprioritize', 'item.expedite', 'team.score', 'config.features', 'config.priorityStandard', 'feedback.resolve']);

export function Report() {
  const { state } = useHub();
  const cfg = state.config;
  const now = new Date();
  const months = Array.from({ length: 6 }, (_, k) => new Date(now.getFullYear(), now.getMonth() - k, 1));
  const [mi, setMi] = useState(now.getDate() < 8 ? 1 : 0);
  const start = months[mi];
  const end = new Date(start.getFullYear(), start.getMonth() + 1, 1);
  const prevStart = new Date(start.getFullYear(), start.getMonth() - 1, 1);
  const r = useMemo(() => {
    const items = [...state.items.values()].filter((i) => !i.stale);
    const within = (d: Date | undefined, a: Date, b: Date) => !!d && d >= a && d < b;
    const opened = items.filter((i) => within(new Date(i.created), start, end));
    const prevOpened = items.filter((i) => within(new Date(i.created), prevStart, start));
    const cl = closes(state);
    const closed = cl.filter((c) => within(c.at, start, end));
    const prevClosed = cl.filter((c) => within(c.at, prevStart, start));
    const std = standardOf(cfg);
    const wd = workdayMinutes(std);
    const days = closed.map((c) => Math.max(0, businessMinutesBetween(std, new Date(c.item.created), c.at)) / wd);
    const openAt = (t: Date) => items.filter((i) => new Date(i.created) < t && !(isClosedItem(i) && closedAtOf(i) && closedAtOf(i)! < t)).length;
    const count = (xs: string[]) => [...xs.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map<string, number>())].sort((a, b) => b[1] - a[1]).slice(0, 5);
    const depts = count(opened.map((i) => i.department || 'No department'));
    const systems = count(opened.map((i) => cfg.systems.find((s) => s.id === i.system)?.name ?? 'No system'));
    const people = [...closed.reduce((m, c) => { if (!c.user) return m; const x = m.get(c.user) ?? { n: 0, on: 0 }; x.n++; if (c.onTime) x.on++; return m.set(c.user, x); }, new Map<string, { n: number; on: number }>())].sort((a, b) => b[1].n - a[1].n);
    const mapped = closed.filter((c) => { const s = cfg.systems.find((x) => x.id === c.item.system); return s && listedOwners(s).length && c.item.owner; });
    const off = mapped.filter((c) => !listedOwners(cfg.systems.find((x) => x.id === c.item.system)!).includes(c.item.owner!));
    const holds = state.audit.filter((a) => !a.rejected && a.event.type === 'item.move' && (a.event.data as { column: string }).column === 'On Hold' && within(new Date(a.event.ts), start, end));
    const decisions = state.audit.filter((a) => !a.rejected && (DECISIONS.has(a.event.type) || holds.includes(a)) && within(new Date(a.event.ts), start, end)).slice(-12).reverse();
    const fb = (state.feedback ?? []).filter((f) => within(new Date(f.ts), start, end));
    const f = forecast(items.filter((i) => i.source === 'SD'), 6, now);
    const plat = (src: 'SD' | 'Wrike') => {
      const top = (i: { parent_id?: string; source: string }) => !i.parent_id && i.source === src;
      return {
        opened: opened.filter((i) => top(i) && !i.movedFrom).length, prevOpened: prevOpened.filter((i) => top(i) && !i.movedFrom).length,
        closed: closed.filter((c) => top(c.item) && !c.item.movedTo).length,
        open: items.filter((i) => top(i) && new Date(i.created) < (end < now ? end : now) && !(isClosedItem(i) && closedAtOf(i) && closedAtOf(i)! < (end < now ? end : now)) && !i.movedTo && !i.duplicateOf).length,
      };
    };
    return {
      sd: plat('SD'), wrike: plat('Wrike'),
      opened: opened.length, prevOpened: prevOpened.length, closed: closed.length, prevClosed: prevClosed.length,
      onTime: pct(closed.filter((c) => c.onTime).length, closed.length), prevOnTime: pct(prevClosed.filter((c) => c.onTime).length, prevClosed.length),
      medianDays: Math.round(median(days) * 10) / 10, p1: closed.filter((c) => c.priority === 'P1').length,
      openStart: openAt(start), openEnd: openAt(end < now ? end : now), depts, systems, people,
      offPct: pct(off.length, mapped.length), backlogCleared: closed.filter((c) => c.backlog).length,
      decisions, feedback: fb.length, feedbackHandled: fb.filter((x) => x.resolved).length,
      next4: f ? Math.round(f.weeks.slice(1, 5).reduce((a, b) => a + b.expected, 0)) : undefined,
    };
  }, [state, mi]); // eslint-disable-line react-hooks/exhaustive-deps
  // Green only when up is good news (more closed, better on time); more new tickets is just information.
  const delta = (a: number, b: number, unit = '', upIsGood = true) => (b ? <span className={`rp-delta ${upIsGood && a >= b ? 'up' : 'down'}`}>{a >= b ? '▲' : '▼'} {Math.abs(a - b)}{unit} vs last month</span> : null);
  const name = (u: string) => findPerson(cfg, u)?.name ?? u;
  const partial = end > now;
  return (
    <div className="page report">
      <div className="page-head no-print">
        <div className="grow">
          <h1>Monthly report</h1>
          <div className="sub">One page for leadership. Print it or save it as PDF from the print dialog.</div>
        </div>
        <div className="row" style={{ gap: 8 }}>
          <select className="input" style={{ width: 200 }} value={mi} onChange={(e) => setMi(Number(e.target.value))} aria-label="Month">
            {months.map((m, k) => <option key={k} value={k}>{monthLabel(m)}{k === 0 ? ' (so far)' : ''}</option>)}
          </select>
          <button className="btn primary" onClick={() => window.print()}><Icon name="download" size={16} /> Print / PDF</button>
        </div>
      </div>
      <article className="rp-sheet">
        <header className="rp-head">
          <div>
            <div className="eyebrow">{cfg.teamName || 'IT Core'} · monthly report</div>
            <h2>{monthLabel(start)}{partial ? ' (to date)' : ''}</h2>
          </div>
          <div className="small muted">Prepared {now.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</div>
        </header>
        <div className="rp-kpis">
          <div><span className="n">{r.closed}</span><span className="l">tickets closed</span>{delta(r.closed, r.prevClosed)}</div>
          <div><span className="n">{r.opened}</span><span className="l">new tickets</span>{delta(r.opened, r.prevOpened, '', false)}</div>
          <div><span className="n">{r.closed ? `${r.onTime}%` : '—'}</span><span className="l">closed within target</span>{r.prevClosed ? delta(r.onTime, r.prevOnTime, ' pts') : null}</div>
          <div><span className="n">{r.closed ? r.medianDays : '—'}</span><span className="l">median business days to close</span></div>
          <div><span className="n">{r.openStart} → {r.openEnd}</span><span className="l">open tickets, start → end</span></div>
          <div><span className="n">{r.p1}</span><span className="l">P1s resolved</span></div>
        </div>
        <p className="rp-summary">
          {r.closed >= r.opened ? `We closed more than came in (${r.closed} vs ${r.opened}), so the open count ${r.openEnd <= r.openStart ? 'came down' : 'held'}.` : `More came in than we closed (${r.opened} vs ${r.closed}); the open count went from ${r.openStart} to ${r.openEnd}.`}
          {r.backlogCleared ? ` ${r.backlogCleared} of the closes were from the old backlog.` : ''}
          {r.next4 !== undefined ? ` Next month we expect about ${r.next4} new tickets.` : ''}
        </p>
        <section className="rp-plat" data-testid="report-platforms">
          <h3>Service Desk vs Wrike</h3>
          <table className="table plat-table">
            <thead><tr><th></th><th>Service Desk</th><th>Wrike</th></tr></thead>
            <tbody>
              <tr><td>New this month</td><td>{r.sd.opened}</td><td>{r.wrike.opened}</td></tr>
              <tr><td>New last month</td><td>{r.sd.prevOpened}</td><td>{r.wrike.prevOpened}</td></tr>
              <tr><td>Closed this month</td><td>{r.sd.closed}</td><td>{r.wrike.closed}</td></tr>
              <tr><td>Open at {partial ? 'today' : 'month end'}</td><td>{r.sd.open}</td><td>{r.wrike.open}</td></tr>
            </tbody>
          </table>
          <p className="small muted">Service Desk tickets that became Wrike projects count as new in Service Desk only.</p>
        </section>
        <div className="rp-grid">
          <section><h3>Where tickets came from</h3><ol className="rp-list">{r.depts.map(([k, v]) => <li key={k}><span>{k}</span><strong>{v}</strong></li>)}</ol></section>
          <section><h3>Busiest systems</h3><ol className="rp-list">{r.systems.map(([k, v]) => <li key={k}><span>{k}</span><strong>{v}</strong></li>)}</ol></section>
          <section><h3>Who closed them</h3><ol className="rp-list">{r.people.map(([u, x]) => <li key={u}><span>{name(u)}</span><strong>{x.n}</strong><span className="muted small">{pct(x.on, x.n)}% on time</span></li>)}</ol></section>
          <section>
            <h3>Health</h3>
            <ul className="rp-list plain">
              <li><span>Work handled by a listed system owner</span><strong>{100 - r.offPct}%</strong></li>
              <li><span>Team feedback received / handled</span><strong>{r.feedback} / {r.feedbackHandled}</strong></li>
            </ul>
          </section>
        </div>
        {r.decisions.length > 0 && (
          <section className="rp-decisions">
            <h3>Decisions and changes</h3>
            <ul>{r.decisions.map((a) => <li key={a.event.id}><span className="muted small">{new Date(a.event.ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</span> {name(a.file)} {describeEvent(a.event, cfg)}{'item' in a.event && a.event.item && state.items.get(a.event.item) ? `: ${state.items.get(a.event.item)!.title}` : ''}</li>)}</ul>
          </section>
        )}
      </article>
    </div>
  );
}
