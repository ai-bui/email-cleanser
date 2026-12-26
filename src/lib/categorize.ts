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
  kind: 'builtin' | 'group' | 'sender' | 'subject' | 'delete';
  count: number;
  share: number; // fraction of the sample, 0 to 1
  ids: string[]; // sample emails in it, newest first
  topSenders: string[];
  /** For a group, each company in it with how many scanned emails it sent, busiest first. */
  parts?: { name: string; q: string; count: number }[];
  /** Companies you took out of this group, with the scanned emails each had. The search skips them. */
  left?: { name: string; q: string; count: number }[];
  /** For To Delete, the kinds of mail it's made of, each of which can be switched off. */
  rows?: DeleteRow[];
};

/** One part of To Delete, such as Promotions or Verification Codes, with the scanned emails it takes. */
export type DeleteRow = { key: string; name: string; q: string; count: number; ids: string[]; on: boolean; example?: string };

export type Proposal = { categories: Category[]; sampleSize: number; unmatched: number };

const PRIORITY = ['receipts', 'lists', 'promotions', 'social', 'updates', 'forums', 'old'];
const YEAR = 365 * 24 * 60 * 60 * 1000;
const RECEIPT = /\b(receipt|invoice|order|your order|confirmation|payment)\b/i;

type Builtin = { key: string; name: string; q: string; test: (m: MessageSummary, now: number) => boolean };

const MONTH = 30 * 24 * 60 * 60 * 1000;

/** What counts as safe to delete, as picked on the scan card. */
export type JunkOptions = { months: number; unreadOnly: boolean };
export const DEFAULT_JUNK: JunkOptions = { months: 3, unreadOnly: true };
const ageWords = (months: number) => (months === 12 ? '1 year' : months === 1 ? '1 month' : `${months} months`);

/**
 * Mail that looks safe to delete: promotions or mailing-list mail older than the age picked (and unread, unless that's
 * turned off), never starred or marked important. Strict by default, since the worst case should be junk left in a
 * topic label, not something you wanted landing in To Delete. The search finds the same mail across the whole mailbox.
 */
export function toDeleteRule(o: JunkOptions): Builtin & { words: string; brief: string } {
  return {
    key: 'delete',
    name: 'To Delete',
    q: `(category:promotions OR unsubscribe)${o.unreadOnly ? ' is:unread' : ''} older_than:${o.months === 12 ? '1y' : `${o.months}m`} -is:starred -is:important`,
    test: (m, now) =>
      (!o.unreadOnly || m.unread) && (m.labelIds.includes('CATEGORY_PROMOTIONS') || m.hasUnsubscribe) && m.date > 0 && m.date < now - o.months * MONTH &&
      !m.labelIds.includes('STARRED') && !m.labelIds.includes('IMPORTANT'),
    words: `${o.unreadOnly ? 'Unread promotions' : 'Promotions'} and mail with an unsubscribe link, plus short-lived mail Claude spots after the scan, like codes and shipping updates. All over ${ageWords(o.months)} old. Starred and important mail is never included, and neither are senders like banks.`,
    brief: `${o.unreadOnly ? 'Unread promotions' : 'Promotions'} and short-lived mail, over ${ageWords(o.months)} old`,
  };
}

/** A kind of short-lived mail Claude found in a scan, such as Verification Codes, as the subject patterns that make it up. */
export type ShortKind = { name: string; patterns: string[] };

/**
 * Everything that decides To Delete: the scan card's options, what Claude found after the scan (kinds of short-lived
 * mail, and senders whose mail matters even unread), and the rows you switched off.
 */
export type DeleteSetup = { opts: JunkOptions; kinds?: ShortKind[]; keep?: string[]; dropped?: string[] };

const MAX_KEEP = 40; // senders left out by name, so the search stays a sensible length
const MAX_PATTERNS_PER_KIND = 20;

/** A subject pattern ("your code is #") as a Gmail search: the words between the numbers, each as a phrase. */
export const patternQ = (text: string) => `subject:(${text.split('#').map((x) => x.trim()).filter(Boolean).map((x) => `"${x}"`).join(' ')})`;

const slugOf = (name: string) => name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

type Row = { key: string; name: string; core: string; example?: string; test: (m: MessageSummary) => boolean };

/**
 * The rows To Delete is made of: promotions first, then each kind of short-lived mail. Each row's search is its own part
 * plus what every row shares (the age, never starred or important, and never a sender to keep), so what a row finds in
 * the sample is what applying finds in the whole mailbox.
 */
