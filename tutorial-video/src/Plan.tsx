import React from "react";
import { AbsoluteFill, Audio, Img, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig, Easing } from "remotion";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow/700.css";
import "@fontsource/barlow-condensed/700.css";
import "@fontsource/ibm-plex-mono/600.css";
import { PLAN, type PlanScene } from "./planScript";

export type PlanProps = { durations: number[] };

// ---------- palette ----------
const C = {
  ink: "#17222D",
  muted: "#5B6B7A",
  paper: "#F6F3EC",
  board: "#E9DCD6",
  membrane: "#C8483F",
  tile: "#FFFFFF",
  grout: "#B9BEC4",
  cut: "#F6D7A8",
  bad: "#D63B33",
  good: "#1E9B57",
  accent: "#1B5FD1",
  tape: "#F4C20D",
  wood: "#D9A86C",
  niche: "#BFD5EE",
  tub: "#FBFBFB",
};
const MONO = "IBM Plex Mono";
const COND = "Barlow Condensed";

// ---------- example wall numbers (from the guide's layout math) ----------
const W = 60; // back wall width
const H = 80; // tub low spot to ceiling
const T = 12; // tile height (landscape)
const TL = 24; // tile length
const G = 0.125; // joint
const Q = T + G; // row pitch
const P = TL + G; // tile pitch along a row
const GAP = 0.125; // caulk gap at the tub
const BOTTOM = 9.6; // bottom cut
const LEDGER = GAP + BOTTOM + G; // 9.85
const ROWS = 5; // full rows
const TOP = H - (LEDGER + ROWS * Q); // ~9.52
const NICHE_ROW = 2; // 0-based full row index -> 34.1
const NICHE_SILL = LEDGER + NICHE_ROW * Q; // 34.1
const NICHE_H = T; // 12
const NICHE_W = TL; // 24
const LAYER = 1.125; // board + thinset + tile
const NICHE_L_CENTER = (W - NICHE_W) / 2; // 18
const NICHE_L_BEST = 15.875;

const clamp = { extrapolateLeft: "clamp", extrapolateRight: "clamp" } as const;
const ease = (f: number, a: number, b: number) => interpolate(f, [a, b], [0, 1], { ...clamp, easing: Easing.inOut(Easing.cubic) });

const fr = (x: number) => {
  const whole = Math.floor(x + 1e-9);
  let n = Math.round((x - whole) * 16);
  let w = whole;
  if (n === 16) { w += 1; n = 0; }
  if (!n) return `${w}″`;
  let d = 16;
  while (n % 2 === 0) { n /= 2; d /= 2; }
  return w ? `${w}-${n}/${d}″` : `${n}/${d}″`;
};

// ---------- geometry of the tile grid ----------
type Piece = { x0: number; x1: number; y0: number; y1: number; cut: boolean; row: number };
// Row k (0 = bottom cut row, 1..5 full rows, 6 = top cut row)
const rowBand = (k: number): [number, number] => {
  if (k === 0) return [GAP, GAP + BOTTOM];
  if (k <= ROWS) { const y = LEDGER + (k - 1) * Q; return [y, y + T]; }
  const y = LEDGER + ROWS * Q; return [y, H];
};
const rowPieces = (k: number, nicheL: number, width = W): Piece[] => {
  const [y0, y1] = rowBand(k);
  // the niche row (k = NICHE_ROW + 1) has a joint at nicheL; others shift by thirds
  const shift = ((((k - (NICHE_ROW + 1)) % 3) + 3) % 3) * (P / 3);
  let x = nicheL + shift;
  x -= Math.ceil(x / P) * P;
  const out: Piece[] = [];
  for (; x < width; x += P) {
    const a = Math.max(0, x), b = Math.min(width, x + TL);
    if (b > a + 0.01) out.push({ x0: a, x1: b, y0, y1, cut: b - a < TL - 0.01 || k === 0 || k === ROWS + 1, row: k });
  }
  return out;
};
const allPieces = (nicheL: number) => {
  const out: Piece[] = [];
  for (let k = 0; k <= ROWS + 1; k++) out.push(...rowPieces(k, nicheL));
  return out;
};
const isNiche = (p: Piece, nicheL: number) => p.row === NICHE_ROW + 1 && Math.abs(p.x0 - nicheL) < 0.05;

// ---------- drawing helpers ----------
type Frame = { ox: number; oy: number; s: number };
const mk = (fx: Frame) => ({ X: (x: number) => fx.ox + x * fx.s, Y: (y: number) => fx.oy - y * fx.s });

const Label: React.FC<{ x: number; y: number; children: React.ReactNode; size?: number; color?: string; anchor?: "start" | "middle" | "end"; mono?: boolean; weight?: number; opacity?: number; bg?: boolean }> = ({ x, y, children, size = 26, color = C.ink, anchor = "middle", mono = true, weight = 600, opacity = 1, bg }) => (
  <g opacity={opacity}>
    {bg ? (
      <text x={x} y={y} fontFamily={mono ? MONO : "Barlow"} fontSize={size} fontWeight={weight} textAnchor={anchor} dominantBaseline="middle" stroke={C.paper} strokeWidth={8} strokeLinejoin="round" fill="none">{children}</text>
    ) : null}
    <text x={x} y={y} fontFamily={mono ? MONO : "Barlow"} fontSize={size} fontWeight={weight} textAnchor={anchor} dominantBaseline="middle" fill={color}>{children}</text>
  </g>
);

