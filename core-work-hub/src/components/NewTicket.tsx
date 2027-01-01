// A new Service Desk ticket made from the hub, with the fields of the team's incident form, graded on the spot
// (by whoever can grade) so it skips Intake, and a link + message to send the requester once it's made.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { SdOptions } from '../store/storage';
import { useHub } from '../store/hub';
import { findPerson, systemForCategory } from '../model/logic';
import { maskNumbers } from '../model/csv';
import type { NewEvent, WorkItem } from '../model/types';
import { Modal, toast } from './ui';
import { draftFrom, effectiveGrade, GradeForm, type Draft } from './GradeForm';
import { newTicketUnder, teamGroup, techIdFor, useSd } from './ServiceDesk';

/** The incident form's description, as plain text (Service Desk shows the line breaks). */
export const TICKET_TEMPLATE = `{Detailed description of issue}

Date / Time Issue Occurred:
Team Members Impacted:

Replication Steps (How do we reproduce the error?)
1.
2.
3.
`;

const uniq = (xs: (string | undefined)[]) => [...new Set(xs.map((x) => x?.trim()).filter((x): x is string => !!x))].sort((a, b) => a.localeCompare(b));

async function copy(text: string, what: string) {
  try { await navigator.clipboard.writeText(text); toast(`${what} copied.`); } catch { toast('Copy failed: select the text and copy it.'); }
}

const SDF_KEY = 'cwh.newTicket.sdFields';

/** One of Service Desk's required fields: its own list when the helper could read it, else a text box. */
function SdPick({ label, value, list, onChange, req }: { label: string; value: string; list?: string[]; onChange: (v: string) => void; req: ReactNode }) {
  return (
    <label className="field"><span>{label} {req}</span>
      {list?.length ? (
        <select className="input" value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
          <option value="">Pick…</option>
          {list.map((x) => <option key={x} value={x}>{x}</option>)}
        </select>
      ) : (
        <input className="input" value={value} onChange={(e) => onChange(e.target.value)} maxLength={100} aria-label={label} />
      )}
    </label>
  );
}

