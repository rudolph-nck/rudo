// A textarea that suggests teammates as you type @, so the mention goes to the right person.
import { useId, useRef, useState, type CSSProperties } from 'react';
import { useHub } from '../store/hub';
import { Avatar } from './ui';
import { mentionAt, mentionMatches, mentionToken } from '../model/asks';

export function MentionTextarea({ value, onChange, style, placeholder, ariaLabel, onSubmit, rows }: { value: string; onChange: (v: string) => void; style?: CSSProperties; placeholder?: string; ariaLabel?: string; /** Ctrl+Enter. */ onSubmit?: () => void; rows?: number }) {
  const { state, me } = useHub();
  const cfg = state.config;
  const ref = useRef<HTMLTextAreaElement>(null);
  const listId = useId();
  const [at, setAt] = useState<{ start: number; query: string }>();
  const [active, setActive] = useState(0);
  const [closedAt, setClosedAt] = useState<number>();
  const options = at && closedAt !== at.start ? mentionMatches(cfg, at.query, me) : [];
  const open = options.length > 0;
  // Open upward when the box is near the bottom of the screen (the comment box at the end of a ticket).
  const r = open ? ref.current?.getBoundingClientRect() : undefined;
  const up = !!r && window.innerHeight - r.bottom < 280 && r.top > 280;

  const sync = (el: HTMLTextAreaElement) => {
    const next = mentionAt(el.value, el.selectionStart ?? el.value.length);
    if (next?.start !== at?.start || next?.query !== at?.query) setActive(0);
    setAt(next);
    if (!next) setClosedAt(undefined);
  };
  const pick = (i: number) => {
    const p = options[i];
    const el = ref.current;
    if (!p || !at || !el) return;
    const caret = el.selectionStart ?? value.length;
    const token = '@' + mentionToken(cfg, p) + ' ';
    const text = value.slice(0, at.start) + token + value.slice(caret).replace(/^[\w.-]*\s?/, '');
    onChange(text);
    setAt(undefined);
    const pos = at.start + token.length;
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(pos, pos); });
  };

  return (
    <div className="mention-wrap">
      <textarea
        ref={ref}
        className="input"
        style={style}
        value={value}
        rows={rows}
        placeholder={placeholder}
        aria-label={ariaLabel}
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open ? `${listId}-${active}` : undefined}
        onChange={(e) => { onChange(e.target.value); sync(e.target); }}
        onSelect={(e) => sync(e.currentTarget)}
        onBlur={() => setTimeout(() => setAt(undefined), 150)}
        onKeyDown={(e) => {
          if (!open) { if (onSubmit && e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); onSubmit(); } return; }
          if (e.key === 'ArrowDown') { e.preventDefault(); setActive((a) => (a + 1) % options.length); }
          else if (e.key === 'ArrowUp') { e.preventDefault(); setActive((a) => (a - 1 + options.length) % options.length); }
          else if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); pick(active); }
          else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setClosedAt(at?.start); }
        }}
      />
      {open && (
        <ul className={'mention-list' + (up ? ' up' : '')} id={listId} role="listbox" aria-label="Mention a teammate">
          {options.map((p, i) => (
            <li
              key={p.username}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              className={i === active ? 'active' : undefined}
              onMouseDown={(e) => { e.preventDefault(); pick(i); }}
              onMouseEnter={() => setActive(i)}
            >
              <Avatar user={p.username} config={cfg} />
              <span className="grow"><strong>{p.name}</strong>{p.username === me && <span className="muted"> (you)</span>}</span>
              <span className="muted small">@{mentionToken(cfg, p)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
