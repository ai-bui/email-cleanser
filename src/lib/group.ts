// Sorts company mail into kinds of mail (Receipts and Orders, Money and Bills, Promotions, and so on), the way a person
// would: by what the mail is, not only who sent it. Claude does that on the server. It gets each company sender's domain,
// display name, and email count, and the subject patterns of company mail with numbers blanked out ("your code is #");
// never email text, and nothing from personal addresses. Everything here is plain logic, so the tests can check it
// without calling Claude.
import type { MessageSummary } from './gmail.ts';
import { isPersonal, patternQ, rootDomain, subjectTemplate } from './categorize.ts';

/** One company that sent mail in the scan. */
export type Sender = { domain: string; name: string; count: number };
/** A subject that repeats in company mail, with its numbers blanked out ("your code is #"), and its busiest sender. */
export type Pattern = { text: string; domain: string; count: number };
/** Part of one company's mail that belongs under a different label than the rest: Venmo's ads (a subject), or one address of a company (an address). */
export type Split = { name: string; domain: string; text?: string; address?: string };
/** Everything Claude's answer gives the scan: the labels with the companies in them, and mail that goes elsewhere. */
export type Sorted = { groups: Grouping; splits: Split[] };
/** What comes back from grouping: a label name and the domains it covers. */
export type Grouping = { name: string; domains: string[] }[];
/** Where a domain's mail goes: its label, and any of its subjects that go to another label instead. */
export type GroupOf = Record<string, { key: string; name: string; q: string; splits?: { text?: string; address?: string; key: string; name: string; q: string }[] }>;

/** The kinds of mail a company is sorted into, each with what belongs in it, as Claude is told. */
export const KINDS: [name: string, about: string][] = [
  ['Receipts and Orders', 'order confirmations, receipts, and invoices'],
  ['Shipping and Delivery', 'tracking, shipped, and out-for-delivery updates'],
  ['Money and Bills', 'banks, credit cards, payment apps, statements, bills, loans, investing, and taxes'],
  ['Accounts and Security', 'verification codes, password resets, sign-in alerts, and account notices'],
  ['Travel', 'flights, hotels, rentals, rides, and reservations'],
  ['Tickets and Events', 'tickets, event invites, and RSVPs'],
  ['Health', 'doctors, insurance, pharmacies, and appointments'],
  ['School and Work', 'school, an employer, job boards, and work tools'],
  ['Social', 'social networks and community sites'],
  ['Newsletters', 'newsletters, news, digests, and blogs'],
  ['Promotions', 'sales, coupons, and marketing from stores and brands'],
  ['Notifications', 'app and service updates and reminders that fit nowhere above'],
];
const kindNamed = (raw: string) => KINDS.find(([k]) => k.toLowerCase() === raw.replace(/\s+/g, ' ').trim().toLowerCase())?.[0];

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
  const kinds = KINDS.map(([k, about]) => `- ${k}: ${about}`).join('\n');
  return `These companies sent email to one person, who wants it sorted into Gmail labels by what each email is: ones they'll want to find later (receipts, bills, account mail) apart from ads they'll skip.

categories: put each sender in the one label that fits most of its mail. The labels, and only these:
${kinds}
- A store or brand that mostly sends sales and marketing goes in Promotions, even if it also sends receipts. Receipts are handled below.
- A bank, card, or payment app goes in Money and Bills, even though it also sends alerts.
- Place every sender. When unsure, pick the closest label; Notifications is for anything that fits nowhere else. Leave out only a sender that is clearly one person, not a company. Use each label's exact name.

splits: from the subject patterns (# stands for a number), the ones that belong in a different label than their sender's. Examples: a store's "your order has shipped" goes in Shipping and Delivery, its "your receipt" in Receipts and Orders, a payment app's "sale ends" in Promotions, and a bank's "new sign in" in Accounts and Security.
- Group them by the label they belong in, using the label names above.
- Leave out any pattern that fits its sender's own label, and any you're unsure about.

Refer to senders and patterns by their numbers.

Senders:
${list}${patterns.length ? `\n\nSubject patterns:\n${subjects}` : ''}`;
}

/** Turns Claude's numbered answer into domains, dropping numbers it made up, senders it put in two places, and labels outside the list. */
export function fromNumbers(senders: Sender[], answer: { name: string; senders: number[] }[]): Grouping {
  const used = new Set<number>();
  const out: Grouping = [];
  for (const g of answer) {
    const name = kindNamed(g.name);
    if (!name) continue;
    const domains: string[] = [];
    for (const n of g.senders) {
      if (!Number.isInteger(n) || n < 1 || n > senders.length || used.has(n)) continue;
      used.add(n);
      domains.push(senders[n - 1].domain);
    }
    if (domains.length) out.push({ name, domains });
  }
  return out;
}

/**
 * Turns Claude's whole numbered answer into what the scan uses: the groups, and the splits (a subject from one company
 * that goes in another label). Numbers it made up are dropped, a pattern goes in one label at most, and a split to the
 * label its sender is already in is no split at all.
 */
export function fromAnswer(senders: Sender[], patterns: Pattern[], answer: { categories: { name: string; senders: number[] }[]; splits: { name: string; patterns: number[] }[] }): Sorted {
  const groups = fromNumbers(senders, answer.categories);
  const home = new Map(groups.flatMap((g) => g.domains.map((d) => [d, g.name] as const)));
  const used = new Set<number>();
  const splits: Split[] = [];
  for (const k of answer.splits) {
    const name = kindNamed(k.name);
    if (!name) continue;
    for (const n of k.patterns) {
      if (!Number.isInteger(n) || n < 1 || n > patterns.length || used.has(n)) continue;
      used.add(n);
      const p = patterns[n - 1];
      if (home.get(p.domain) !== name) splits.push({ name, domain: p.domain, text: p.text });
    }
  }
  return { groups, splits };
}

