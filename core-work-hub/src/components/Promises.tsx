// The promise strip: the same four numbers on the Overview, Stand-up and Monthly report.
import { useMemo } from 'react';
import { useHub } from '../store/hub';
import { useNav } from '../nav';
import { PROMISE_LABEL, promises } from '../model/promises';

export function PromiseStrip({ compact }: { compact?: boolean }) {
  const { state } = useHub();
  const { go } = useNav();
  const p = useMemo(() => promises(state), [state]);
  const tone = (bad: boolean, warn: boolean) => (bad ? 'bad' : warn ? 'warn' : 'ok');
  const cells: { k: string; label: string; v: string; d: string; t: string; to?: () => void }[] = [
    { k: 'closed', label: PROMISE_LABEL.closedWithin, v: p.closedWithin.of ? `${p.closedWithin.pct}%` : '—', d: p.closedWithin.of ? `of ${p.closedWithin.of} closed in the last 30 days` : 'nothing closed in 30 days', t: tone(p.closedWithin.of > 0 && p.closedWithin.pct < 70, p.closedWithin.of > 0 && p.closedWithin.pct < 85) },
    { k: 'past', label: PROMISE_LABEL.pastTarget, v: String(p.pastTarget), d: p.p1Open ? `plus ${p.p1Open} P1 open` : 'open work past its resolve target', t: tone(p.pastTarget > 5 || p.p1Open > 0, p.pastTarget > 0), to: () => go('standup') },
    { k: 'updates', label: PROMISE_LABEL.updates, v: p.updates.tracked ? `${p.updates.pct}%` : '—', d: p.updates.late ? `${p.updates.late} late of ${p.updates.tracked}` : `all ${p.updates.tracked} on time`, t: tone(p.updates.pct < 80, p.updates.late > 0), to: () => go('notifications') },
    { k: 'first', label: PROMISE_LABEL.firstLate, v: String(p.firstLate), d: p.firstLate ? 'requesters still waiting for a first reply' : 'every requester has had a first reply', t: tone(p.firstLate > 2, p.firstLate > 0), to: () => go('notifications') },
  ];
  return (
    <section className={`promise-strip ${compact ? 'compact' : ''}`} aria-label="Are we keeping our promises" data-testid="promises">
      {cells.map((c) => {
        const body = (
          <>
            <span className="pl">{c.label}</span>
            <span className={`pv ${c.t}`}>{c.v}</span>
            <span className="pd">{c.d}</span>
          </>
        );
        return c.to ? <button key={c.k} className="promise" onClick={c.to}>{body}</button> : <div key={c.k} className="promise">{body}</div>;
      })}
    </section>
  );
}
