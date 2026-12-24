// Turns a sample of emails into proposed categories. No AI and no outside service: it only looks at things Gmail
// already tells us (its own tabs, the unsubscribe header, the sender, a few subject words).
import type { MessageSummary } from './gmail.ts';

export type Category = {
  key: string;
  name: string;
  /** A Gmail search that finds this category across the whole mailbox, so a rule can reuse it later. */
  q: string;
  kind: 'builtin' | 'sender' | 'subject';
  count: number;
  share: number; // fraction of the sample, 0 to 1
  ids: string[]; // sample emails in it, newest first
  topSenders: string[];
};

export type Proposal = { categories: Category[]; sampleSize: number; unmatched: number };

const PRIORITY = ['receipts', 'lists', 'promotions', 'social', 'updates', 'forums', 'old'];
const YEAR = 365 * 24 * 60 * 60 * 1000;
const RECEIPT = /\b(receipt|invoice|order|your order|confirmation|payment)\b/i;

type Builtin = { key: string; name: string; q: string; test: (m: MessageSummary, now: number) => boolean };

// The q for "Mailing Lists" searches for the word, since Gmail can't search headers. The scan itself uses the header,
// so the whole-mailbox count is a close estimate rather than exact.
const BUILTIN: Builtin[] = [
  { key: 'promotions', name: 'Promotions', q: 'category:promotions', test: (m) => m.labelIds.includes('CATEGORY_PROMOTIONS') },
  { key: 'social', name: 'Social', q: 'category:social', test: (m) => m.labelIds.includes('CATEGORY_SOCIAL') },
  { key: 'updates', name: 'Updates', q: 'category:updates', test: (m) => m.labelIds.includes('CATEGORY_UPDATES') },
  { key: 'forums', name: 'Forums', q: 'category:forums', test: (m) => m.labelIds.includes('CATEGORY_FORUMS') },
  { key: 'lists', name: 'Mailing Lists', q: 'unsubscribe', test: (m) => m.hasUnsubscribe },
  { key: 'receipts', name: 'Receipts and Orders', q: 'subject:(receipt OR invoice OR order OR confirmation OR payment)', test: (m) => RECEIPT.test(m.subject) },
  { key: 'old', name: 'Older Than 2 Years', q: 'older_than:2y', test: (m, now) => m.date > 0 && m.date < now - 2 * YEAR },
];

// Everyone's mail comes from these, so grouping by domain would lump unrelated people together.
const WEBMAIL = new Set(['gmail.com', 'googlemail.com', 'yahoo.com', 'outlook.com', 'hotmail.com', 'live.com', 'icloud.com', 'me.com', 'aol.com', 'msn.com', 'proton.me', 'protonmail.com']);
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu']);

/** The company-level domain: "mail.amazon.com" becomes "amazon.com". Close enough for sorting mail. */
export function rootDomain(address: string): string {
  const host = address.split('@')[1] ?? address;
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  const keep = parts[parts.length - 1].length === 2 && SECOND_LEVEL.has(parts[parts.length - 2]) ? 3 : 2;
  return parts.slice(-keep).join('.');
}

const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * A subject with the parts that change blanked out, so automated mail that repeats a pattern lands in one group:
 * "Your order #4821 has shipped" and "Your order #77 has shipped" are the same template. Null if too short to mean much.
 */