const cleanName = (raw: string) => raw.replace(/[/\\]/g, '-').replace(/\s+/g, ' ').trim().slice(0, 40);
const slug = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

const MAX_SPLITS = 12; // per company and per label, so a Gmail search stays a sensible length
const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Which label each domain's mail goes to, with that label's Gmail search. A label lists at most 60 domains, so a domain
 * past that stays on its own, and what a scan suggests always matches what applying the label would find.
 *
 * A split sends part of a company's mail (one subject, or one address) to another label: that label's search gains the
 * part, and the company's own label's search skips it, so the scan and the whole-mailbox search agree.
 */
export function groupOf(groups: Grouping, splits: Split[] = []): GroupOf {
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
  // A split into a label no company is in still makes that label.
  const keyOf = (s: Split) => `group:${slug(cleanName(s.name))}`;
  const into = new Map<string, Split[]>();
  const away = new Map<string, Split[]>(); // a company's parts that go elsewhere
  const used: Split[] = [];
  for (const s of splits) {
    const name = cleanName(s.name);
    const key = keyOf(s);
    if (!name || key === 'group:' || (into.get(key)?.length ?? 0) >= MAX_SPLITS || (away.get(s.domain)?.length ?? 0) >= MAX_SPLITS) continue;
    if (!byKey.has(key)) byKey.set(key, { name, domains: [] });
    into.set(key, [...(into.get(key) ?? []), s]);
    away.set(s.domain, [...(away.get(s.domain) ?? []), s]);
    used.push(s);
  }
  // The Gmail search for some of a company's parts: its subjects together, and its addresses together.
  const textsQ = (domain: string, texts: string[]) => `from:${domain} ${texts.length === 1 ? patternQ(texts[0]) : `(${texts.map(patternQ).join(' OR ')})`}`;
  const addrQ = (addrs: string[]) => (addrs.length === 1 ? `from:${addrs[0]}` : `from:(${addrs.join(' OR ')})`);
  const partsQ = (domain: string, list: Split[]) => {
    const texts = list.filter((s) => s.text).map((s) => s.text!);
    const addrs = list.filter((s) => s.address).map((s) => s.address!);
    return [...(texts.length ? [textsQ(domain, texts)] : []), ...(addrs.length ? [addrQ(addrs)] : [])];
  };
  const skipQ = (domain: string) => partsQ(domain, away.get(domain) ?? []).map((q) => `-(${q})`).join(' ');
  const targets = new Map<string, { key: string; name: string; q: string }>();
  for (const [key, g] of byKey) {
    const own = g.domains.length === 1 ? `from:${g.domains[0]}` : `from:(${g.domains.join(' OR ')})`;
    const skip = g.domains.filter((d) => away.has(d)).map(skipQ);
    const terms: string[] = [];
    if (g.domains.length) terms.push(skip.length ? `${own} ${skip.join(' ')}` : own);
    for (const s of into.get(key) ?? []) terms.push(...partsQ(s.domain, [s]));
    const q = terms.length === 1 ? terms[0] : terms.map((t) => `(${t})`).join(' OR ');
    targets.set(key, { key, name: g.name, q });
    for (const d of g.domains) out[d] = { key, name: g.name, q };
  }
  // Each company's parts that go to another label are told apart when mail is sorted.
  for (const s of used) {
    const t = targets.get(keyOf(s));
    if (!t) continue;
    const cur = out[s.domain] ?? { key: `from:${s.domain}`, name: `From ${titleCase(s.domain.split('.')[0])}`, q: `from:${s.domain} ${skipQ(s.domain)}` };
    out[s.domain] = { ...cur, splits: [...(cur.splits ?? []), { ...(s.address ? { address: s.address } : { text: s.text }), key: t.key, name: t.name, q: t.q }] };
  }
  return out;
}

/** Addresses moved by hand (an address to the name of a label) as splits, so one address of a company can go elsewhere. */
export const addressSplits = (moves: Record<string, string>): Split[] =>
  Object.entries(moves).flatMap(([address, raw]) => {
    const name = kindNamed(raw) ?? cleanName(raw);
    return name && address.includes('@') ? [{ name, domain: rootDomain(address), address }] : [];
  });

/**
 * Applies the senders you moved by hand (a domain to the name of a label). The domain leaves the label Claude put it in
 * and joins the one you chose, which is made if it isn't there yet. A move holds across scans, since it names a domain.
 */
export function applyMoves(groups: Grouping, moves: Record<string, string>): Grouping {
  const moved = new Set(Object.keys(moves));
  const out: Grouping = groups.map((g) => ({ name: g.name, domains: g.domains.filter((d) => !moved.has(d)) }));
  for (const [domain, raw] of Object.entries(moves)) {
    const name = kindNamed(raw) ?? cleanName(raw);
    if (!name) continue;
    let g = out.find((x) => x.name === name);
    if (!g) out.push((g = { name, domains: [] }));
    g.domains.push(domain);
  }
  return out.filter((g) => g.domains.length);
}

/** A website or address typed by hand as the company's domain: "ann@news.gap.com" and "https://www.gap.com/sale" both give gap.com. Null if it isn't one. */
export function domainFrom(typed: string): string | null {
  const d = typed.trim().toLowerCase().replace(/^.*@/, '').replace(/^https?:\/\//, '').replace(/[/?#].*$/, '').replace(/^www\./, '');
  return /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d) ? rootDomain(`x@${d}`) : null;
}
