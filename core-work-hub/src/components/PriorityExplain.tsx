// Plain-language priority and score on a ticket: what P1–P4 mean (with the team's targets) and why the score is what it is.
import { useState } from 'react';
import { useHub } from '../store/hub';
import { Modal, PriorityChip } from './ui';
import { EFFORT_LEVELS, IMPACT_LEVELS, URGENCY_LEVELS } from './Scale';
import { PRIORITY_MEANING, fmtResolve, fmtTarget, priorityStandardOf } from '../model/priority';
import { PRIORITIES, type Priority, type WorkItem } from '../model/types';

export const PRIORITY_NAME: Record<Priority, string> = { P1: 'Critical', P2: 'High', P3: 'Medium', P4: 'Low' };
const meaningOnly = (p: Priority) => PRIORITY_MEANING[p].replace(/^[^:]+:\s*/, '');

export function scoreVerdict(score: number): string {
  if (score >= 9) return 'Quick win: big impact for little effort';
  if (score >= 4) return 'Good value for the effort';
  if (score >= 1.5) return 'Worth doing, in its turn';
  return 'A big lift for the value: plan it';
}

function Meter({ n, of = 5, label }: { n: number; of?: number; label: string }) {
  return (
    <span className="meter" role="img" aria-label={`${label} ${n} of ${of}`}>
      {Array.from({ length: of }, (_, k) => <span key={k} className={k < n ? 'on' : ''} />)}
    </span>
  );
}

/** The P1–P4 guide: meaning and the team's response / update / resolve targets. */
export function PriorityGuide({ open, onClose, current }: { open: boolean; onClose: () => void; current?: Priority }) {
  const { state } = useHub();
  const ps = priorityStandardOf(state.config);
  return (
    <Modal open={open} onClose={onClose} title="What P1–P4 mean">
      <div className="pg-list">
        {PRIORITIES.map((p) => (
          <div key={p} className={`pg-row${p === current ? ' current' : ''}`}>
            <div className="pg-name"><PriorityChip p={p} /> <strong>{PRIORITY_NAME[p]}</strong>{p === current && <span className="muted small"> · this ticket</span>}</div>
            <p>{meaningOnly(p)}</p>
            <div className="pg-targets small">
              <span><strong>Respond</strong> within {fmtTarget(ps[p].respond, ps[p].respondUnit)}</span>
              <span><strong>Update</strong> the requester {/^\d/.test(fmtTarget(ps[p].update, ps[p].updateUnit)) ? 'every ' : ''}{fmtTarget(ps[p].update, ps[p].updateUnit)}</span>
              <span><strong>Resolve</strong> within {fmtResolve(ps[p], p)}</span>
            </div>
          </div>
        ))}
      </div>
      <p className="muted small" style={{ margin: 0 }}>Not sure? Pick the lower one and say why in a comment; the dispatcher or manager can raise it.</p>
    </Modal>
  );
}

export function PriorityAndScore({ item }: { item: WorkItem }) {
  const { state } = useHub();
  const [guide, setGuide] = useState(false);
  const p = item.priority;
  const ps = priorityStandardOf(state.config);
  const graded = item.impact !== undefined && item.urgency !== undefined && item.effort !== undefined && item.score !== undefined;
  return (
    <section className="pns" aria-label="Priority and score">
      <div className="pns-col">
        <span className="own-label">Priority</span>
        {p ? (
          <>
            <div className="pns-head"><PriorityChip p={p} /> <strong>{PRIORITY_NAME[p]}</strong></div>
            <p className="small">{meaningOnly(p)}</p>
            <p className="small muted">Respond within {fmtTarget(ps[p].respond, ps[p].respondUnit)} · update {/^\d/.test(fmtTarget(ps[p].update, ps[p].updateUnit)) ? 'every ' : ''}{fmtTarget(ps[p].update, ps[p].updateUnit)} · resolve within {fmtResolve(ps[p], p)}</p>
          </>
        ) : (
          <p className="small muted">Not set yet. It’s set when the ticket is graded.</p>
        )}
        <button className="linkish small" onClick={() => setGuide(true)}>What do P1–P4 mean?</button>
      </div>
      <div className="pns-col">
        <span className="own-label">Score</span>
        {graded ? (
          <>
            <div className="pns-head"><span className="pns-score">{item.score}</span> <span className="small">{scoreVerdict(item.score!)}</span></div>
            <dl className="pns-parts">
              <dt>Impact</dt><dd><Meter n={item.impact!} label="Impact" /> <span className="small muted">{IMPACT_LEVELS[item.impact! - 1]}</span></dd>
              <dt>Urgency</dt><dd><Meter n={item.urgency!} label="Urgency" /> <span className="small muted">{URGENCY_LEVELS[item.urgency! - 1]}</span></dd>
              <dt>Effort</dt><dd><Meter n={item.effort!} label="Effort" /> <span className="small muted">{EFFORT_LEVELS[item.effort! - 1]}</span></dd>
            </dl>
            <p className="small muted" style={{ margin: 0 }}>Score = impact × urgency ÷ effort. Higher means more value for the time it takes, so it sits higher in the queue.</p>
          </>
        ) : (
          <p className="small muted">Not scored yet. When it’s graded, impact, urgency and effort give it a score: higher means more value for the time it takes.</p>
        )}
      </div>
      <PriorityGuide open={guide} onClose={() => setGuide(false)} current={p} />
    </section>
  );
}
