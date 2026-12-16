// "Needs you": one counted row per kind of decision waiting on the manager, each opening the page that handles it.
import { useMemo } from 'react';
import { useHub } from '../store/hub';
import { useNav } from '../nav';
import { Icon } from './ui';
import { decisionsFor, decisionTotal } from '../model/decisions';

export function NeedsYou() {
  const { state, me, role } = useHub();
  const { go } = useNav();
  const ds = useMemo(() => decisionsFor(state, me, role), [state, me, role]);
  const total = decisionTotal(ds);
  const open = (view: Parameters<typeof go>[0], param?: string) => {
    if (view === 'overview' && param) {
      document.getElementById(`ov-${param}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      return;
    }
    go(view, param);
  };
  return (
    <section className="panel needs-you" aria-labelledby="ny-h" data-testid="needs-you">
      <div className="ny-head">
        <h2 id="ny-h">Needs you</h2>
        <span className="small muted">{total ? `${total} decision${total === 1 ? '' : 's'} waiting · most urgent first` : 'Nothing is waiting on you right now.'}</span>
      </div>
      {ds.length > 0 ? (
        <ul className="ny-list">
          {ds.map((d) => (
            <li key={d.key}>
              <button className={`ny-row ${d.urgent ? 'urgent' : ''}`} onClick={() => open(d.view, d.param)} data-key={d.key}>
                <span className="ny-n">{d.count}</span>
                <span className="ny-t"><strong>{d.label}</strong><span className="small muted">{d.hint}</span></span>
                <Icon name="chevron" size={16} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="ny-clear"><Icon name="check" size={16} /> All clear. Team load and anything held up are below.</p>
      )}
    </section>
  );
}
