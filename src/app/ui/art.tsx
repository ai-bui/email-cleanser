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

/**
 * A spruce drawn tier by tier, with branches that droop at the tips and tuck in underneath, so it reads as a tree and
 * not a triangle. `x` is the trunk, `base` the ground, `lean` how far the top leans.
 */
function spruce(x: number, base: number, h: number, w: number, lean: number, tiers: number): string {
  const top = base - h;
  const segs: { from: P; c: P; to: P }[] = [];
  let prev: P = { ax: lean, off: 0, y: top };
  for (let i = 0; i < tiers; i++) {
    const t = i / (tiers - 1);
    const y = top + h * (0.16 + 0.74 * t);
    const hw = w * 0.5 * (0.26 + 0.74 * t);
    const ax = lean * (1 - t);
    const tip: P = { ax, off: hw, y: y + h * 0.035 };
    segs.push({ from: prev, c: { ax, off: hw * 0.5, y: y - h * 0.1 }, to: tip });
    const last = i === tiers - 1;
    const notch: P = last ? { ax: 0, off: w * 0.05, y: base - h * 0.07 } : { ax, off: hw * 0.2, y: y - h * 0.02 };
    segs.push({ from: tip, c: { ax, off: hw * 0.45, y: y + h * 0.02 }, to: notch });
    prev = notch;
  }
  const R = (p: P) => `${f(x + p.ax + p.off)},${f(p.y)}`;
  const L = (p: P) => `${f(x + p.ax - p.off)},${f(p.y)}`;
  let d = `M${R(segs[0].from)}`;
  for (const s of segs) d += `Q${R(s.c)} ${R(s.to)}`;
  d += `L${L(segs[segs.length - 1].to)}`;
  for (let i = segs.length - 1; i >= 0; i--) d += `Q${L(segs[i].c)} ${L(segs[i].from)}`;
  const tw = w * 0.05;
  return `${d}ZM${f(x - tw)},${f(base - h * 0.07)}h${f(tw * 2)}v${f(h * 0.09)}h${f(-tw * 2)}Z`;
}

/** A row of trees across the width, each a little different in height, width, and lean. */
function trees(r: () => number, base: number, count: number, hMin: number, hMax: number, wMin: number, wMax: number, tiers: number) {
  let d = '';
  const step = 300 / count;
  for (let i = 0; i < count + 1; i++) {
    const x = -step * 0.3 + i * step + (r() - 0.5) * step * 0.7;
    d += spruce(x, base + (r() - 0.5) * 3, hMin + r() * (hMax - hMin), wMin + r() * (wMax - wMin), (r() - 0.5) * 4, tiers);
  }
  return d;
}

/** A line of mountains: a few overlapping waves with some roughness. */
function ridge(r: () => number, base: number, amp: number, bottom: number) {
  const p1 = r() * 6, p2 = r() * 6, f1 = 0.016 + r() * 0.012, f2 = 0.04 + r() * 0.02;
  let d = `M-4,${bottom}`;
  for (let x = -4; x <= 304; x += 5) {
    const y = base - amp * (0.55 + 0.3 * Math.sin(x * f1 + p1) + 0.2 * Math.sin(x * f2 + p2) + (r() - 0.5) * 0.06);
    d += `L${f(x)},${f(y)}`;
  }
  return `${d}L304,${bottom}Z`;
}

