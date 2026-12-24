// Turns many "From …" senders into a few broad labels (Menards, Home Depot, and Ace become Home Improvement). Claude
// does the grouping on the server; only each sender's domain, display name, and email count go to it, never subjects
// or email text. Everything here is plain logic, so the tests can check it without calling Claude.
import type { MessageSummary } from './gmail.ts';
import { isPersonal, rootDomain } from './categorize.ts';

/** One company that sent mail in the scan. */
export type Sender = { domain: string; name: string; count: number };
/** What comes back from grouping: a label name and the domains it covers. */
export type Grouping = { name: string; domains: string[] }[];
/** A domain's place in a group, as `propose` uses it. */
export type GroupOf = Record<string, { key: string; name: string; q: string }>;

export const MAX_SENDERS = 1500; // the busiest senders of even a 20,000-email scan, so one call stays cheap
const MAX_DOMAINS = 60; // per label, so its Gmail search stays a sensible length

/** Company senders in a scan, busiest first. People writing from Gmail or Outlook addresses stay out: they aren't companies to group, and their names stay private. */
export function sendersOf(sample: MessageSummary[], cap = MAX_SENDERS): Sender[] {
  const by = new Map<string, { count: number; names: Map<string, number> }>();
  for (const m of sample) {
    const domain = rootDomain(m.fromAddress);
    if (!domain.includes('.') || isPersonal(domain)) continue;
    const cur = by.get(domain) ?? { count: 0, names: new Map() };
    cur.count++;
    cur.names.set(m.fromName, (cur.names.get(m.fromName) ?? 0) + 1);
    by.set(domain, cur);
  }
  return [...by]
    .map(([domain, v]) => ({ domain, name: [...v.names].sort((a, b) => b[1] - a[1])[0][0].slice(0, 60), count: v.count }))
    .sort((a, b) => b.count - a.count || a.domain.localeCompare(b.domain))
    .slice(0, cap);
}

/** What Claude is asked. Senders are numbered so the answer can name them by number, which keeps it short and fast. */
export function groupingPrompt(senders: Sender[]): string {
  const list = senders.map((s, i) => `${i + 1}. ${s.domain} (${s.name}), ${s.count} emails`).join('\n');
  return `These companies sent email to one person. Group them into categories that would make good Gmail labels for sorting that mail.

- Make 5 to 15 categories, based on what each company is or does.
- Name each in 1 to 3 plain words, Title Case, like Home Improvement, Banking, Food Delivery, or Travel.
- Put each sender in at most one category. Leave out any sender you can't place with confidence rather than guessing.
- Don't make a catch-all category such as Other or Misc.
- Refer to senders by their numbers.

Senders:
${list}`;
}

/** Turns Claude's numbered answer into domains, dropping numbers it made up and senders it put in two places. */
export function fromNumbers(senders: Sender[], answer: { name: string; senders: number[] }[]): Grouping {
  const used = new Set<number>();
  const out: Grouping = [];
  for (const g of answer) {
    const domains: string[] = [];
    for (const n of g.senders) {
      if (!Number.isInteger(n) || n < 1 || n > senders.length || used.has(n)) continue;
      used.add(n);
      domains.push(senders[n - 1].domain);
    }
    if (domains.length) out.push({ name: g.name, domains });
  }
  return out;
}

const cleanName = (raw: string) => raw.replace(/[/\\]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 40);
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/**
 * Which group each domain belongs to, with the label's Gmail search. A label lists at most 60 domains, so a domain past
 * that stays on its own, and what a scan suggests always matches what applying the label would find.
 */
export function groupOf(groups: Grouping): GroupOf {
  const out: GroupOf = {};
  const byKey = new Map<string, { name: string; domains: string[] }>();
  const taken = new Set<string>(); // a domain belongs to the first group that lists it
  for (const g of groups) {
    const name = cleanName(g.name);
    const key = `group:${slug(name)}`;
    if (!name || key === 'group:') continue;
    // Two groups that clean up to the same name are one label.
    const cur = byKey.get(key) ?? { name, domains: [] };
    for (const d of g.domains) {
      if (taken.has(d) || cur.domains.length >= MAX_DOMAINS) continue;
      taken.add(d);
      cur.domains.push(d);
    }
    byKey.set(key, cur);
  }
  for (const [key, g] of byKey) {
    if (!g.domains.length) continue;
    const q = g.domains.length === 1 ? `from:${g.domains[0]}` : `from:(${g.domains.join(' OR ')})`;
    for (const d of g.domains) out[d] = { key, name: g.name, q };
  }
  return out;
}
