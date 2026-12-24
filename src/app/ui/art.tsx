import { useId } from 'react';

// Everything here is drawn from a name, so the same sender, category, or screen always looks the same.

export const hash = (s: string) => {
  let h = 2166136261;
  for (const c of s) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

// A small seeded random, so a seed always draws the same forest.
function rng(seed: string) {
  let a = hash(seed) || 1;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

const f = (n: number) => n.toFixed(1);

// Trail blaze colors: the paint foresters use to mark a path, muted to sit with the greens. Avatars share them.
const BLAZES = ['#2f6b55', '#7d9447', '#a08a3c', '#3f7484', '#7b5a45', '#4f8a5b', '#56677a', '#b0773a', '#86607a', '#5f7a3a'];
const BERRY = '#a3413a';
const STONE = '#8a978f';

/** The color that marks a category everywhere. Keyed by its name, so a pile in Mail matches its row in Categories. */
export function blazeColor(name: string): string {
  const n = name.replace(/^Cleanser\//, '').replace(/\//g, '-').trim().toLowerCase();
  if (n === 'to delete') return BERRY;
  if (n === 'review') return STONE;
  return BLAZES[hash(n) % BLAZES.length];
}

/** A painted trail blaze: a slightly uneven upright mark, like paint on bark. */
export function Blaze({ name, size = 14 }: { name: string; size?: number }) {
  return (
    <svg width={size} height={size * 1.35} viewBox="0 0 20 27" aria-hidden style={{ flex: 'none', display: 'block' }}>
      <path d="M3.4 2.2Q10 1 17 2.1Q18.5 13.4 17.5 24.7Q10 26 2.8 24.9Q1.5 13.6 3.4 2.2Z" fill={blazeColor(name)} />
      <path d="M5 4.2Q9 3.6 12.5 4Q12 14 12.6 22.8Q8.5 23.4 5.2 22.9Q4.4 13 5 4.2Z" fill="#fff" opacity="0.1" />
    </svg>
  );
}

/** A round badge with the sender's first letter, in one of the blaze colors. */
export function Avatar({ name, size = 42 }: { name: string; size?: number }) {
  const letter = (name.match(/[a-z0-9]/i)?.[0] ?? '?').toUpperCase();
  return (
    <span aria-hidden style={{ width: size, height: size, background: BLAZES[hash(name) % BLAZES.length], fontSize: size * 0.44 }} className="avatar">
      {letter}
    </span>
  );
}

type P = { ax: number; off: number; y: number }; // a point on a tree: its axis, how far out it is, and its height
type Tree = { full: string; lit: string; rim: string };

/**
 * A spruce drawn tier by tier, with branches that droop at the tips and tuck in underneath, so it reads as a tree and
 * not a triangle. Besides the silhouette it returns the half facing the light, and the top edge of each branch on that
 * side, which catches the light like a rim. `x` is the trunk, `base` the ground, `lean` how far the top leans.
 */
function spruce(x: number, base: number, h: number, w: number, lean: number, tiers: number, litRight: boolean): Tree {
  const top = base - h;
  const segs: { from: P; c: P; to: P }[] = [];
  let prev: P = { ax: lean, off: 0, y: top };
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const y = top + h * (0.14 + 0.76 * t);
    const hw = w * 0.5 * (0.22 + 0.78 * t);
    const ax = lean * (1 - t);
    const tip: P = { ax, off: hw, y: y + h * 0.03 };
    segs.push({ from: prev, c: { ax, off: hw * 0.55, y: y - h * 0.08 }, to: tip });
    const last = i === tiers - 1;
    const notch: P = last ? { ax: 0, off: w * 0.05, y: base - h * 0.06 } : { ax, off: hw * 0.24, y: y - h * 0.015 };
    segs.push({ from: tip, c: { ax, off: hw * 0.5, y: y + h * 0.02 }, to: notch });
    prev = notch;
  }
  const R = (p: P) => `${f(x + p.ax + p.off)},${f(p.y)}`;
  const L = (p: P) => `${f(x + p.ax - p.off)},${f(p.y)}`;
  let d = `M${R(segs[0].from)}`;
  for (const s of segs) d += `Q${R(s.c)} ${R(s.to)}`;
  d += `L${L(segs[segs.length - 1].to)}`;
  for (let i = segs.length - 1; i >= 0; i--) d += `Q${L(segs[i].c)} ${L(segs[i].from)}`;
  const tw = w * 0.045;
  const trunk = `M${f(x - tw)},${f(base - h * 0.07)}h${f(tw * 2)}v${f(h * 0.1)}h${f(-tw * 2)}Z`;

  const S = litRight ? R : L;
  let lit = `M${S(segs[0].from)}`;
  for (const s of segs) lit += `Q${S(s.c)} ${S(s.to)}`;
  lit += `L${f(x)},${f(base - h * 0.06)}Z`;
  // Only the outer half of each branch catches the light: the second half of its curve, out to the tip.
  const mix = (a: P, b: P, t: number): P => ({ ax: a.ax + (b.ax - a.ax) * t, off: a.off + (b.off - a.off) * t, y: a.y + (b.y - a.y) * t });
  let rim = '';
  for (let i = 0; i < segs.length; i += 2) {
    const { from, c, to } = segs[i];
    const mid = mix(mix(from, c, 0.5), mix(c, to, 0.5), 0.5);
    rim += `M${S(mid)}Q${S(mix(c, to, 0.5))} ${S(to)}`;
  }
  return { full: `${d}Z${trunk}`, lit, rim };
}

/** A row of trees across the width, each a little different in height, width, lean, and shade of green. */
function trees(r: () => number, base: number, count: number, hMin: number, hMax: number, wMin: number, wMax: number, tiers: number, lightX: number) {
  const step = 300 / count;
  return Array.from({ length: count + 1 }, (_, i) => {
    const x = -step * 0.3 + i * step + (r() - 0.5) * step * 0.7;
    const t = spruce(x, base + (r() - 0.5) * 3, hMin + r() * (hMax - hMin), wMin + r() * (wMax - wMin), (r() - 0.5) * 3, tiers, lightX > x);
    return { ...t, alt: r() < 0.5 };
  });
}

/** Rolling foothills: a few overlapping waves. */
function hills(r: () => number, base: number, amp: number, bottom: number) {
  const p1 = r() * 6, p2 = r() * 6, f1 = 0.016 + r() * 0.012, f2 = 0.04 + r() * 0.02;
  let d = `M-4,${bottom}`;
  for (let x = -4; x <= 304; x += 5) d += `L${f(x)},${f(base - amp * (0.55 + 0.3 * Math.sin(x * f1 + p1) + 0.2 * Math.sin(x * f2 + p2)))}`;
  return `${d}L304,${bottom}Z`;
}

/**
 * A mountain range that doesn't look like a row of triangles: slopes curve (steep near the top, easing out at the foot),
 * each peak has a steeper side and a gentler one, and the tall middle peak has shoulders on both sides. The face away
 * from the light is in shadow and the tallest tops have snow. Shadow and snow are clipped to the range.
 */
function mountains(r: () => number, base: number, amp: number, bottom: number, lightX: number) {
  const sc = amp / 21; // slopes grow with the height, so a taller picture is the same range stretched up, not a wider one
  type Peak = { x: number; h: number; s: number; sl: number; sr: number };
  const peak = (x: number, h: number, s: number): Peak => ({ x, h, s: s * sc, sl: 0.75 + r() * 0.5, sr: 0.75 + r() * 0.5 });
  // The middle peak sits right of the title and clear of the sun or moon; a lower peak and two shoulders fill out the
  // range. Nothing sits on the left edge, so no peak is ever cut in half there.
  const peaks: Peak[] = [
    peak(150, amp * 1.15, 0.62),
    peak(124, amp * 0.74, 0.6),
    peak(177, amp * 0.62, 0.58),
    peak(72, amp * 0.62, 0.66),
    peak(262 + r() * 20, amp * (0.55 + r() * 0.2), 0.6),
  ];
  // Any peak close to the sun or moon is kept low, so the light sits in a dip instead of on a summit.
  for (const q of peaks) if (Math.abs(q.x - lightX) < 40) q.h = Math.min(q.h, amp * 0.3);
  const at = (x: number) =>
    Math.max(
      amp * 0.12,
      ...peaks.map((q) => {
        const d = x - q.x;
        const run = q.h / (q.s * (d < 0 ? q.sl : q.sr));
        return q.h * Math.pow(Math.max(0, 1 - Math.abs(d) / run), 1.3);
      }),
    );
  let range = `M-4,${bottom}`;
  for (let x = -4; x <= 304; x += 2) range += `L${f(x)},${f(base - at(x) + (r() - 0.5) * amp * 0.03)}`;
  range += `L304,${bottom}Z`;
  let shade = '';
  let snow = '';
  for (const q of peaks) {
    const top = base - q.h;
    const dir = lightX > q.x ? -1 : 1; // shadow falls on the side away from the light
    const run = q.h / q.s;
    shade += `M${f(q.x)},${f(top)}L${f(q.x + dir * run * 0.08)},${f(top + q.h * 0.4)}L${f(q.x - dir * run * 0.05)},${f(top + q.h * 0.7)}L${f(q.x + dir * run * 0.1)},${f(bottom)}L${f(q.x + dir * run * 1.2)},${f(bottom)}Z`;
    if (q.h < amp * 0.85) continue;
    const sd = q.h * 0.28;
    const sr = sd / q.s;
    snow += `M${f(q.x)},${f(top - 1)}L${f(q.x - sr)},${f(top + sd)}L${f(q.x - sr * 0.55)},${f(top + sd * 0.7)}L${f(q.x - sr * 0.2)},${f(top + sd * 1.05)}L${f(q.x + sr * 0.15)},${f(top + sd * 0.62)}L${f(q.x + sr * 0.5)},${f(top + sd * 0.92)}L${f(q.x + sr)},${f(top + sd)}Z`;
  }
  return { range, shade, snow };
}

// Three times of day, one per tab: a bright noon, a sunset, and a night with an aurora. Distance shows in color, not
// fog: far rows are paler and bluer, near rows deep green, and each tree is lit on the side facing the sun or moon.
type Mood = {
  sky: [number, string][];
  orb: string;
  orbR: number;
  glow: string;
  peaks: [range: string, shade: string, snow: string];
  hills: string;
  far: string;
  back: string;
  mid: [string, string, string]; // two greens, so neighbors differ, and the lit side
  near: [string, string, string];
  rim: [color: string, opacity: number];
};
const MOODS = {
  day: {
    sky: [[0, '#1c64a8'], [0.5, '#4596d0'], [0.85, '#a8d8ec'], [1, '#d9f0ee']], orb: '#fffbe6', orbR: 9, glow: '#fff1a8',
    peaks: ['#8fb3cf', '#6f93b3', '#f7fbff'], hills: '#6f9fa0', far: '#5f9a86', back: '#3f7f63',
    mid: ['#2b6a4a', '#326f45', '#4b8f5c'], near: ['#163f2b', '#1b4630', '#2f6a42'], rim: ['#d8efa0', 0.55],
  },
  sunset: {
    sky: [[0, '#2b1f5e'], [0.42, '#86407c'], [0.74, '#e0706a'], [1, '#ffc47a']], orb: '#ffe6a8', orbR: 13, glow: '#ffb066',
    peaks: ['#a45f86', '#7b4171', '#ffd0b8'], hills: '#7a4068', far: '#683b63', back: '#553057',
    // Lifted from near-black and lit warm on the sun side, so the forest glows instead of reading darker than night.
    mid: ['#45294c', '#3e2546', '#a3584f'], near: ['#2b1a31', '#2f1d35', '#94473f'], rim: ['#ffb27a', 0.85],
  },
  night: {
    sky: [[0, '#07161f'], [0.55, '#10353b'], [1, '#3b6b66']], orb: '#f2efdc', orbR: 6, glow: '#d8ecdc',
    peaks: ['#33605e', '#24484a', '#cfe4ea'], hills: '#244a44', far: '#1f433c', back: '#183932',
    mid: ['#12302a', '#102b26', '#1e4a3f'], near: ['#081a16', '#0a1e19', '#163a31'], rim: ['#bfe8d6', 0.4],
  },
} satisfies Record<string, Mood>;
export type MoodName = keyof typeof MOODS;

/** The color at the very top of a sky, so the phone's status bar can match it. */
export const skyTop = (mood: MoodName) => MOODS[mood].sky[0][1];

/** A cumulus cloud: lumpy puffs on a flat base, with a shaded underside. Returned as ellipses (cx, cy, rx, ry). */
function puffy(x: number, y: number, s: number) {
  const bit = (dx: number, dy: number, rx: number, ry: number) => [x + dx * s, y + dy * s, rx * s, ry * s] as const;
  return { body: [bit(0, 0, 17, 4), bit(-10, -3, 8, 5.5), bit(-2, -6, 10, 8), bit(8, -3.5, 8.5, 6), bit(16, -0.5, 6, 3.2), bit(-17, 0, 5, 2.8)], shade: [bit(0, 2, 17, 3), bit(9, 1, 9, 3)] };
}

/** A streak of high cloud: two stacked, pointed-ended slivers of different lengths, like cloud pulled out by the wind. */
function wisp(x: number, y: number, w: number, h: number) {
  const sliver = (sx: number, sy: number, sw: number, sh: number) => `M${f(sx)},${f(sy)}Q${f(sx + sw * 0.5)},${f(sy - sh)} ${f(sx + sw)},${f(sy)}Q${f(sx + sw * 0.5)},${f(sy + sh * 0.55)} ${f(sx)},${f(sy)}Z`;
  return sliver(x, y, w, h) + sliver(x + w * 0.22, y + h * 1.5, w * 0.6, h * 0.7);
}

/**
 * A spruce forest: sky, sun or moon, snowy peaks, foothills, and four rows of trees, with clouds and birds by day, a
 * low sun at sunset, and stars and an aurora at night. `height` is in units of a 300-wide picture and `depth` scales
 * the forest, so a short masthead and a tall landing share one look. The sun and moon stay high and to the right,
 * clear of the title; the sunset sun sits low behind the peaks.
 */
export function Scene({ seed, mood = 'day', height = 90, depth = 1 }: { seed: string; mood?: MoodName; height?: number; depth?: number }) {
  const id = useId().replace(/:/g, '');
  const m: Mood = MOODS[mood];
  const r = rng(seed);
  const H = height;
  const k = depth;
  const y = (o: number) => H - (92 - o) * k; // places a height from the original 90-tall picture, measured up from the ground
  const horizon = y(34); // about where the tallest peaks reach
  const sunset = mood === 'sunset';
  const tall = H > 120; // the sign-in picture: its title sits higher up the sky, so the wisps stay below it
  const night = mood === 'night';

  // One landscape for every screen: only the sky and the light change. The sun and moon share one spot, in a dip of
  // the peaks, and the ground is drawn from its own fixed seed so it never changes with the seed or the mood.
  const ox = 215;
  const t = rng('spruce-forest');
  // The tall sign-in picture is mostly title, so its sun sits low, to the right of the tagline.
  const oy = sunset ? y(56) : Math.max(22, horizon * (H > 120 ? 0.78 : 0.5));
  const or = m.orbR * Math.max(1, k * 0.9);

  const range = mountains(t, y(66), 42 * k, H + 2, ox);
  const foothills = hills(t, y(74), 12 * k, H + 2);
  const far = trees(t, y(78), Math.round(24 / k), 13 * k, 20 * k, 6 * k, 9 * k, 4, ox);
  const back = trees(t, y(84), Math.round(17 / k), 20 * k, 30 * k, 10 * k, 14 * k, 5, ox);
  const mid = trees(t, y(92), Math.round(12 / k), 32 * k, 46 * k, 15 * k, 21 * k, 6, ox);
  const near = trees(t, H + 6, Math.round(10 / k), 54 * k, 74 * k, 25 * k, 33 * k, 8, ox);

  const stars = night ? Array.from({ length: Math.round(H / 4) }, () => [r() * 300, r() * horizon, 0.25 + r() * 0.5, 0.25 + r() * 0.55] as const) : [];
  // Clouds and birds stay between the title and the account button, so they never sit behind either.
  // Day has a mix: a couple of lumpy cumulus and some long wisps of high cloud. Sunset has only the wisps, lit warm.
  const clouds = mood === 'day' && !tall ? ([[118 + r() * 16, horizon * (0.78 + r() * 0.08), 0.8 + r() * 0.2], [240 + r() * 6, horizon * (0.84 + r() * 0.06), 0.5 + r() * 0.15]] as const) : [];
  // One wisp sits right of the title. The tall sign-in picture has no clouds or birds: its text fills the sky.
  const wisps = night || tall ? [] : ([[160 + r() * 6, horizon * (0.4 + r() * 0.04), 34 + r() * 6, 1.5]] as const);
  const wispColor = sunset ? '#ffc9a0' : '#ffffff';
  const birds = night || tall ? [] : Array.from({ length: 3 }, (_, i) => [128 + i * 20 + r() * 6, horizon * ((tall ? 0.5 : 0.3) + r() * 0.12) + i * 2, 2 + r() * 1.5] as const);
  const rim = { fill: 'none', stroke: m.rim[0], strokeOpacity: m.rim[1], strokeLinecap: 'round' as const };

  return (
    <svg viewBox={`0 0 300 ${H}`} preserveAspectRatio="xMidYMax slice" className="art" aria-hidden>
      <defs>
        <linearGradient id={`s${id}`} x1="0" y1="0" x2="0" y2="1">
          {m.sky.map(([o, c]) => <stop key={o} offset={o} stopColor={c} />)}
        </linearGradient>
        <radialGradient id={`g${id}`}>
          <stop offset="0" stopColor={m.glow} stopOpacity={sunset ? 0.75 : 0.55} />
          <stop offset="1" stopColor={m.glow} stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`a${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#8a6cff" stopOpacity="0" />
          <stop offset="0.45" stopColor="#5ef0b0" stopOpacity="0.5" />
          <stop offset="1" stopColor="#5ef0b0" stopOpacity="0" />
        </linearGradient>
        {/* The moon's crescent is cut out, so the aurora shows through where the shadow is. */}
        <mask id={`c${id}`}>
          <circle cx={f(ox)} cy={f(oy)} r={f(or)} fill="#fff" />
          <circle cx={f(ox + or * 0.42)} cy={f(oy - or * 0.22)} r={f(or * 0.86)} fill="#000" />
        </mask>
        <clipPath id={`p${id}`}><path d={range.range} /></clipPath>
      </defs>

      <rect width="300" height={H} fill={`url(#s${id})`} />
      {night && (
        <g opacity="0.75" className="art-sway">
          <path d={`M-10,${f(horizon * 0.35)} C60,${f(horizon * 0.05)} 120,${f(horizon * 0.75)} 190,${f(horizon * 0.3)} S270,${f(horizon * 0.15)} 310,${f(horizon * 0.45)} L310,${f(horizon * 0.95)} C240,${f(horizon * 0.6)} 160,${f(horizon * 1.05)} 90,${f(horizon * 0.7)} S20,${f(horizon * 0.8)} -10,${f(horizon * 0.95)}Z`} fill={`url(#a${id})`} />
          <path d={`M-10,${f(horizon * 0.6)} C80,${f(horizon * 0.3)} 150,${f(horizon * 0.85)} 230,${f(horizon * 0.5)} S290,${f(horizon * 0.45)} 310,${f(horizon * 0.6)} L310,${f(horizon)} L-10,${f(horizon)}Z`} fill={`url(#a${id})`} opacity="0.6" />
        </g>
      )}
      {stars.map(([sx, sy, s, o], i) => <circle key={i} className="art-twinkle" style={{ animationDuration: `${f(2 + (i % 5) * 0.9)}s`, animationDelay: `-${f((i * 0.7) % 4)}s` }} cx={f(sx)} cy={f(sy)} r={f(s)} fill="#f4f1e4" opacity={f(o)} />)}
      <circle className={sunset ? 'art-breathe' : undefined} cx={f(ox)} cy={f(oy)} r={f(or * (sunset ? 5 : 4))} fill={`url(#g${id})`} />
      <circle className={sunset ? 'art-bob' : undefined} cx={f(ox)} cy={f(oy)} r={f(or)} fill={m.orb} mask={night ? `url(#c${id})` : undefined} />
      {wisps.map(([wx, wy, w, bend], i) => <path key={`w${i}`} className="art-drift" style={{ animationDuration: `${30 + i * 7}s` }} d={wisp(wx, wy, w, bend)} fill={wispColor} opacity={sunset ? 0.55 : 0.6} />)}
      {clouds.map(([cx, cy, s], i) => {
        const c = puffy(cx, cy, s);
        return (
          <g key={i} className="art-drift" style={{ animationDuration: `${22 + i * 9}s` }}>
            {c.shade.map(([ex, ey, rx, ry], j) => <ellipse key={`s${j}`} cx={f(ex)} cy={f(ey)} rx={f(rx)} ry={f(ry)} fill="#9fbdd8" opacity="0.6" />)}
            {c.body.map(([ex, ey, rx, ry], j) => <ellipse key={j} cx={f(ex)} cy={f(ey)} rx={f(rx)} ry={f(ry)} fill="#fff" opacity="0.94" />)}
          </g>
        );
      })}
      <g className="art-fly">{birds.map(([bx, by, s], i) => <path key={i} className="art-flap" style={{ animationDelay: `-${f(i * 0.17)}s` }} d={`M${f(bx - s)},${f(by)} Q${f(bx - s / 2)},${f(by - s * 0.8)} ${f(bx)},${f(by)} Q${f(bx + s / 2)},${f(by - s * 0.8)} ${f(bx + s)},${f(by)}`} fill="none" stroke={sunset ? '#2b1630' : '#123a4f'} strokeWidth="0.8" strokeLinecap="round" opacity="0.7" />)}</g>

      <path d={range.range} fill={m.peaks[0]} />
      <g clipPath={`url(#p${id})`}>
        <path d={range.shade} fill={m.peaks[1]} />
        <path d={range.snow} fill={m.peaks[2]} opacity="0.92" />
      </g>
      <path d={foothills} fill={m.hills} />
      <path d={far.map((t) => t.full).join('')} fill={m.far} />
      <path d={back.map((t) => t.full).join('')} fill={m.back} />
      {/* Near trees are drawn one at a time, light and all, so a tree behind never lights up the one in front. */}
      {mid.map((t, i) => (
        <g key={`m${i}`}>
          <path d={t.full} fill={m.mid[t.alt ? 1 : 0]} />
          <path d={t.lit} fill={m.mid[2]} opacity="0.5" />
          <path d={t.rim} {...rim} strokeWidth={f(0.3 * k)} strokeOpacity={m.rim[1] * 0.5} />
        </g>
      ))}
      {near.map((t, i) => (
        <g key={`n${i}`}>
          <path d={t.full} fill={m.near[t.alt ? 1 : 0]} />
          <path d={t.lit} fill={m.near[2]} opacity="0.55" />
          <path d={t.rim} {...rim} strokeWidth={f(0.4 * k)} />
        </g>
      ))}
    </svg>
  );
}

/** The app mark: a cream envelope with a shaded flap and a spruce on it, on a tile of the app's green. `bare` leaves out the tile, for sitting on a banner. */
export function Logo({ size = 36, bare = false }: { size?: number; bare?: boolean }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox={bare ? '4 6 40 40' : '0 0 48 48'} aria-hidden style={{ flex: 'none', display: 'block', filter: bare ? 'drop-shadow(0 1px 3px rgba(0,0,0,0.35))' : undefined }}>
      <defs>
        <linearGradient id={`l${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#0f2a23" />
          <stop offset="1" stopColor="#1d4a3c" />
        </linearGradient>
        <clipPath id={`c${id}`}><rect x="7" y="12" width="34" height="24" rx="4.5" /></clipPath>
      </defs>
      {!bare && <rect width="48" height="48" rx="12" fill={`url(#l${id})`} />}
      <rect x="7" y="12" width="34" height="24" rx="4.5" fill="#f2efe4" />
      <path d="M5 10 H43 L24 27.5 Z" fill="#ddd7c4" clipPath={`url(#c${id})`} />
      <path d="M24 16 L28.8 22.5 H26.6 L31 29.5 H17 L21.4 22.5 H19.2 Z" fill="#1d4a3c" stroke="#f2efe4" strokeWidth="1.6" strokeLinejoin="round" paintOrder="stroke" />
    </svg>
  );
}