// Three times of day, one per tab: a bright noon, a sunset, and a night with an aurora. Each sets the sky, the sun or
// moon, the mountains, the haze between the rows, and the trees, which darken toward the front.
type Mood = {
  sky: [number, string][];
  orb: string;
  orbR: number;
  glow: string;
  ridges: [string, string];
  haze: string;
  hazeOpacity: number;
  rows: [string, string, string];
};
const MOODS = {
  day: { sky: [[0, '#1c64a8'], [0.5, '#4596d0'], [0.82, '#9fd2e8'], [1, '#e6f5e8']], orb: '#fffbe6', orbR: 9, glow: '#fff1a8', ridges: ['#7aa9c6', '#5a8fa6'], haze: '#eef9f4', hazeOpacity: 0.55, rows: ['#5f9d78', '#2d7650', '#164b31'] },
  sunset: { sky: [[0, '#2b1f5e'], [0.42, '#86407c'], [0.74, '#e0706a'], [1, '#ffc47a']], orb: '#ffe6a8', orbR: 13, glow: '#ffb066', ridges: ['#8f4b73', '#62345f'], haze: '#ffb488', hazeOpacity: 0.35, rows: ['#4b2c57', '#301d40', '#170f22'] },
  night: { sky: [[0, '#07161f'], [0.55, '#10353b'], [1, '#3b6b66']], orb: '#f2efdc', orbR: 6, glow: '#d8ecdc', ridges: ['#29514a', '#1f433d'], haze: '#9fc4b6', hazeOpacity: 0.25, rows: ['#1a3f37', '#11302a', '#091d18'] },
} satisfies Record<string, Mood>;
export type MoodName = keyof typeof MOODS;

/** The color at the very top of a sky, so the phone's status bar can match it. */
export const skyTop = (mood: MoodName) => MOODS[mood].sky[0][1];

/** A soft cloud: a few overlapping puffs on a flat bottom. */
function cloud(x: number, y: number, s: number) {
  return `M${f(x - 14 * s)},${f(y)}a${f(6 * s)},${f(6 * s)} 0 0 1 ${f(8 * s)},${f(-6 * s)}a${f(8 * s)},${f(8 * s)} 0 0 1 ${f(14 * s)},${f(-3 * s)}a${f(6 * s)},${f(6 * s)} 0 0 1 ${f(10 * s)},${f(5 * s)}a${f(4 * s)},${f(4 * s)} 0 0 1 ${f(-4 * s)},${f(4 * s)}Z`;
}

/**
 * A spruce forest: sky, sun or moon, two mountain ridges, haze, and three rows of trees, with clouds and birds by day,
 * a low sun at sunset, and stars and an aurora at night. `height` is in units of a 300-wide picture and `depth`
 * scales the forest, so a short masthead and a tall landing share one look. The sun and moon stay high and to the
 * right, clear of the title; the sunset sun sits low behind the ridges.
 */
