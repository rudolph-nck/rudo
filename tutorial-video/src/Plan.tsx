import React from "react";
import { AbsoluteFill, Audio, Img, Sequence, interpolate, spring, staticFile, useCurrentFrame, useVideoConfig, Easing } from "remotion";
import "@fontsource/barlow/500.css";
import "@fontsource/barlow/700.css";
import "@fontsource/barlow-condensed/700.css";
import "@fontsource/ibm-plex-mono/600.css";
import { PLAN, type PlanScene } from "./planScript";
import { Host3D, endX } from "./Host3D";
import { useAudioData, visualizeAudio } from "@remotion/media-utils";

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
const LAYER = 1.125; // board + thinset + tile
const BAY = 30.5; // between the two outside studs (16" on center, middle stud removed)
const NICHE_W = BAY - 2 * LAYER; // 28.25 finished
const NL = (W - NICHE_W) / 2; // 15.875: outside studs centered on the wall in this example
const NR = NL + NICHE_W; // 44.125
const NICHE_L_BEST = NL;
const CENTER_START = W / 2 - TL / 2; // 18: a full tile centered on the niche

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

// ---------- geometry of the tile grid (half offset) ----------
type Piece = { x0: number; x1: number; y0: number; y1: number; cut: boolean; row: number; niche?: boolean };
// Row k (0 = bottom cut row, 1..5 full rows, 6 = top cut row)
const rowBand = (k: number): [number, number] => {
  if (k === 0) return [GAP, GAP + BOTTOM];
  if (k <= ROWS) { const y = LEDGER + (k - 1) * Q; return [y, y + T]; }
  const y = LEDGER + ROWS * Q; return [y, H];
};
// odd rows (the niche's rows) have a tile centered on the wall; even rows have a joint there
const rowStart = (k: number) => (k % 2 === 1 ? CENTER_START : CENTER_START + P / 2);
const rowPieces = (k: number, withNiche = true): Piece[] => {
  const [y0, y1] = rowBand(k);
  let x = rowStart(k);
  x -= Math.ceil(x / P) * P;
  const out: Piece[] = [];
  const nicheRow = withNiche && k === NICHE_ROW + 1;
  for (; x < W; x += P) {
    const a = Math.max(0, x), b = Math.min(W, x + TL);
    const segs: [number, number][] = nicheRow && a < NR && b > NL ? [[a, Math.min(b, NL)], [Math.max(a, NR), b]] : [[a, b]];
    for (const [s0, s1] of segs) if (s1 - s0 > 0.01) out.push({ x0: s0, x1: s1, y0, y1, cut: s1 - s0 < TL - 0.01 || k === 0 || k === ROWS + 1, row: k });
  }
  if (nicheRow) out.push({ x0: NL, x1: NR, y0: NICHE_SILL, y1: NICHE_SILL + NICHE_H, cut: false, row: k, niche: true });
  return out;
};
const allPieces = (_unused?: number) => {
  const out: Piece[] = [];
  for (let k = 0; k <= ROWS + 1; k++) out.push(...rowPieces(k));
  return out;
};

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
      const niche = !!p.niche;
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
          const pcs = rowPieces(k + 1, false);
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
        <Label x={X(NICHE_L_BEST + NICHE_W / 2)} y={Y(ny + NICHE_H / 2)} size={26} color={C.accent} mono={false} weight={700}>28-1/4″ × 12″ NICHE</Label>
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

