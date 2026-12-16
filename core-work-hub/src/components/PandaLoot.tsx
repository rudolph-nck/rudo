// Original vector loot art and display components.
import { LOOT, LOOT_ORDER, type JunkKind, type LootKind } from '../model/pandaLoot';
export { LOOT, LOOT_ORDER, lootForClose, type JunkKind, type LootKind } from '../model/pandaLoot';

export function Junk({ x, y, kind, color }: { x: number; y: number; kind: JunkKind; color: string }) {
  const art = (() => {
    switch (kind) {
      case 'banana':
        return <g stroke="#8b642f" strokeWidth="1.2" strokeLinejoin="round">
          <path d="M-1 -13 Q-16 -13 -15 2 Q-13 10 -3 10 Q-9 3 -5 -4 L1 1 Q-3 9 1 13 Q8 10 7 1 Q15 3 17 -3 Q8 -4 4 -10 L3 -16 Z" fill={color} />
          <path d="M-1 -13 L3 -16 L4 -12" stroke="#68543b" strokeWidth="2.4" />
        </g>;
      case 'fish':
        return <g fill={color} stroke="#64727b" strokeWidth="1.2" strokeLinejoin="round">
          <path d="M-15 0 Q-11 -10 -3 -7 L-3 7 Q-11 10 -15 0 Z M12 0 L18 -7 L18 7 Z"/>
          <path d="M-3 0 H13 M1 0 L-1 -6 M1 0 L-1 6 M6 0 L4 -5 M6 0 L4 5 M10 0 L9 -4 M10 0 L9 4" fill="none" stroke={color} strokeWidth="2.3" strokeLinecap="round"/>
          <circle cx="-10" cy="-2" r="1.5" fill="#2a2c33" stroke="none"/>
        </g>;
      case 'pizza':
        return <g transform="rotate(-16)" stroke="#a36737" strokeLinejoin="round">
          <path d="M-15 -9 Q0 -17 15 -9 L2 13 Q0 9 -3 12 Z" fill="#f6d475" strokeWidth="1.2"/>
          <path d="M-15 -9 Q0 -17 15 -9" fill="none" stroke={color} strokeWidth="5" strokeLinecap="round"/>
          <g fill="#bd5944" stroke="none"><circle cx="-6" cy="-5" r="3"/><circle cx="5" cy="-3" r="3"/><circle cx="1" cy="5" r="2.5"/></g>
        </g>;
      case 'wrapper':
        return <g transform="rotate(12)" stroke="#543b74" strokeWidth="1.1" strokeLinejoin="round">
          <path d="M-18 -7 L-12 -4 H12 L18 -8 L16 0 L18 7 L12 4 H-12 L-18 7 L-16 0 Z" fill={color}/>
          <rect x="-10" y="-5" width="20" height="10" rx="3" fill="#d3b9e9"/>
          <path d="M-6 0 H6" stroke="#fff" strokeOpacity=".7" strokeWidth="2"/>
        </g>;
      case 'shiny':
        return <g transform="rotate(-32)" stroke="#61818d" strokeWidth="1.2">
          <ellipse cx="0" cy="-8" rx="5.8" ry="8" fill={color}/>
          <rect x="-2" y="-1" width="4" height="17" rx="2" fill={color}/>
          <path d="M-3 -12 Q0 -15 3 -11" stroke="#fff" fill="none" strokeLinecap="round"/>
          <path d="M10 -14 L12 -10 L16 -8 L12 -6 L10 -2 L8 -6 L4 -8 L8 -10 Z" fill="#fff2b5" stroke="none"/>
        </g>;
      case 'can':
        return <g transform="rotate(14)">
          <path d="M-8 -10 Q-1 -13 8 -10 L6 -2 L8 5 L6 10 H-6 L-8 4 L-5 -2 Z" fill={color}/>
          <ellipse cy="-10" rx="7.5" ry="2.5" fill="#cad0d5"/>
          <ellipse cy="-10" rx="2.3" ry="1" fill="#626972"/>
          <path d="M-6 -2 H6 L7 3 H-7 Z" fill="#fff" opacity=".55"/>
        </g>;
      case 'bag':
        return <g>
          <ellipse rx="17" ry="14" fill={color}/>
          <path d="M-4 -13 L0 -19 L4 -13 Z" fill={color}/>
          <ellipse cx="-5" cy="-4" rx="5" ry="3" fill="#fff" opacity=".12"/>
        </g>;
      case 'box':
        return <g transform="rotate(-8)">
          <rect x="-16" y="-10" width="32" height="20" rx="2" fill={color}/>
          <path d="M-16 -4 H16" stroke="#000" strokeOpacity=".15"/>
        </g>;
    }
  })();
  return <g transform={`translate(${x} ${y})`}>{art}</g>;
}

export function LootIcon({ kind }: { kind: LootKind }) {
  return <svg className="panda-loot-icon" viewBox="-23 -23 46 46" aria-hidden="true"><Junk x={0} y={0} kind={kind} color={LOOT[kind].color} /></svg>;
}

export function LootGuide() {
  return <div className="panda-loot-guide" aria-label="Trash treasures">
    {LOOT_ORDER.map(kind => <div key={kind} className="panda-loot-item" title={LOOT[kind].meaning}>
      <LootIcon kind={kind} />
      <span><strong>{LOOT[kind].label}</strong><small>{LOOT[kind].meaning}</small></span>
    </div>)}
  </div>;
}