// Dimension line that grows in with progress t (0..1)
const Dim: React.FC<{ x1: number; y1: number; x2: number; y2: number; t: number; label: string; color?: string; off?: number; size?: number; at?: number }> = ({ x1, y1, x2, y2, t, label, color = C.accent, off = 0, size = 26, at = 0.5 }) => {
  if (t <= 0) return null;
  const mx = (x1 + x2) / 2, my = (y1 + y2) / 2;
  const lx = x1 + (x2 - x1) * at, ly = y1 + (y2 - y1) * at;
  const hx1 = mx + (x1 - mx) * t, hy1 = my + (y1 - my) * t, hx2 = mx + (x2 - mx) * t, hy2 = my + (y2 - my) * t;
  const vert = Math.abs(x1 - x2) < 1;
  const tick = 10;
  return (
    <g>
      <line x1={hx1} y1={hy1} x2={hx2} y2={hy2} stroke={color} strokeWidth={3} />
      {vert ? (
        <>
          <line x1={hx1 - tick} y1={hy1} x2={hx1 + tick} y2={hy1} stroke={color} strokeWidth={3} />
          <line x1={hx2 - tick} y1={hy2} x2={hx2 + tick} y2={hy2} stroke={color} strokeWidth={3} />
        </>
      ) : (
        <>
          <line x1={hx1} y1={hy1 - tick} x2={hx1} y2={hy1 + tick} stroke={color} strokeWidth={3} />
          <line x1={hx2} y1={hy2 - tick} x2={hx2} y2={hy2 + tick} stroke={color} strokeWidth={3} />
        </>
      )}
      <Label x={vert ? lx + off : lx} y={vert ? ly : ly + off} color={color} opacity={interpolate(t, [0.6, 1], [0, 1], clamp)} bg size={size}>{label}</Label>
    </g>
  );
};

const Tub: React.FC<{ X: (x: number) => number; Y: (y: number) => number; x0: number; x1: number; tiltPx?: number }> = ({ X, Y, x0, x1, tiltPx = 0 }) => (
  <g>
    <path d={`M ${X(x0)} ${Y(0)} L ${X(x1)} ${Y(0) - tiltPx} L ${X(x1)} ${Y(-15)} L ${X(x0)} ${Y(-15)} Z`} fill={C.tub} stroke={C.ink} strokeWidth={3} />
    <path d={`M ${X(x0) + 14} ${Y(-2.2)} L ${X(x1) - 14} ${Y(-2.2) - tiltPx} `} stroke="#D9DDE1" strokeWidth={4} />
    <Label x={(X(x0) + X(x1)) / 2} y={Y(-9)} color={C.muted} size={24} mono={false} weight={700}>TUB</Label>
  </g>
);

const WallBase: React.FC<{ X: (x: number) => number; Y: (y: number) => number; w?: number; h?: number; fill?: string }> = ({ X, Y, w = W, h = H, fill = C.membrane }) => (
  <g>
    <rect x={X(0)} y={Y(h)} width={X(w) - X(0)} height={Y(0) - Y(h)} fill={fill} opacity={0.88} />
    <rect x={X(0)} y={Y(h)} width={X(w) - X(0)} height={Y(0) - Y(h)} fill="none" stroke={C.ink} strokeWidth={3} />
    <line x1={X(-4)} y1={Y(h)} x2={X(w + 4)} y2={Y(h)} stroke={C.ink} strokeWidth={6} />
    <Label x={X(w / 2)} y={Y(h) - 22} size={22} color={C.muted} mono={false} weight={700}>CEILING</Label>
  </g>
);

const Veins: React.FC<{ x: number; y: number; w: number; h: number; seed: number }> = ({ x, y, w, h, seed }) => {
  const r = (n: number) => { const v = Math.sin(seed * 12.9898 + n * 78.233) * 43758.5453; return v - Math.floor(v); };
  const y1 = y + h * (0.2 + r(1) * 0.6), y2 = y + h * (0.2 + r(2) * 0.6);
  return <path d={`M ${x} ${y1} C ${x + w * 0.35} ${y1 - h * 0.3}, ${x + w * 0.6} ${y2 + h * 0.3}, ${x + w} ${y2}`} stroke="#D3D7DC" strokeWidth={2} fill="none" />;
};

const Pieces: React.FC<{ X: (x: number) => number; Y: (y: number) => number; pieces: Piece[]; nicheL?: number; reveal?: number; highlight?: (p: Piece) => string | null; cutTint?: boolean }> = ({ X, Y, pieces, nicheL, reveal = 1, highlight, cutTint = true }) => (
  <g>
    {pieces.map((p, i) => {
      const order = p.row / (ROWS + 2);
      const o = interpolate(reveal, [order, order + 0.18], [0, 1], clamp);
      if (o <= 0) return null;
      const niche = nicheL !== undefined && isNiche(p, nicheL);
      const hl = highlight ? highlight(p) : null;
      const x = X(p.x0) + 1.5, y = Y(p.y1) + 1.5, w = X(p.x1) - X(p.x0) - 3, h = Y(p.y0) - Y(p.y1) - 3;
      return (
        <g key={i} opacity={o}>
          <rect x={x} y={y} width={w} height={h} fill={niche ? C.niche : hl ? hl : p.cut && cutTint ? C.cut : C.tile} stroke={C.grout} strokeWidth={2} />
          {!niche && !hl ? <Veins x={x} y={y} w={w} h={h} seed={i + 3} /> : null}
          {niche ? (
            <g>
              {Array.from({ length: 12 }).map((_, k) => (
                <line key={k} x1={x + (w * (k + 1)) / 13} y1={y + 6} x2={x + (w * (k + 1)) / 13} y2={y + h - 6} stroke="#9DB8D8" strokeWidth={1.5} />
              ))}
              <Label x={x + w / 2} y={y + h / 2} size={24} color={C.accent} mono={false} weight={700} bg>NICHE</Label>
            </g>
          ) : null}
        </g>
      );
    })}
  </g>
);

const Check: React.FC<{ x: number; y: number; ok: boolean; size?: number; o?: number }> = ({ x, y, ok, size = 34, o = 1 }) => (
  <g opacity={o} transform={`translate(${x},${y})`}>
    <circle r={size / 2} fill={ok ? C.good : C.bad} />
    {ok ? (
      <path d={`M ${-size * 0.22} 0 L ${-size * 0.05} ${size * 0.18} L ${size * 0.25} ${-size * 0.18}`} stroke="#fff" strokeWidth={4.5} fill="none" strokeLinecap="round" strokeLinejoin="round" />
    ) : (
      <path d={`M ${-size * 0.18} ${-size * 0.18} L ${size * 0.18} ${size * 0.18} M ${size * 0.18} ${-size * 0.18} L ${-size * 0.18} ${size * 0.18}`} stroke="#fff" strokeWidth={4.5} strokeLinecap="round" />
    )}
  </g>
);

