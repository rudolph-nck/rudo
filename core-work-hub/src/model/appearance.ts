// Per-person appearance: light/dark mode and a colour theme (preset or custom accent + background tint).
// Saved with profile.set so it follows the person to any PC; cached locally so the page paints in the right colours.

export type Mode = 'auto' | 'light' | 'dark';
export type Tint = 'cool' | 'neutral' | 'warm';
export interface Appearance {
  mode?: Mode;
  /** Preset id, or 'custom'. */
  palette?: string;
  /** Custom accent (#rrggbb). */
  accent?: string;
  tint?: Tint;
  /** Quieter bucket colours (neutral themes). */
  muted?: boolean;
}
export interface Palette {
  id: string;
  name: string;
  accent: string;
  tint: Tint;
  muted?: boolean;
  group: 'Brand' | 'Colourful' | 'Neutral';
}

export const PALETTES: Palette[] = [
  // Addition Financial brand guidelines: Anchor Gray, Yosemite (Vivid) Blue, white; Button Blue for buttons; Open Sans.
  { id: 'addition', name: 'Addition Financial', accent: '#00538b', tint: 'cool', group: 'Brand' },
  { id: 'indigo', name: 'Indigo', accent: '#3346d3', tint: 'cool', group: 'Colourful' },
  { id: 'ocean', name: 'Ocean', accent: '#0b7285', tint: 'cool', group: 'Colourful' },
  { id: 'forest', name: 'Forest', accent: '#2f7d4f', tint: 'neutral', group: 'Colourful' },
  { id: 'plum', name: 'Plum', accent: '#7b3fa0', tint: 'cool', group: 'Colourful' },
  { id: 'ember', name: 'Ember', accent: '#c2410c', tint: 'warm', group: 'Colourful' },
  { id: 'slate', name: 'Slate', accent: '#475569', tint: 'cool', muted: true, group: 'Neutral' },
  { id: 'graphite', name: 'Graphite', accent: '#3f3f46', tint: 'neutral', muted: true, group: 'Neutral' },
  { id: 'sand', name: 'Sand', accent: '#7c6a55', tint: 'warm', muted: true, group: 'Neutral' },
];
export const DEFAULT_PALETTE = 'indigo';

const HEX = /^#[0-9a-f]{6}$/i;
const MODES: Mode[] = ['auto', 'light', 'dark'];
const TINTS: Tint[] = ['cool', 'neutral', 'warm'];

/** Keep only valid fields (anything from a change file is untrusted). */
export function cleanAppearance(a: unknown): Appearance | undefined {
  if (!a || typeof a !== 'object') return undefined;
  const x = a as Record<string, unknown>;
  const out: Appearance = {};
  if (MODES.includes(x.mode as Mode)) out.mode = x.mode as Mode;
  if (x.palette === 'custom' || PALETTES.some((p) => p.id === x.palette)) out.palette = x.palette as string;
  if (typeof x.accent === 'string' && HEX.test(x.accent)) out.accent = x.accent.toLowerCase();
  if (TINTS.includes(x.tint as Tint)) out.tint = x.tint as Tint;
  if (typeof x.muted === 'boolean') out.muted = x.muted;
  return Object.keys(out).length ? out : undefined;
}

/** The accent, tint and muted setting a person's appearance resolves to. */
export function resolveTheme(a?: Appearance): { accent: string; tint: Tint; muted: boolean; isDefault: boolean } {
  const p = PALETTES.find((x) => x.id === (a?.palette ?? DEFAULT_PALETTE));
  if (a?.palette === 'custom' && a.accent) return { accent: a.accent, tint: a.tint ?? 'cool', muted: !!a.muted, isDefault: false };
  const pal = p ?? PALETTES[0];
  return { accent: pal.accent, tint: pal.tint, muted: !!pal.muted, isDefault: pal.id === DEFAULT_PALETTE };
}

// ---- colour maths
type RGB = [number, number, number];
const rgb = (h: string): RGB => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as RGB;
const hex = (c: RGB) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
export const mix = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return hex([0, 1, 2].map((i) => x[i] + (y[i] - x[i]) * t) as RGB); };
const lum = (h: string) => { const c = rgb(h).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; }); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
export const contrast = (a: string, b: string) => { const [l1, l2] = [lum(a), lum(b)].sort((p, q) => q - p); return (l1 + 0.05) / (l2 + 0.05); };
/** Move `c` toward `to` until it reaches `ratio` against `bg`. */
function until(c: string, to: string, bg: string, ratio: number) {
  for (let t = 0; t <= 1.0001; t += 0.04) { const m = mix(c, to, t); if (contrast(m, bg) >= ratio) return m; }
  return to;
}
const rgba = (h: string, a: number) => `rgba(${rgb(h).join(', ')}, ${a})`;

