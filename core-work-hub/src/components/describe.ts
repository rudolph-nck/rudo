import { AVATAR_COLORS } from '../model/avatar';
import { DIRECTIVE_LABEL, STANDUP_LABEL } from '../model/types';
import { findPerson, systemName } from '../model/logic';
import { sprintTitle } from '../model/sprints';
import type { HubConfig, HubEvent } from '../model/types';

const fmt = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v));

/** Human sentence for one audit event, including before → after where the event recorded it. */
/** In words, what a change did. A change that can't be read (typed by hand, damaged, from another version) still
 *  has to be listed in the audit log, so this never fails: it names the kind of change instead. */
export function describeEvent(e: HubEvent, cfg: HubConfig): string {
  try {
    return describeRead(e, cfg);
  } catch {
    return `A change the hub couldn’t read (${String((e as { type?: unknown }).type ?? 'unknown kind')})`;
  }
}

function describeRead(e: HubEvent, cfg: HubConfig): string {
  const who = (u?: unknown) => (typeof u === 'string' ? findPerson(cfg, u)?.name ?? u : '—');
  const b = (k: string) => (e.before ? e.before[k] : undefined);
  switch (e.type) {
    case 'item.create':
      return `created this (${e.data.source}${e.data.source_id ? ' #' + e.data.source_id : ''})`;
    case 'item.grade': {
      const g = e.data;
      const parts = [`${g.bucket}, ${g.priority}`, `I${g.impact}/U${g.urgency}/E${g.effort}`];
      if (g.system) parts.push(systemName(cfg.systems, g.system) ?? g.system);
      if (g.owner) parts.push(`owner ${who(g.owner)}`);
      const was = e.before && e.before.bucket ? ` (was ${fmt(b('bucket'))}, ${fmt(b('priority'))}, owner ${who(b('owner'))})` : '';
      return `graded: ${parts.join(' · ')}${was}`;
    }
    case 'item.sdlink':
      return `created Service Desk ticket #${e.data.id} for it`;
    case 'item.dup':
      return e.data.of ? `marked as the same work as ${e.data.of}` : e.data.notDupOf ? `marked as not the same work as ${e.data.notDupOf}` : 'un-marked as duplicate work';
    case 'sprint.plan':
      return e.data.n ? `planned into sprint ${e.data.n}` : 'taken out of its sprint';
    case 'config.sprints':
      return 'changed sprint names';
    case 'item.move':
      return `moved ${fmt(b('column'))} → ${e.data.column}${e.data.release ? ' and released the owner' : ''}${e.data.reason ? ` — reason: “${e.data.reason}”` : ''}${e.data.override ? ` — WIP override: “${e.data.override}”` : ''}${e.data.swapOut ? ` — swapped in, taking ${e.data.swapOut.replace(/^SD:/, "#")} out of Doing` : ''}`;
    case 'item.rank':
      return `re-ranked (was #${fmt(b('rankKey'))})`;
    case 'rank.normalize':
      return `renumbered the ${e.data.bucket} ${e.data.column ?? 'To Do'} list`;
    case 'item.update': {
      const d = e.data;
      const bits: string[] = [];
      if (d.owner !== undefined) bits.push(`owner ${who(b('owner'))} → ${who(d.owner)}`);
      if (d.next_update_due !== undefined) bits.push(`next update ${fmt(b('next_update_due'))} → ${fmt(d.next_update_due)}`);
      if (d.priority !== undefined) bits.push(`priority ${fmt(b('priority'))} → ${d.priority}`);
      if (d.title !== undefined) bits.push(`title → “${d.title}”`);
      if (d.description !== undefined) bits.push('edited notes');
      if (d.parent_id !== undefined) bits.push('changed parent');
      if (d.bucket !== undefined) bits.push(`bucket ${fmt(b('bucket'))} → ${d.bucket}`);
      if (d.system !== undefined) bits.push(`system → ${systemName(cfg.systems, d.system)}`);
      if (d.effort !== undefined) bits.push(`size ${fmt(b('effort'))} → ${d.effort}`);
      if (d.wait !== undefined) bits.push(d.wait ? `stuck: waiting on ${d.wait.on === 'team' ? 'another team' : d.wait.on === 'manager' ? 'the manager' : d.wait.on === 'teammate' ? 'a teammate' : `the ${d.wait.on}`}${d.wait.what ? ` (${d.wait.what})` : ''}${d.wait.until ? `, look again ${d.wait.until}` : ''}` : 'moving again (no longer stuck)');
      // Inside the ticket: one change to the checklist.
      if (d.step && !bits.length) return d.step.op === 'add' ? `added a step${d.step.text ? `: “${d.step.text}”` : ''}` : d.step.op === 'tick' ? 'ticked off a step' : d.step.op === 'untick' ? 'reopened a step' : 'removed a step';
      return 'changed ' + bits.join(', ');
    }
    case 'item.ack':
      return 'acknowledged the assignment';
    case 'item.split':
      return `split it into ${e.data.tasks.length} task${e.data.tasks.length === 1 ? '' : 's'}: ${e.data.tasks.map((t) => t.title).join('; ')}`;
    case 'item.rollover':
      return { split: 'decided to split it (rolled over)', blocked: `marked it blocked on ${e.data.blocker ?? 'something'} (rolled over)`, resize: `re-sized it to ${e.data.effort} (rolled over)`, backlog: 'sent it back to the backlog (rolled over)', keep: `kept it going (rolled over): ${e.data.note ?? ''}` }[e.data.action];
    case 'sprint.commit':
      return `committed to the plan for ${sprintTitle(cfg, e.data.n)}`;
    case 'feed.post':
      return `posted in the team room: “${e.data.text.slice(0, 80)}${e.data.text.length > 80 ? '…' : ''}”`;
    case 'feed.reply':
      return `replied in the team room: “${e.data.text.slice(0, 80)}${e.data.text.length > 80 ? '…' : ''}”`;
    case 'feed.react':
      return `${e.data.on ? 'reacted' : 'took back a reaction'} ${e.data.emoji} in the team room`;
    case 'feed.remove':
      return 'took a team room post down';
    case 'item.sweep':
      return e.data.verdict === 'keep' ? `swept it: still needed${e.data.note ? ` (${e.data.note})` : ''}` : 'asked the requester whether it is still needed';
    case 'item.link':
      return e.data.to ? `linked it to Wrike ${e.data.to.replace(/^Wrike:/, '')}` : 'removed its Wrike link';
    case 'sprint.pick':
      return e.data.n === null ? 'handed it back out of their sprint' : `picked it up for ${sprintTitle(cfg, e.data.n)}${e.data.reason ? ` (passed over ${e.data.skipped?.length ?? 0}: ${e.data.reason})` : ''}`;
    case 'item.handoff':
      return `handed it off to ${who(e.data.to)}: “${e.data.next.slice(0, 80)}”`;
    case 'item.comment':
      return `${e.data.fix === true ? 'wrote what fixed it' : 'commented'}: “${e.data.text.length > 80 ? e.data.text.slice(0, 80) + '…' : e.data.text}”`;
    case 'item.sdstatus':
      return `set the Service Desk status to “${e.data.status}”`;
    case 'item.reply':
      return `replied to the requester (${e.data.via})`;
    case 'time.log':
      return `logged ${e.data.hours}h to ${e.data.bucket.replace('_', ' ')} on ${e.data.date}`;
    case 'item.reprioritize':
      return `changed priority to ${e.data.priority}: ${e.data.reason}${e.data.toldRequester ? ' (requester told)' : ''}${e.data.managerAware ? ' (discussed with Matt)' : ''}`;
    case 'training.done':
      return `finished the “${e.data.lesson}” training lesson`;
    case 'todo.add':
      return e.data.for ? `gave ${cfg.people.find((p) => p.username === e.data.for)?.name ?? e.data.for} a to-do: “${e.data.text}”${e.data.due ? ` (due ${e.data.due})` : ''}` : 'added a to-do';
    case 'todo.update':
      return `changed a to-do${e.data.text ? `: “${e.data.text}”` : ''}`;
    case 'todo.done':
      return e.data.done ? 'ticked off a to-do' : 'reopened a to-do';
    case 'todo.delete':
      return 'removed a to-do';
    case 'note.set':
      return 'updated their notes';
    case 'interrupt.log':
      return `logged an interruption (${e.data.kind})`;
    case 'away.set':
      return e.data.until ? `stepped away (${e.data.kind ?? 'away'})` : 'came back';
    case 'interrupt.note':
      return (e.data as { minutes?: unknown }).minutes !== undefined ? 'saved how long an interruption took' : 'added a remark to an interruption';
    case 'backlog.plan': {
      const d = e.data;
      const parts = [d.priority !== undefined && `priority ${fmt(d.priority)}`, d.owner !== undefined && `owner ${who(d.owner)}`, d.target !== undefined && `target ${fmt(d.target)}`, d.note !== undefined && 'note'].filter(Boolean);
      return `updated the backlog plan${parts.length ? ` (${parts.join(', ')})` : ''}`;
    }
    case 'backlog.drop':
      return e.data.undo ? 'put this back on the project backlog' : `took this off the project backlog${e.data.note ? `: ${e.data.note}` : ''}`;
    case 'backlog.reopen':
      return 'reopened this from the project backlog';
    case 'backlog.order':
      return `reordered the project backlog (${e.data.order.length})`;
    case 'priority.ack':
      return e.data.as === 'owner' ? `acknowledged a new priority${e.data.paused?.length ? ` and paused ${e.data.paused.length} item${e.data.paused.length === 1 ? '' : 's'}` : ''}` : 'acknowledged owning communication on a priority';
    case 'config.closeOut':
      return `changed the close-out policy${e.data.auto !== undefined ? ` (auto-close ${e.data.auto ? 'on' : 'off'})` : ''}`;
    case 'item.direct':
      return e.data.action ? `review decision: ${DIRECTIVE_LABEL[e.data.action].toLowerCase()}${e.data.team ? ` (${e.data.team})` : ''}${e.data.note ? `: ${e.data.note}` : ''}` : 'cleared the review decision';
    case 'item.direct.done':
      return `marked the review decision done${e.data.note ? `: ${e.data.note}` : ''}`;
    case 'closeout.skip':
      return e.data.until ? `held off closing this until ${new Date(e.data.until).toLocaleDateString()}${e.data.note ? `: ${e.data.note}` : ''}` : 'put this back on the close-out list';
    case 'priority.followup':
      return `sorted out paused work after a priority change${e.data.note ? `: ${e.data.note}` : ''}`;
    case 'focus.set':
      return e.data.until ? `started a focus block until ${new Date(e.data.until).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })}` : 'ended their focus block';
    case 'ask.add': {
      // Inside the ticket: Get approval, Escalate and "lower a priority" ride on Ask for help.
      const need = e.data.escalation?.need;
      const what: Record<string, string> = { approval: 'an approval', decision: 'a decision', priority: 'a higher priority', lower: 'a lower priority', outside: 'help from outside the team', answer: 'help getting an answer' };
      if (need && what[need]) return `asked ${cfg.people.find((p) => p.username === e.data.to)?.name ?? e.data.to} for ${what[need]}${e.data.escalation?.priority ? ` (${e.data.escalation.priority})` : ''}${e.data.note ? `: “${e.data.note}”` : ''}`;
      return `asked ${cfg.people.find((p) => p.username === e.data.to)?.name ?? e.data.to} for ${e.data.kind === 'review' ? 'a second look' : e.data.kind === 'pair' ? 'to pair on it' : 'help'}${e.data.note ? `: “${e.data.note}”` : ''}`;
    }
    case 'ask.update':
      if (cfg.features?.inTicket && e.data.decision && e.data.status !== 'withdrawn') return `answered ${e.data.decision.verdict === 'yes' ? 'yes' : e.data.decision.verdict === 'no' ? 'not yet' : e.data.decision.verdict === 'taken' ? '“I’ll step in”' : 'a request'}${e.data.decision.priority ? ` (${e.data.decision.priority})` : ''}${e.data.note ? `: “${e.data.note}”` : ''}`;
      return `${e.data.status === 'on-it' ? 'is on the request for help' : e.data.status === 'done' ? 'finished helping' : e.data.status === 'declined' ? 'can’t help right now' : e.data.status === 'withdrawn' ? 'withdrew a request for help' : 'reopened a request for help'}${e.data.note ? `: “${e.data.note}”` : ''}`;
    case 'kudos.add':
      return `thanked ${cfg.people.find((p) => p.username === e.data.to)?.name ?? e.data.to}: “${e.data.text}”`;
    case 'feedback.add':
      return `sent feedback: “${e.data.text}”`;
    case 'feedback.resolve':
      return e.data.resolved ? `marked feedback as handled${e.data.reply ? `: ${e.data.reply}` : ''}` : 'reopened feedback';
    case 'item.standup':
      return `stand-up check-in: ${STANDUP_LABEL[e.data.status]}${e.data.note ? ` (${e.data.note})` : ''}`;
    case 'item.commit':
      return e.data.date ? `committed to ${e.data.date}${e.data.note ? `: ${e.data.note}` : ''}` : 'cleared the commitment date';
    case 'config.fun':
      return 'changed the Panda HQ goals and prizes';
    case 'config.routine':
      return e.data.deleted ? `removed the routine “${e.data.title}”` : `saved the routine “${e.data.title}”`;
    case 'config.commitment':
      return e.data.deleted ? `removed the commitment “${e.data.title}”` : `committed “${e.data.title}”: ${e.data.hours}h to ${e.data.owners.join(' and ')}${e.data.finishN ? ` by sprint ${e.data.finishN}` : ''}`;
    case 'config.appearanceDefault':
      return e.data.appearance ? `set the team's default theme to ${e.data.appearance.palette === 'addition' ? 'Addition Financial' : e.data.appearance.palette ?? 'custom'}` : "cleared the team's default theme";
    case 'config.serviceDesk':
      return e.data.writes ? 'turned on saving to Service Desk from the hub' : 'turned off saving to Service Desk from the hub';
    case 'config.offPath':
      return `set the off-path tolerance to ${e.data.tolerance}%`;
    case 'config.cab':
      return e.data.alsoFrom.length ? `set CAB approvals to also show changes raised by ${e.data.alsoFrom.join(', ')}` : 'set CAB approvals to show only changes raised by the team';
    case 'config.features':
      return `changed what's switched on: ${Object.entries(e.data).map(([k, v]) => `${k} ${v ? 'on' : 'off'}`).join(', ')}`;
    case 'config.capacity':
      return `set the ${e.data.level === 'support' ? 'support-week' : e.data.level} time split (${Object.values(e.data.hours).join('/')} h)`;
    case 'config.priorityStandard':
      return `changed the priority standard${e.data.startFrom !== undefined ? ` (start date ${e.data.startFrom || 'none'})` : ''}`;
    case 'profile.set': {
      if (e.data.tick) return `${e.data.tick.off ? 'unticked' : 'ticked off'} “${({ standup: 'stand-up', runsheet: 'the Core run sheet', mail1: 'the core mailbox, start of day', mail2: 'the core mailbox, midday', mail3: 'the core mailbox, end of day', aged: 'one aged ticket moved to Ready' } as Record<string, string>)[e.data.tick.key] ?? e.data.tick.key}” on the desk’s list for ${e.data.tick.day}`;
      const d = e.data;
      const parts = [
        d.photo !== undefined && (d.photo ? 'a new photo' : 'no photo'),
        d.emoji !== undefined && (d.emoji ? `emoji ${d.emoji}` : 'no emoji'),
        d.color !== undefined && (d.color ? `colour ${AVATAR_COLORS.find((c) => c.color === d.color)?.name ?? d.color}` : 'default colour'),
      ].filter(Boolean);
      return `changed their avatar${parts.length ? ': ' + parts.join(', ') : ''}`;
    }
    case 'config.person':
      return e.data.level !== undefined ? `set ${who(e.data.username)}'s level to ${e.data.level ?? 'none'}` : `set ${who(e.data.username)}'s WIP limit to ${fmt(e.data.wipLimit)}`;
    case 'config.bucketWip':
      return `set bucket WIP limits: ${Object.entries(e.data).map(([k, v]) => `${k} ${fmt(v)}`).join(', ')}`;
    case 'config.dispatch':
      return `updated the dispatch rotation (${e.data.shifts.length} shifts)`;
    case 'config.rotation':
      return `updated the support rotation (${e.data.order.map((u) => who(u)).join(' → ')}, ${e.data.shift === 'month' ? 'monthly' : e.data.shift === 'week' ? 'weekly' : 'every 2 weeks'})`;
    case 'config.timeoff':
      return `${e.data.deleted ? 'removed' : 'set'} time off for ${who(e.data.username)}: ${e.data.from}${e.data.to !== e.data.from ? ` to ${e.data.to}` : ''}${e.data.cover && !e.data.deleted ? `, ${who(e.data.cover)} covering` : ''}`;
    case 'team.rate':
      return `rated it for the team score (${Object.entries(e.data.ratings).map(([k, v]) => `${k} ${v}`).join(', ')})`;
    case 'team.score':
      return e.data.score === null ? 'cleared the team’s set score' : `set the team score to ${e.data.score}${e.data.reason ? ` — “${e.data.reason}”` : ''}`;
    case 'item.expedite':
      return 'clear' in e.data
        ? `cleared the forced priority${e.data.reason ? ` — “${e.data.reason}”` : ''}`
        : `forced this to the top: requested by ${e.data.requestedBy}${e.data.approvedBy ? `, approved by ${e.data.approvedBy}` : ''} — “${e.data.reason}”${e.data.holds?.length ? ` (${e.data.holds.length} item${e.data.holds.length === 1 ? '' : 's'} put on hold)` : ''}`;
    case 'config.system':
      return `${e.data.deleted ? 'removed' : 'updated'} system “${e.data.name}” on the ownership map`;
  }
}
