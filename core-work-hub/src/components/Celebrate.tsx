// The "yay me" moments: a pop when you send an update or finish work, confetti when you catch up.
// Fires only for your own actions in this window (never on page load or someone else's change).
// Per person and per PC: on, calm (no confetti) or off. Respects "reduce motion".
import { useEffect, useRef, useState } from 'react';
import { useHub } from '../store/hub';
import { Icon } from './ui';
import { celebrationFor, doneToday, updatesToday, type Celebration } from '../model/celebrate';
import { myWork } from '../model/mywork';
import { pointsPreview } from '../model/fun';
import { findPerson, todayISO } from '../model/logic';

export type CelebratePref = 'on' | 'calm' | 'off';
const prefKey = (me: string) => `cwh.celebrate.${me}`;
export function getCelebratePref(me: string): CelebratePref {
  try { return (localStorage.getItem(prefKey(me)) as CelebratePref) || 'on'; } catch { return 'on'; }
}
export function setCelebratePref(me: string, v: CelebratePref) {
  try { localStorage.setItem(prefKey(me), v); } catch { /* per-PC convenience */ }
  window.dispatchEvent(new Event('cwh-celebrate-pref'));
}
const onceKey = (me: string, key: string) => `cwh.celebrated.${me}.${key}.${todayISO()}`;
const already = (me: string, key: string) => { try { return !!localStorage.getItem(onceKey(me, key)); } catch { return false; } };
const mark = (me: string, key: string) => { try { localStorage.setItem(onceKey(me, key), '1'); } catch { /* ignore */ } };
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;

export function Celebrations() {
  const { state, me, viewAs, readOnly } = useHub();
  const [shown, setShown] = useState<(Celebration & { id: number; confetti: boolean })>();
  const seen = useRef<number>(-1);
  const before = useRef({ owed: 0, focus: 0, open: 0 });
  const mounted = useRef(new Date().toISOString());

  useEffect(() => {
    const audit = state.audit;
    const w = myWork(state, me);
    const u = updatesToday(state, me);
    const now = { owed: u.owed, focus: w.focus.length, open: w.open.length };
    if (seen.current < 0 || viewAs || readOnly) { seen.current = audit.length; before.current = now; return; }
    const fresh = audit.slice(seen.current).filter((a) => a.file === me && !a.rejected && a.event.ts >= mounted.current);
    seen.current = audit.length;
    const prev = before.current;
    before.current = now;
    if (!fresh.length) return;
    const pref = getCelebratePref(me);
    if (pref === 'off') return;
    let c: Celebration | undefined;
    const after = { ...u, focus: now.focus, open: now.open, doneToday: doneToday(state, me) };
    for (const a of fresh) {
      const e = a.event;
      let next: Celebration | undefined;
      if (e.type === 'item.reply' && e.data.kind !== 'internal') next = celebrationFor('reply', prev, after);
      else if (e.type === 'item.move' && e.data.column === 'Done') {
        const it = state.items.get(e.item);
        next = celebrationFor('done', prev, after, { title: it?.title, points: it?.source === 'SD' && it.priority ? pointsPreview(state, it).worth : undefined });
      } else if (e.type === 'ask.update' && e.data.status === 'done') {
        const ask = state.asks?.find((x) => x.id === e.data.id);
        next = celebrationFor('helped', prev, after, { helped: findPerson(state.config, ask?.from)?.name });
      }
      if (!next) continue;
      if (next.key && already(me, next.key)) next = { ...next, size: 'medium' };
      const rank = { small: 0, medium: 1, big: 2 };
      if (!c || rank[next.size] > rank[c.size]) c = next;
    }
    if (!c) return;
    if (c.key && c.size === 'big') mark(me, c.key);
    setShown({ ...c, id: Date.now(), confetti: pref === 'on' && !reducedMotion() && c.size !== 'small' });
  }, [state, me, viewAs, readOnly]);

  useEffect(() => {
    if (!shown) return;
    const t = setTimeout(() => setShown(undefined), shown.size === 'big' ? 5200 : shown.size === 'medium' ? 3200 : 2400);
    return () => clearTimeout(t);
  }, [shown]);

  if (!shown) return null;
  return (
    <>
      {shown.confetti && <Confetti key={shown.id} big={shown.size === 'big'} />}
      <div className={`cele cele-${shown.size}`} role="status" aria-live="polite" onClick={() => setShown(undefined)}>
        <span className="cele-badge" aria-hidden><Burst /><Icon name={shown.size === 'small' ? 'check' : 'star'} size={shown.size === 'big' ? 28 : 18} /></span>
        <span className="cele-text">
          <strong>{shown.title}</strong>
          {shown.sub && <span>{shown.sub}</span>}
        </span>
      </div>
    </>
  );
}