const SURFACES: Record<Tint, { light: string[]; dark: string[] }> = {
  // bg, surface, surface-2, surface-3, border, border-strong
  cool: { light: ['#f5f7fa', '#ffffff', '#eef1f6', '#e4e8ef', '#e1e6ee', '#c9d0db'], dark: ['#0e1117', '#171b24', '#1e2330', '#283043', '#2a3142', '#3a4357'] },
  neutral: { light: ['#f6f6f6', '#ffffff', '#efefef', '#e5e5e5', '#e3e3e3', '#cccccc'], dark: ['#111111', '#1a1a1a', '#222222', '#2c2c2c', '#2e2e2e', '#424242'] },
  warm: { light: ['#f7f5f2', '#fffefc', '#f0ece6', '#e6e1d9', '#e5dfd6', '#cfc7bb'], dark: ['#13110f', '#1c1916', '#24201c', '#2e2924', '#332d27', '#483f37'] },
};

/**
 * Chart colours for the three work buckets (Project, Maintenance, Support), built from each theme's own colours.
 * Support is usually the biggest share, so it takes the theme's accent family and the chart reads as part of the
 * theme; Project and Maintenance are two smaller highlights that sit well beside it. Every set was checked for
 * colour-blind separation (all pairs) and contrast on the theme's own surfaces, light and dark.
 */
type Trio = [string, string, string];
const BUCKETS: Record<string, { light: Trio; dark: Trio }> = {
  indigo: { light: ['#18a7a1', '#a37324', '#6175d0'], dark: ['#10a49e', '#a67628', '#6478d3'] },
  // Brand: Button Blue, Click-me Green, Yosemite Blue.
  addition: { light: ['#00538b', '#4c9a30', '#0092c4'], dark: ['#3d66d6', '#58a63a', '#0aa3cc'] },
  ocean: { light: ['#3a65b8', '#4b913b', '#21a3bc'], dark: ['#366bd3', '#4e943e', '#1aa0b9'] },
  forest: { light: ['#2e81cc', '#915c08', '#2e944e'], dark: ['#3284d0', '#c47d04', '#43a65f'] },
  plum: { light: ['#3d7ece', '#bb5581', '#6d398e'], dark: ['#4f91e2', '#d06793', '#904eba'] },
  ember: { light: ['#266ea4', '#20a89b', '#bf5d2c'], dark: ['#1f689d', '#1aa598', '#c26030'] },
  slate: { light: ['#826fb8', '#079279', '#1a588f'], dark: ['#9481cb', '#11957c', '#2a669f'] },
  graphite: { light: ['#826fb8', '#079279', '#075a8e'], dark: ['#9481cb', '#11957c', '#1f689d'] },
  sand: { light: ['#3d83ba', '#478f59', '#935a11'], dark: ['#4086bd', '#5aa26b', '#ad7130'] },
};
/** "Not graded" gray, tinted to sit on the theme's surfaces. */
const GRAYS: Record<Tint | 'brand', { light: string; dark: string }> = {
  cool: { light: '#8a93a3', dark: '#6b7486' },
  neutral: { light: '#909090', dark: '#6e6e6e' },
  warm: { light: '#9a9286', dark: '#766e64' },
  brand: { light: '#a3a8ab', dark: '#6e7377' },
};
/** The bucket set a palette uses: its own; a custom theme gets the quiet set if muted, else the default. */
export function bucketColours(paletteId: string, muted: boolean, dark: boolean): Trio {
  const set = BUCKETS[paletteId] ?? (muted ? BUCKETS.slate : BUCKETS.indigo);
  return set[dark ? 'dark' : 'light'];
}
function bucketVars(paletteId: string, muted: boolean, tint: Tint | 'brand', dark: boolean): Record<string, string> {
  const [p, m, s] = bucketColours(paletteId, muted, dark);
  return { '--b-project': p, '--b-maintenance': m, '--b-support': s, '--chart-gray': GRAYS[tint][dark ? 'dark' : 'light'] };
}