function deleteRows(s: DeleteSetup, now: number) {
  const { opts } = s;
  const keep = new Set((s.keep ?? []).slice(0, MAX_KEEP));
  const age = opts.months === 12 ? '1y' : `${opts.months}m`;
  const tail = ` older_than:${age} -is:starred -is:important${keep.size ? ` -from:(${[...keep].join(' OR ')})` : ''}`;
  const shared = (m: MessageSummary) =>
    m.date > 0 && m.date < now - opts.months * MONTH && !m.labelIds.includes('STARRED') && !m.labelIds.includes('IMPORTANT') && !keep.has(rootDomain(m.fromAddress));
  const rows: Row[] = [{
    key: 'promotions',
    name: opts.unreadOnly ? 'Unread Promotions' : 'Promotions',
    core: `(category:promotions OR unsubscribe)${opts.unreadOnly ? ' is:unread' : ''}`,
    test: (m) => (!opts.unreadOnly || m.unread) && (m.labelIds.includes('CATEGORY_PROMOTIONS') || m.hasUnsubscribe),
  }];
  for (const k of s.kinds ?? []) {
    const patterns = k.patterns.slice(0, MAX_PATTERNS_PER_KIND);
    const set = new Set(patterns);
    if (!patterns.length || rows.some((r) => r.key === `kind:${slugOf(k.name)}`)) continue;
    rows.push({
      key: `kind:${slugOf(k.name)}`,
      name: k.name,
      core: patterns.length === 1 ? patternQ(patterns[0]) : `(${patterns.map(patternQ).join(' OR ')})`,
      example: patterns[0].charAt(0).toUpperCase() + patterns[0].slice(1),
      // Short-lived mail is junk once it's old whether or not you opened it, so there's no unread test here.
      test: (m) => !isPersonal(rootDomain(m.fromAddress)) && set.has(subjectTemplate(m.subject, 2)?.text ?? ''),
    });
  }
  return { rows: rows.map((r) => ({ ...r, test: (m: MessageSummary) => shared(m) && r.test(m) })), tail };
}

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

/** What a sender is grouped under, as a Gmail query and a readable name: its broad group when it has one, otherwise itself. */
export function senderGroup(m: MessageSummary, groups: GroupOf = {}): { key: string; q: string; name: string } {
  const domain = rootDomain(m.fromAddress);
  if (groups[domain]) return groups[domain];
  if (WEBMAIL.has(domain)) return { key: `from:${m.fromAddress}`, q: `from:${m.fromAddress}`, name: `From ${m.fromName}` };
  return { key: `from:${domain}`, q: `from:${domain}`, name: `From ${titleCase(domain.split('.')[0])}` };
}

/**
 * With `toDelete`, mail that looks safe to delete goes to its own To Delete suggestion first, and the other suggestions
 * are made from the rest, so a sender's junk doesn't keep it in a topic label.
 *
 * Every email lands in exactly one category, the most specific one that fits, so the counts add up to the sample.
 * Order: a busy group or sender, then a repeated subject pattern, then receipts, then mailing lists, then Gmail's tabs, then age.
 */
export function propose(sample: MessageSummary[], now = Date.now(), groupMap: GroupOf = {}, toDelete: DeleteSetup | null = null): Proposal {
  const senderOf = (m: MessageSummary) => senderGroup(m, groupMap);
  const n = sample.length;
  // Each email goes to the first To Delete row that's on and takes it. A row you switched off still counts what it
  // would take, so it stays on screen to switch back on, but those emails go to the topic labels instead.
  const { rows, tail } = toDelete ? deleteRows(toDelete, now) : { rows: [], tail: '' };
  const off = new Set(toDelete?.dropped ?? []);
  const rowIds = new Map(rows.map((r) => [r.key, [] as string[]]));
  const junkIds = new Set<string>();
  for (const m of [...sample].sort((a, b) => b.date - a.date)) {
    const on = rows.find((r) => !off.has(r.key) && r.test(m));
    if (on) {
      rowIds.get(on.key)!.push(m.id);
      junkIds.add(m.id);
    } else {
      const would = rows.find((r) => off.has(r.key) && r.test(m));
      if (would) rowIds.get(would.key)!.push(m.id);
    }
  }
  const shown: DeleteRow[] = rows
    .filter((r) => rowIds.get(r.key)!.length)
    .map((r) => ({ key: r.key, name: r.name, q: `${r.core}${tail}`, count: rowIds.get(r.key)!.length, ids: rowIds.get(r.key)!, on: !off.has(r.key), ...(r.example ? { example: r.example } : {}) }));
  const cores = rows.filter((r) => !off.has(r.key) && rowIds.get(r.key)!.length).map((r) => r.core);
  const deleteQ = !cores.length ? '' : cores.length === 1 ? `${cores[0]}${tail}` : `(${cores.join(' OR ')})${tail}`;
  const sorted = sample.filter((m) => !junkIds.has(m.id)).sort((a, b) => b.date - a.date);
  const byId = new Map(sample.map((m) => [m.id, m]));

  // Which senders are busy enough for their own category, judged on the whole sample before anything is claimed.
  const groups = new Map<string, { name: string; q: string; count: number }>();
  for (const m of sorted) {
    const g = senderOf(m);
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

  const order = PRIORITY;
  const builtin = order.map((key) => BUILTIN.find((b) => b.key === key)!);

  const claimed = new Map<string, { key: string; name: string; q: string; kind: Category['kind']; ids: string[] }>();
  if (shown.length) claimed.set('delete', { key: 'delete', name: 'To Delete', q: deleteQ, kind: 'delete', ids: [...junkIds] });
  const unmatched: string[] = [];
  for (const m of sorted) {
    const g = senderOf(m);
    let hit: { key: string; name: string; q: string; kind: Category['kind'] } | undefined;
    if (busy.has(g.key)) hit = { key: g.key, name: g.name, q: g.q, kind: g.key.startsWith('group:') ? 'group' : 'sender' };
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
    return { ...c, count: c.ids.length, share: n ? c.ids.length / n : 0, topSenders, ...(c.kind === 'group' ? { parts: partsOf(c.ids.map((id) => byId.get(id)!)) } : {}), ...(c.kind === 'delete' ? { rows: shown } : {}) };
  });
  // To Delete leads, since it's the one to look at first; the rest go biggest first.
  categories.sort((a, b) => (a.kind === 'delete' ? -1 : b.kind === 'delete' ? 1 : b.count - a.count));
  return { categories, sampleSize: n, unmatched: unmatched.length };
}