export function Scene({ seed, mood = 'day', height = 90, depth = 1 }: { seed: string; mood?: MoodName; height?: number; depth?: number }) {
  const id = useId().replace(/:/g, '');
  const m: Mood = MOODS[mood];
  const r = rng(seed);
  const H = height;
  const k = depth;
  const y = (o: number) => H - (92 - o) * k; // places a height from the original 90-tall picture, measured up from the ground
  const horizon = y(34); // about where the far ridge starts
  const sunset = mood === 'sunset';
  const night = mood === 'night';

  const ox = sunset ? 70 + r() * 160 : 190 + r() * 40;
  const oy = sunset ? y(54) : Math.max(16, horizon * 0.32);
  const or = m.orbR * Math.max(1, k * 0.9);

  const ridgeFar = ridge(r, y(60), 26 * k, H + 2);
  const ridgeNear = ridge(r, y(70), 20 * k, H + 2);
  const far = trees(r, y(80), Math.round(17 / k), 20 * k, 30 * k, 10 * k, 14 * k, 4);
  const mid = trees(r, y(90), Math.round(12 / k), 32 * k, 46 * k, 16 * k, 22 * k, 5);
  const near = trees(r, H + 6, Math.round(8 / k), 50 * k, 70 * k, 26 * k, 34 * k, 6);

  const stars = night ? Array.from({ length: Math.round(H / 4) }, () => [r() * 300, r() * horizon, 0.25 + r() * 0.5, 0.25 + r() * 0.55] as const) : [];
  // Clouds float in the band between the title and the mountains, where they don't sit behind any words.
  const clouds = mood === 'day' ? Array.from({ length: 3 }, (_, i) => [20 + i * 95 + r() * 50, horizon * (0.74 + r() * 0.2), 0.7 + r() * 0.6] as const) : [];
  const birds = night ? [] : Array.from({ length: 2 + Math.floor(r() * 3) }, () => [120 + r() * 160, horizon * (0.55 + r() * 0.3), 2 + r() * 2] as const);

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
        <linearGradient id={`m${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={m.haze} stopOpacity="0" />
          <stop offset="0.55" stopColor={m.haze} stopOpacity={m.hazeOpacity} />
          <stop offset="1" stopColor={m.haze} stopOpacity="0" />
        </linearGradient>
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
      </defs>

      <rect width="300" height={H} fill={`url(#s${id})`} />
      {night && (
        <g opacity="0.75">
          <path d={`M-10,${f(horizon * 0.35)} C60,${f(horizon * 0.05)} 120,${f(horizon * 0.75)} 190,${f(horizon * 0.3)} S270,${f(horizon * 0.15)} 310,${f(horizon * 0.45)} L310,${f(horizon * 0.95)} C240,${f(horizon * 0.6)} 160,${f(horizon * 1.05)} 90,${f(horizon * 0.7)} S20,${f(horizon * 0.8)} -10,${f(horizon * 0.95)}Z`} fill={`url(#a${id})`} />
          <path d={`M-10,${f(horizon * 0.6)} C80,${f(horizon * 0.3)} 150,${f(horizon * 0.85)} 230,${f(horizon * 0.5)} S290,${f(horizon * 0.45)} 310,${f(horizon * 0.6)} L310,${f(horizon)} L-10,${f(horizon)}Z`} fill={`url(#a${id})`} opacity="0.6" />
        </g>
      )}
      {stars.map(([sx, sy, s, o], i) => <circle key={i} cx={f(sx)} cy={f(sy)} r={f(s)} fill="#f4f1e4" opacity={f(o)} />)}
      <circle cx={f(ox)} cy={f(oy)} r={f(or * (sunset ? 5 : 4))} fill={`url(#g${id})`} />
      <circle cx={f(ox)} cy={f(oy)} r={f(or)} fill={m.orb} mask={night ? `url(#c${id})` : undefined} />
      {clouds.map(([cx, cy, s], i) => <path key={i} d={cloud(cx, cy, s)} fill="#fff" opacity="0.85" />)}
      {birds.map(([bx, by, s], i) => <path key={i} d={`M${f(bx - s)},${f(by)} Q${f(bx - s / 2)},${f(by - s * 0.8)} ${f(bx)},${f(by)} Q${f(bx + s / 2)},${f(by - s * 0.8)} ${f(bx + s)},${f(by)}`} fill="none" stroke={sunset ? '#2b1630' : '#123a4f'} strokeWidth="0.8" strokeLinecap="round" opacity="0.7" />)}

      <path d={ridgeFar} fill={m.ridges[0]} />
      <path d={ridgeNear} fill={m.ridges[1]} />
      <rect y={f(y(40))} width="300" height={f(36 * k)} fill={`url(#m${id})`} />
      <path d={far} fill={m.rows[0]} />
      <rect y={f(y(56))} width="300" height={f(30 * k)} fill={`url(#m${id})`} opacity="0.8" />
      <path d={mid} fill={m.rows[1]} />
      <rect y={f(y(66))} width="300" height={f(26 * k)} fill={`url(#m${id})`} opacity="0.5" />
      <path d={near} fill={m.rows[2]} />
    </svg>
  );
}

/** The app mark: a letter in front of a lone spruce. */
export function Logo({ size = 36 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden style={{ flex: 'none', display: 'block' }}>
      <defs>
        <linearGradient id={`l${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#2a5d4d" />
          <stop offset="1" stopColor="#123329" />
        </linearGradient>
      </defs>
      <rect width="48" height="48" rx="12" fill={`url(#l${id})`} />
      <path d="M31 6 L36.5 14.5 H34 L38.5 21.5 H35.5 L40 29 H22 L26.5 21.5 H23.5 L28 14.5 H25.5 Z" fill="#b9cc84" />
      <rect x="8" y="20" width="27" height="19" rx="3.5" fill="#f2efe4" />
      <path d="M9.5 22 L21.5 31 L33.5 22" fill="none" stroke="#1d4a3c" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