const Note: React.FC<{ x: number; y: number; lines: string[]; o: number; color?: string; w?: number }> = ({ x, y, lines, o, color = C.ink, w = 420 }) => (
  <g opacity={o} transform={`translate(${x},${y + (1 - o) * 14})`}>
    <rect x={0} y={0} width={w} height={22 + lines.length * 40} rx={14} fill="#fff" stroke={color} strokeWidth={3} />
    {lines.map((l, i) => (
      <text key={i} x={20} y={38 + i * 40} fontFamily={i === 0 ? "Barlow" : MONO} fontWeight={i === 0 ? 700 : 600} fontSize={i === 0 ? 30 : 27} fill={i === 0 ? color : C.ink}>{l}</text>
    ))}
  </g>
);

// Diagram canvas: 1260 x 960 px, placed right of the text column
const DW = 1260, DH = 960;
const elev: Frame = { ox: 150, oy: 820, s: 9.2 }; // wall 60x80 -> 552 x 736 px

// ---------- diagrams ----------
const Intro: React.FC<{ f: number; d: number }> = ({ f }) => {
  const { X, Y } = mk(elev);
  const reveal = ease(f, 10, 150);
  return (
    <g>
      <WallBase X={X} Y={Y} />
      <Pieces X={X} Y={Y} pieces={allPieces(NICHE_L_BEST)} nicheL={NICHE_L_BEST} reveal={reveal} cutTint={false} />
      <Tub X={X} Y={Y} x0={-6} x1={66} />
      <Note x={X(W) + 40} y={Y(14)} lines={["1. Where row one starts"]} o={ease(f, 160, 185)} color={C.accent} w={370} />
      <Note x={X(W) + 40} y={Y(44)} lines={["2. Where the niche sits"]} o={ease(f, 200, 225)} color={C.accent} w={370} />
      <Note x={X(W) + 40} y={Y(76)} lines={["3. Where the cuts land"]} o={ease(f, 240, 265)} color={C.accent} w={370} />
      <Label x={X(W / 2)} y={Y(-15) + 46} size={24} color={C.muted} opacity={ease(f, 270, 300)}>EXAMPLE: 60″ WIDE · 80″ TO CEILING</Label>
    </g>
  );
};

const Measure: React.FC<{ f: number; d: number }> = ({ f }) => {
  const { X, Y } = mk(elev);
  const ws: [number, string][] = [[6, "60″"], [40, "60-1/8″"], [74, "59-7/8″"]];
  const hs: [number, string][] = [[6, "80-1/8″"], [30, "80″"], [54, "80-1/4″"]];
  return (
    <g>
      <WallBase X={X} Y={Y} />
      <Tub X={X} Y={Y} x0={-6} x1={66} />
      {ws.map(([y, l], i) => (
        <Dim key={`w${i}`} x1={X(0)} y1={Y(y)} x2={X(W)} y2={Y(y)} t={ease(f, 40 + i * 45, 75 + i * 45)} label={l} color={C.tape} at={0.65} />
      ))}
      {hs.map(([x, l], i) => (
        <Dim key={`h${i}`} x1={X(x)} y1={Y(0)} x2={X(x)} y2={Y(H)} t={ease(f, 200 + i * 45, 235 + i * 45)} label={l} color={C.accent} at={0.3} />
      ))}
      <Note x={X(W) + 40} y={Y(70)} lines={["Write down all 6", "W: 60 · 60-1/8 · 59-7/8", "H: 80-1/8 · 80 · 80-1/4"]} o={ease(f, 360, 390)} w={450} />
      <Label x={X(W) + 230} y={Y(30)} size={24} color={C.muted} mono={false} weight={700} opacity={ease(f, 20, 40)}>RED = WATERPROOFED BOARD</Label>
    </g>
  );
};

const LowSpot: React.FC<{ f: number; d: number }> = ({ f }) => {
  const fx: Frame = { ox: 150, oy: 640, s: 15 };
  const { X, Y } = mk(fx);
  const tilt = 22; // exaggerated px rise from left to right
  const lv = ease(f, 20, 60);
  const bubble = interpolate(f, [60, 110], [0, 1], clamp);
  const mark = ease(f, 140, 170);
  const rimY = (x: number) => Y(0) - (tilt * x) / W;
  return (
    <g>
      <rect x={X(0)} y={Y(26)} width={X(W) - X(0)} height={Y(0) - Y(26)} fill={C.membrane} opacity={0.88} />
      <Tub X={X} Y={Y} x0={-3} x1={W + 3} tiltPx={tilt} />
      {/* level on the rim */}
      <g opacity={lv} transform={`translate(0, ${(1 - lv) * -60})`}>
        <g transform={`rotate(${(-Math.atan2(tilt, X(W) - X(0)) * 180) / Math.PI}, ${X(30)}, ${rimY(30)})`}>
          <rect x={X(6)} y={rimY(30) - 40} width={X(54) - X(6)} height={36} rx={6} fill={C.tape} stroke={C.ink} strokeWidth={3} />
          <rect x={X(28)} y={rimY(30) - 34} width={X(32) - X(28)} height={24} rx={10} fill="#CDEFC4" stroke={C.ink} strokeWidth={2} />
          <circle cx={X(30) + bubble * (X(31.4) - X(30))} cy={rimY(30) - 22} r={8} fill="#fff" stroke={C.ink} strokeWidth={2} />
        </g>
      </g>
      <Label x={X(46)} y={rimY(46) - 90} size={26} color={C.ink} opacity={ease(f, 90, 110)} mono={false} weight={700}>bubble drifts to the HIGH end →</Label>
      {/* low spot mark */}
      <g opacity={mark}>
        <line x1={X(2)} y1={rimY(2) - 6} x2={X(2)} y2={Y(10)} stroke={C.ink} strokeWidth={4} />
        <path d={`M ${X(2) - 14} ${Y(10)} L ${X(2) + 14} ${Y(10)}`} stroke={C.ink} strokeWidth={5} />
        <Label x={X(2) + 22} y={Y(12.5)} anchor="start" size={30} color={C.ink} mono={false} weight={700} bg>LOW SPOT · measure up from here</Label>
      </g>
      <Label x={X(W / 2)} y={Y(-15) + 50} size={22} color={C.muted} opacity={ease(f, 20, 40)}>(tilt exaggerated so you can see it)</Label>
    </g>
  );
};

