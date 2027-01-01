// The small built-in pictures on the player: simple shapes drawn here, chosen by system or kind of work.
// Decoration only (aria-hidden): the words beside them always say what the item is.
import type { ReactNode } from 'react';
import type { ArtKey } from '../../model/player';

const S = { fill: 'none', stroke: 'currentColor', strokeWidth: 4, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
const soft = { fill: 'currentColor', opacity: 0.18, stroke: 'none' } as const;
const dot = { fill: 'var(--pl-accent)', stroke: 'none' } as const;

const ART: Record<ArtKey, ReactNode> = {
  printer: <><rect x="30" y="18" width="40" height="22" rx="3" {...soft} /><path d="M30 40V18h40v22" {...S} /><rect x="18" y="40" width="64" height="30" rx="6" {...S} /><path d="M32 60h36v22H32z" {...S} /><circle cx="70" cy="51" r="3.5" {...dot} /></>,
  network: <><circle cx="50" cy="50" r="30" {...soft} /><circle cx="50" cy="24" r="8" {...S} /><circle cx="24" cy="72" r="8" {...S} /><circle cx="76" cy="72" r="8" {...S} /><path d="M46 31L29 65M54 31l17 34M32 72h36" {...S} /><circle cx="50" cy="24" r="3" {...dot} /></>,
  server: <><rect x="20" y="18" width="60" height="64" rx="8" {...soft} /><rect x="20" y="18" width="60" height="18" rx="5" {...S} /><rect x="20" y="41" width="60" height="18" rx="5" {...S} /><rect x="20" y="64" width="60" height="18" rx="5" {...S} /><circle cx="31" cy="27" r="3" {...dot} /><circle cx="31" cy="50" r="3" {...dot} /><circle cx="31" cy="73" r="3" {...dot} /><path d="M44 27h26M44 50h26M44 73h26" {...S} strokeWidth={3} /></>,
  mail: <><rect x="16" y="26" width="68" height="48" rx="8" {...soft} /><rect x="16" y="26" width="68" height="48" rx="8" {...S} /><path d="M18 32l32 24 32-24" {...S} /><circle cx="78" cy="28" r="7" {...dot} /></>,
  people: <><circle cx="50" cy="52" r="32" {...soft} /><circle cx="50" cy="38" r="12" {...S} /><path d="M26 80c2-14 12-21 24-21s22 7 24 21" {...S} /><circle cx="76" cy="30" r="5" {...dot} /></>,
  phone: <><rect x="32" y="14" width="36" height="72" rx="8" {...soft} /><rect x="32" y="14" width="36" height="72" rx="8" {...S} /><path d="M44 24h12" {...S} strokeWidth={3} /><circle cx="50" cy="74" r="3.5" {...dot} /></>,
  shield: <><path d="M50 14l28 10v22c0 20-12 32-28 40-16-8-28-20-28-40V24z" {...soft} /><path d="M50 14l28 10v22c0 20-12 32-28 40-16-8-28-20-28-40V24z" {...S} /><path d="M38 50l9 9 16-18" {...S} stroke="var(--pl-accent)" /></>,
  backup: <><ellipse cx="50" cy="28" rx="28" ry="10" {...soft} /><ellipse cx="50" cy="28" rx="28" ry="10" {...S} /><path d="M22 28v44c0 5.5 12.500 10 28 10s28-4.500 28-10V28" {...S} /><path d="M22 50c0 5.500 12.500 10 28 10s28-4.500 28-10" {...S} /><circle cx="68" cy="70" r="3.5" {...dot} /></>,
  laptop: <><rect x="24" y="24" width="52" height="36" rx="5" {...soft} /><rect x="24" y="24" width="52" height="36" rx="5" {...S} /><path d="M14 72h72l-6-12H20z" {...S} /><path d="M40 42l7 7 13-14" {...S} stroke="var(--pl-accent)" /></>,
  folder: <><path d="M16 30a6 6 0 0 1 6-6h18l8 9h30a6 6 0 0 1 6 6v33a6 6 0 0 1-6 6H22a6 6 0 0 1-6-6z" {...soft} /><path d="M16 30a6 6 0 0 1 6-6h18l8 9h30a6 6 0 0 1 6 6v33a6 6 0 0 1-6 6H22a6 6 0 0 1-6-6z" {...S} /><path d="M32 56h36" {...S} stroke="var(--pl-accent)" /></>,
  project: <><rect x="16" y="18" width="68" height="64" rx="8" {...soft} /><path d="M26 34h26M26 50h40M26 66h20" {...S} strokeWidth={7} /><circle cx="74" cy="66" r="5" {...dot} /></>,
  upkeep: <><circle cx="50" cy="50" r="30" {...soft} /><circle cx="50" cy="50" r="11" {...S} /><path d="M50 16v10M50 74v10M16 50h10M74 50h10M26 26l7 7M67 67l7 7M74 26l-7 7M33 67l-7 7" {...S} /><circle cx="50" cy="50" r="3.500" {...dot} /></>,
  ticket: <><path d="M16 32a6 6 0 0 1 6-6h56a6 6 0 0 1 6 6v9a9 9 0 0 0 0 18v9a6 6 0 0 1-6 6H22a6 6 0 0 1-6-6v-9a9 9 0 0 0 0-18z" {...soft} /><path d="M16 32a6 6 0 0 1 6-6h56a6 6 0 0 1 6 6v9a9 9 0 0 0 0 18v9a6 6 0 0 1-6 6H22a6 6 0 0 1-6-6v-9a9 9 0 0 0 0-18z" {...S} /><path d="M38 44h24M38 56h14" {...S} stroke="var(--pl-accent)" /></>,
};

export function Art({ kind, size = 100 }: { kind: ArtKey; size?: number }) {
  return (
    <span className="pl-art" style={{ width: size, height: size }} aria-hidden="true">
      <svg viewBox="0 0 100 100" width="100%" height="100%">{ART[kind]}</svg>
    </span>
  );
}
