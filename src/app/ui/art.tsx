import { useId } from 'react';

// Everything colorful is generated from a name, so the same sender or category always looks the same. The scenes are
// spruce forests in layers: sky, mountains, mist, and three rows of trees, with details that depend on the mood.
const SKIES = [
  ['#1f5c4a', '#8fcf9a'], // spruce to moss
  ['#2c7a8c', '#c3ebdf'], // lake and mist
  ['#e3b34a', '#e8743c'], // low golden sun
  ['#7a5638', '#e8b85a'], // bark and amber
  ['#3f5c8f', '#bcd2ec'], // blue dusk
  ['#c4453f', '#f3bd55'], // lingonberry sunset
  ['#2b2554', '#b98ab5'], // night with aurora
  ['#a8c256', '#2f7d5b'], // moss to pine
];
const INK = '#10261f';
const NIGHT = 6;
const SNOWY = new Set([1, 4, 6]);

export const hash = (s: string) => {
  let h = 2166136261;
  for (const c of s) {
    h ^= c.charCodeAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
};

const skyIndex = (seed: string) => hash(seed) % SKIES.length;
const skyOf = (seed: string) => SKIES[skyIndex(seed)];

// A small seeded random, so a seed always draws the same forest.
function rng(seed: string) {
  let a = hash(seed) || 1;
  return () => {
    a = (Math.imul(a, 1664525) + 1013904223) >>> 0;
    return a / 4294967296;
  };
}

const f = (n: number) => n.toFixed(1);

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

/** A row of `count` trees across the width, each a little different in height, width, and lean. */
function trees(r: () => number, width: number, base: number, count: number, hMin: number, hMax: number, wMin: number, wMax: number, tiers: number) {
  let d = '';
  const step = width / count;
  for (let i = 0; i < count + 1; i++) {
    const x = -step * 0.3 + i * step + (r() - 0.5) * step * 0.7;
    d += spruce(x, base + (r() - 0.5) * 4, hMin + r() * (hMax - hMin), wMin + r() * (wMax - wMin), (r() - 0.5) * 5, tiers);
  }
  return d;
}

/** A line of mountains: a few overlapping waves with some roughness. */
function ridge(r: () => number, base: number, amp: number) {
  const p1 = r() * 6, p2 = r() * 6, f1 = 0.016 + r() * 0.012, f2 = 0.04 + r() * 0.02;
  let d = `M-4,92`;
  for (let x = -4; x <= 304; x += 5) {
    const y = base - amp * (0.55 + 0.3 * Math.sin(x * f1 + p1) + 0.2 * Math.sin(x * f2 + p2) + (r() - 0.5) * 0.08);
    d += `L${f(x)},${f(y)}`;
  }
  return `${d}L304,92Z`;
}

/** The main color of a name's sky, for small dots. */
export const colorOf = (seed: string) => skyOf(seed)[0];

/** A round badge with the sender's first letter on a gradient. */
export function Avatar({ name, size = 42 }: { name: string; size?: number }) {
  const [a, b] = skyOf(name);
  const letter = (name.match(/[a-z0-9]/i)?.[0] ?? '?').toUpperCase();
  return (
    <span aria-hidden style={{ width: size, height: size, background: `linear-gradient(135deg, ${a}, ${b})`, fontSize: size * 0.46 }} className="avatar">
      {letter}
    </span>
  );
}

/** A scene for a seed: sky, sun or moon, mountains, mist, and three rows of spruces with grass in front. */
export function Art({ seed }: { seed: string }) {
  const id = useId().replace(/:/g, '');
  const idx = skyIndex(seed);
  const [a, b] = SKIES[idx];
  const r = rng(seed);
  const night = idx === NIGHT;
  const sx = 40 + r() * 220;
  const sy = 20 + r() * 16;
  const sr = night ? 9 : 11 + r() * 7;

  const ridgeFar = ridge(r, 62, 26);
  const ridgeNear = ridge(r, 70, 22);
  const far = trees(r, 300, 78, 17, 20, 30, 10, 14, 4);
  const mid = trees(r, 300, 88, 11, 32, 46, 16, 22, 5);
  const near = trees(r, 300, 100, 7, 52, 72, 26, 36, 6);

  // Details that depend on the mood of the sky.
  const stars = night || idx === 4 ? Array.from({ length: night ? 34 : 12 }, () => [r() * 300, r() * 42, 0.5 + r() * 0.9] as const) : [];
  const flakes = SNOWY.has(idx) ? Array.from({ length: 22 }, () => [r() * 300, r() * 90, 0.7 + r() * 0.9] as const) : [];
  const birds = !night && r() > 0.35 ? Array.from({ length: 2 + Math.floor(r() * 3) }, () => [30 + r() * 240, 10 + r() * 24, 3 + r() * 3] as const) : [];
  const grass = Array.from({ length: 46 }, () => [r() * 300, 4 + r() * 9, (r() - 0.5) * 6] as const);
  const rays = !night ? [0, 1, 2].map((i) => ({ x: sx + (i - 1) * 34 + (r() - 0.5) * 20, w: 7 + r() * 9 })) : [];

  return (
    <svg viewBox="0 0 300 90" preserveAspectRatio="xMidYMax slice" className="art" aria-hidden>
      <defs>
        <linearGradient id={`s${id}`} x1="0" y1="0" x2="0.25" y2="1">
          <stop offset="0" stopColor={a} />
          <stop offset="1" stopColor={b} />
        </linearGradient>
        <radialGradient id={`g${id}`}>
          <stop offset="0" stopColor="#fff8dc" stopOpacity="0.9" />
          <stop offset="0.4" stopColor="#fff8dc" stopOpacity="0.35" />
          <stop offset="1" stopColor="#fff8dc" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`m${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity="0" />
          <stop offset="0.55" stopColor="#fff" stopOpacity="0.42" />
          <stop offset="1" stopColor="#fff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`t${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1d4d3f" />
          <stop offset="0.7" stopColor={INK} />
        </linearGradient>
        <linearGradient id={`a${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#7df0b4" stopOpacity="0.55" />
          <stop offset="1" stopColor="#5aa8ff" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`r${id}`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#fff8dc" stopOpacity="0.22" />
          <stop offset="1" stopColor="#fff8dc" stopOpacity="0" />
        </linearGradient>
      </defs>

      <rect width="300" height="90" fill={`url(#s${id})`} />
      {night && (
        <>
          <path d={`M0,34 C60,6 110,44 170,18 S260,12 300,30 V0 H0Z`} fill={`url(#a${id})`} />
          <path d={`M0,48 C70,22 130,56 200,30 S270,28 300,44 V0 H0Z`} fill={`url(#a${id})`} opacity="0.55" />
        </>
      )}
      {stars.map(([x, y, s], i) => <circle key={i} cx={f(x)} cy={f(y)} r={f(s * 0.7)} fill="#fff" opacity="0.85" />)}
      <circle cx={f(sx)} cy={f(sy)} r={f(sr * 3.2)} fill={`url(#g${id})`} />
      <circle cx={f(sx)} cy={f(sy)} r={f(sr)} fill={night ? '#f4f1e4' : '#fff8dc'} />
      {night && <circle cx={f(sx + sr * 0.35)} cy={f(sy - sr * 0.2)} r={f(sr * 0.85)} fill={b} opacity="0.45" />}
      {birds.map(([x, y, s], i) => <path key={i} d={`M${f(x - s)},${f(y)} Q${f(x - s / 2)},${f(y - s * 0.8)} ${f(x)},${f(y)} Q${f(x + s / 2)},${f(y - s * 0.8)} ${f(x + s)},${f(y)}`} fill="none" stroke={INK} strokeWidth="0.9" strokeLinecap="round" opacity="0.6" />)}

      <path d={ridgeFar} fill={INK} opacity="0.16" />
      <path d={ridgeNear} fill={INK} opacity="0.26" />
      <rect y="38" width="300" height="34" fill={`url(#m${id})`} />
      <path d={far} fill={INK} opacity="0.34" />
      {rays.map((ray, i) => <path key={i} d={`M${f(sx)},${f(sy)} L${f(ray.x - ray.w)},92 L${f(ray.x + ray.w)},92Z`} fill={`url(#r${id})`} />)}
      <rect y="52" width="300" height="30" fill={`url(#m${id})`} opacity="0.8" />
      <path d={mid} fill="#17493b" opacity="0.92" />
      <rect y="62" width="300" height="26" fill={`url(#m${id})`} opacity="0.5" />
      <path d={near} fill={`url(#t${id})`} />
      {grass.map(([x, h, lean], i) => <path key={i} d={`M${f(x)},92 Q${f(x + lean / 2)},${f(92 - h / 2)} ${f(x + lean)},${f(92 - h)}`} fill="none" stroke={INK} strokeWidth="1.1" strokeLinecap="round" />)}
      {flakes.map(([x, y, s], i) => <circle key={i} cx={f(x)} cy={f(y)} r={f(s)} fill="#fff" opacity="0.75" />)}
    </svg>
  );
}

/** The app mark: an envelope with a little spruce. */
export function Logo({ size = 36 }: { size?: number }) {
  const id = useId().replace(/:/g, '');
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden>
      <defs>
        <linearGradient id={`l${id}`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#17483a" />
          <stop offset="0.6" stopColor="#2c7a58" />
          <stop offset="1" stopColor="#58a06a" />
        </linearGradient>
      </defs>
      <rect x="2" y="5" width="44" height="40" rx="12" fill={INK} />
      <rect x="2" y="2" width="44" height="40" rx="12" fill={`url(#l${id})`} stroke={INK} strokeWidth="3" />
      <rect x="9" y="15" width="27" height="19" rx="4" fill="#eef1e6" stroke={INK} strokeWidth="2.5" />
      <path d="M10 17 L22.5 27 L35 17" fill="none" stroke={INK} strokeWidth="2.5" strokeLinejoin="round" />
      <path d="M38 2 L44 12 L41 12 L45.5 19 L31 19 L35 12 L32 12 Z" fill="#e3b34a" stroke={INK} strokeWidth="2" strokeLinejoin="round" />
      <rect x="37" y="19" width="2" height="4" fill={INK} />
    </svg>
  );
}