const FullStart: React.FC<{ f: number; d: number }> = ({ f }) => {
  const { X, Y } = mk(elev);
  const tilt = 14;
  const ang = (-Math.atan2(tilt, X(W) - X(0)) * 180) / Math.PI;
  const n = 6;
  const shown = interpolate(f, [20, 200], [0, n], clamp);
  const topY = GAP + n * Q; // 72.875
  return (
    <g>
      <WallBase X={X} Y={Y} />
      <defs><clipPath id="wallclip"><rect x={X(0)} y={Y(H)} width={W * elev.s} height={H * elev.s} /></clipPath></defs>
      <g clipPath="url(#wallclip)"><g transform={`rotate(${ang}, ${X(0)}, ${Y(0)})`}>
        {Array.from({ length: n }).map((_, k) => {
          const o = interpolate(shown, [k, k + 0.8], [0, 1], clamp);
          const y0 = GAP + k * Q;
          const pcs = rowPieces(k + 1, NICHE_L_CENTER);
          return (
            <g key={k} opacity={o}>
              {pcs.map((p, i) => (
                <rect key={i} x={X(p.x0) + 1.5} y={Y(y0 + T) + 1.5} width={X(p.x1) - X(p.x0) - 3} height={Y(y0) - Y(y0 + T) - 3} fill={C.tile} stroke={C.grout} strokeWidth={2} />
              ))}
            </g>
          );
        })}
      </g></g>
      {/* tapered top cut */}
      <path d={`M ${X(0)} ${Y(H) + 2} L ${X(W)} ${Y(H) + 2} L ${X(W)} ${Y(topY) - tilt - 2} L ${X(0)} ${Y(topY) - 2} Z`} fill={C.bad} opacity={0.35 * ease(f, 210, 240)} />
      <Tub X={X} Y={Y} x0={-6} x1={66} tiltPx={tilt} />
      <Check x={X(W) + 60} y={Y(40)} ok={false} o={ease(f, 120, 140)} />
      <Note x={X(W) + 90} y={Y(44)} lines={["Rows follow the tilt"]} o={ease(f, 120, 140)} color={C.bad} w={330} />
      <Check x={X(W) + 60} y={Y(76)} ok={false} o={ease(f, 240, 260)} />
      <Note x={X(W) + 90} y={Y(80)} lines={["Top cut = leftovers", "wedge-shaped, thin"]} o={ease(f, 240, 260)} color={C.bad} w={330} />
    </g>
  );
};

const Balance: React.FC<{ f: number; d: number }> = ({ f }) => {
  const fx: Frame = { ox: 110, oy: 820, s: 9.2 };
  const { X, Y } = mk(fx);
  const reveal = ease(f, 20, 200);
  const eq = (a: number) => ease(f, a, a + 25);
  return (
    <g>
      <WallBase X={X} Y={Y} />
      <Pieces X={X} Y={Y} pieces={allPieces(NICHE_L_BEST).filter((p) => p.row > 0 && p.row <= ROWS)} reveal={reveal} />
      <Pieces X={X} Y={Y} pieces={allPieces(NICHE_L_BEST).filter((p) => p.row === 0 || p.row === ROWS + 1)} reveal={ease(f, 300, 360)} />
      <Tub X={X} Y={Y} x0={-6} x1={66} />
      <Dim x1={X(W) + 40} y1={Y(LEDGER)} x2={X(W) + 40} y2={Y(LEDGER + T)} t={eq(40)} label="12-1/8″" off={78} size={24} />
      <Dim x1={X(W) + 40} y1={Y(LEDGER)} x2={X(W) + 40} y2={Y(LEDGER + ROWS * Q - G)} t={eq(140)} label="" />
      <Label x={X(W) + 60} y={Y(LEDGER + 2.5 * Q)} anchor="start" size={26} color={C.accent} opacity={eq(150)} bg>5 rows</Label>
      <Dim x1={X(W) + 40} y1={Y(GAP)} x2={X(W) + 40} y2={Y(GAP + BOTTOM)} t={eq(330)} label={fr(BOTTOM)} off={78} size={24} color={C.good} />
      <Dim x1={X(W) + 40} y1={Y(H - TOP)} x2={X(W) + 40} y2={Y(H)} t={eq(360)} label={fr(TOP)} off={78} size={24} color={C.good} />
      <Note x={X(W) + 170} y={Y(76)} w={440} o={eq(60)} lines={["The row math", "80″ − 1/8″ gap = 79-7/8″"]} />
      <Note x={X(W) + 170} y={Y(56)} w={440} o={eq(140)} lines={["5 full rows", "5 × 12-1/8″ = 60-5/8″"]} />
      <Note x={X(W) + 170} y={Y(36)} w={440} o={eq(260)} color={C.good} lines={["Split what's left", `bottom ${fr(BOTTOM)} · top ${fr(TOP)}`]} />
    </g>
  );
};

