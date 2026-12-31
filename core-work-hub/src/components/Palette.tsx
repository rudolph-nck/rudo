// Ctrl+K (or the search button): jump to a page, a ticket by number or words, or start something.
import { useEffect, useMemo, useRef, useState } from 'react';
import { buildSearchIndex, matchItem } from '../model/search';
import { useHub } from '../store/hub';
import { useNav, type View } from '../nav';
import { useUi } from './actions';
import { extraPages, sectionsFor } from '../sections';
import { Icon, toast } from './ui';

let openPalette: (() => void) | undefined;
export const showPalette = () => openPalette?.();

interface Hit { key: string; icon: string; label: string; hint?: string; run: () => void }

export function CommandPalette() {
  const { state, role, commit, readOnly, viewAs, me } = useHub();
  const { go } = useNav();
  const { openItem, openNew } = useUi();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  openPalette = () => { setQ(''); setSel(0); setOpen(true); };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette!(); }
    };
    window.addEventListener('keydown', on);
    return () => window.removeEventListener('keydown', on);
  }, []);
  useEffect(() => { if (open) setTimeout(() => input.current?.focus(), 0); }, [open]);
  const hits = useMemo<Hit[]>(() => {
    const t = q.trim().toLowerCase();
    const pages: Hit[] = sectionsFor(role, state.config, me).flatMap((s) => s.tabs.flatMap((tab) => (tab.sub ?? [tab]).map((x) => ({ key: 'p' + x.view, icon: s.icon, label: [s.label, s.tabs.length > 1 ? tab.label : '', tab.sub && x.label !== tab.label ? x.label : ''].filter(Boolean).join(' → '), hint: 'Page', run: () => go(x.view as View) }))));
    for (const x of extraPages(role, state.config)) pages.push({ key: 'p' + x.view, icon: 'calendar', label: x.label, hint: 'Page', run: () => go(x.view) });
    pages.push({ key: 'pnotif', icon: 'bell', label: 'Notifications', hint: 'Page', run: () => go('notifications') }, { key: 'phelp', icon: 'help', label: 'Help and training', hint: 'Page', run: () => go('training') });
    const actions: Hit[] = [{ key: 'anew', icon: 'plus', label: 'New work', hint: 'Action', run: () => openNew() }];
    if (!t) return [...actions, ...pages].slice(0, 12);
    const words = t.split(/\s+/);
    const match = (s: string) => words.every((w) => s.toLowerCase().includes(w));
    // Everything, open and closed: titles, IDs, comments, hand-off notes, updates, time notes, tasks, linked items.
    const idx = buildSearchIndex(state);
    const all = [...state.items.values()]
      .filter((i) => !i.stale)
      .map((i) => ({ i, m: matchItem(idx, i, t) }))
      .filter((x) => x.m.ok)
      .sort((a, b) => Number(!b.m.where) - Number(!a.m.where) || Number(b.i.column !== 'Done' && !b.i.sourceClosed) - Number(a.i.column !== 'Done' && !a.i.sourceClosed) || b.i.created.localeCompare(a.i.created));
    const items: Hit[] = all.slice(0, 8).map(({ i, m }) => ({ key: 'i' + i.id, icon: 'list', label: i.title, hint: `${i.source === 'SD' ? 'SD' : i.source} #${i.source_id ?? i.id}${i.column === 'Done' || i.sourceClosed ? ' · closed' : ''}${m.where ? ` · in ${m.where}` : ''}`, run: () => openItem(i.id) }));
    if (all.length > 8) items.push({ key: 'iall', icon: 'search', label: `See all ${all.length} matches in All tickets`, hint: 'Search', run: () => go('tickets', 'q:' + q.trim()) });
    // Quick add: whatever you typed becomes new work in Intake, or a to-do, without opening a form.
    const raw = q.trim();
    const quick: Hit[] = raw.length >= 3 && !readOnly && !viewAs
      ? [
          { key: 'qnew', icon: 'plus', label: `Add “${raw}” as new work`, hint: 'Quick add · Intake', run: () => {
            const id = crypto.randomUUID?.() ?? Math.random().toString(36).slice(2);
            void commit([{ type: 'item.create', item: id, data: { source: 'Hub', title: raw.slice(0, 200) } }]).then((ok) => ok && toast('Added to Intake.'));
          } },
          { key: 'qtodo', icon: 'check', label: `Add “${raw}” to my to-do`, hint: 'Quick add · only you see it', run: () => {
            void commit([{ type: 'todo.add', data: { id: `td-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, text: raw.slice(0, 300) } }]).then((ok) => ok && toast('Added to your to-do.'));
          } },
        ]
      : [];
    const found = [...[...actions, ...pages].filter((h) => match(h.label)), ...items].slice(0, 12);
    return [...found, ...quick];
  }, [q, state, role, go, openItem, openNew, commit, readOnly, viewAs]);
  if (!open) return null;
  const run = (h?: Hit) => { if (!h) return; setOpen(false); h.run(); };
  return (
    <div className="palette-back" onMouseDown={(e) => { if (e.target === e.currentTarget) setOpen(false); }}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Search">
        <div className="palette-in">
          <Icon name="search" size={18} />
          <input
            ref={input}
            value={q}
            onChange={(e) => { setQ(e.target.value); setSel(0); }}
            placeholder="Search pages and tickets, or type something to add…"
            aria-label="Search"
            onKeyDown={(e) => {
              if (e.key === 'Escape') setOpen(false);
              else if (e.key === 'ArrowDown') { e.preventDefault(); setSel((s) => Math.min(hits.length - 1, s + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((s) => Math.max(0, s - 1)); }
              else if (e.key === 'Enter') run(hits[sel]);
            }}
          />
          <span className="kbd">Esc</span>
        </div>
        <ul className="palette-list" role="listbox">
          {hits.map((h, k) => (
            <li key={h.key} role="option" aria-selected={k === sel} className={k === sel ? 'sel' : ''} onMouseEnter={() => setSel(k)} onMouseDown={(e) => { e.preventDefault(); run(h); }}>
              <Icon name={h.icon} size={16} /><span className="grow">{h.label}</span>{h.hint && <span className="small muted">{h.hint}</span>}
            </li>
          ))}
          {!hits.length && <li className="muted small" style={{ padding: 14 }}>Nothing matches “{q}”.</li>}
        </ul>
      </div>
    </div>
  );
}
