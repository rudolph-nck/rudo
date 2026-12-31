import { useMemo, useState } from 'react';
import { useHub } from '../store/hub';
import { Avatar, Icon } from '../components/ui';
import { allocation } from '../model/allocation';
import { watchList } from '../model/watch';
import { useNav } from '../nav';
import { addDays, analysts, capacityFor, currentDispatch, doingFor, findPerson, isOverdue, personWipLimit, todayISO } from '../model/logic';
import { BUCKETS, LEVEL_LABEL, TIME_BUCKETS } from '../model/types';
import { useUi } from '../components/actions';
import { AssignTodos } from '../components/Todos';
import { FocusChip, KudosCard } from '../components/Wellbeing';

const mondayOf = (iso: string) => {
  const d = new Date(iso + 'T12:00:00');
  return addDays(iso, -((d.getDay() + 6) % 7));
};

export function Team() {
  const { state } = useHub();
  const { openItem } = useUi();
  const cfg = state.config;
  const [weekOffset, setWeekOffset] = useState(0);
  const from = addDays(mondayOf(todayISO()), weekOffset * 7);
  const to = addDays(from, 6);
  const disp = currentDispatch(cfg);
  const items = [...state.items.values()].filter((i) => !i.stale);
  const { role: myRole } = useHub();
  const { go } = useNav();
  // Manager only. "Overloaded" starts from the same sprint-hours sum as Sprint and Allocation, then the other signs.
  const watch = useMemo(() => {
    if (myRole !== 'manager') return [];
    const out = new Map<string, string[]>();
    const h = (n: number) => `${Math.round(n * 10) / 10}h`;
    try {
      for (const p of allocation(state).people) {
        if (p.flags.includes('over')) out.set(p.user, [`Sprint over by ${h(p.sprint.planned - p.sprint.available)} (${h(p.sprint.planned)} planned of ${h(p.sprint.available)})`]);
      }
    } catch { /* no sprint settings */ }
    for (const w of watchList(state)) out.set(w.user, [...(out.get(w.user) ?? []), ...w.flags]);
    return [...out.entries()].map(([user, flags]) => ({ user, flags })).sort((a, b) => b.flags.length - a.flags.length);
  }, [state, myRole]);

  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>People</h1>
          
        </div>
        <div className="topbar-actions">
          <div className="seg" role="group" aria-label="Hours week">
            <button aria-pressed={weekOffset === -1} onClick={() => setWeekOffset(-1)}>Last week</button>
            <button aria-pressed={weekOffset === 0} onClick={() => setWeekOffset(0)}>This week</button>
          </div>
        </div>
      </div>
      <section className="panel team-people" aria-label="Analysts">
        <div className="team-row team-head" aria-hidden>
          <span>Person</span>
          <span>Doing</span>
          <span>Queue</span>
          <span>Updates late</span>
          <span>Hours {weekOffset ? 'last week' : 'this week'}</span>
        </div>
        {analysts(cfg).map((p) => {
          const doing = doingFor(state, p.username);
          const lim = personWipLimit(cfg, p.username);
          const todo = items.filter((i) => i.owner === p.username && i.column === 'To Do').sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
          const waiting = items.filter((i) => i.owner === p.username && i.column === 'Waiting');
          const onHold = items.filter((i) => i.owner === p.username && i.column === 'On Hold');
          const overdue = items.filter((i) => i.owner === p.username && isOverdue(i));
          const unacked = items.filter((i) => i.owner === p.username && !i.acked && i.column !== 'Done' && i.column !== 'Intake');
          const hours = state.time.filter((t) => t.user === p.username && t.date >= from && t.date <= to);
          const cap = capacityFor(cfg, p.username, from);
          const role = disp?.analyst === p.username ? 'dispatch' : disp?.backup === p.username ? 'backup' : undefined;
          const logged = Math.round(hours.reduce((n, t) => n + t.hours, 0) * 10) / 10;
          const target = Math.round(TIME_BUCKETS.reduce((n, b) => n + (cap.hours[b.key] ?? 0), 0) * 10) / 10;
          const shown = doing.concat(todo.slice(0, 3)).slice(0, 4);
          return (
            <details className="team-person" key={p.username}>
              <summary className="team-row" aria-label={`${p.name}: ${doing.length} of ${lim} in Doing, ${todo.length} queued, ${overdue.length} update${overdue.length === 1 ? '' : 's'} late, ${logged} of ${target} hours. Show queue and hours split.`}>
                <span className="row team-who">
                  <Avatar user={p.username} config={cfg} />
                  <span className="team-name"><strong>{p.name}</strong>{p.level ? <span className="small muted"> · {LEVEL_LABEL[p.level]}</span> : null}</span>
                  <FocusChip user={p.username} />
                  {role === 'dispatch' && <span className="chip p3">On support</span>}
                  {role === 'backup' && <span className="chip src">Backup</span>}
                </span>
                <span className="row" title={`${BUCKETS.map((b) => `${doing.filter((i) => i.bucket === b).length} ${b}`).join(', ')}`}>
                  <span className="slots" aria-hidden>
                    {Array.from({ length: Math.max(lim, doing.length) }, (_, i) => (
                      <span key={i} className={`slot ${i < doing.length ? (i >= lim ? 'over' : 'full') : ''}`} />
                    ))}
                  </span>
                  <strong className={doing.length > lim ? 'danger-text' : ''}>{doing.length} / {lim}</strong>
                </span>
                <span className="small team-queue">
                  <strong>{todo.length}</strong> queued{waiting.length ? ` · ${waiting.length} waiting` : ''}{onHold.length ? ` · ${onHold.length} on hold` : ''}
                </span>
                <span className="row" style={{ gap: 6 }}>
                  <strong className={overdue.length ? 'danger-text' : 'muted'}>{overdue.length}</strong>
                  {unacked.length > 0 && <span className="chip warn">{unacked.length} not acked</span>}
                </span>
                <span className="row team-hours-sum">
                  <span style={{ fontVariantNumeric: 'tabular-nums' }}>{logged} / {target}h</span>
                  <Icon name="chevron" size={16} />
                </span>
              </summary>
              <div className="team-detail">
                <div style={{ minWidth: 0 }}>
                  <div className="label">Doing and next up</div>
                  <ul style={{ margin: '4px 0 0', padding: 0, listStyle: 'none' }}>
                    {shown.map((i) => (
                      <li key={i.id} className="small" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        <button className="btn ghost sm" style={{ padding: '0 4px', minHeight: 30, fontWeight: 600 }} onClick={() => openItem(i.id)}>
                          <span className={`dot ${i.bucket ?? 'none'}`} /> {i.column === 'Doing' ? 'Doing: ' : `#${i.rank} `}
                          {i.title}
                        </button>
                      </li>
                    ))}
                    {shown.length === 0 && <li className="small muted">Nothing queued</li>}
                  </ul>
                  <button className="btn sm" style={{ marginTop: 6 }} onClick={() => go('review', p.username)}>Review {p.name}’s tickets</button>
                </div>
                <div>
                  <div className="label" style={{ marginBottom: 4 }}>Hours vs {cap.label.toLowerCase()} split</div>
                  <div className="hours">
                    {TIME_BUCKETS.map((b) => {
                      const h = hours.filter((t) => t.bucket === b.key).reduce((s, t) => s + t.hours, 0);
                      const tg = cap.hours[b.key] ?? 0;
                      const pct = tg ? Math.min(100, (h / tg) * 100) : h ? 100 : 0;
                      return (
                        <div key={b.key} style={{ display: 'contents' }}>
                          <span className="muted">{b.label}</span>
                          <span className={`bar ${tg && h > tg ? 'over' : ''}`} role="img" aria-label={`${h} of ${tg} hours`}>
                            <i style={{ width: `${pct}%` }} />
                          </span>
                          <span style={{ textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{h}/{tg}h</span>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </details>
          );
        })}
      </section>
      {watch.length > 0 && (
        <section className="panel" aria-labelledby="wl-h">
          <div className="panel-head">
            <h2 id="wl-h" className="grow">Watch list</h2>
            <span className="small muted"><Icon name="eye" size={13} /> Only you see this</span>
          </div>
          <ul className="watch-list">
            {watch.map((w) => (
              <li key={w.user}>
                <Avatar user={w.user} config={cfg} />
                <div className="grow"><strong>{findPerson(cfg, w.user)?.name ?? w.user}</strong><ul>{w.flags.map((f) => <li key={f}>{f}</li>)}</ul></div>
                <button className="btn sm" onClick={() => go('review', w.user)}>Review tickets</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <AssignTodos />
      <KudosCard />
    </div>
  );
}
