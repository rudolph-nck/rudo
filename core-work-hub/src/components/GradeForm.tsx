import { useMemo, type ReactNode } from 'react';
import { useHub } from '../store/hub';
import { srcName } from './ui';
import { assignable, computeScore, suggestOwner, suggestPriority, findPerson, ownerList } from '../model/logic';
import { BUCKETS, BUCKET_LABEL, PRIORITIES, type Bucket, type Grade, type HubConfig, type Priority, type WorkItem } from '../model/types';
import { dispatchOn, overrideNeedsReason } from '../model/dispatch';
import { Avatar, BucketDot, Pick } from './ui';
import { EFFORT_LEVELS, EFFORT_SHORT, IMPACT_LEVELS, ScalePick, URGENCY_LEVELS } from './Scale';
import { criteriaOf, effortCriterion } from '../model/teamscore';

export interface Draft {
  bucket?: Bucket;
  priority?: Priority;
  priorityTouched?: boolean;
  impact?: number;
  urgency?: number;
  effort?: number;
  system?: string;
  owner?: string;
  ownerTouched?: boolean;
  /** Dispatcher basics: the priority differs from the suggested one (or from the one it had), so a reason is needed. */
  reasonNeeded?: boolean;
  reason?: string;
  /** What the priority was compared against. */
  suggested?: Priority;
}

export const draftFrom = (i: WorkItem): Draft => ({
  bucket: i.bucket ?? i.suggested_bucket,
  priority: i.priority,
  priorityTouched: !!i.graded,
  impact: i.impact,
  urgency: i.urgency,
  effort: i.effort,
  system: i.system,
  owner: i.owner,
  // An SD-assigned ticket keeps its technician: never let grading suggest someone else.
  ownerTouched: !!i.owner || !!i.ownerFromSource,
});

export function effectiveGrade(d: Draft, suggestedOwner?: string): Grade | undefined {
  const score = computeScore(d.impact, d.urgency, d.effort);
  const priority = d.priorityTouched ? d.priority : suggestPriority(score) ?? d.priority;
  if (!d.bucket || !priority || !d.impact || !d.urgency || !d.effort) return undefined;
  // Dispatcher basics: a changed priority isn't saved without its one-line reason.
  const why = d.reasonNeeded && d.suggested !== priority ? d.reason?.trim() : undefined;
  if (d.reasonNeeded && d.suggested !== priority && !why) return undefined;
  return { bucket: d.bucket, priority, impact: d.impact, urgency: d.urgency, effort: d.effort, system: d.system, owner: d.ownerTouched ? d.owner : d.owner ?? suggestedOwner, ...(why ? { reason: why, suggested: d.suggested } : {}) };
}

/** A draft that starts from a suggested grade (the one Grade in bulk shows), so an ungraded ticket can be sent as it is. */
export function seededDraft(i: WorkItem, s?: Grade): Draft {
  const d = draftFrom(i);
  if (!s || i.graded) return d;
  const blank = !d.impact && !d.urgency && !d.effort;
  const natural = suggestPriority(computeScore(s.impact, s.urgency, s.effort));
  return {
    ...d,
    bucket: d.bucket ?? s.bucket,
    impact: d.impact ?? s.impact,
    urgency: d.urgency ?? s.urgency,
    effort: d.effort ?? s.effort,
    // The suggestion never lowers a Service Desk P1 by itself; keep that until a person changes it.
    ...(blank && s.priority !== natural ? { priority: s.priority, priorityTouched: true } : {}),
  };
}

/**
 * One-click grading: bucket, 1–5 impact/urgency/effort, live score and suggested priority, system and owner.
 * compact: one short row per choice and no helper text (Intake). fallbackOwner: who to suggest when the system map has nobody.
 * note sits at the end of the first row; action (the send button) sits beside System and Owner.
 */
/** The priority a draft's own numbers give it (a person's pick wins). */
export const draftPriority = (d: Draft) => (d.priorityTouched ? d.priority : suggestPriority(computeScore(d.impact, d.urgency, d.effort)) ?? d.priority);

/**
 * Dispatcher basics: marks a draft whose priority differs from the one to compare against (the priority a graded item
 * already has, otherwise the suggested one), so the form asks why. Switch off: the draft comes back unchanged.
 */
export function withReasonCheck(cfg: HubConfig, item: WorkItem, d: Draft, suggestFor?: (d: Draft) => Priority | undefined): Draft {
  if (!dispatchOn(cfg)) return d;
  const base = item.graded ? item.priority : suggestFor ? suggestFor(d) : suggestPriority(computeScore(d.impact, d.urgency, d.effort));
  const needed = overrideNeedsReason(cfg, base, draftPriority(d));
  return { ...d, reasonNeeded: needed || undefined, suggested: needed ? base : undefined };
}