const Ledger: React.FC<{ f: number; d: number }> = ({ f }) => {
  // zoomed bottom stack on the left, unfolded 3 walls on the right
  const z: Frame = { ox: 120, oy: 420, s: 22 };
  const { X, Y } = mk(z);
  const step = (a: number) => ease(f, a, a + 25);
  const u: Frame = { ox: 440, oy: 920, s: 5.0 }; // unfolded: side 30 | back 60 | side 30
  const U = mk(u);
  const line = ease(f, 260, 330);
  const board = ease(f, 340, 380);
  return (
    <g>
      {/* zoomed stack */}
      <rect x={X(0)} y={Y(16)} width={X(12) - X(0)} height={Y(0) - Y(16)} fill={C.membrane} opacity={0.88} />
      <rect x={X(-1)} y={Y(0)} width={X(13) - X(-1)} height={Y(-4) - Y(0)} fill={C.tub} stroke={C.ink} strokeWidth={3} />
      <Label x={X(6)} y={Y(-2)} size={22} color={C.muted} mono={false} weight={700}>TUB RIM · LOW SPOT</Label>
      <rect x={X(0)} y={Y(GAP)} width={X(12) - X(0)} height={Y(0) - Y(GAP)} fill={C.bad} opacity={step(20)} />
      <Label x={X(12) + 20} y={Y(GAP / 2)} anchor="start" size={26} opacity={step(20)} bg>+ 1/8″ caulk gap</Label>
      <rect x={X(0)} y={Y(GAP + BOTTOM)} width={X(12) - X(0)} height={Y(GAP) - Y(GAP + BOTTOM)} fill={C.cut} stroke={C.grout} strokeWidth={2} opacity={step(70)} />
      <Label x={X(12) + 20} y={Y(GAP + BOTTOM / 2)} anchor="start" size={26} opacity={step(70)} bg>+ 9-5/8″ bottom cut</Label>
      <rect x={X(0)} y={Y(LEDGER)} width={X(12) - X(0)} height={Y(GAP + BOTTOM) - Y(LEDGER)} fill={C.grout} opacity={step(120)} />
      <Label x={X(12) + 20} y={Y(LEDGER) - 4} anchor="start" size={26} opacity={step(120)} bg>+ 1/8″ grout joint</Label>
      <line x1={X(-1)} y1={Y(LEDGER)} x2={X(13)} y2={Y(LEDGER)} stroke={C.accent} strokeWidth={4} strokeDasharray="12 8" opacity={step(170)} />
      <Label x={X(12) + 20} y={Y(LEDGER) - 52} anchor="start" size={34} color={C.accent} opacity={step(170)} bg>= 9-7/8″ ledger top</Label>
      {/* unfolded walls */}
      <g opacity={ease(f, 220, 250)}>
        {[0, 30, 90].map((x0, i) => (
          <g key={i}>
            <rect x={U.X(x0)} y={U.Y(H)} width={(i === 1 ? 60 : 30) * u.s} height={H * u.s} fill={C.membrane} opacity={0.88} stroke={C.ink} strokeWidth={2} />
            <Label x={U.X(x0 + (i === 1 ? 30 : 15))} y={U.Y(H) - 20} size={20} color={C.muted} mono={false} weight={700}>{["LEFT", "BACK", "RIGHT"][i]}</Label>
          </g>
        ))}
        <rect x={U.X(0)} y={U.Y(0)} width={120 * u.s} height={14} fill={C.tub} stroke={C.ink} strokeWidth={2} />
        <line x1={U.X(0)} y1={U.Y(LEDGER)} x2={U.X(0) + 120 * u.s * line} y2={U.Y(LEDGER)} stroke={C.accent} strokeWidth={4} />
        <rect x={U.X(0)} y={U.Y(LEDGER)} width={120 * u.s} height={2.5 * u.s} fill={C.tape} stroke={C.ink} strokeWidth={2} opacity={board} />
        <Label x={U.X(60)} y={U.Y(LEDGER) + 36} size={22} opacity={board} mono={false} weight={700} bg>LEDGER BOARD (temporary) · top edge on the line</Label>
        <g opacity={line}>
          <rect x={U.X(42)} y={U.Y(LEDGER) - 40} width={36 * u.s} height={22} rx={5} fill={C.tape} stroke={C.ink} strokeWidth={2} />
          <circle cx={U.X(60)} cy={U.Y(LEDGER) - 29} r={6} fill="#fff" stroke={C.ink} strokeWidth={2} />
        </g>
      </g>
    </g>
  );
};

const NicheHeight: React.FC<{ f: number; d: number }> = ({ f }) => {
  const { X, Y } = mk({ ...elev, ox: 270 });
  const marks = Array.from({ length: ROWS + 1 }).map((_, k) => LEDGER + k * Q);
  const lines = interpolate(f, [20, 180], [0, marks.length], clamp);
  const snap = ease(f, 290, 340);
  const ny = interpolate(snap, [0, 1], [36, NICHE_SILL]);
  const nicheO = ease(f, 220, 250);
  return (
    <g>
      <WallBase X={X} Y={Y} />
      <Tub X={X} Y={Y} x0={-6} x1={66} />
      {marks.map((y, k) => {
        const o = interpolate(lines, [k, k + 0.7], [0, 1], clamp);
        return (
          <g key={k} opacity={o}>
            <line x1={X(0)} y1={Y(y)} x2={X(W)} y2={Y(y)} stroke="#fff" strokeWidth={3} strokeDasharray="10 7" />
            <Label x={X(W) + 18} y={Y(y)} anchor="start" size={26} bg>{fr(y)}</Label>
          </g>
        );
      })}
      <g opacity={ease(f, 190, 215) * (1 - snap)}>
        <line x1={X(-2)} y1={Y(36)} x2={X(W + 2)} y2={Y(36)} stroke={C.ink} strokeWidth={2} strokeDasharray="4 6" />
        <Label x={X(0) - 14} y={Y(36)} anchor="end" size={22} color={C.muted} bg>chest ≈ 36″</Label>
      </g>
      <g opacity={nicheO}>
        <rect x={X(NICHE_L_BEST)} y={Y(ny + NICHE_H)} width={NICHE_W * elev.s} height={NICHE_H * elev.s} fill={C.niche} stroke={snap > 0.98 ? C.good : C.accent} strokeWidth={5} />
        <Label x={X(NICHE_L_BEST + NICHE_W / 2)} y={Y(ny + NICHE_H / 2)} size={26} color={C.accent} mono={false} weight={700}>24″ × 12″ NICHE</Label>
      </g>
      <g opacity={ease(f, 345, 370)}>
        <Label x={X(0) - 14} y={Y(NICHE_SILL)} anchor="end" size={24} color={C.good} bg>shelf {fr(NICHE_SILL)}</Label>
        <Label x={X(0) - 14} y={Y(NICHE_SILL + NICHE_H)} anchor="end" size={24} color={C.good} bg>top {fr(NICHE_SILL + NICHE_H)}</Label>
        <Check x={X(W) + 210} y={Y(NICHE_SILL + NICHE_H / 2)} ok />
        <Label x={X(W) + 240} y={Y(NICHE_SILL + NICHE_H / 2)} anchor="start" size={26} color={C.good} mono={false} weight={700}>on grout lines</Label>
      </g>
    </g>
  );
};

