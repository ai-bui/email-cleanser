// Turns a sample of emails into proposed categories from things Gmail already tells us (its own tabs, the unsubscribe
// header, the sender, a few subject words). Senders can also be gathered into broad groups that Claude suggested from
// their domains alone (see group.ts); without those, each busy sender is its own category.
import type { MessageSummary } from './gmail.ts';
import type { GroupOf } from './group.ts';

export type Category = {
  key: string;
  name: string;
  /** A Gmail search that finds this category across the whole mailbox, so a rule can reuse it later. */
  q: string;
  kind: 'builtin' | 'group' | 'sender' | 'subject';
  count: number;
  share: number; // fraction of the sample, 0 to 1
  ids: string[]; // sample emails in it, newest first
  topSenders: string[];
  /** For a group, each company in it with how many scanned emails it sent, busiest first. */
  parts?: { name: string; q: string; count: number }[];
  /** Companies you took out of this group, with the scanned emails each had. The search skips them. */
  left?: { name: string; q: string; count: number }[];
};

export type Proposal = { categories: Category[]; sampleSize: number; unmatched: number };

const PRIORITY = ['receipts', 'lists', 'promotions', 'social', 'updates', 'forums', 'old'];
const YEAR = 365 * 24 * 60 * 60 * 1000;
const RECEIPT = /\b(receipt|invoice|order|your order|confirmation|payment)\b/i;

type Builtin = { key: string; name: string; q: string; test: (m: MessageSummary, now: number) => boolean };

/** A subject pattern ("your code is #") as a Gmail search: the words between the numbers, each as a phrase. */
export const patternQ = (text: string) => `subject:(${text.split('#').map((x) => x.trim()).filter(Boolean).map((x) => `"${x}"`).join(' ')})`;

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
/** A personal address (Gmail, Outlook, and the like) rather than a company's. */
export const isPersonal = (domain: string) => WEBMAIL.has(domain);
// Mail from people is one Personal suggestion, not a label per person; each person is listed inside it. Like a sender,
// it only takes mail Gmail can't place, so a promo or newsletter sent from a Gmail address still goes to its tab.
const PERSONAL = {
  key: 'personal',
  name: 'Personal',
  q: `from:(${[...WEBMAIL].join(' OR ')}) -category:promotions -category:social -category:updates -category:forums`,
};
// People you moved to another label leave Personal's search too, so applying both never puts them back in Personal.
// Worked out once per set of groups, since every email asks.
const personalFor = new WeakMap<GroupOf, typeof PERSONAL>();
function personalOf(groups: GroupOf): typeof PERSONAL {
  let p = personalFor.get(groups);
  if (!p) {
    const away = Object.entries(groups).flatMap(([d, g]) => (WEBMAIL.has(d) ? (g.splits ?? []).flatMap((s) => (s.address ? [s.address] : [])) : []));
    p = away.length ? { ...PERSONAL, q: `${PERSONAL.q} -from:(${away.join(' OR ')})` } : PERSONAL;
    personalFor.set(groups, p);
  }
  return p;
}
const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'ac', 'gov', 'edu']);

/** The company-level domain: "mail.amazon.com" becomes "amazon.com". Close enough for sorting mail. */
export function rootDomain(address: string): string {
  const host = address.split('@')[1] ?? address;
  const parts = host.split('.');
  if (parts.length <= 2) return host;
  const keep = parts[parts.length - 1].length === 2 && SECOND_LEVEL.has(parts[parts.length - 2]) ? 3 : 2;
  return parts.slice(-keep).join('.');
}

/** Who sent an email, as a label lists its senders: the company for company mail, the whole address for a person. */
export const senderId = (address: string) => (isPersonal(rootDomain(address)) ? address : rootDomain(address));

const titleCase = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * A subject with the parts that change blanked out, so automated mail that repeats a pattern lands in one group:
 * "Your order #4821 has shipped" and "Your order #77 has shipped" are the same template. Null if too short to mean much.
 */
