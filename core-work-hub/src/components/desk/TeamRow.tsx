// One line per person: who, the item they have on, and On it / Paused / Stuck on whom / Offline / Off today.
// Presentational only: the rows come from teamNow() (model/desk). Used on the desk and reusable elsewhere.
import type { Standing } from '../../model/desk';

const first = (n?: string) => (n ?? '').split(' ')[0];

export function TeamNowRow({ row, onOpen }: { row: Standing; onOpen?: (itemId: string) => void }) {
  return (
    <li className={`dk-person s-${row.status}`} data-user={row.user} data-status={row.status}>
      <span className="dk-dot" aria-hidden="true" />
      <span className="dk-person-text">
        <span className="t"><strong>{first(row.name)}</strong> <span className="dk-state">{row.label}</span></span>
        {row.item && (onOpen
          ? <button type="button" className="linkish m" onClick={() => onOpen(row.item!.id)} title={row.item.title}>{row.item.title}</button>
          : <span className="m" title={row.item.title}>{row.item.title}</span>)}
        {row.unseen.length > 0 && <span className="m dk-unseen" data-testid="dk-unseen">No “Got it” yet on {row.unseen.length === 1 ? `“${row.unseen[0].title}”` : `${row.unseen.length} handed over`}</span>}
      </span>
    </li>
  );
}
/** The list the rows sit in. */
export function TeamNowList({ rows, onOpen }: { rows: Standing[]; onOpen?: (itemId: string) => void }) {
  return <ul className="dk-people" data-testid="dk-standing">{rows.map((r) => <TeamNowRow key={r.user} row={r} onOpen={onOpen} />)}</ul>;
}