const NicheSlide: React.FC<{ f: number; d: number }> = ({ f, d }) => {
  const { X, Y } = mk(elev);
  const mv = ease(f, Math.round(d * 0.55), Math.round(d * 0.7));
  const L = interpolate(mv, [0, 1], [NICHE_L_CENTER, NICHE_L_BEST]);
  const pcs = allPieces(L);
  const thin = (p: Piece) => p.x1 - p.x0 < 3 ? C.bad : null;
  const smallest = (L0: number) => Math.min(...allPieces(L0).filter((p) => !isNiche(p, L0)).map((p) => p.x1 - p.x0));
  const showBad = ease(f, 90, 120);
  return (
    <g>
      <WallBase X={X} Y={Y} />
      <Pieces X={X} Y={Y} pieces={pcs} nicheL={L} highlight={(p) => (showBad > 0.5 ? thin(p) : null)} />
      <Tub X={X} Y={Y} x0={-6} x1={66} />
      {/* the niche's left joint */}
      <line x1={X(L)} y1={Y(NICHE_SILL) + 10} x2={X(L)} y2={Y(NICHE_SILL + NICHE_H) - 10} stroke={C.accent} strokeWidth={5} opacity={ease(f, 20, 40)} />
      <g opacity={showBad * (1 - mv)}>
        <Check x={X(W) + 60} y={Y(60)} ok={false} />
        <Note x={X(W) + 90} y={Y(64)} w={400} color={C.bad} lines={["Niche centered", `corner slivers ${fr(smallest(NICHE_L_CENTER))}`]} o={1} />
      </g>
      <g opacity={mv}>
        <Check x={X(W) + 60} y={Y(60)} ok />
        <Note x={X(W) + 90} y={Y(64)} w={400} color={C.good} lines={["Moved 2-1/8″ left", "smallest piece: almost 4″"]} o={1} />
      </g>
      <Note x={X(W) + 90} y={Y(30)} w={450} lines={["Each row shifts 1/3", "check all 3 rows, both ends"]} o={ease(f, 40, 70)} />
    </g>
  );
};

const NicheFrame: React.FC<{ f: number; d: number }> = ({ f }) => {
  const fx: Frame = { ox: 110, oy: 900, s: 25 };
  const { X, Y } = mk(fx);
  // view window: x 10..50, y 28..52 (heights above the low spot)
  const vx = (x: number) => X(x - 10);
  const vy = (y: number) => Y(y - 26);
  const studs = [13.25, 29.25, 45.25];
  const roughL = NICHE_L_BEST - LAYER, roughR = NICHE_L_BEST + NICHE_W + LAYER;
  const roughB = NICHE_SILL - LAYER, roughT = NICHE_SILL + NICHE_H + LAYER;
  const s = (a: number) => ease(f, a, a + 25);
  return (
    <g>
      <rect x={vx(10)} y={vy(53)} width={vx(50) - vx(10)} height={vy(26) - vy(53)} fill="#EFE7DA" />
      {studs.map((x, i) => (
        <g key={i}>
          {i === 1 ? (
            <>
              <rect x={vx(x)} y={vy(53)} width={1.5 * fx.s} height={vy(roughT + 1.5) - vy(53)} fill={C.wood} stroke={C.ink} strokeWidth={2} />
              <rect x={vx(x)} y={vy(roughB - 1.5)} width={1.5 * fx.s} height={vy(26) - vy(roughB - 1.5)} fill={C.wood} stroke={C.ink} strokeWidth={2} />
            </>
          ) : (
            <rect x={vx(x)} y={vy(53)} width={1.5 * fx.s} height={vy(26) - vy(53)} fill={C.wood} stroke={C.ink} strokeWidth={2} />
          )}
        </g>
      ))}
      <Label x={vx(30)} y={vy(53) - 22} size={22} color={C.muted} mono={false} weight={700}>STUDS · MIDDLE STUD CUT OUT</Label>
      {/* blocks */}
      <g opacity={s(40)}>
        <rect x={vx(14.75)} y={vy(roughB)} width={30.5 * fx.s} height={1.5 * fx.s} fill={C.wood} stroke={C.ink} strokeWidth={2} />
        <rect x={vx(14.75)} y={vy(roughT + 1.5)} width={30.5 * fx.s} height={1.5 * fx.s} fill={C.wood} stroke={C.ink} strokeWidth={2} />
      </g>
      {/* filler */}
      <rect x={vx(roughR)} y={vy(roughT)} width={(45.25 - roughR) * fx.s} height={(roughT - roughB) * fx.s} fill={C.wood} stroke={C.ink} strokeWidth={2} opacity={s(300)} />
      <Label x={vx((roughR + 45.25) / 2)} y={vy(NICHE_SILL + 6)} size={20} opacity={s(300)} mono={false} weight={700}>filler</Label>
      {/* rough + finished */}
      <rect x={vx(roughL)} y={vy(roughT)} width={(roughR - roughL) * fx.s} height={(roughT - roughB) * fx.s} fill="none" stroke={C.ink} strokeWidth={3} strokeDasharray="10 6" opacity={s(120)} />
      <rect x={vx(NICHE_L_BEST)} y={vy(NICHE_SILL + NICHE_H)} width={NICHE_W * fx.s} height={NICHE_H * fx.s} fill={C.niche} stroke={C.accent} strokeWidth={4} opacity={s(20)} />
      <Label x={vx(NICHE_L_BEST + 12)} y={vy(NICHE_SILL + 6)} size={28} color={C.accent} mono={false} weight={700} opacity={s(20)}>finished 24″ × 12″</Label>
      <g opacity={s(80)}>
        <Dim x1={vx(NICHE_L_BEST)} y1={vy(NICHE_SILL + 9.5)} x2={vx(roughL)} y2={vy(NICHE_SILL + 9.5)} t={1} label="" color={C.bad} />
        <Label x={vx(NICHE_L_BEST) + 12} y={vy(NICHE_SILL + 9.5)} anchor="start" size={22} color={C.bad} bg>1-1/8″ = board + thinset + tile</Label>
      </g>
      <Dim x1={vx(roughL)} y1={vy(roughB - 3.6)} x2={vx(roughR)} y2={vy(roughB - 3.6)} t={s(140)} label={`rough ${fr(roughR - roughL)}`} color={C.ink} />
      <Dim x1={vx(48)} y1={vy(roughB)} x2={vx(48)} y2={vy(roughT)} t={s(170)} label={fr(roughT - roughB)} color={C.ink} off={-4} />
      <g opacity={s(220)}>
        <Label x={vx(10) + 10} y={vy(roughB) + 4} anchor="start" size={26} color={C.good} bg>{`block top ${fr(Math.round(roughB * 8) / 8)}`}</Label>
        <Label x={vx(10) + 10} y={vy(roughT) - 4} anchor="start" size={26} color={C.good} bg>{`block bottom ${fr(Math.round(roughT * 8) / 8)}`}</Label>
      </g>
    </g>
  );
};

