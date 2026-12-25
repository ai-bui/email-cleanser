// Turns many "From …" senders into a few broad labels (Menards, Home Depot, and Ace become Home Improvement), and finds
// mail for To Delete: kinds of short-lived mail, and senders whose mail matters even unread. Claude does that on the
// server. It gets each company sender's domain, display name, and email count, and the subject patterns of company mail
// with numbers blanked out ("your code is #"); never email text, and nothing from personal addresses. Everything here is
// plain logic, so the tests can check it without calling Claude.
import type { MessageSummary } from './gmail.ts';
import { isPersonal, rootDomain, subjectTemplate, type ShortKind } from './categorize.ts';

/** One company that sent mail in the scan. */
export type Sender = { domain: string; name: string; count: number };
/** A subject that repeats in company mail, with its numbers blanked out ("your code is #"), and its busiest sender. */
export type Pattern = { text: string; domain: string; count: number };
/** Everything Claude's answer gives the scan: label groups, senders to keep out of To Delete, and short-lived kinds. */
export type Sorted = { groups: Grouping; keep: string[]; kinds: ShortKind[] };
/** What comes back from grouping: a label name and the domains it covers. */
export type Grouping = { name: string; domains: string[] }[];
/** A domain's place in a group, as `propose` uses it. */
export type GroupOf = Record<string, { key: string; name: string; q: string }>;

export const MAX_SENDERS = 1500; // the busiest senders of even the biggest scan, so one call stays cheap
export const MAX_PATTERNS = 300;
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

/** Subjects that repeat (two or more times) in company mail, busiest first. Mail from personal addresses never counts. */
export function patternsOf(sample: MessageSummary[], cap = MAX_PATTERNS): Pattern[] {
  const by = new Map<string, { count: number; domains: Map<string, number> }>();
  for (const m of sample) {
    const domain = rootDomain(m.fromAddress);
    if (!domain.includes('.') || isPersonal(domain)) continue;
    const t = subjectTemplate(m.subject, 2);
    if (!t) continue;
    const cur = by.get(t.text) ?? { count: 0, domains: new Map() };
    cur.count++;
    cur.domains.set(domain, (cur.domains.get(domain) ?? 0) + 1);
    by.set(t.text, cur);
  }
  return [...by]
    .filter(([, v]) => v.count >= 2)
    .map(([text, v]) => ({ text, domain: [...v.domains].sort((a, b) => b[1] - a[1])[0][0], count: v.count }))
    .sort((a, b) => b.count - a.count || a.text.localeCompare(b.text))
    .slice(0, cap);
}

/** What Claude is asked. Senders and patterns are numbered so the answer can name them by number, which keeps it short and fast. */
export function groupingPrompt(senders: Sender[], patterns: Pattern[] = []): string {
  const list = senders.map((s, i) => `${i + 1}. ${s.domain} (${s.name}), ${s.count} emails`).join('\n');
  const subjects = patterns.map((p, i) => `${i + 1}. "${p.text}" from ${p.domain}, ${p.count} emails`).join('\n');
  return `These companies sent email to one person, who wants to sort it into Gmail labels and clean out what they don't need.

categories: group the senders into categories that would make good Gmail labels.
- Make 5 to 15 categories, based on what each company is or does.
- Name each in 1 to 3 plain words, Title Case, like Home Improvement, Banking, Food Delivery, or Travel.
- Put each sender in at most one category. Leave out any sender you can't place with confidence rather than guessing.
- Don't make a catch-all category such as Other or Misc.

keep: the senders whose mail can matter even if it's never opened, such as banks, credit cards, insurance, healthcare, government, taxes, utilities, schools, and employers. Leave out stores, brands, newsletters, and social networks.

shortLived: from the subject patterns (# stands for a number), the kinds of mail that are useless a few weeks after they arrive, such as verification codes, sign-in alerts, shipping and delivery updates, social and app notifications, reminders, and limited-time sales.
- Make 0 to 8 kinds, each named in 1 to 3 plain words, Title Case, like Verification Codes or Shipping Updates.
- Never include receipts, statements, bills, tax forms, contracts, or anything about money owed or paid.
- Leave out any pattern you're unsure about, and any that comes from a sender in keep.

Refer to senders and patterns by their numbers.

Senders:
${list}${patterns.length ? `\n\nSubject patterns:\n${subjects}` : ''}`;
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

/**
 * Turns Claude's whole numbered answer into what the scan uses: the groups, the domains of senders to keep, and the
 * short-lived kinds as subject patterns. Numbers it made up are dropped, and a pattern goes in one kind at most.
 */
export function fromAnswer(senders: Sender[], patterns: Pattern[], answer: { categories: { name: string; senders: number[] }[]; keep: number[]; shortLived: { name: string; patterns: number[] }[] }): Sorted {
  const valid = (n: number, max: number) => Number.isInteger(n) && n >= 1 && n <= max;
  const keep = [...new Set(answer.keep.filter((n) => valid(n, senders.length)).map((n) => senders[n - 1].domain))];
  const kept = new Set(keep);
  const used = new Set<number>();
  const kinds: ShortKind[] = [];
  for (const k of answer.shortLived) {
    const name = cleanName(k.name);
    const list: string[] = [];
    for (const n of k.patterns) {
      // A pattern from a sender to keep stays out, even if Claude listed it in both.
      if (!valid(n, patterns.length) || used.has(n) || kept.has(patterns[n - 1].domain)) continue;
      used.add(n);
      list.push(patterns[n - 1].text);
    }
    if (name && list.length) kinds.push({ name, patterns: list });
  }
  return { groups: fromNumbers(senders, answer.categories), keep, kinds };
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