const Studs: React.FC<{ f: number; d: number }> = ({ f }) => {
  const fx: Frame = { ox: 70, oy: 860, s: 25 };
  const { X, Y } = mk(fx);
  const vx = (x: number) => X(x - 8);
  const vy = (y: number) => Y(y - 24);
  const studs = [13.25, 29.25, 45.25];
  const s = (a: number) => ease(f, a, a + 25);
  const cutOut = s(170);
  return (
    <g>
      <rect x={vx(8)} y={vy(54)} width={vx(52) - vx(8)} height={vy(24) - vy(54)} fill="#EFE7DA" />
      {studs.map((x, i) => (
        <g key={i} opacity={s(20 + i * 25) * (i === 1 ? 1 - 0.75 * cutOut : 1)}>
          <rect x={vx(x)} y={vy(54)} width={1.5 * fx.s} height={vy(24) - vy(54)} fill={C.wood} stroke={C.ink} strokeWidth={2} />
          {[0.15, 0.4, 0.7, 0.9].map((t, k) => (
            <line key={k} x1={vx(x) + 6} y1={vy(24 + 30 * t)} x2={vx(x) + 1.5 * fx.s - 6} y2={vy(24 + 30 * t) - 8} stroke="#B98A52" strokeWidth={2} />
          ))}
        </g>
      ))}
      <Label x={vx(30)} y={vy(54) - 24} size={24} color={C.muted} mono={false} weight={700} opacity={s(20)}>STUDS = THE WALL'S RIBS</Label>
      <Dim x1={vx(14)} y1={vy(52.5)} x2={vx(30)} y2={vy(52.5)} t={s(100)} label="16″" color={C.ink} />
      <Dim x1={vx(30)} y1={vy(52.5)} x2={vx(46)} y2={vy(52.5)} t={s(120)} label="16″" color={C.ink} />
      <g opacity={cutOut}>
        <line x1={vx(29.25) - 10} y1={vy(46)} x2={vx(30.75) + 10} y2={vy(32)} stroke={C.bad} strokeWidth={7} strokeLinecap="round" />
        <line x1={vx(30.75) + 10} y1={vy(46)} x2={vx(29.25) - 10} y2={vy(32)} stroke={C.bad} strokeWidth={7} strokeLinecap="round" />
        <Label x={vx(30)} y={vy(29)} size={24} color={C.bad} mono={false} weight={700} bg>middle stud comes out</Label>
        <Label x={vx(30)} y={vy(27)} size={20} color={C.bad} mono={false} weight={700} bg>(only on a wall that isn't load-bearing)</Label>
      </g>
      <Dim x1={vx(14.75)} y1={vy(49.3)} x2={vx(45.25)} y2={vy(49.3)} t={s(260)} label="30-1/2″ between" color={C.accent} />
      <g opacity={s(360)}>
        <rect x={vx(NL)} y={vy(NICHE_SILL + NICHE_H)} width={NICHE_W * fx.s} height={NICHE_H * fx.s} fill={C.niche} stroke={C.accent} strokeWidth={4} opacity={0.85} />
        <Label x={vx(30)} y={vy(NICHE_SILL + 8.5)} size={30} color={C.accent} mono={false} weight={700} bg>finished niche 28-1/4″ wide</Label>
        <Label x={vx(30)} y={vy(NICHE_SILL + 3.5)} size={22} color={C.ink} bg>30-1/2″ − 1-1/8″ − 1-1/8″</Label>
      </g>
    </g>
  );
};

const HalfOffset: React.FC<{ f: number; d: number }> = ({ f, d }) => {
  const { X, Y } = mk(elev);
  const reveal = ease(f, 10, 170);
  const center = ease(f, 180, 220);
  const dims = ease(f, Math.round(d * 0.42), Math.round(d * 0.42) + 25);
  const tip = ease(f, Math.round(d * 0.74), Math.round(d * 0.74) + 25);
  const r2 = rowBand(2), r3 = rowBand(NICHE_ROW + 1);
  const ym2 = Y((r2[0] + r2[1]) / 2), ym3 = Y((r3[0] + r3[1]) / 2);
  const corner = rowPieces(2)[0];
  const side = rowPieces(NICHE_ROW + 1)[0];
  return (
    <g>
      <WallBase X={X} Y={Y} />
      <Pieces X={X} Y={Y} pieces={allPieces()} reveal={reveal} />
      <Tub X={X} Y={Y} x0={-6} x1={66} />
      <line x1={X(30)} y1={Y(H)} x2={X(30)} y2={Y(0)} stroke={C.accent} strokeWidth={4} strokeDasharray="14 9" opacity={center} />
      <Label x={X(30)} y={Y(H) + 26} size={22} color={C.accent} opacity={center} bg>center</Label>
      <g opacity={dims}>
        <Dim x1={X(0)} y1={ym2} x2={X(corner.x1)} y2={ym2} t={1} label="" color={C.bad} />
        <Label x={X(corner.x1) + 10} y={ym2} anchor="start" size={22} color={C.bad} bg>5-13/16″</Label>
        <Dim x1={X(0)} y1={ym3} x2={X(side.x1)} y2={ym3} t={1} label="≈15-13/16″" color={C.good} size={20} />
      </g>
      <Note x={X(W) + 40} y={Y(78)} w={500} o={ease(f, 40, 70)} lines={["Like bricks on a house", "each row shifts 12″"]} />
      <Note x={X(W) + 40} y={Y(58)} w={500} o={center} color={C.accent} lines={["Center a full tile on the niche", "both sides match, like a mirror"]} />
      <Note x={X(W) + 40} y={Y(38)} w={500} o={dims} color={C.good} lines={["No slivers", "corners ≈ 5-13/16″", "niche sides ≈ 15-13/16″"]} />
      <Note x={X(W) + 40} y={Y(16)} w={500} o={tip} color="#B7791F" lines={["Tip for long tile", "box says OK for 50% offset?", "use leveling clips"]} />
    </g>
  );
};

const NicheFrame: React.FC<{ f: number; d: number }> = ({ f }) => {
  const fx: Frame = { ox: 70, oy: 900, s: 25 };
  const { X, Y } = mk(fx);
  const vx = (x: number) => X(x - 8);
  const vy = (y: number) => Y(y - 26);
  const studs = [13.25, 29.25, 45.25];
  const roughL = NL - LAYER, roughR = NR + LAYER;
  const roughB = NICHE_SILL - LAYER, roughT = NICHE_SILL + NICHE_H + LAYER;
  const s = (a: number) => ease(f, a, a + 25);
  return (
    <g>
      <rect x={vx(8)} y={vy(53)} width={vx(52) - vx(8)} height={vy(26) - vy(53)} fill="#EFE7DA" />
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
      <g opacity={s(60)}>
        <rect x={vx(14.75)} y={vy(roughB)} width={BAY * fx.s} height={1.5 * fx.s} fill={C.wood} stroke={C.ink} strokeWidth={2} />
        <rect x={vx(14.75)} y={vy(roughT + 1.5)} width={BAY * fx.s} height={1.5 * fx.s} fill={C.wood} stroke={C.ink} strokeWidth={2} />
      </g>
      <rect x={vx(roughL)} y={vy(roughT)} width={(roughR - roughL) * fx.s} height={(roughT - roughB) * fx.s} fill="none" stroke={C.ink} strokeWidth={3} strokeDasharray="10 6" opacity={s(150)} />
      <rect x={vx(NL)} y={vy(NICHE_SILL + NICHE_H)} width={NICHE_W * fx.s} height={NICHE_H * fx.s} fill={C.niche} stroke={C.accent} strokeWidth={4} opacity={s(20)} />
      <Label x={vx(30)} y={vy(NICHE_SILL + 6)} size={30} color={C.accent} mono={false} weight={700} opacity={s(20)}>finished 28-1/4″ × 12″</Label>
      <g opacity={s(100)}>
        <Dim x1={vx(NL)} y1={vy(NICHE_SILL + 9.5)} x2={vx(roughL)} y2={vy(NICHE_SILL + 9.5)} t={1} label="" color={C.bad} />
        <Label x={vx(NL) + 12} y={vy(NICHE_SILL + 9.5)} anchor="start" size={22} color={C.bad} bg>1-1/8″ = board + thinset + tile</Label>
      </g>
      <Dim x1={vx(roughL)} y1={vy(roughB - 3.4)} x2={vx(roughR)} y2={vy(roughB - 3.4)} t={s(170)} label={`rough ${fr(roughR - roughL)} (stud to stud)`} color={C.ink} />
      <Dim x1={vx(49.5)} y1={vy(roughB)} x2={vx(49.5)} y2={vy(roughT)} t={s(200)} label={fr(roughT - roughB)} color={C.ink} off={-4} />
      <g opacity={s(300)}>
        <Label x={vx(NL) + 8} y={vy(roughB) + 34} anchor="start" size={26} color={C.good} bg>{`bottom block, top edge at ${fr(Math.round(roughB * 8) / 8)}`}</Label>
        <Label x={vx(NL) + 8} y={vy(roughT) - 52} anchor="start" size={26} color={C.good} bg>{`top block, bottom edge at ${fr(Math.round(roughT * 8) / 8)}`}</Label>
      </g>
    </g>
  );
};

const CenterLine: React.FC<{ f: number; d: number }> = ({ f }) => {
  const u: Frame = { ox: 60, oy: 860, s: 9.6 };
  const { X, Y } = mk(u);
  const back = (x: number) => X(30 + x);
  const plumb = ease(f, 20, 80);
  const tags = ease(f, 140, 175);
  const valve = ease(f, 260, 290);
  const vx = X(90 + 15), vy = Y(14);
  const r3 = rowBand(NICHE_ROW + 1), r4 = rowBand(NICHE_ROW + 2);
  return (
    <g>
      {[0, 30, 90].map((x0, i) => (
        <g key={i}>
          <rect x={X(x0)} y={Y(H)} width={(i === 1 ? 60 : 30) * u.s} height={H * u.s} fill={C.membrane} opacity={0.88} stroke={C.ink} strokeWidth={2} />
          <Label x={X(x0 + (i === 1 ? 30 : 15))} y={Y(H) - 20} size={20} color={C.muted} mono={false} weight={700}>{["LEFT", "BACK", "RIGHT (valve)"][i]}</Label>
        </g>
      ))}
      <g transform={`translate(${back(0) - X(0)},0)`}>
        <Pieces X={X} Y={Y} pieces={allPieces()} reveal={1} cutTint={false} />
      </g>
      <rect x={X(0)} y={Y(0)} width={120 * u.s} height={14} fill={C.tub} stroke={C.ink} strokeWidth={2} />
      <rect x={X(0)} y={Y(LEDGER)} width={120 * u.s} height={6} fill={C.tape} />
      <line x1={back(30)} y1={Y(LEDGER)} x2={back(30)} y2={Y(LEDGER) - (Y(LEDGER) - Y(H)) * plumb} stroke={C.bad} strokeWidth={5} />
      <Label x={back(30)} y={Y(H) + 26} size={22} color={C.bad} opacity={plumb} bg>center line</Label>
      <g opacity={tags}>
        <Label x={back(30) + 14} y={Y(r4[1]) + 22} anchor="start" size={20} color={C.ink} bg>← grout line</Label>
        <Label x={back(30) + 14} y={Y((rowBand(5)[0] + rowBand(5)[1]) / 2)} anchor="start" size={20} color={C.ink} bg>← middle of a tile</Label>
      </g>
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
  const items = ["Low spot marked", "Ledger line: 9-7/8″, level", "Niche on grout lines", "Tile centered on the niche", "Center line drawn"];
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
  nicheheight: NicheHeight, studs: Studs, halfoffset: HalfOffset, nicheframe: NicheFrame, centerline: CenterLine, recap: Recap,
};

// ---------- layout pieces ----------
const CHAPTERS = Array.from(new Set(PLAN.map((s) => s.chapter)));

// Mouth position on each pose image (natural pixels) and the skin tone around it.
const MOUTH: Record<string, { w: number; h: number; cx: number; cy: number; mw: number; mh: number; skin: string }> = {
  thumbs: { w: 464, h: 1014, cx: 235, cy: 185, mw: 66, mh: 36, skin: "#FAB46E" },
  point: { w: 585, h: 1006, cx: 381, cy: 186, mw: 62, mh: 34, skin: "#FEBB73" },
  tape: { w: 690, h: 1009, cx: 312, cy: 194, mw: 56, mh: 32, skin: "#FEBA72" },
  level: { w: 850, h: 1014, cx: 406, cy: 184, mw: 68, mh: 34, skin: "#FEBD7B" },
  think: { w: 395, h: 1017, cx: 212, cy: 174, mw: 60, mh: 30, skin: "#F9B772" },
};

const Mouth: React.FC<{ m: (typeof MOUTH)[string]; o: number; id: string }> = ({ m, o, id }) => {
  const { cx, cy, mw, mh, skin } = m;
  const patch = <ellipse cx={cx} cy={cy + 1} rx={mw / 2 + 8} ry={mh / 2 + 7} fill={skin} />;
  if (o < 0.1) {
    return (
      <g>
        {patch}
        <path d={`M ${cx - mw * 0.42} ${cy - 5} Q ${cx} ${cy + 9} ${cx + mw * 0.42} ${cy - 5}`} stroke="#2A1A14" strokeWidth={4} fill="none" strokeLinecap="round" />
      </g>
    );
  }
  const ow = mw * (0.78 + 0.17 * o);
  const oh = 7 + (mh - 7) * o;
  const top = cy - oh * 0.45;
  const d = `M ${cx - ow / 2} ${top + oh * 0.05} Q ${cx} ${top + oh * 0.14} ${cx + ow / 2} ${top + oh * 0.05} Q ${cx} ${top + oh * 1.95} ${cx - ow / 2} ${top + oh * 0.05} Z`;
  return (
    <g>
      {patch}
      <defs>
        <clipPath id={id}><path d={d} /></clipPath>
      </defs>
      <path d={d} fill="#6B1F24" />
      <g clipPath={`url(#${id})`}>
        <rect x={cx - ow / 2} y={top - 2} width={ow} height={oh * 0.3 + 2} fill="#fff" />
        <ellipse cx={cx} cy={top + oh * 0.95} rx={ow * 0.3} ry={oh * 0.32} fill="#E2646C" />
      </g>
      <path d={d} fill="none" stroke="#2A1A14" strokeWidth={4} strokeLinejoin="round" />
    </g>
  );
};

const Host: React.FC<{ pose: string; f: number; audio: string }> = ({ pose, f, audio }) => {
  const { fps } = useVideoConfig();
  const data = useAudioData(staticFile(audio));
  let open = 0;
  if (data) {
    const v = visualizeAudio({ fps, frame: f, audioData: data, numberOfSamples: 32, smoothing: true });
    const e = v.slice(0, 12).reduce((a, b) => a + b, 0) / 12;
    open = Math.min(1, Math.max(0, (Math.sqrt(e) - 0.06) * 4.5));
  }
  const m = MOUTH[pose];
  const sc = Math.min(600 / m.h, 540 / m.w);
  const enter = spring({ frame: f, fps, config: { damping: 14, stiffness: 120 } });
  const bob = Math.sin(f / 9) * 3 - open * 4;
  return (
    <div style={{ position: "absolute", left: 30, bottom: 30, width: 560, height: 620, display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
      <div style={{ position: "absolute", bottom: 0, width: 300, height: 30, borderRadius: "50%", background: "rgba(0,0,0,.10)" }} />
      <div style={{ position: "relative", width: m.w * sc, height: m.h * sc, transform: `translateY(${(1 - enter) * 80 + bob}px) rotate(${Math.sin(f / 23) * 1.2}deg)`, transformOrigin: "50% 100%", opacity: enter }}>
        <Img src={staticFile(`plan/c_${pose}.png`)} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }} />
        <svg viewBox={`0 0 ${m.w} ${m.h}`} style={{ position: "absolute", inset: 0, width: "100%", height: "100%" }}>
          <Mouth m={m} o={open} id={`mouth-${pose}`} />
        </svg>
      </div>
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

const SceneView: React.FC<{ s: PlanScene; index: number; dur: number; startX: number }> = ({ s, index, dur, startX }) => {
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
      <Host3D f={f} moves={s.moves} startX={startX} audio={`plan/audio/${s.id}.mp3`} />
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
            <SceneView s={s} index={i} dur={dur} startX={i === 0 ? -260 : endX(PLAN[i - 1].moves)} />
          </Sequence>
        );
      })}
    </AbsoluteFill>
  );
};