const Plumb: React.FC<{ f: number; d: number }> = ({ f }) => {
  const u: Frame = { ox: 60, oy: 860, s: 9.6 };
  const { X, Y } = mk(u);
  // unfolded: left side 0..30, back 30..90, right side 90..120 (valve on the right wall)
  const back = (x: number) => X(30 + x);
  const pcs = allPieces(NICHE_L_BEST);
  const plumb = ease(f, 20, 70);
  const arrows = ease(f, 120, 160);
  const valve = ease(f, 220, 250);
  const vx = X(90 + 15), vy = Y(14);
  const rowsY = (k: number) => rowBand(k);
  const offsetRow = (k: number, dx: number, a: number) => {
    const [y0, y1] = rowsY(k);
    const ym = Y((y0 + y1) / 2);
    return (
      <g opacity={a}>
        <line x1={back(NICHE_L_BEST)} y1={ym} x2={back(NICHE_L_BEST + dx)} y2={ym} stroke={C.accent} strokeWidth={4} markerEnd="url(#arr)" />
        <Label x={back(NICHE_L_BEST + dx / 2)} y={ym - 22} size={22} color={C.accent} bg>{dx > 0 ? "+" : ""}{Math.round(dx)}″</Label>
      </g>
    );
  };
  return (
    <g>
      <defs>
        <marker id="arr" markerWidth="10" markerHeight="10" refX="8" refY="5" orient="auto"><path d="M0 0 L10 5 L0 10 Z" fill={C.accent} /></marker>
      </defs>
      {[0, 30, 90].map((x0, i) => (
        <g key={i}>
          <rect x={X(x0)} y={Y(H)} width={(i === 1 ? 60 : 30) * u.s} height={H * u.s} fill={C.membrane} opacity={0.88} stroke={C.ink} strokeWidth={2} />
          <Label x={X(x0 + (i === 1 ? 30 : 15))} y={Y(H) - 20} size={20} color={C.muted} mono={false} weight={700}>{["LEFT", "BACK", "RIGHT (valve)"][i]}</Label>
        </g>
      ))}
      <g transform={`translate(${back(0) - X(0)},0)`}>
        <Pieces X={X} Y={Y} pieces={pcs} nicheL={NICHE_L_BEST} reveal={1} cutTint={false} />
      </g>
      <rect x={X(0)} y={Y(0)} width={120 * u.s} height={14} fill={C.tub} stroke={C.ink} strokeWidth={2} />
      <rect x={X(0)} y={Y(LEDGER)} width={120 * u.s} height={6} fill={C.tape} />
      <line x1={back(NICHE_L_BEST)} y1={Y(LEDGER)} x2={back(NICHE_L_BEST)} y2={Y(LEDGER) - (Y(LEDGER) - Y(H)) * plumb} stroke={C.bad} strokeWidth={5} />
      <Label x={back(NICHE_L_BEST) + 12} y={Y(H) + 26} anchor="start" size={22} color={C.bad} opacity={plumb} bg>plumb line</Label>
      {offsetRow(NICHE_ROW + 2, P / 3, arrows)}
      {offsetRow(NICHE_ROW + 3, (2 * P) / 3, arrows)}
      <g opacity={valve}>
        {[1, 2].map((k) => (
          <line key={k} x1={X(90)} y1={Y(rowBand(k)[0])} x2={X(120)} y2={Y(rowBand(k)[0])} stroke="#fff" strokeWidth={3} strokeDasharray="8 6" />
        ))}
        <circle cx={vx} cy={vy} r={3.5 * u.s} fill="#D7DCE1" stroke={C.ink} strokeWidth={3} />
        <circle cx={vx} cy={vy} r={1.2 * u.s} fill="#9AA3AD" />
        <circle cx={X(105)} cy={Y(62)} r={2 * u.s} fill="#D7DCE1" stroke={C.ink} strokeWidth={3} />
        <Check x={vx + 50} y={vy - 50} ok size={30} />
        <Label x={X(105)} y={Y(70)} size={20} mono={false} weight={700} bg>joints clear of the valve?</Label>
      </g>
    </g>
  );
};