export function subjectTemplate(subject: string, minWords = 3): { key: string; name: string; q: string; text: string } | null {
  let s = subject.toLowerCase().replace(/^((re|fwd?|fw):\s*)+/, '');
  s = s.replace(/https?:\S+/g, ' ').replace(/\S+@\S+/g, ' ');
  s = s.replace(/^[^\s,]{1,20},\s+/, ''); // a greeting like "Ann, your order…"
  s = s.replace(/#/g, ' ').replace(/[0-9][0-9a-z\-_.,:/]*/g, '#'); // numbers, dates, and ids
  s = s.replace(/[^\p{L}\p{N}#'\s]/gu, ' ').replace(/\s+/g, ' ').trim();
  const parts = s.split('#').map((x) => x.trim()).filter(Boolean);
  if (parts.join(' ').split(' ').filter(Boolean).length < minWords) return null;
  const name = parts.join(' ').slice(0, 36).replace(/\b\p{L}/gu, (ch) => ch.toUpperCase()).trim();
  const text = s.slice(0, 80);
  return { key: `subject:${text}`, name, q: patternQ(text), text };
}

/**
 * What an email is grouped under, as a Gmail query and a readable name: the label its subject was split off to, else its
 * sender's label, else Personal for mail from a person, else the sender itself.
 */
export function senderGroup(m: MessageSummary, groups: GroupOf = {}): { key: string; q: string; name: string } {
  const domain = rootDomain(m.fromAddress);
  const g = groups[domain];
  if (WEBMAIL.has(domain)) {
    const moved = g?.splits?.find((x) => x.address === m.fromAddress);
    return moved ? { key: moved.key, name: moved.name, q: moved.q } : personalOf(groups);
  }
  if (g) {
    const text = g.splits?.some((x) => x.text) ? subjectTemplate(m.subject, 2)?.text : undefined;
    const split = g.splits?.find((x) => (x.address ? x.address === m.fromAddress : !!text && x.text === text));
    return split ? { key: split.key, name: split.name, q: split.q } : { key: g.key, name: g.name, q: g.q };
  }
  return { key: `from:${domain}`, q: `from:${domain}`, name: `From ${titleCase(domain.split('.')[0])}` };
}

/**
 * Every email lands in exactly one category, the most specific one that fits, so the counts add up to the sample.
 * Order: a busy group or sender, then a repeated subject pattern, then receipts, then mailing lists, then Gmail's tabs, then age.
 */
export function propose(sample: MessageSummary[], now = Date.now(), groupMap: GroupOf = {}): Proposal {
  const senderOf = (m: MessageSummary) => senderGroup(m, groupMap);
  const n = sample.length;
  const sorted = [...sample].sort((a, b) => b.date - a.date);
  const byId = new Map(sample.map((m) => [m.id, m]));

  // A Gmail tab or receipt search that shares a name with one of Claude's labels is the same label: the tab's mail joins
  // it, and the label's search gains the tab's search, so there is one Promotions, not two.
  const named = new Map<string, { key: string; name: string; q: string }>();
  for (const g of Object.values(groupMap)) {
    named.set(g.name.toLowerCase(), g);
    for (const x of g.splits ?? []) named.set(x.name.toLowerCase(), x);
  }
  const builtin = PRIORITY.map((key) => BUILTIN.find((b) => b.key === key)!);
  const tabQ = new Map<string, string[]>(); // a label's key, and the Gmail searches of tabs that joined it

  // A sender Claude didn't place only gets a row of its own for mail Gmail's own signals can't place (its tab, receipts,
  // a mailing list). Everything else about it goes where that mail belongs, so "From a sender" stays the rare case.
  const signal = (m: MessageSummary) => builtin.find((x) => x.key !== 'old' && x.test(m, now));

  // Which senders are busy enough for their own category, judged on the whole sample before anything is claimed.
  const groups = new Map<string, { name: string; q: string; count: number }>();
  for (const m of sorted) {
    const g = senderOf(m);
    if (!g.key.startsWith('group:') && signal(m)) continue;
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
    if (busy.has(senderOf(m).key)) continue;
    const t = subjectTemplate(m.subject);
    template.set(m.id, t);
    if (!t) continue;
    const cur = tgroups.get(t.key) ?? { name: t.name, q: t.q, count: 0 };
    cur.count++;
    tgroups.set(t.key, cur);
  }
  const busyT = new Map([...tgroups].filter(([, g]) => g.count >= Math.max(6, Math.ceil(n * 0.004))).sort((a, b) => b[1].count - a[1].count).slice(0, 10));

  const claimed = new Map<string, { key: string; name: string; q: string; kind: Category['kind']; ids: string[] }>();
  const unmatched: string[] = [];
  for (const m of sorted) {
    const g = senderOf(m);
    let hit: { key: string; name: string; q: string; kind: Category['kind'] } | undefined;
    if (busy.has(g.key) && (g.key.startsWith('group:') || !signal(m))) hit = { key: g.key, name: g.name, q: g.q, kind: g.key.startsWith('group:') ? 'group' : 'sender' };
    else if (template.get(m.id) && busyT.has(template.get(m.id)!.key)) {
      const t = template.get(m.id)!;
      hit = { key: t.key, name: t.name, q: t.q, kind: 'subject' };
    } else {
      const b = builtin.find((x) => x.test(m, now));
      const same = b && named.get(b.name.toLowerCase());
      if (b && same) {
        hit = { key: same.key, name: same.name, q: same.q, kind: 'group' };
        tabQ.set(same.key, [...new Set([...(tabQ.get(same.key) ?? []), b.q])]);
      } else if (b) hit = { key: b.key, name: b.name, q: b.q, kind: 'builtin' };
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
    const joined = tabQ.get(c.key);
    const listed = c.kind === 'group' || c.key === PERSONAL.key;
    return { ...c, q: joined ? joinQ([c.q, ...joined]) : c.q, count: c.ids.length, share: n ? c.ids.length / n : 0, topSenders, ...(listed ? { parts: partsOf(c.ids.map((id) => byId.get(id)!)) } : {}) };
  });
  // Two suggestions never share a name: the one that isn't one of Claude's labels (a Gmail tab, a sender, a subject) gives way.
  const seen = new Set(categories.filter((c) => c.kind === 'group').map((c) => c.name.toLowerCase()));
  for (const c of categories) {
    if (c.kind === 'group') continue;
    let name = c.name;
    while (seen.has(name.toLowerCase())) name = `Other ${name}`;
    seen.add(name.toLowerCase());
    c.name = name;
  }
  categories.sort((a, b) => b.count - a.count);
  return { categories, sampleSize: n, unmatched: unmatched.length };
}

/**
 * The senders inside a group, each with its own search, so one of them can still be looked at on its own. A company is one
 * sender; people writing from Gmail or the like are each their own, so they aren't all listed under one person's name.
 */
function partsOf(mail: MessageSummary[]): NonNullable<Category['parts']> {
  const by = new Map<string, { count: number; names: Map<string, number> }>();
  for (const m of mail) {
    const id = senderId(m.fromAddress);
    const cur = by.get(id) ?? { count: 0, names: new Map() };
    cur.count++;
    cur.names.set(m.fromName, (cur.names.get(m.fromName) ?? 0) + 1);
    by.set(id, cur);
  }
  return [...by]
    .map(([id, v]) => ({ name: [...v.names].sort((a, b) => b[1] - a[1])[0][0], q: `from:${id}`, count: v.count }))
    .sort((a, b) => b.count - a.count);
}

/** A row in a label's sender list: one name, and every sender (a company's domain, or a person's address) that goes by it. */
export type SenderRow = { name: string; q: string; count: number; from: string[] };

/**
 * A label's senders as you'd name them: one row per name, so a person writing from two addresses, or a company mailing
 * from two domains, is listed once. A name that is only an address isn't matched to anything, since it says nothing.
 */
export function senderRows(parts: { name: string; q: string; count: number }[]): SenderRow[] {
  const rows = new Map<string, SenderRow>();
  for (const p of parts) {
    const one = /^from:[^\s()]+$/.test(p.q) ? p.q.slice(5) : undefined; // only a plain sender can join a row
    const name = p.name.toLowerCase().replace(/["']/g, '').replace(/\s+/g, ' ').trim();
    const key = one && name && !name.includes('@') ? `name:${name}` : `q:${p.q}`;
    const cur = rows.get(key);
    if (!cur) rows.set(key, { name: p.name, q: p.q, count: p.count, from: one ? [one] : [] });
    else {
      cur.count += p.count;
      cur.from.push(one!);
      cur.q = `from:(${cur.from.join(' OR ')})`;
    }
  }
  return [...rows.values()].sort((a, b) => b.count - a.count);
}

/** `size` ids chosen at random, so the sample covers the mailbox (up to 100,000 emails) and not only the newest mail. */
export function pickSample<T>(ids: T[], size: number, random: () => number = Math.random): T[] {
  const a = [...ids];
  const k = Math.min(size, a.length);
  for (let i = 0; i < k; i++) {
    const j = i + Math.floor(random() * (a.length - i));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a.slice(0, k);
}

/** Lower wins when an email fits several kept categories: your own category, then a sender or Personal, a group of senders, a repeated subject, receipts, lists, Gmail's tabs, and age. */
export const rankOf = (key: string): number =>
  key.startsWith('custom:') ? -1 : key.startsWith('from:') || key === PERSONAL.key ? 0 : key.startsWith('group:') ? 0.25 : key.startsWith('subject:') ? 0.5 : 1 + PRIORITY.indexOf(key);

/** Gmail searches joined into one: any of them matches. */
export const joinQ = (qs: string[]) => (qs.length === 1 ? qs[0] : qs.map((q) => `(${q})`).join(' OR '));

/** A suggestion merged into another row: it leaves the list, and its mail counts under the row it joined. */
export type MergedIn = { key: string; name: string; count: number; q: string };

/**
 * Applies merges (a suggestion's key to the key of the row it joined). A merged suggestion drops out of the list, and its
 * emails, share, senders, and search are added to the row it joined, so one pick labels both. A merge only holds while its
 * target is a row in the list and not itself merged, so a stale one just shows the suggestion again. `extraTargets` are
 * rows that aren't suggestions (your own labels). `into` says what joined each row, for undoing it.
 */
export function applyMerges(cats: Category[], merges: Record<string, string>, nameOf: (c: Category) => string, extraTargets: string[] = [], leave: Record<string, string[]> = {}, domainOf: (id: string) => string = () => '', addressOf: (id: string) => string = () => '') {
  const alive = new Set([...cats.map((c) => c.key), ...extraTargets]);
  const aims = (c: Category) => !!merges[c.key] && merges[c.key] !== c.key && alive.has(merges[c.key]);
  const aimed = new Set(cats.filter(aims).map((c) => c.key));
  const gone = cats.filter((c) => aims(c) && !aimed.has(merges[c.key]));
  const goneKeys = new Set(gone.map((c) => c.key));
  const into = new Map<string, MergedIn[]>();
  for (const c of gone) into.set(merges[c.key], [...(into.get(merges[c.key]) ?? []), { key: c.key, name: nameOf(c), count: c.count, q: c.q }]);

  const out = cats.filter((c) => !goneKeys.has(c.key)).map((c): Category => {
    const more = gone.filter((m) => merges[m.key] === c.key);
    if (!more.length) return c;
    const parts = c.parts || more.some((m) => m.parts)
      ? [...(c.parts ?? [{ name: nameOf(c), q: c.q, count: c.count }]), ...more.flatMap((m) => m.parts ?? [{ name: nameOf(m), q: m.q, count: m.count }])].sort((a, b) => b.count - a.count)
      : undefined;
    return {
      ...c,
      count: c.count + more.reduce((t, m) => t + m.count, 0),
      share: c.share + more.reduce((t, m) => t + m.share, 0),
      ids: [...c.ids, ...more.flatMap((m) => m.ids)],
      q: joinQ([c.q, ...more.map((m) => m.q)]),
      topSenders: [...new Set([...c.topSenders, ...more.flatMap((m) => m.topSenders)])].slice(0, 3),
      ...(parts ? { parts } : {}),
    };
  });
  // Senders removed from a label (a company by `from:domain`, one address by `from:address`) drop from its count, and its
  // search skips them.
  const trimmed = out.map((c): Category => {
    const skip = new Set(leave[c.key] ?? []);
    if (!skip.size) return c;
    const byIds = new Map<string, number>(); // what each removal took, counted from the scanned emails
    const viaAddress = new Map<string, number>(); // address removals, by the company part they come out of
    const ids = c.ids.filter((id) => {
      const d = `from:${domainOf(id)}`;
      const a = `from:${addressOf(id)}`;
      const hit = skip.has(d) ? d : skip.has(a) ? a : '';
      if (!hit) return true;
      byIds.set(hit, (byIds.get(hit) ?? 0) + 1);
      if (hit === a) viaAddress.set(d, (viaAddress.get(d) ?? 0) + 1);
      return false;
    });
    const left = [...skip].map((q) => {
      const part = c.parts?.find((p) => p.q === q);
      return { name: part?.name ?? q.slice(5), q, count: part?.count ?? byIds.get(q) ?? 0 };
    });
    const gone = left.reduce((t, p) => t + p.count, 0);
    const count = Math.max(0, c.count - gone);
    const parts = c.parts?.filter((p) => !skip.has(p.q)).map((p) => ({ ...p, count: p.count - (viaAddress.get(p.q) ?? 0) })).filter((p) => p.count > 0);
    return { ...c, ids, count, share: c.count ? c.share * (count / c.count) : 0, q: `(${c.q}) -(${left.map((p) => p.q).join(' OR ')})`, ...(parts ? { parts } : {}), left };
  });
  return { cats: trimmed, into };
}