function vars(accent: string, tint: Tint, muted: boolean, dark: boolean, paletteId = ''): string {
  const s = SURFACES[tint][dark ? 'dark' : 'light'];
  const [bg, surface, s2, s3, border, strong] = s;
  const v: Record<string, string> = { '--bg': bg, '--surface': surface, '--surface-2': s2, '--surface-3': s3, '--border': border, '--border-strong': strong };
  if (!dark) {
    const acc = until(accent, '#000000', '#ffffff', 3.2);
    Object.assign(v, {
      '--accent': acc,
      '--accent-hover': mix(acc, '#000000', 0.15),
      '--accent-text': until(acc, '#000000', '#ffffff', 4.8),
      '--accent-soft': mix(acc, '#ffffff', 0.9),
      '--on-accent': contrast(acc, '#ffffff') >= 4.5 ? '#ffffff' : '#111111',
      '--focus': `0 0 0 3px ${rgba(acc, 0.35)}`,
      '--p3-bg': mix(acc, '#ffffff', 0.88),
      '--p3-fg': until(acc, '#000000', mix(acc, '#ffffff', 0.88), 5),
    });
  } else {
    const acc = until(accent, '#ffffff', surface, 3.2);
    Object.assign(v, {
      '--accent': acc,
      '--accent-hover': mix(acc, '#000000', 0.12),
      '--accent-text': until(acc, '#ffffff', surface, 6),
      '--accent-soft': mix(acc, surface, 0.78),
      '--on-accent': contrast(acc, '#ffffff') >= 4.5 ? '#ffffff' : '#0b0b0b',
      '--focus': `0 0 0 3px ${rgba(acc, 0.45)}`,
      '--p3-bg': mix(acc, surface, 0.75),
      '--p3-fg': until(acc, '#ffffff', mix(acc, surface, 0.75), 6),
    });
  }
  Object.assign(v, bucketVars(paletteId, muted, tint, dark));
  return Object.entries(v).map(([k, x]) => `${k}: ${x};`).join(' ');
}

// ---- The branded theme, written out by hand from the brand guide (not computed from one accent).
const BRAND = { anchor: '#53575a', vivid: '#00b2e3', white: '#ffffff', green: '#6abf4b', lunar: '#cfd2d3', button: '#00538b' };
const BRAND_LIGHT = {
  '--font': "'Open Sans', Calibri, 'Segoe UI', system-ui, sans-serif",
  '--bg': '#f3f5f6', '--surface': '#ffffff', '--surface-2': '#eef0f1', '--surface-3': '#e3e6e7',
  '--border': '#dde0e1', '--border-strong': '#c3c7c9',
  '--text': '#3b3e41', '--text-2': BRAND.anchor, '--text-3': '#6a6e71',
  '--accent': BRAND.button, '--accent-hover': '#00426f', '--accent-text': BRAND.button, '--accent-soft': '#e1f5fb', '--on-accent': '#ffffff',
  '--focus': '0 0 0 3px rgba(0, 178, 227, 0.45)',
  '--success': '#2f7a39', '--success-soft': '#e3f1e3', '--warn': '#7a5d12', '--warn-soft': '#fdf3d6', '--danger': '#c0301f', '--danger-soft': '#fbe3df',
  '--p3-bg': '#e1f5fb', '--p3-fg': '#00538b',
  '--brand-line': BRAND.vivid,
};
const BRAND_DARK = {
  '--font': BRAND_LIGHT['--font'],
  '--bg': '#1d1f21', '--surface': '#27292b', '--surface-2': '#2f3234', '--surface-3': '#393c3f',
  '--border': '#3a3d40', '--border-strong': '#50545a',
  '--text': '#f1f3f4', '--text-2': BRAND.lunar, '--text-3': '#a8adb0',
  '--accent': BRAND.vivid, '--accent-hover': '#33c4ea', '--accent-text': '#5fd2f0', '--accent-soft': '#0f3a48', '--on-accent': '#0b1c24',
  '--focus': '0 0 0 3px rgba(0, 178, 227, 0.5)',
  '--success': '#7fcf72', '--success-soft': '#1d3321', '--warn': '#f3c74f', '--warn-soft': '#3a3115', '--danger': '#ff8a7a', '--danger-soft': '#3d1f1b',
  '--p3-bg': '#0f3a48', '--p3-fg': '#7fdcf5',
  '--brand-line': BRAND.vivid,
};
const decl = (v: Record<string, string>) => Object.entries(v).map(([k, x]) => `${k}: ${x};`).join(' ');
/** The brand's signature: the vertical Yosemite Blue line beside headings, extra-bold Anchor Gray titles. */
const BRAND_RULES = `
body { font-family: var(--font); }
.page > .page-head { position: relative; padding-left: 18px; }
.page > .page-head::before { content: ''; position: absolute; left: 0; top: 2px; bottom: 2px; width: 6px; background: var(--brand-line); }
.page-head h1, .welcome-card h2, .rp-head h2 { font-weight: 800; color: var(--text-2); letter-spacing: -0.01em; }
:root[data-theme='dark'] .page-head h1, :root[data-theme='dark'] .welcome-card h2 { color: var(--text); }
.nav button[aria-current='page'] { box-shadow: inset 4px 0 0 var(--brand-line); }
.section-tabs button[aria-current='page'] { box-shadow: inset 0 -3px 0 var(--brand-line); }
.brand { font-weight: 800; }
.mw-tile[aria-pressed='true'] { box-shadow: 0 0 0 2px var(--brand-line); border-color: var(--brand-line); }
.rp-head { border-bottom-color: var(--brand-line); }`;
/**
 * The "one thing at a time" panels (player, desk, manager's view) in the brand's colours: Button Blue for ticket work
 * and the manager's card, Anchor Gray for the calm panel, a light Yosemite Blue for the small label. Urgent stays red.
 * White text keeps at least 7:1 on both panels; the label keeps at least 4.5:1 on every panel colour.
 */