/** Rays behind the badge: a quick "pop". */
function Burst() {
  return (
    <svg className="cele-burst" viewBox="0 0 100 100" aria-hidden>
      {Array.from({ length: 12 }, (_, i) => (
        <line key={i} x1="50" y1="14" x2="50" y2="2" transform={`rotate(${i * 30} 50 50)`} />
      ))}
    </svg>
  );
}

/** Theme-coloured confetti on a canvas over the page. No library; gone in under two seconds. */
function Confetti({ big }: { big: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const cv = ref.current;
    const ctx = cv?.getContext('2d');
    if (!cv || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = window.innerWidth, H = window.innerHeight;
    cv.width = W * dpr; cv.height = H * dpr; ctx.scale(dpr, dpr);
    const css = getComputedStyle(document.documentElement);
    const colours = ['--accent', '--b-project', '--b-maintenance', '--b-support', '--success', '--warn'].map((v) => css.getPropertyValue(v).trim()).filter(Boolean);
    const n = big ? 160 : 60;
    const ox = W / 2, oy = big ? H * 0.32 : H - 120;
    const parts = Array.from({ length: n }, () => {
      const a = (big ? -Math.PI / 2 : -Math.PI / 2) + (Math.random() - 0.5) * (big ? Math.PI * 1.4 : Math.PI * 0.9);
      const s = (big ? 9 : 7) + Math.random() * (big ? 9 : 5);
      return { x: ox, y: oy, vx: Math.cos(a) * s, vy: Math.sin(a) * s, r: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.4, w: 6 + Math.random() * 6, h: 4 + Math.random() * 4, c: colours[(Math.random() * colours.length) | 0] || '#4f5ff0', round: Math.random() < 0.3 };
    });
    const start = performance.now();
    const life = big ? 2200 : 1500;
    let raf = 0;
    const tick = (t: number) => {
      const k = (t - start) / life;
      ctx.clearRect(0, 0, W, H);
      if (k >= 1) return;
      ctx.globalAlpha = k > 0.7 ? 1 - (k - 0.7) / 0.3 : 1;
      for (const p of parts) {
        p.vy += 0.32; p.vx *= 0.985; p.vy *= 0.985; p.x += p.vx; p.y += p.vy; p.r += p.vr;
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.fillStyle = p.c;
        if (p.round) { ctx.beginPath(); ctx.arc(0, 0, p.h / 2, 0, Math.PI * 2); ctx.fill(); } else ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * Math.abs(Math.cos(p.r)) + 1);
        ctx.restore();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [big]);
  return <canvas ref={ref} className="cele-confetti" aria-hidden />;
}

/** "Requester updates today: 4 of 6" ring on My work. Turns into "All caught up" when nothing's owed. */
export function UpdatesRing() {
  const { state, me } = useHub();
  const u = updatesToday(state, me);
  if (!u.total) return null;
  const pct = u.sent / u.total;
  const done = u.owed === 0;
  const r = 15, C = 2 * Math.PI * r;
  return (
    <div className={`upd-ring${done ? ' done' : ''}`} role="img" aria-label={done ? `All caught up: ${u.sent} requester updates sent today` : `Requester updates today: ${u.sent} of ${u.total}`}>
      <svg viewBox="0 0 36 36" width="36" height="36" aria-hidden>
        <circle cx="18" cy="18" r={r} className="track" />
        <circle cx="18" cy="18" r={r} className="fill" strokeDasharray={`${C * pct} ${C}`} transform="rotate(-90 18 18)" />
        {done && <path d="M12 18.5l4 4 8-9" className="tick" />}
      </svg>
      <span>
        <strong>{done ? 'All caught up' : `${u.sent} of ${u.total}`}</strong>
        <span className="muted small">{done ? `${u.sent} requester update${u.sent === 1 ? '' : 's'} today` : `requester updates today · ${u.owed} to go`}</span>
      </span>
    </div>
  );
}

/** Setting: celebrations on / calm / off (this PC). */
export function CelebratePrefControl() {
  const { me } = useHub();
  const [v, setV] = useState<CelebratePref>(() => getCelebratePref(me));
  const opts: [CelebratePref, string][] = [['on', 'On'], ['calm', 'Calm (no confetti)'], ['off', 'Off']];
  return (
    <div className="ap-mode">
      <span className="field-label">Celebrations</span>
      <div className="seg" role="radiogroup" aria-label="Celebrations">
        {opts.map(([k, label]) => (
          <button key={k} role="radio" aria-checked={v === k} onClick={() => { setV(k); setCelebratePref(me, k); }}>{label}</button>
        ))}
      </div>
    </div>
  );
}
