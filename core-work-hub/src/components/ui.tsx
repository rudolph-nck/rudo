import { createPortal } from 'react-dom';
import { useEffect, useId, useRef, useState, type InputHTMLAttributes, type ReactNode } from 'react';
import type { Bucket, Priority, WorkItem } from '../model/types';
import { findPerson, initials } from '../model/logic';
import { DEFAULT_AVATAR_ORDER } from '../model/avatar';
import type { HubConfig } from '../model/types';

// ---------------------------------------------------------------- icons (inline, no network)
const P = { fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const };
const paths: Record<string, ReactNode> = {
  board: <><rect x="3" y="4" width="5" height="16" rx="1.5" /><rect x="10" y="4" width="5" height="11" rx="1.5" /><rect x="17" y="4" width="4" height="7" rx="1.5" /></>,
  me: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /></>,
  inbox: <><path d="M3 13h5l1.5 3h5L16 13h5" /><path d="M5 5h14l2 8v6H3v-6z" /></>,
  team: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c1-3.5 3.5-5 6.5-5s5.5 1.5 6.5 5" /><circle cx="17" cy="9" r="2.5" /><path d="M17 14c2.5 0 4 1.5 4.8 4" /></>,
  chart: <><path d="M4 20V10M10 20V4M16 20v-7M22 20H2" /></>,
  log: <><path d="M8 6h13M8 12h13M8 18h13" /><circle cx="3.5" cy="6" r="1" /><circle cx="3.5" cy="12" r="1" /><circle cx="3.5" cy="18" r="1" /></>,
  gear: <><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></>,
  plus: <path d="M12 5v14M5 12h14" />,
  more: <><circle cx="5" cy="12" r="1.2" /><circle cx="12" cy="12" r="1.2" /><circle cx="19" cy="12" r="1.2" /></>,
  grip: <><circle cx="9" cy="6" r="1.2" /><circle cx="15" cy="6" r="1.2" /><circle cx="9" cy="12" r="1.2" /><circle cx="15" cy="12" r="1.2" /><circle cx="9" cy="18" r="1.2" /><circle cx="15" cy="18" r="1.2" /></>,
  x: <path d="M6 6l12 12M18 6L6 18" />,
  sun: <><circle cx="12" cy="12" r="4" /><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" /></>,
  moon: <path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z" />,
  auto: <><circle cx="12" cy="12" r="9" /><path d="M12 3v18" /><path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" /></>,
  refresh: <><path d="M21 12a9 9 0 1 1-2.6-6.4" /><path d="M21 3v6h-6" /></>,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  bell: <><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.9 1.9 0 0 0 3.4 0" /></>,
  user0: <><circle cx="12" cy="8" r="4" /><path d="M4 21c1.5-4 4.5-6 8-6s6.5 2 8 6" /><path d="M3 3l18 18" /></>,
  chevron: <path d="m9 6 6 6-6 6" />,
  check: <path d="M4 12l5 5L20 6" />,
  link: <><path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1" /><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1" /></>,
  download: <><path d="M12 3v12M7 10l5 5 5-5" /><path d="M4 21h16" /></>,
  upload: <><path d="M12 21V9M7 14l5-5 5 5" /><path d="M4 3h16" /></>,
  folder: <path d="M3 6a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  chat: <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />,
  star: <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" />,
  flag: <><path d="M5 21V4" /><path d="M5 4h11l-2 4 2 4H5" /></>,
  triage: <><path d="M4 6h16M7 12h10M10 18h4" /></>,
  panda: <><path d="M6 8.5L4.5 4.5 8.5 6" /><path d="M18 8.5l1.5-4-4 1.5" /><circle cx="12" cy="13" r="7.5" /><path d="M5.5 12.5c2-1.6 4.2-1.6 6.5 0 2.3-1.6 4.5-1.6 6.5 0-1 2-3 2.3-6.5 1.2-3.5 1.1-5.5.8-6.5-1.2z" fill="currentColor" stroke="none" /><circle cx="12" cy="16.5" r="1" fill="currentColor" /></>,
  learn: <><path d="M2 9l10-5 10 5-10 5z" /><path d="M6 11v5c0 1.5 3 3 6 3s6-1.5 6-3v-5" /><path d="M22 9v6" /></>,
  sidebar: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M9 4v16" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" /></>,
  target: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1.2" fill="currentColor" /></>,
  list: <><path d="M8 6h13M8 12h13M8 18h13M3 6h1M3 12h1M3 18h1" /></>,
  timeline: <><path d="M3 12h18" /><circle cx="7" cy="12" r="2" /><circle cx="14" cy="12" r="2" /><path d="M7 6v4M14 14v4M19 8v8" /></>,
  table: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M3 15h18M9 4v16" /></>,
  logout: <><path d="M15 4h4a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-4" /><path d="M10 16l-4-4 4-4M6 12h10" /></>,
  help: <><circle cx="12" cy="12" r="9" /><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5v.7" /><circle cx="12" cy="17" r="0.6" fill="currentColor" /></>,
  eye: <><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>,
  palette: <><path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.8-.9 1.5-1.9-.3-1 .4-2.1 1.5-2.1H18a3 3 0 0 0 3-3c0-5-4-11-9-11z" /><circle cx="7.5" cy="11" r="1.2" fill="currentColor" /><circle cx="10" cy="7" r="1.2" fill="currentColor" /><circle cx="15" cy="7.5" r="1.2" fill="currentColor" /></>,
  standup: <><path d="M10 6h11M10 12h11M10 18h11" /><path d="M3 6l1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17" /></>,
};
export function Icon({ name, size = 18, label }: { name: keyof typeof paths | string; size?: number; label?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" {...P} aria-hidden={label ? undefined : true} role={label ? 'img' : undefined} aria-label={label}>
      {paths[name]}
    </svg>
  );
}

