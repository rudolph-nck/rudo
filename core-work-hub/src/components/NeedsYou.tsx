// "Needs you": one counted tile per kind of decision waiting on the manager, each opening the page that handles it.
// The stand-up agenda is a meeting, not a decision: it is a plain link beside the heading and not in the total.
import { useMemo } from 'react';
import { useHub } from '../store/hub';
import { useNav } from '../nav';
import { Icon } from './ui';
import { decisionsFor, decisionTotal } from '../model/decisions';

export function NeedsYou() {
  const { state, me, role } = useHub();
  const { go } = useNav();
  const all = useMemo(() => decisionsFor(state, me, role), [state, me, role]);
  const total = decisionTotal(all);
  const ds = all.filter((d) => !d.agenda && d.count > 0);
  const agenda = all.filter((d) => d.agenda && d.count > 0);
  return (
    <section className="panel needs-you" aria-labelledby="ny-h" data-testid="needs-you">
      <div className="ny-head">
        <h2 id="ny-h">Needs you</h2>
        <span className="small muted" data-testid="ny-total" data-total={total}>{total ? `${total} waiting · most urgent first` : 'Nothing is waiting on you right now.'}</span>
        {agenda.map((d) => (
          <button key={d.key} className="linkish ny-agenda" onClick={() => go(d.view, d.param)} title={d.hint} data-key={d.key}>{d.label}: {d.count}</button>
        ))}
      </div>
      {ds.length > 0 ? (
        <ul className="ny-list">
          {ds.map((d) => (
            <li key={d.key}>
              <button className={`ny-row ${d.urgent ? 'urgent' : ''}`} onClick={() => go(d.view, d.param)} data-key={d.key} title={`${d.label}: ${d.hint}`}>
                <span className="ny-n">{d.count}</span>
                <span className="ny-t"><strong>{d.label}</strong></span>
                <Icon name="chevron" size={16} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ny-clear"><Icon name="check" size={16} /> All clear.</p>
      )}
    </section>
  );
}