const BRAND_PANELS = (() => {
  const light = '--pl-ticket: #00538b; --pl-calm: #53575a; --pl-accent: #7fdcf5; --mv-bg: #00538b; --mv-accent: #7fdcf5;';
  const dark = '--pl-ticket: #004a7c; --pl-calm: #3f4346; --pl-accent: #7fdcf5; --mv-bg: #004a7c; --mv-accent: #7fdcf5;';
  const on = (pre: string) => `${pre}.player-page, ${pre}.mv`;
  return `
${on('')} { ${light} }
:root[data-theme='dark'] .player-page, :root[data-theme='dark'] .mv { ${dark} }
@media (prefers-color-scheme: dark) { :root:not([data-theme='light']) .player-page, :root:not([data-theme='light']) .mv { ${dark} } }
body.pl-mini-body { background: #53575a; }`;
})();
const darkSel = (body: string) => `@media (prefers-color-scheme: dark) { :root:not([data-theme='light']) { ${body} } }\n:root[data-theme='dark'] { ${body} }`;

/** CSS that overrides the base tokens for this theme ('' for the default look). */
export function themeCss(a?: Appearance): string {
  if ((a?.palette ?? DEFAULT_PALETTE) === 'addition') {
    const l = { ...BRAND_LIGHT, ...bucketVars('addition', false, 'brand', false) };
    const d = { ...BRAND_DARK, ...bucketVars('addition', false, 'brand', true) };
    return `:root { ${decl(l)} }\n${darkSel(decl(d))}\n${BRAND_RULES}\n${BRAND_PANELS}`;
  }
  const t = resolveTheme(a);
  if (t.isDefault) return '';
  const pid = a?.palette && a.palette !== 'custom' ? a.palette : '';
  const light = vars(t.accent, t.tint, t.muted, false, pid);
  const dark = vars(t.accent, t.tint, t.muted, true, pid);
  return `:root { ${light} }\n@media (prefers-color-scheme: dark) { :root:not([data-theme='light']) { ${dark} } }\n:root[data-theme='dark'] { ${dark} }`;
}

/** Swatch colours for a preview: accent, background, surface. */
export function swatch(a?: Appearance, dark = false) {
  if (a?.palette === 'addition') {
    const v = dark ? BRAND_DARK : BRAND_LIGHT;
    return { accent: v['--accent'], bg: v['--bg'], surface: v['--surface'], s2: v['--surface-2'], border: v['--border'], soft: BRAND.vivid };
  }
  const t = resolveTheme(a);
  const s = SURFACES[t.tint][dark ? 'dark' : 'light'];
  const acc = dark ? until(t.accent, '#ffffff', s[1], 3.2) : until(t.accent, '#000000', '#ffffff', 3.2);
  return { accent: acc, bg: s[0], surface: s[1], s2: s[2], border: s[4], soft: dark ? mix(acc, s[1], 0.78) : mix(acc, '#ffffff', 0.9) };
}