const Recap: React.FC<{ f: number; d: number }> = ({ f }) => {
  const { X, Y } = mk(elev);
  const items = ["Low spot marked", "Ledger line: 9-7/8″, level", "Niche on grout lines", "No piece under ~3″", "Plumb line at the niche"];
  return (
    <g>
      <WallBase X={X} Y={Y} />
      <Pieces X={X} Y={Y} pieces={allPieces(NICHE_L_BEST)} nicheL={NICHE_L_BEST} reveal={ease(f, 0, 90)} cutTint={false} />
      <Tub X={X} Y={Y} x0={-6} x1={66} />
      {items.map((t, i) => {
        const o = ease(f, 60 + i * 45, 85 + i * 45);
        return (
          <g key={i} opacity={o}>
            <Check x={X(W) + 70} y={Y(72 - i * 12)} ok />
            <Label x={X(W) + 100} y={Y(72 - i * 12)} anchor="start" size={30} mono={false} weight={700}>{t}</Label>
          </g>
        );
      })}
    </g>
  );
};

const DIAGRAMS: Record<string, React.FC<{ f: number; d: number }>> = {
  intro: Intro, measure: Measure, lowspot: LowSpot, fullstart: FullStart, balance: Balance, ledger: Ledger,
  nicheheight: NicheHeight, nicheslide: NicheSlide, nicheframe: NicheFrame, plumb: Plumb, recap: Recap,
};

// ---------- layout pieces ----------
const CHAPTERS = Array.from(new Set(PLAN.map((s) => s.chapter)));

const Host: React.FC<{ pose: string; f: number }> = ({ pose, f }) => {
  const { fps } = useVideoConfig();
  const enter = spring({ frame: f, fps, config: { damping: 14, stiffness: 120 } });
  const bob = Math.sin(f / 9) * 4;
  return (
    <div style={{ position: "absolute", left: 40, bottom: 40, width: 520, height: 560, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div style={{ position: "absolute", bottom: 0, width: 300, height: 30, borderRadius: "50%", background: "rgba(0,0,0,.10)" }} />
      <Img
        src={staticFile(`plan/c_${pose}.png`)}
        style={{ maxHeight: 540, maxWidth: 500, transform: `translateY(${(1 - enter) * 80 + bob}px) rotate(${Math.sin(f / 23) * 1.2}deg)`, transformOrigin: "50% 100%", opacity: enter }}
      />
    </div>
  );
};

const TextPanel: React.FC<{ s: PlanScene; index: number; f: number; dur: number }> = ({ s, index, f, dur }) => {
  const head = interpolate(f, [0, 15], [0, 1], clamp);
  return (
    <div style={{ position: "absolute", left: 60, top: 56, width: 560, fontFamily: "Barlow", color: C.ink }}>
      <div style={{ opacity: head, fontFamily: MONO, fontSize: 22, letterSpacing: 2, color: C.accent, textTransform: "uppercase" }}>
        Step {index + 1} · {s.chapter}
      </div>
      <div style={{ opacity: head, fontFamily: COND, fontWeight: 700, fontSize: 64, lineHeight: 1.0, marginTop: 10, transform: `translateY(${(1 - head) * 16}px)` }}>{s.title}</div>
      <div style={{ marginTop: 22 }}>
        {s.bullets.map((b, i) => {
          const at = 20 + (i * (dur * 0.6)) / s.bullets.length;
          const o = interpolate(f, [at, at + 12], [0, 1], clamp);
          return (
            <div key={i} style={{ opacity: o, display: "flex", gap: 12, alignItems: "flex-start", fontSize: 29, fontWeight: 500, lineHeight: 1.25, marginBottom: 10, transform: `translateX(${(1 - o) * -16}px)` }}>
              <span style={{ marginTop: 11, width: 12, height: 12, borderRadius: 3, background: C.tape, flex: "none" }} />
              <span>{b}</span>
            </div>
          );
        })}
      </div>
    </div>
  );
};

const Progress: React.FC<{ chapter: string }> = ({ chapter }) => (
  <div style={{ position: "absolute", left: 640, right: 40, bottom: 26, display: "flex", gap: 8 }}>
    {CHAPTERS.map((c) => (
      <div key={c} style={{ flex: 1, textAlign: "center" }}>
        <div style={{ height: 6, borderRadius: 3, background: c === chapter ? C.accent : "#D4D0C6" }} />
        <div style={{ fontFamily: MONO, fontSize: 16, marginTop: 6, color: c === chapter ? C.accent : C.muted, textTransform: "uppercase", letterSpacing: 1 }}>{c}</div>
      </div>
    ))}
  </div>
);

const SceneView: React.FC<{ s: PlanScene; index: number; dur: number }> = ({ s, index, dur }) => {
  const f = useCurrentFrame();
  const Diagram = DIAGRAMS[s.diagram];
  const fade = interpolate(f, [0, 10, dur - 8, dur], [0, 1, 1, 0], clamp);
  return (
    <AbsoluteFill style={{ background: C.paper }}>
      <div style={{ position: "absolute", left: 640, top: 30, width: DW, height: DH - 40, borderRadius: 24, background: "#fff", boxShadow: "0 8px 30px rgba(0,0,0,.08)", opacity: fade }}>
        <svg width={DW} height={DH - 40} viewBox={`0 0 ${DW} ${DH}`}>
          <Diagram f={f} d={dur} />
        </svg>
      </div>
      <TextPanel s={s} index={index} f={f} dur={dur} />
      <Host pose={s.pose} f={f} />
      <Progress chapter={s.chapter} />
      <Audio src={staticFile(`plan/audio/${s.id}.mp3`)} />
    </AbsoluteFill>
  );
};

export const Plan: React.FC<PlanProps> = ({ durations }) => {
  let at = 0;
  return (
    <AbsoluteFill style={{ background: C.paper }}>
      {PLAN.map((s, i) => {
        const dur = durations[i] ?? 300;
        const from = at;
        at += dur;
        return (
          <Sequence key={s.id} from={from} durationInFrames={dur}>
            <SceneView s={s} index={i} dur={dur} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