// ---------------------------------------------------------------- avatars & chips
export function avatarColor(username: string, config: HubConfig) {
  const i = config.people.findIndex((p) => p.username === username);
  return config.people[i]?.avatar?.color ?? DEFAULT_AVATAR_ORDER[(i < 0 ? username.length : i) % DEFAULT_AVATAR_ORDER.length];
}
export function Avatar({ user, config, size, external }: { user?: string; config: HubConfig; size?: 'lg' | 'xl'; external?: string }) {
  if (!user && external) {
    const clean = external.replace(/^retained until [\d/]+ - /i, '');
    const ini = clean.split(/\s+/).filter(Boolean).map((w) => w[0]).filter((c) => /[a-z]/i.test(c));
    return (
      <span className={`avatar ext ${size ?? ''}`} role="img" aria-label={`${clean} (Service Desk)`} title={`${clean}: assigned in Service Desk, not on the hub`}>
        {((ini[0] ?? '?') + (ini.length > 1 ? ini[ini.length - 1] : '')).toUpperCase()}
      </span>
    );
  }
  if (!user)
    return (
      <span className={`avatar none ${size ?? ''}`} role="img" aria-label="No owner" title="No owner">
        ?
      </span>
    );
  const p = findPerson(config, user);
  const a = p?.avatar;
  if (a?.photo)
    return <img className={`avatar photo ${size ?? ''}`} src={a.photo} alt={p?.name ?? user} title={p?.name ?? user} style={{ background: avatarColor(user, config) }} />;
  return (
    <span className={`avatar ${a?.emoji ? 'emoji' : ''} ${size ?? ''}`} role="img" aria-label={p?.name ?? user} title={p?.name ?? user} style={{ background: avatarColor(user, config) }}>
      {a?.emoji ?? initials(p, user)}
    </span>
  );
}
const P_TIP: Record<Priority, string> = { P1: 'P1 Critical: system down or member-facing outage; all hands', P2: 'P2 High: a department or process badly affected, or a hard deadline', P3: 'P3 Medium: one team or user affected, workaround exists', P4: 'P4 Low: requests, questions, small changes' };
export const PriorityChip = ({ p }: { p?: Priority }) => (p ? <span className={`chip ${p.toLowerCase()}`} title={P_TIP[p]}>{p}</span> : null);
export const BucketDot = ({ b }: { b?: Bucket }) => (
  <span className={`dot ${b ?? 'none'}`} title={b ?? 'Not graded'} aria-label={b ? `${b} bucket` : 'Not graded'} role="img" />
);
export function SourceBadge({ item }: { item: WorkItem }) {
  const label = item.source === 'Hub' ? 'Hub' : `${item.source === 'SD' ? 'SD' : 'Wrike'}${item.source_id ? ' #' + item.source_id : ''}`;
  if (item.source_url)
    return (
      <a
        className="chip src link"
        href={item.source_url}
        target="_blank"
        rel="noreferrer"
        onClick={(e) => e.stopPropagation()}
        onPointerDown={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
        title={`Open in ${item.source === 'SD' ? 'Service Desk' : item.source} (new tab)`}
        aria-label={`${label}, open in ${item.source === 'SD' ? 'Service Desk' : item.source}`}
      >
        {label}
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <path d="M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5" />
        </svg>
      </a>
    );
  return <span className="chip src">{label}</span>;
}

/** A comma-separated list you can actually type into. The box keeps what you typed (commas and spaces included)
 *  and hands back the cleaned list; rebuilding the text from the list on every key used to eat the comma. */
export function ListInput({ value, onChange, ...rest }: { value: string[]; onChange: (list: string[]) => void } & Omit<InputHTMLAttributes<HTMLInputElement>, 'value' | 'onChange'>) {
  const parse = (t: string) => t.split(',').map((x) => x.trim()).filter(Boolean);
  const [raw, setRaw] = useState(() => value.join(', '));
  const same = (a: string[], b: string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
  // Changed from outside (another row opened, a reset): show that instead.
  const typing = useRef(false);
  useEffect(() => { if (!typing.current && !same(parse(raw), value)) setRaw(value.join(', ')); }, [value.join('\u0001')]); // eslint-disable-line react-hooks/exhaustive-deps
  return <input className="input" {...rest} value={raw} onFocus={() => { typing.current = true; }} onChange={(e) => { setRaw(e.target.value); onChange(parse(e.target.value)); }} onBlur={() => { typing.current = false; setRaw(value.join(', ')); }} />;
}

// ---------------------------------------------------------------- modal on native <dialog> (focus trap + Esc for free)
const FIELD = 'textarea, select, input:not([type=checkbox]):not([type=radio]):not([type=hidden]):not([type=button]):not([type=submit]):not([type=file])';
// (checkVisibility also says no for anything inside a closed <details>, which still has a box in Chrome.)
const usable = (e: HTMLElement) => !(e as HTMLInputElement).disabled && !(e as HTMLInputElement).readOnly && e.getClientRects().length > 0 && (e.checkVisibility?.() ?? true);

/** Where typing should land when a dialog opens: the marked control, else its first field, else the dialog itself
 *  (never the close button or a link, where Enter would close it or open another tab). */
function focusStart(d: HTMLDialogElement, drawer?: boolean) {
  const own = (sel: string, root: ParentNode | null) => (root ? [...root.querySelectorAll<HTMLElement>(sel)].filter((e) => e.closest('dialog') === d && usable(e)) : []);
  const marked = own('[data-autofocus]', d)[0];
  const first = marked ?? (drawer ? undefined : own(FIELD, d.querySelector(':scope > .modal-body'))[0]);
  (first ?? d).focus({ preventScroll: !first });
  if (marked instanceof HTMLTextAreaElement || marked instanceof HTMLInputElement) {
    // data-autofocus="<text>" selects that text (a placeholder to type over).
    const token = marked.dataset.autofocus;
    const at = token ? marked.value.indexOf(token) : -1;
    if (at >= 0) marked.setSelectionRange(at, at + token!.length);
  }
}

export function Modal({ open, onClose, title, children, footer, drawer, labelledBy }: { open: boolean; onClose: () => void; title: ReactNode; children: ReactNode; footer?: ReactNode; drawer?: boolean; labelledBy?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const idRef = useRef(labelledBy ?? 'dlg-' + Math.random().toString(36).slice(2));
  const downOutside = useRef(false);
  // What had focus before the dialog opened gets it back when it closes.
  const before = useRef<HTMLElement | null>(null);
  const giveBack = () => {
    const el = before.current;
    before.current = null;
    if (el?.isConnected) el.focus({ preventScroll: true });
  };
  useEffect(() => {
    const d = ref.current;
    if (!d) return;
    if (open && !d.open) {
      before.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
      d.showModal();
      focusStart(d, drawer);
    }
    if (!open && d.open) {
      d.close();
      giveBack();
    }
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => giveBack, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <dialog
      ref={ref}
      className={`modal ${drawer ? 'drawer' : ''}`}
      aria-labelledby={idRef.current}
      tabIndex={-1}
      // A dialog opened from inside this one (the drawer's dialogs) sends its own close and cancel up through here:
      // those are its, not ours.
      onClose={(e) => { if (e.target === e.currentTarget) onClose(); }}
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return;
        e.preventDefault();
        onClose();
      }}
      // Clicking outside closes it, but only a real click out there: selecting text and letting go of the mouse
      // outside the box used to close the dialog and lose what was typed.
      onMouseDown={(e) => { downOutside.current = e.target === ref.current; }}
      onClick={(e) => {
        if (e.target !== ref.current || !downOutside.current) return;
        // The message at the top of the screen sits outside the dialog, so a click on it lands here: that click
        // dismisses the message, it doesn't close the dialog.
        if (dismissToastAt(e.clientX, e.clientY)) return;
        onClose();
      }}
      // Keyboard: Ctrl+Enter anywhere, or Enter in a one-line box, presses the dialog's main button.
      onKeyDown={(e) => {
        if (drawer || e.key !== 'Enter' || e.defaultPrevented || e.nativeEvent.isComposing || e.shiftKey || e.altKey) return;
        const t = e.target as HTMLElement;
        const d = e.currentTarget;
        if (t.closest('dialog') !== d) return;
        if (t.getAttribute('aria-expanded') === 'true') return; // a suggestion list is open: Enter picks from it
        if (!(e.ctrlKey || e.metaKey)) {
          if (!(t instanceof HTMLInputElement) || !t.matches(FIELD) || t.list || t.getAttribute('role') === 'combobox' || !t.closest('.modal-body')) return;
        }
        const main = d.querySelector<HTMLButtonElement>(':scope > .modal-foot .btn.primary:not(:disabled)');
        if (!main) return;
        e.preventDefault();
        main.click();
      }}
    >
      {open && (
        <>
          <div className="modal-head">
            <h2 id={idRef.current} className="grow">
              {title}
            </h2>
            <button className="btn icon ghost" onClick={onClose} aria-label="Close">
              <Icon name="x" />
            </button>
          </div>
          <div className="modal-body">{children}</div>
          {footer && <div className="modal-foot">{footer}</div>}
        </>
      )}
    </dialog>
  );
}

/** Radio-style button group (role=radiogroup) used for grading. */
export function Pick<T extends string | number>({ label, value, options, onChange, render, disabled, describe, tip }: { label: string; value?: T; options: readonly T[]; onChange: (v: T) => void; render?: (v: T) => ReactNode; disabled?: boolean; describe?: (v: T) => string | undefined; tip?: (v: T) => ReactNode }) {
  const gid = useId();
  return (
    <div className="pick" role="radiogroup" aria-label={label}>
      {options.map((o) => {
        const t = tip?.(o);
        const tid = `${gid}-${String(o)}`;
        return (
          <button
            key={String(o)}
            type="button"
            role="radio"
            aria-checked={value === o}
            disabled={disabled}
            onClick={() => onChange(o)}
            aria-label={describe ? String(o) : undefined}
            aria-describedby={t ? tid : undefined}
            className={t ? 'has-tip' : undefined}
          >
            {render ? render(o) : String(o)}
            {/* Styled tooltip with what this value means: shows on hover and keyboard focus. */}
            {t && (
              <span role="tooltip" id={tid} className="tip btn-tip">
                {t}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

// ---------------------------------------------------------------- tooltip

/**
 * Hover/focus tooltip. The trigger is focusable so keyboard users get the same text; Esc closes it.
 * Use for explanations of non-interactive things (scores, chips, bars), never to wrap buttons.
 */
export function Tip({ content, children, className, place = 'top', label }: { content: ReactNode; children: ReactNode; className?: string; place?: 'top' | 'bottom'; label?: string }) {
  const id = useId();
  const ref = useRef<HTMLSpanElement>(null);
  const [pos, setPos] = useState<{ x: number; y: number; side: 'top' | 'bottom' }>();
  // The tip floats above everything (fixed position, only while shown), so it never widens or gets clipped by a
  // scrolling column, table or dialog.
  const show = () => {
    const r = ref.current?.getBoundingClientRect();
    if (!r) return;
    const side = place === 'bottom' || r.top < 140 ? 'bottom' : 'top';
    const x = Math.min(Math.max(r.left + r.width / 2, 170), window.innerWidth - 170);
    setPos({ x, y: side === 'top' ? r.top - 8 : r.bottom + 8, side });
  };
  const hide = () => setPos(undefined);
  useEffect(() => {
    if (!pos) return;
    window.addEventListener('scroll', hide, true);
    return () => window.removeEventListener('scroll', hide, true);
  }, [pos]);
  return (
    <span
      ref={ref}
      className={`tip-wrap ${className ?? ''}`}
      tabIndex={0}
      aria-describedby={id}
      aria-label={label}
      onMouseEnter={show}
      onMouseLeave={hide}
      onFocus={show}
      onBlur={hide}
      onKeyDown={(e) => e.key === 'Escape' && hide()}
    >
      {children}
      <span id={id} hidden>{content}</span>
      {pos &&
        createPortal(
          <span role="tooltip" className={`tip fixed ${pos.side} open`} style={{ left: pos.x, top: pos.y }}>
            {content}
          </span>,
          document.body,
        )}
    </span>
  );
}

// ---------------------------------------------------------------- toast
let pushToast: ((s: string) => void) | undefined;
let toastBox: (() => { el: HTMLElement | null; hide: () => void }) | undefined;
/** Was that click on the message? Then it's gone. (An open dialog makes the rest of the page, the message
 *  included, unclickable, so the dialog asks.) */
function dismissToastAt(x: number, y: number) {
  const t = toastBox?.();
  const r = t?.el && !t.el.hidden ? t.el.getBoundingClientRect() : undefined;
  if (!t || !r || !r.width || x < r.left || x > r.right || y < r.top || y > r.bottom) return false;
  t.hide();
  return true;
}
export const toast = (s: string) => pushToast?.(s);

/**
 * Links that can't point at the exact ticket (e.g. Service Desk Cloud from a CSV import, where the long internal
 * ID isn't in the export) carry "#cwhcopy=<ticket number>": opening one copies the number for the search box
 * and opens the page without the marker.
 */
const COPY_MARK = /#cwhcopy=([^&#]*)$/;
export function openLink(href: string) {
  const m = href.match(COPY_MARK);
  if (!m) return void window.open(href, '_blank', 'noopener');
  const id = decodeURIComponent(m[1]);
  void navigator.clipboard?.writeText(id).catch(() => undefined);
  toast(`${id} copied. Paste it into Service Desk search (Ctrl+V).`);
  window.open(href.replace(COPY_MARK, ''), '_blank', 'noopener');
}
/** One listener for every <a> in the app, so all ticket links behave the same way. */
export function useCopyLinks() {
  useEffect(() => {
    const on = (e: MouseEvent) => {
      const a = (e.target as Element | null)?.closest?.('a[href*="#cwhcopy="]') as HTMLAnchorElement | null;
      if (!a || e.defaultPrevented || e.button !== 0) return;
      e.preventDefault();
      openLink(a.href);
    };
    document.addEventListener('click', on, true);
    return () => document.removeEventListener('click', on, true);
  }, []);
}
export function Toaster() {
  const [msg, setMsg] = useState<string>();
  // A popover sits in the browser's top layer, so the message shows above an open dialog (a z-index can't).
  const pop = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = pop.current as (HTMLDivElement & { showPopover?: () => void; hidePopover?: () => void }) | null;
    if (!el?.showPopover) return;
    try {
      if (el.matches(':popover-open')) el.hidePopover?.();
      if (msg) el.showPopover(); // shown again each time, so it lands above a dialog opened since
    } catch { /* older browser: the plain fixed toast below still shows */ }
  }, [msg]);
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    pushToast = (s) => {
      setMsg(s);
      clearTimeout(t);
      // Long enough to read: a short "Saved." goes quickly, a sentence with instructions stays up to 8 seconds.
      t = setTimeout(() => setMsg(undefined), Math.min(8000, Math.max(3500, 1500 + s.length * 60)));
    };
    toastBox = () => ({ el: pop.current, hide: () => setMsg(undefined) });
    return () => {
      pushToast = undefined;
      toastBox = undefined;
    };
  }, []);
  return (
    <div role="status" aria-live="polite">
      {/* Click it away: the message is a note, not something to wait out. */}
      <div ref={pop} className="toast" popover="manual" hidden={!msg} onClick={() => setMsg(undefined)} title="Click to dismiss">{msg}</div>
    </div>
  );
}

export function download(name: string, text: string, type = 'text/csv') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** "Service Desk" / "Wrike" for labels. */
export const srcName = (i: { source: string }) => (i.source === 'SD' ? 'Service Desk' : i.source);
