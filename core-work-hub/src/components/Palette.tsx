// Ctrl+K (or the search button): jump to a page, a ticket by number or words, or start something.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useHub } from '../store/hub';
import { useNav, type View } from '../nav';
import { useUi } from './actions';
import { sectionsFor } from '../sections';
import { Icon } from './ui';

let openPalette: (() => void) | undefined;
export const showPalette = () => openPalette?.();

interface Hit { key: string; icon: string; label: string; hint?: string; run: () => void }

export function CommandPalette() {
  const { state, role } = useHub();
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
    const pages: Hit[] = sectionsFor(role, state.config).flatMap((s) => s.tabs.flatMap((tab) => (tab.sub ?? [tab]).map((x) => ({ key: 'p' + x.view, icon: s.icon, label: [s.label, s.tabs.length > 1 ? tab.label : '', tab.sub && x.label !== tab.label ? x.label : ''].filter(Boolean).join(' → '), hint: 'Page', run: () => go(x.view as View) }))));
    pages.push({ key: 'pnotif', icon: 'bell', label: 'Notifications', hint: 'Page', run: () => go('notifications') }, { key: 'phelp', icon: 'help', label: 'Help and training', hint: 'Page', run: () => go('training') });
    const actions: Hit[] = [{ key: 'anew', icon: 'plus', label: 'New work', hint: 'Action', run: () => openNew() }];
    if (!t) return [...actions, ...pages].slice(0, 12);
    const words = t.split(/\s+/);
    const match = (s: string) => words.every((w) => s.toLowerCase().includes(w));
    const items: Hit[] = [...state.items.values()]
      .filter((i) => !i.stale && (match(`${i.source_id ?? ''} ${i.title}`)))
      .sort((a, b) => Number(b.column !== 'Done') - Number(a.column !== 'Done') || b.created.localeCompare(a.created))
      .slice(0, 8)
      .map((i) => ({ key: 'i' + i.id, icon: 'list', label: i.title, hint: `${i.source === 'SD' ? 'SD' : i.source} #${i.source_id ?? i.id}${i.column === 'Done' || i.sourceClosed ? ' · closed' : ''}`, run: () => openItem(i.id) }));
    return [...[...actions, ...pages].filter((h) => match(h.label)), ...items].slice(0, 14);
  }, [q, state, role, go, openItem, openNew]);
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
            placeholder="Search pages and tickets (number or words)…"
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
