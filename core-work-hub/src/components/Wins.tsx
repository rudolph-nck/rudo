// Progress you can feel: this week's wins on the Overview, and a ready-to-post weekly recap for Teams.
import { useMemo } from 'react';
import { useHub } from '../store/hub';
import { closes, leaderboard, periodStart } from '../model/fun';
import { standup } from '../model/priority';
import { forecast } from '../model/trends';
import { findPerson } from '../model/logic';
import { Icon, toast } from './ui';
import { PostToTeams, TeamsAutoPoster } from './TeamsPost';

export function useWeek() {
  const { state } = useHub();
  return useMemo(() => {
    const now = new Date();
    const from = periodStart('week', now);
    const lastFrom = new Date(from.getTime() - 7 * 864e5);
    const all = closes(state);
    const week = all.filter((c) => c.at >= from);
    const lastWeek = all.filter((c) => c.at >= lastFrom && c.at < from);
    const su = standup(state, now);
    const b = su.backlog;
    const f = forecast([...state.items.values()].filter((i) => !i.stale && i.source === 'SD'), 3, now);
    const board = leaderboard(state, 'week', now);
    return {
      closed: week.length,
      lastClosed: lastWeek.length,
      onTimePct: week.length ? Math.round((week.filter((c) => c.onTime).length / week.length) * 100) : 0,
      p1: week.filter((c) => c.priority === 'P1').length,
      backlog: b.total,
      backlogCleared: b.closedThisWeek,
      nextWeek: f?.weeks[1]?.expected,
      top: board.filter((s) => s.closes > 0).slice(0, 3),
      from,
    };
  }, [state]);
}

type Week = ReturnType<typeof useWeek>;
export function weeklyText(w: Week, name: (u: string) => string) {
    const lines = [
      `IT Core: week of ${w.from.toLocaleDateString(undefined, { month: 'long', day: 'numeric' })}`,
      `- Closed ${w.closed} tickets${w.closed ? ` (${w.onTimePct}% on time)` : ''}${w.lastClosed ? `, ${w.closed >= w.lastClosed ? 'up' : 'down'} from ${w.lastClosed} last week` : ''}`,
      w.p1 ? `- Handled ${w.p1} P1${w.p1 === 1 ? '' : 's'}` : '',
      w.backlogCleared ? `- Cleared ${w.backlogCleared} from the old backlog (${w.backlog} left)` : w.backlog ? `- Old backlog: ${w.backlog} left` : '',
      w.top.length ? `- Thank you: ${w.top.map((s) => `${name(s.user)} (${s.closes} closed)`).join(', ')}` : '',
      w.nextWeek !== undefined ? `- Next week: about ${Math.round(w.nextWeek)} new tickets expected` : '',
    ].filter(Boolean);
    return lines.join('\n');
}

/** Automatic Monday post (manager's PC, when a Teams webhook is set up). */
export function WeeklyAutoPost() {
  const { state } = useHub();
  const w = useWeek();
  return <TeamsAutoPoster weeklyText={() => weeklyText(w, (u) => findPerson(state.config, u)?.name ?? u)} />;
}

export function WinsStrip() {
  const { state } = useHub();
  const w = useWeek();
  const name = (u: string) => findPerson(state.config, u)?.name ?? u;
  const recap = () => {
    const text = weeklyText(w, name);
    navigator.clipboard?.writeText(text).then(() => toast('Weekly wins copied. Paste them in the Teams channel.'), () => toast('Couldn’t copy. Select the text in the wins strip instead.'));
    try { localStorage.setItem('cwh.seen.wins', '1'); } catch { /* ignore */ }
  };
  return (
    <section className="wins" aria-label="This week">
      <div className="win"><span className="n">{w.closed}</span><span className="l">closed this week{w.lastClosed ? <span className="muted"> · {w.lastClosed} last week</span> : null}</span></div>
      <div className="win"><span className="n">{w.closed ? `${w.onTimePct}%` : '—'}</span><span className="l">on time</span></div>
      {w.p1 > 0 && <div className="win"><span className="n">{w.p1}</span><span className="l">P1{w.p1 === 1 ? '' : 's'} handled</span></div>}
      {(w.backlog > 0 || w.backlogCleared > 0) && <div className="win"><span className="n">{w.backlogCleared > 0 ? `−${w.backlogCleared}` : w.backlog}</span><span className="l">{w.backlogCleared > 0 ? `old backlog cleared · ${w.backlog} left` : 'in the old backlog'}</span></div>}
      <span className="wins-copy row" style={{ gap: 6 }}>
        <PostToTeams text={() => weeklyText(w, name)} label="Post wins to Teams" />
        <button className="btn sm" onClick={recap}><Icon name="chat" size={16} /> Copy weekly wins for Teams</button>
      </span>
    </section>
  );
}