/** The companies inside a group, each with its own search, so one of them can still be looked at on its own. */
function partsOf(mail: MessageSummary[]): NonNullable<Category['parts']> {
  const by = new Map<string, { count: number; names: Map<string, number> }>();
  for (const m of mail) {
    const domain = rootDomain(m.fromAddress);
    const cur = by.get(domain) ?? { count: 0, names: new Map() };
    cur.count++;
    cur.names.set(m.fromName, (cur.names.get(m.fromName) ?? 0) + 1);
    by.set(domain, cur);
  }
  return [...by]
    .map(([domain, v]) => ({ name: [...v.names].sort((a, b) => b[1] - a[1])[0][0], q: `from:${domain}`, count: v.count }))
    .sort((a, b) => b.count - a.count);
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

/** Lower wins when an email fits several kept categories: your own category, then To Delete, then a sender, a group of senders, a repeated subject, receipts, lists, Gmail's tabs, and age. */
export const rankOf = (key: string): number =>
  key.startsWith('custom:') ? -1 : key === 'delete' ? -0.5 : key.startsWith('from:') ? 0 : key.startsWith('group:') ? 0.25 : key.startsWith('subject:') ? 0.5 : 1 + PRIORITY.indexOf(key);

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
export function applyMerges(cats: Category[], merges: Record<string, string>, nameOf: (c: Category) => string, extraTargets: string[] = [], leave: Record<string, string[]> = {}, domainOf: (id: string) => string = () => '') {
  const alive = new Set([...cats.map((c) => c.key), ...extraTargets]);
  const aims = (c: Category) => c.kind !== 'delete' && !!merges[c.key] && merges[c.key] !== c.key && alive.has(merges[c.key]);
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
  // Companies left out of a group drop from its count, and its search skips them.
  const trimmed = out.map((c): Category => {
    const skip = new Set(leave[c.key] ?? []);
    // A row with no company list (a Gmail tab, a repeated subject) leaves senders out by their address, `from:domain`.
    if (!c.parts && skip.size) {
      const gone = new Map<string, number>();
      const ids = c.ids.filter((id) => { const q = `from:${domainOf(id)}`; if (!skip.has(q)) return true; gone.set(q, (gone.get(q) ?? 0) + 1); return false; });
      const left = [...skip].map((q) => ({ name: q.slice(5), q, count: gone.get(q) ?? 0 }));
      return { ...c, ids, count: ids.length, share: c.count ? c.share * (ids.length / c.count) : 0, q: `(${c.q}) -(${left.map((p) => p.q).join(' OR ')})`, left };
    }
    const left = c.parts?.filter((p) => skip.has(p.q)) ?? [];
    if (!left.length || !c.parts) return c;
    const gone = left.reduce((t, p) => t + p.count, 0);
    const count = Math.max(0, c.count - gone);
    return { ...c, count, share: c.count ? c.share * (count / c.count) : 0, q: `(${c.q}) -(${left.map((p) => p.q).join(' OR ')})`, parts: c.parts.filter((p) => !skip.has(p.q)), left };
  });
  return { cats: trimmed, into };
}