export function NewSdTicketDialog({ initialTitle, seed, onClose, onBack }: { initialTitle?: string; /** The dispatcher's desk (Add one): what was pasted and who asked, to start the form with. */ seed?: { requester?: string; description?: string }; onClose: () => void; onBack?: () => void }) {
  const { state, commit, grader, me } = useHub();
  const sd = useSd();
  const snap = state.snapshot?.items ?? [];
  const [requester, setRequester] = useState(seed?.requester ?? '');
  const [category, setCategory] = useState('');
  const [subcategory, setSubcategory] = useState('');
  const [sdItem, setSdItem] = useState('');
  const [vendorId, setVendorId] = useState('');
  const [subject, setSubject] = useState(initialTitle ?? '');
  // Starts empty, with the incident template as the hint: the untouched template used to pass as a description.
  const [description, setDescription] = useState(seed?.description ?? '');
  const [group, setGroup] = useState(teamGroup(state) ?? '');
  // Service Desk's own required fields. The last choices are remembered on this PC.
  const [sdf, setSdf] = useState<{ mode: string; request_type: string; service_category: string; status: string }>(() => {
    const d = { mode: 'Web Form', request_type: 'Incident', service_category: 'General Support Request', status: 'Open' };
    try { return { ...d, ...JSON.parse(localStorage.getItem(SDF_KEY) ?? '{}') }; } catch { return d; }
  });
  const [grading, setGrading] = useState(grader);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [made, setMade] = useState<{ id: string; url: string; note?: string; graded: boolean } | null>(null);

  // Service Desk's own lists (groups, categories, the category's sub-categories), when the helper can read them.
  const [opts, setOpts] = useState<SdOptions>();
  const [subOpts, setSubOpts] = useState<string[]>();
  useEffect(() => {
    let live = true;
    sd.api?.options?.().then((o) => live && setOpts(o), () => undefined);
    return () => { live = false; };
  }, [sd.api]);
  useEffect(() => {
    let live = true;
    setSubOpts(undefined);
    if (category.trim()) sd.api?.options?.(category.trim()).then((o) => live && setSubOpts(o.subcategories), () => undefined);
    return () => { live = false; };
  }, [sd.api, category]);
  // Once Service Desk's groups are known, use its spelling of the default (or leave it blank to pick).
  useEffect(() => {
    if (!opts) return;
    if (opts.groups.length) setGroup((g) => opts.groups.find((x) => x.toLowerCase() === g.trim().toLowerCase()) ?? '');
    // Snap the remembered/default choices to Service Desk's spelling; blank if it doesn't have them.
    const fit = (v: string, list?: string[]) => (list?.length ? list.find((x) => x.toLowerCase() === v.trim().toLowerCase()) ?? (list.length === 1 ? list[0] : '') : v);
    setSdf((f) => ({ mode: fit(f.mode, opts.modes), request_type: fit(f.request_type, opts.requestTypes), service_category: fit(f.service_category, opts.serviceCategories), status: fit(f.status, opts.statuses) }));
  }, [opts]);

  // Suggestions from tickets the sync has seen, plus Service Desk's lists (it checks the names when it saves).
  const lists = useMemo(() => {
    const sd = snap.filter((t) => t.source === 'SD');
    return {
      requesters: uniq(sd.map((t) => t.requester)).slice(0, 400),
      categories: uniq([...(opts?.categories ?? []), ...sd.map((t) => t.category)]),
      subs: uniq([...(subOpts ?? []), ...sd.filter((t) => !category || t.category === category).map((t) => t.subcategory)]),
      items: uniq(sd.filter((t) => (!category || t.category === category) && (!subcategory || t.subcategory === subcategory)).map((t) => t.sd_item)),
      groups: uniq(sd.map((t) => t.group)),
    };
  }, [snap, category, subcategory, opts, subOpts]);

  // A stand-in card for the grading form (the system follows the sub-category, as it does for synced tickets).
  const system = systemForCategory(state.config, subcategory, sdItem, category);
  const pseudo = useMemo(() => ({ id: 'new-sd-ticket', source: 'SD', title: subject, source_status: 'Open', column: 'Intake', system } as WorkItem), [subject, system]);
  const [draft, setDraft] = useState<Draft>(() => draftFrom(pseudo));
  const d = draft.system || !system ? draft : { ...draft, system };
  const grade = grading ? effectiveGrade(d) : undefined;

  const sdMissing = [
    !sdf.request_type.trim() && 'Request type', !sdf.service_category.trim() && 'Service category', !sdf.mode.trim() && 'Mode', !sdf.status.trim() && 'Status', !group.trim() && 'Group',
  ].filter(Boolean) as string[];
  const missing = [
    subject.trim().length <= 2 && 'Subject', !requester.trim() && 'Requester name', !category.trim() && 'Category', !subcategory.trim() && 'Sub Category',
    !description.trim() && 'Description',
    ...sdMissing,
    grading && !grade && 'the grade (bucket and the three scores)',
  ].filter(Boolean) as string[];
  // Service Desk's own fields are remembered from last time, so they stay folded away unless one needs you.
  const [sdOpen, setSdOpen] = useState(false);
  const sdNeedsYou = sdMissing.length > 0;
  useEffect(() => { if (sdNeedsYou) setSdOpen(true); }, [sdNeedsYou]);

  // Every way this can stop says why, inside the dialog (a message behind the dialog is easy to miss).
  const save = async () => {
    if (busy) return;
    if (missing.length) {
      if (sdMissing.length) setSdOpen(true);
      return setErr(`Still needed: ${missing.join(', ')}.`);
    }
    if (!sd.api?.create) return setErr('Service Desk isn’t connected on this PC: connect it on My work (Connect Service Desk), then try again.');
    setErr('');
    setBusy(true);
    let res: Awaited<ReturnType<NonNullable<typeof sd.api.create>>>;
    try {
      const owner = grade?.owner ? findPerson(state.config, grade.owner) : undefined;
      const desc = description.trim() + (vendorId.trim() ? `\n\nVendor Ticket ID: ${vendorId.trim()}` : '');
      res = await sd.api.create({
        subject: subject.trim().replace(/[<>"{}]/g, '').slice(0, 250),
        description: desc,
        group: group.trim(),
        under: newTicketUnder(state),
        requester: requester.trim(),
        category: category.trim(),
        subcategory: subcategory.trim(),
        item: sdItem.trim() || undefined,
        mode: sdf.mode.trim(),
        request_type: sdf.request_type.trim(),
        service_category: sdf.service_category.trim(),
        status: sdf.status.trim(),
        tech: owner ? { id: techIdFor(state, owner.username), email: owner.email, name: owner.sdName || owner.name } : undefined,
      });
    } catch (e) {
      setBusy(false);
      setSdOpen(true); // Service Desk refused it: its fields are the usual reason, so show them
      const m = (e as Error).message;
      // The updated helper always adds Service Desk's codes; a bare "failed." means the old one is still running.
      return setErr(`Service Desk didn’t create it: ${m}${/error \d+: failed\.$/.test(m) ? ' The desktop helper looks out of date: run “Restart Core Work Hub”, then try again.' : ''}`);
    }
    try {
      try { localStorage.setItem(SDF_KEY, JSON.stringify(sdf)); } catch { /* not remembered: fine */ }
      const id = `SD:${res.id}`;
      // In the hub: the ticket's metadata only (no description), graded and in To Do, or in Intake for grading.
      const events: NewEvent[] = [
        { type: 'item.create', item: id, data: { source: 'SD', title: maskNumbers(subject.trim()), requester: requester.trim(), source_id: res.id, source_url: res.url || undefined, system } },
        { type: 'item.sdlink', item: id, data: { rid: res.rid, id: res.id } },
        ...(grade ? ([{ type: 'item.grade', item: id, data: grade }, { type: 'item.move', item: id, data: { column: 'To Do' } }] as NewEvent[]) : []),
      ];
      const saved = await commit(events);
      // The ticket exists in Service Desk either way. If the hub's own card didn't save, say so (it arrives with the
      // next sync) instead of claiming it's graded and in To Do.
      setMade(saved
        ? { id: res.id, url: res.url ?? '', note: res.note, graded: !!grade }
        : { id: res.id, url: res.url ?? '', note: [res.note, 'the hub couldn’t save its card, so it shows up at the next sync (ungraded, in Intake)'].filter(Boolean).join('; '), graded: false });
    } catch (e) {
      // The ticket exists in Service Desk; only the hub's copy failed. Don't let them create it twice.
      setMade({ id: res.id, url: res.url ?? '', note: `created in Service Desk, but the hub couldn’t save its card (${(e as Error).message}); it shows up at the next sync`, graded: false });
    } finally {
      setBusy(false);
    }
  };

  if (made) {
    const first = requester.trim().split(/[\s@.]/)[0];
    const name = findPerson(state.config, me)?.name ?? me;
    const msg = `Hi ${first ? first.charAt(0).toUpperCase() + first.slice(1) : 'there'},\n\nThanks for letting us know. We've logged this as ticket #${made.id}: ${subject.trim()}.${made.url ? `\nYou can follow it and add details here: ${made.url}` : ''}\n\nWe'll keep you updated.\n${name}, IT Core`;
    return (
      <Modal open onClose={onClose} title={`Ticket #${made.id} created`} footer={<button className="btn primary" onClick={onClose}>Done</button>}>
        <div className="stack" data-testid="new-ticket-done">
          <p style={{ margin: 0 }}>
            Created in Service Desk{group ? ` in ${group}` : ''}{made.graded ? ', graded and in To Do' : ', in Intake for grading'}.
            {made.note ? <span className="muted"> ({made.note})</span> : null}
          </p>
          {made.url && (
            <label className="field">
              <span>Link for the requester</span>
              <div className="row" style={{ gap: 6 }}>
                <input className="input grow" readOnly value={made.url} onFocus={(e) => e.target.select()} aria-label="Ticket link" />
                <button className="btn" onClick={() => void copy(made.url, 'Link')}>Copy link</button>
              </div>
            </label>
          )}
          <label className="field">
            <span>Message to send them</span>
            <textarea className="input" rows={7} readOnly value={msg} onFocus={(e) => e.target.select()} aria-label="Message for the requester" />
          </label>
          <div className="row" style={{ gap: 6 }}>
            <button className="btn" onClick={() => void copy(msg, 'Message')}>Copy message</button>
            {made.url && <a className="btn ghost" href={made.url} target="_blank" rel="noreferrer">Open in Service Desk</a>}
          </div>
        </div>
      </Modal>
    );
  }

  const req = <span className="danger-text" aria-hidden>*</span>;
  return (
    <Modal open onClose={onClose} title="New Service Desk ticket"
      footer={<>{err && <span className="danger-text grow" role="alert" data-testid="new-ticket-error" style={{ fontWeight: 600, fontSize: 13 }}>{err}</span>}<button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save} data-testid="new-ticket-save" title={grading ? undefined : 'It goes to Intake, where the manager or the person on support grades it.'}>{busy ? 'Creating…' : grading ? 'Create, graded' : 'Create and send to Intake'}</button></>}>
      <div className="stack nt-form" data-testid="new-ticket">
        {onBack && (
          // Same first question, in the same place, as the New work dialog this came from.
          <div className="seg nw-where" role="radiogroup" aria-label="Where it lives">
            <button type="button" role="radio" aria-checked>Service Desk ticket</button>
            <button type="button" role="radio" aria-checked={false} onClick={onBack} title="Back to New work: projects, calendar maintenance, or a Wrike task entered by hand">Hub only or Wrike task</button>
          </div>
        )}
        <label className="field"><span>Subject {req}</span>
          <input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Summary of issue" maxLength={250} data-autofocus />
        </label>
        <label className="field"><span>Requester name {req}</span>
          <input className="input" list="nt-req" value={requester} onChange={(e) => setRequester(e.target.value)} placeholder="Name or email, as in Service Desk" maxLength={100} />
          <datalist id="nt-req">{lists.requesters.map((x) => <option key={x} value={x} />)}</datalist>
        </label>
        <div className="grid2">
          <label className="field"><span>Category {req}</span>
            <input className="input" list="nt-cat" value={category} onChange={(e) => { setCategory(e.target.value); setSubcategory(''); setSdItem(''); }} maxLength={100} />
            <datalist id="nt-cat">{lists.categories.map((x) => <option key={x} value={x} />)}</datalist>
          </label>
          <label className="field"><span>Sub Category {req}</span>
            <input className="input" list="nt-sub" value={subcategory} onChange={(e) => { setSubcategory(e.target.value); setSdItem(''); }} maxLength={100} />
            <datalist id="nt-sub">{lists.subs.map((x) => <option key={x} value={x} />)}</datalist>
          </label>
        </div>
        {/* Sits at the right end of the Description label's line (outside the label, so it isn't the labelled control). */}
        {!description.trim() && <button type="button" className="linkish small nt-template" onClick={() => setDescription(TICKET_TEMPLATE)}>Use the incident template</button>}
        <label className="field"><span>Description {req} <span className="muted">(no member data)</span></span>
          <textarea className="input" rows={5} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={20000} aria-label="Description" placeholder={TICKET_TEMPLATE} />
        </label>
        <details className="lu-team nt-sd" data-testid="new-ticket-sd" open={sdOpen} onToggle={(e) => setSdOpen(e.currentTarget.open)}>
          <summary>Service Desk fields ({[sdf.request_type, sdf.service_category, sdf.mode, sdf.status, group].map((x) => x.trim()).filter(Boolean).join(' · ') || 'none picked yet'})</summary>
          <div className="stack" style={{ marginTop: 8 }}>
            <p className="small muted" style={{ margin: 0 }}>Created under your name and filed under <strong>{newTicketUnder(state)}</strong>. These are remembered from your last ticket.</p>
            <div className="grid2">
              <SdPick label="Request type" value={sdf.request_type} list={opts?.requestTypes} onChange={(v) => setSdf({ ...sdf, request_type: v })} req={req} />
              <SdPick label="Service category" value={sdf.service_category} list={opts?.serviceCategories} onChange={(v) => setSdf({ ...sdf, service_category: v })} req={req} />
            </div>
            <div className="grid2">
              <SdPick label="Mode" value={sdf.mode} list={opts?.modes} onChange={(v) => setSdf({ ...sdf, mode: v })} req={req} />
              <SdPick label="Status" value={sdf.status} list={opts?.statuses} onChange={(v) => setSdf({ ...sdf, status: v })} req={req} />
            </div>
            <label className="field"><span>Group {req}</span>
              {opts?.groups.length ? (
                // A real list from Service Desk (a typed name that isn't a Service Desk group is what made creates fail).
                <select className="input" value={group} onChange={(e) => setGroup(e.target.value)} aria-label="Group">
                  <option value="">Pick the group…</option>
                  {opts.groups.map((x) => <option key={x} value={x}>{x}</option>)}
                </select>
              ) : (
                <>
                  <input className="input" list="nt-grp" value={group} onChange={(e) => setGroup(e.target.value)} maxLength={100} aria-label="Group" />
                  <datalist id="nt-grp">{lists.groups.map((x) => <option key={x} value={x} />)}</datalist>
                </>
              )}
            </label>
            <div className="grid2">
              <label className="field"><span>Vendor Ticket ID</span>
                <input className="input" value={vendorId} onChange={(e) => setVendorId(e.target.value)} maxLength={60} />
              </label>
              <label className="field"><span>Item</span>
                <input className="input" list="nt-item" value={sdItem} onChange={(e) => setSdItem(e.target.value)} maxLength={100} />
                <datalist id="nt-item">{lists.items.map((x) => <option key={x} value={x} />)}</datalist>
              </label>
            </div>
          </div>
        </details>
        {grader ? (
          <section className="stack" style={{ gap: 8 }}>
            <label className="row" style={{ gap: 8 }}>
              <input type="checkbox" checked={grading} onChange={(e) => setGrading(e.target.checked)} />
              <span><strong>Grade it now</strong> <span className="muted">(skips Intake: it goes straight to To Do, and the owner is the technician in Service Desk)</span></span>
            </label>
            {grading && <GradeForm item={pseudo} draft={d} onChange={setDraft} />}
            {grading && !grade && <p className="small muted" style={{ margin: 0 }}>Pick a bucket and the three scores to grade it.</p>}
          </section>
        ) : null}
      </div>
    </Modal>
  );
}