export function subjectTemplate(subject: string): { key: string; name: string; q: string } | null {
  let s = subject.toLowerCase().replace(/^((re|fwd?|fw):\s*)+/, '');
  s = s.replace(/https?:\S+/g, ' ').replace(/\S+@\S+/g, ' ');
  s = s.replace(/^[^\s,]{1,20},\s+/, ''); // a greeting like "Ann, your order…"
  s = s.replace(/#/g, ' ').replace(/[0-9][0-9a-z\-_.,:/]*/g, '#'); // numbers, dates, and ids
  s = s.replace(/[^\p{L}\p{N}#'\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const parts = s.split('#').map((x) => x.trim()).filter(Boolean);
  if (parts.join(' ').split(' ').filter(Boolean).length < 3) return null;
  const name = parts.join(' ').slice(0, 36).replace(/\b\p{L}/gu, (ch) => ch.toUpperCase()).trim();
  return { key: `subject:${s.slice(0, 80)}`, name, q: `subject:(${parts.map((x) => `"${x}"`).join(' ')})` };
}

/** What a sender is grouped under, as a Gmail query and a readable name. */
export function senderGroup(m: MessageSummary): { key: string; q: string; name: string } {
  const domain = rootDomain(m.fromAddress);
  if (WEBMAIL.has(domain)) return { key: `from:${m.fromAddress}`, q: `from:${m.fromAddress}`, name: `From ${m.fromName}` };
  return { key: `from:${domain}`, q: `from:${domain}`, name: `From ${titleCase(domain.split('.')[0])}` };
}

/**
 * Every email lands in exactly one category, the most specific one that fits, so the counts add up to the sample.
 * Order: a busy sender, then a repeated subject pattern, then receipts, then mailing lists, then Gmail's tabs, then age.
 */
export function propose(sample: MessageSummary[], now = Date.now()): Proposal {
  const n = sample.length;
  const sorted = [...sample].sort((a, b) => b.date - a.date);
  const byId = new Map(sample.map((m) => [m.id, m]));

  // Which senders are busy enough for their own category, judged on the whole sample before anything is claimed.
  const groups = new Map<string, { name: string; q: string; count: number }>();
  for (const m of sorted) {
    const g = senderGroup(m);
    const cur = groups.get(g.key) ?? { name: g.name, q: g.q, count: 0 };
    cur.count++;
    groups.set(g.key, cur);
  }
  // The bar rises with the sample, so a full mailbox scan doesn't turn every small sender into a category.
  const minimum = Math.max(5, Math.ceil(n * 0.004));
  const busy = new Map([...groups].filter(([, g]) => g.count >= minimum).sort((a, b) => b[1].count - a[1].count).slice(0, n > 1500 ? 20 : 12));

  // Repeated subject patterns among the mail no busy sender claimed.
  const template = new Map<string, ReturnType<typeof subjectTemplate>>();
  const tgroups = new Map<string, { name: string; q: string; count: number }>();
  for (const m of sorted) {
    if (busy.has(senderGroup(m).key)) continue;
    const t = subjectTemplate(m.subject);
    template.set(m.id, t);
    if (!t) continue;
    const cur = tgroups.get(t.key) ?? { name: t.name, q: t.q, count: 0 };
    cur.count++;
    tgroups.set(t.key, cur);
  }
  const busyT = new Map([...tgroups].filter(([, g]) => g.count >= Math.max(6, Math.ceil(n * 0.004))).sort((a, b) => b[1].count - a[1].count).slice(0, 10));

  const order = PRIORITY;
  const builtin = order.map((key) => BUILTIN.find((b) => b.key === key)!);

  const claimed = new Map<string, { key: string; name: string; q: string; kind: Category['kind']; ids: string[] }>();
  const unmatched: string[] = [];
  for (const m of sorted) {
    const g = senderGroup(m);
    let hit: { key: string; name: string; q: string; kind: Category['kind'] } | undefined;
    if (busy.has(g.key)) hit = { key: g.key, name: g.name, q: g.q, kind: 'sender' };
    else if (template.get(m.id) && busyT.has(template.get(m.id)!.key)) {
      const t = template.get(m.id)!;
      hit = { key: t.key, name: t.name, q: t.q, kind: 'subject' };
    } else {
      const b = builtin.find((x) => x.test(m, now));
      if (b) hit = { key: b.key, name: b.name, q: b.q, kind: 'builtin' };
    }
    if (!hit) {
      unmatched.push(m.id);
      continue;
    }
    const cur = claimed.get(hit.key) ?? { ...hit, ids: [] };
    cur.ids.push(m.id);
    claimed.set(hit.key, cur);
  }

  const categories: Category[] = [...claimed.values()].map((c) => {
    const tally = new Map<string, number>();
    for (const id of c.ids) {
      const name = byId.get(id)!.fromName;
      tally.set(name, (tally.get(name) ?? 0) + 1);
    }
    const topSenders = [...tally].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([name]) => name);
    return { ...c, count: c.ids.length, share: n ? c.ids.length / n : 0, topSenders };
  });
  categories.sort((a, b) => b.count - a.count);
  return { categories, sampleSize: n, unmatched: unmatched.length };
}

/** `size` ids chosen at random, so the sample covers the mailbox (up to 20,000 emails) and not only the newest mail. */
export function pickSample<T>(ids: T[], size: number, random: () => number = Math.random): T[] {
  const a = [...ids];
  const k = Math.min(size, a.length);
  for (let i = 0; i < k; i++) {
    const j = i + Math.floor(random() * (a.length - i));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, k);
}


/** Lower wins when an email fits several kept categories: your own category, then a sender, a repeated subject, receipts, lists, Gmail's tabs, and age. */
export const rankOf = (key: string): number => (key.startsWith('custom:') ? -1 : key.startsWith('from:') ? 0 : key.startsWith('subject:') ? 0.5 : 1 + PRIORITY.indexOf(key));