export function GradeForm({ item, draft, onChange, disabled, compact, fallbackOwner, note, action, suggestFor }: { item: WorkItem; draft: Draft; onChange: (d: Draft) => void; disabled?: boolean; compact?: boolean; fallbackOwner?: string; note?: ReactNode; action?: ReactNode; /** Dispatcher basics: the priority the hub suggests for a draft (defaults to what its score gives). */ suggestFor?: (d: Draft) => Priority | undefined }) {
  const { state } = useHub();
  const cfg = state.config;
  const projectEffort = effortCriterion(criteriaOf(cfg));
  const score = computeScore(draft.impact, draft.urgency, draft.effort);
  const sugPri = suggestPriority(score);
  const priority = draft.priorityTouched ? draft.priority : sugPri ?? draft.priority;
  const sug = useMemo(() => suggestOwner(state, draft.system, item.id, { priority, effort: draft.effort, bucket: draft.bucket }), [state, draft.system, item.id, priority, draft.effort, draft.bucket]);
  const sugOwner = sug?.username ?? fallbackOwner;
  const owner = draft.ownerTouched ? draft.owner : draft.owner ?? sugOwner;
  const ownerSuggested = !draft.ownerTouched && !draft.owner && !!owner;
  const set = (p: Partial<Draft>) => onChange(withReasonCheck(cfg, item, { ...draft, ...p }, suggestFor));
  const dsp = dispatchOn(cfg);
  const askWhy = dsp && !!draft.reasonNeeded && draft.suggested !== priority;
  const ownerName = (u?: string) => findPerson(cfg, u)?.name ?? u;
  const sys = cfg.systems.find((s) => s.id === draft.system);

  return (
    <div className={`grade ${compact ? 'compact' : ''}`}>
      <div className="grade-row">
        <span className="label" id={`b-${item.id}`}>Bucket</span>
        <Pick label="Bucket" value={draft.bucket} options={BUCKETS} onChange={(b) => set({ bucket: b })} disabled={disabled} render={(b) => <><BucketDot b={b} />{BUCKET_LABEL[b]}</>} />
        {note}
      </div>
      <div className="grade-row">
        <span className="label">Impact</span>
        <ScalePick label="Impact" value={draft.impact} onChange={(v) => set({ impact: v })} disabled={disabled} levels={IMPACT_LEVELS} />
      </div>
      <div className="grade-row">
        <span className="label">Urgency</span>
        <ScalePick label="Urgency" value={draft.urgency} onChange={(v) => set({ urgency: v })} disabled={disabled} levels={URGENCY_LEVELS} />
      </div>
      <div className="grade-row">
        <span className="label">Effort</span>
        {/* Tickets are sized in hours; projects use the project scale (days to months), same as Team score. */}
        <ScalePick
          label="Effort"
          value={draft.effort}
          onChange={(v) => set({ effort: v })}
          disabled={disabled}
          levels={draft.bucket === 'Project' ? projectEffort?.levels : EFFORT_LEVELS}
          short={draft.bucket === 'Project' ? projectEffort?.short : EFFORT_SHORT}
          points={draft.bucket === 'Project' ? projectEffort?.points : undefined}
        />
      </div>
      {compact ? (
        <div className="grade-row" aria-live="polite">
          <span className="label">Priority</span>
          <Pick
            label="Priority"
            value={priority}
            options={PRIORITIES}
            disabled={disabled}
            onChange={(p) => set({ priority: p, priorityTouched: true })}
            render={(p) => <span>{p}</span>}
          />
          <span className="small muted grade-score" title="(impact × urgency) ÷ effort">Score {score ?? '–'}{sugPri && sugPri !== priority ? ` · score suggests ${sugPri}` : ''}</span>
        </div>
      ) : (
        <div className="scorebox" aria-live="polite">
          <div>
            <div className="label">Score</div>
            <div className="big">{score ?? '–'}</div>
          </div>
          <div className="small muted">(impact × urgency) ÷ effort</div>
          <div className="grow" />
          <div>
            <div className="label">Priority {sugPri && <span className="muted">· suggested {sugPri}</span>}</div>
            <Pick
              label="Priority"
              value={priority}
              options={PRIORITIES}
              disabled={disabled}
              onChange={(p) => set({ priority: p, priorityTouched: true })}
              render={(p) => <span>{p}</span>}
            />
          </div>
        </div>
      )}
      {askWhy && (
        <div className="grade-row dq-why">
          <label className="label" htmlFor={`why-${item.id}`}>Why?</label>
          <input id={`why-${item.id}`} className="input" value={draft.reason ?? ''} disabled={disabled} maxLength={200} onChange={(e) => onChange({ ...draft, reason: e.target.value })} placeholder={item.graded ? `Why ${priority}, not ${draft.suggested}? One short line, kept in the history` : `The hub suggested ${draft.suggested}. Why ${priority}? One short line, kept in the history`} aria-required />
        </div>
      )}
      <div className={compact ? 'grade-last' : 'grid2'}>
        <label className="field">
          <span>System</span>
          <select className="input" value={draft.system ?? ''} disabled={disabled} onChange={(e) => set({ system: e.target.value || undefined, ownerTouched: draft.ownerTouched && !!draft.owner })}>
            <option value="">No system</option>
            {cfg.systems.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span title={item.ownerFromSource ? `Assigned in ${srcName(item)}` : undefined}>Owner{item.ownerFromSource ? (compact ? '' : ` (assigned in ${srcName(item)})`) : ''}{ownerSuggested && <span className="muted grade-sug"> Suggested</span>}</span>
          <select className="input" value={owner ?? ''} disabled={disabled || item.ownerFromSource} onChange={(e) => set({ owner: e.target.value || undefined, ownerTouched: true })}>
            <option value="">{item.ownerFromSource && item.source_owner ? `${item.source_owner} (not on the hub)` : 'No owner'}</option>
            {assignable(cfg).map((p) => (
              <option key={p.username} value={p.username}>
                {p.name}
                {sugOwner === p.username && !item.ownerFromSource ? ' (suggested)' : ''}
              </option>
            ))}
          </select>
        </label>
        {action}
      </div>
      {sys && compact && (
        <div className="suggest small" title={`Map: ${ownerName(sys.primary) ?? '–'} → ${ownerList(sys.secondary).map((u) => ownerName(u)).join(' / ') || '–'}${ownerList(sys.third).length ? ` → ${ownerList(sys.third).map((u) => ownerName(u)).join(' / ')}` : ''}${sug?.reason ? `. ${sug.reason}.` : ''}`}>
          <span className="grow">
            {item.ownerFromSource ? (
              <>Assigned in {srcName(item)} to {item.owner ? ownerName(item.owner) : item.source_owner}</>
            ) : sug ? (
              <>{dsp ? 'Suggested owner' : 'Next in rotation'}: {ownerName(sug.username)} <span className="muted">({sug.slot})</span></>
            ) : (
              dsp ? 'Nobody listed for this system can take it right now. Pick an owner.' : 'No owners on the map for this system'
            )}
          </span>
          {sug && owner !== sug.username && !item.ownerFromSource && (
            <button type="button" className="btn sm" disabled={disabled} onClick={() => set({ owner: sug.username, ownerTouched: true })}>
              Use {ownerName(sug.username)}
            </button>
          )}
        </div>
      )}
      {sys && !compact && (
        <div className="suggest">
          <Avatar user={item.ownerFromSource ? item.owner : sug?.username} config={cfg} external={item.ownerFromSource && !item.owner ? item.source_owner : undefined} />
          <div className="grow">
            <div style={{ fontWeight: 700 }}>
              {item.ownerFromSource ? (
                <>Assigned in {srcName(item)} to {item.owner ? ownerName(item.owner) : item.source_owner}</>
              ) : sug ? (
                <>{dsp ? 'Suggested owner' : 'Next in rotation'}: {ownerName(sug.username)} <span className="muted">({sug.slot})</span></>
              ) : (
                dsp ? 'Nobody listed for this system can take it right now. Pick an owner.' : 'No owners on the map for this system'
              )}
            </div>
            <div className="small muted">
              {item.ownerFromSource ? (sug ? `Rotation would have suggested ${ownerName(sug.username)}. Reassign in ${srcName(item)} if needed.` : '') : `${sug?.reason ?? ''}.`} Map: {ownerName(sys.primary) ?? '–'} → {ownerList(sys.secondary).map((u) => ownerName(u)).join(' / ') || '–'}
              {ownerList(sys.third).length ? ` → ${ownerList(sys.third).map((u) => ownerName(u)).join(' / ')}` : ''}
            </div>
          </div>
          {sug && owner !== sug.username && !item.ownerFromSource && (
            <button type="button" className="btn sm" disabled={disabled} onClick={() => set({ owner: sug.username, ownerTouched: true })}>
              Use {ownerName(sug.username)}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
