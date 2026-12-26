import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_JUNK, applyMerges, joinQ, pickSample, propose, rankOf, rootDomain, senderGroup, toDeleteRule } from '../src/lib/categorize.ts';
import type { MessageSummary } from '../src/lib/gmail.ts';

const NOW = Date.UTC(2026, 11, 1);
let n = 0;
const mail = (o: Partial<MessageSummary>): MessageSummary => ({
  id: `m${n++}`, threadId: 't', fromName: 'Someone', fromAddress: `person${n}@gmail.com`, subject: 'Hi', snippet: '', date: NOW - 1000, labelIds: ['INBOX'], unread: false, hasUnsubscribe: false, ...o,
});

test('domains are reduced to the company', () => {
  assert.equal(rootDomain('a@mail.amazon.com'), 'amazon.com');
  assert.equal(rootDomain('a@news.bbc.co.uk'), 'bbc.co.uk');
  assert.equal(rootDomain('a@x.org'), 'x.org');
});

test('webmail senders stay separate, company mail is grouped', () => {
  assert.equal(senderGroup(mail({ fromAddress: 'ann@gmail.com', fromName: 'Ann' })).q, 'from:ann@gmail.com');
  assert.equal(senderGroup(mail({ fromAddress: 'deals@mail.shop.com', fromName: 'Shop' })).name, 'From Shop');
  assert.equal(senderGroup(mail({ fromAddress: 'deals@mail.shop.com' })).q, 'from:shop.com');
});

test('each email lands in one category, the most specific that fits', () => {
  const sample = [
    ...Array.from({ length: 6 }, () => mail({ fromAddress: 'deals@shop.com', fromName: 'Shop', labelIds: ['CATEGORY_PROMOTIONS'], hasUnsubscribe: true })),
    mail({ subject: 'Your order has shipped', hasUnsubscribe: true }),
    mail({ labelIds: ['CATEGORY_PROMOTIONS'], hasUnsubscribe: true }),
    mail({ labelIds: ['CATEGORY_PROMOTIONS'] }),
    mail({ date: NOW - 3 * 365 * 24 * 3600 * 1000, labelIds: ['CATEGORY_SOCIAL'] }),
    mail({ fromAddress: 'friend@gmail.com', fromName: 'Friend' }),
  ];
  const p = propose(sample, NOW);
  const by = (k: string) => p.categories.find((c) => c.key === k);
  assert.equal(by('from:shop.com')?.count, 6); // the sender wins over Promotions and Mailing Lists
  assert.equal(by('receipts')?.count, 1); // receipts beat Mailing Lists
  assert.equal(by('lists')?.count, 1); // a promo with an unsubscribe header counts as a mailing list
  assert.equal(by('promotions')?.count, 1); // only the promo nothing more specific claimed
  assert.equal(by('social')?.count, 1); // a Gmail tab beats age
  assert.equal(by('old'), undefined);
  assert.equal(by('from:friend@gmail.com'), undefined); // one email is not enough for its own category
  assert.equal(p.unmatched, 1);
  assert.equal(p.categories.reduce((s, c) => s + c.count, 0) + p.unmatched, p.sampleSize); // nothing counted twice
  assert.deepEqual(by('from:shop.com')?.topSenders, ['Shop']);
});

test('an empty sample proposes nothing', () => {
  assert.deepEqual(propose([], NOW), { categories: [], sampleSize: 0, unmatched: 0 });
});

test('a random sample has no repeats and never exceeds what exists', () => {
  const ids = Array.from({ length: 100 }, (_, i) => i);
  const s = pickSample(ids, 30);
  assert.equal(s.length, 30);
  assert.equal(new Set(s).size, 30);
  assert.equal(pickSample([1, 2], 10).length, 2);
  assert.equal(ids.length, 100); // the original is left alone
});

test('a sender outranks receipts, which outrank lists, Gmail tabs, and age', async () => {
  const { rankOf } = await import('../src/lib/categorize.ts');
  const order = ['from:shop.com', 'receipts', 'lists', 'promotions', 'social', 'updates', 'forums', 'old'].map(rankOf);
  assert.deepEqual(order, [...order].sort((a, b) => a - b));
  assert.equal(new Set(order).size, order.length);
});

test('your own categories beat every suggested one', async () => {
  const { rankOf } = await import('../src/lib/categorize.ts');
  assert.ok(rankOf('custom:abc') < rankOf('from:shop.com'));
});

test('subjects that repeat a pattern share one template', async () => {
  const { subjectTemplate } = await import('../src/lib/categorize.ts');
  const a = subjectTemplate('Your order #4821 has shipped');
  const b = subjectTemplate('Re: your order 77 HAS shipped!');
  assert.ok(a && b);
  assert.equal(a.key, b.key);
  assert.equal(a.q, 'subject:("your order" "has shipped")');
  assert.equal(subjectTemplate('Ann, your order 9 has shipped')?.key, a.key); // a greeting name is dropped
  assert.equal(subjectTemplate('Hello'), null); // too short to mean anything
  assert.equal(subjectTemplate('Thank you'), null);
});

test('a repeated subject pattern becomes its own category, after busy senders', () => {
  const sample = [
    ...Array.from({ length: 7 }, (_, i) => mail({ subject: `Your parcel ${100 + i} is on the way`, labelIds: ['CATEGORY_UPDATES'] })),
    ...Array.from({ length: 3 }, (_, i) => mail({ subject: `Lunch plans ${i}` })),
  ];
  const p = propose(sample, NOW);
  const t = p.categories.find((c) => c.kind === 'subject');
  assert.equal(t?.count, 7);
  assert.equal(t?.name, 'Your Parcel Is On The Way');
  assert.equal(p.categories.find((c) => c.key === 'updates'), undefined); // the template claimed them first
  assert.equal(p.categories.reduce((s, c) => s + c.count, 0) + p.unmatched, p.sampleSize);
});

test('To Delete takes only old, unread promotions and lists, never starred or important mail', () => {
  const old = NOW - 120 * 24 * 3600 * 1000; // 4 months
  const junk = mail({ date: old, unread: true, labelIds: ['CATEGORY_PROMOTIONS'] });
  const kept = [
    mail({ date: old, unread: false, labelIds: ['CATEGORY_PROMOTIONS'] }), // opened
    mail({ date: NOW - 1000, unread: true, labelIds: ['CATEGORY_PROMOTIONS'] }), // too new
    mail({ date: old, unread: true, labelIds: ['CATEGORY_PROMOTIONS', 'STARRED'] }),
    mail({ date: old, unread: true, labelIds: ['CATEGORY_PROMOTIONS', 'IMPORTANT'] }),
    mail({ date: old, unread: true, labelIds: ['INBOX'] }), // not a promotion or a list
  ];
  const { categories } = propose([junk, ...kept], NOW, {}, { opts: DEFAULT_JUNK });
  assert.equal(categories[0].kind, 'delete'); // listed first
  assert.deepEqual(categories[0].ids, [junk.id]);
  assert.ok(!categories.some((c) => c.kind !== 'delete' && c.ids.includes(junk.id))); // and in no topic label

  // Without the option there's no To Delete suggestion; with read mail allowed, the opened promotion goes too.
  assert.ok(!propose([junk, ...kept], NOW).categories.some((c) => c.kind === 'delete'));
  assert.equal(propose([junk, ...kept], NOW, {}, { opts: { months: 3, unreadOnly: false } }).categories[0].count, 2);
});

test('the To Delete search matches the options, and it wins over every suggestion but your own labels', () => {
  assert.equal(toDeleteRule(DEFAULT_JUNK).q, '(category:promotions OR unsubscribe) is:unread older_than:3m -is:starred -is:important');
  assert.equal(toDeleteRule({ months: 12, unreadOnly: false }).q, '(category:promotions OR unsubscribe) older_than:1y -is:starred -is:important');
  assert.ok(rankOf('custom:a') < rankOf('delete') && rankOf('delete') < rankOf('from:shop.com'));
});

test('To Delete is made of rows: short-lived mail goes in even when opened, senders to keep never do', () => {
  const old = NOW - 120 * 24 * 3600 * 1000;
  const promo = mail({ date: old, unread: true, labelIds: ['CATEGORY_PROMOTIONS'], fromAddress: 'deals@shop.com' });
  const code = mail({ date: old, unread: false, subject: 'Your code is 4821', fromAddress: 'no-reply@app.com' });
  const newCode = mail({ date: NOW - 1000, unread: false, subject: 'Your code is 77', fromAddress: 'no-reply@app.com' });
  const bank = mail({ date: old, unread: true, labelIds: ['CATEGORY_PROMOTIONS'], fromAddress: 'news@chase.com' });
  const friend = mail({ date: old, unread: false, subject: 'Your code is 12', fromAddress: 'ann@gmail.com' });
  const setup = { opts: DEFAULT_JUNK, kinds: [{ name: 'Verification Codes', patterns: ['your code is #'] }], keep: ['chase.com'] };
  const d = propose([promo, code, newCode, bank, friend], NOW, {}, setup).categories.find((c) => c.kind === 'delete')!;
  assert.deepEqual(d.rows!.map((r) => [r.name, r.ids, r.on]), [['Unread Promotions', [promo.id], true], ['Verification Codes', [code.id], true]]);
  assert.equal(d.count, 2); // not the new code, the bank, or a person's email
  const tail = ' older_than:3m -is:starred -is:important -from:(chase.com)';
  assert.equal(d.q, `((category:promotions OR unsubscribe) is:unread OR subject:("your code is"))${tail}`);
  assert.equal(d.rows![1].q, `subject:("your code is")${tail}`);

  // A row switched off stays listed, but its mail goes back to the topic labels and its search leaves To Delete's.
  const off = propose([promo, code], NOW, {}, { ...setup, dropped: ['kind:verification-codes'] }).categories.find((c) => c.kind === 'delete')!;
  assert.deepEqual(off.rows!.map((r) => [r.name, r.on]), [['Unread Promotions', true], ['Verification Codes', false]]);
  assert.deepEqual(off.ids, [promo.id]);
  assert.equal(off.q, `(category:promotions OR unsubscribe) is:unread${tail}`);

  // With every row off there's nothing to label, so its search is empty.
  assert.equal(propose([promo], NOW, {}, { opts: DEFAULT_JUNK, dropped: ['promotions'] }).categories.find((c) => c.kind === 'delete')!.q, '');
});

test('a merged suggestion joins the row it went into, and a merge that cannot hold shows it again', () => {
  const cat = (key: string, name: string, count: number, extra: object = {}) => ({ key, name, q: `from:${key}`, kind: 'sender' as const, count, share: count / 100, ids: [`${key}1`], topSenders: [name], ...extra });
  const shop = cat('shop', 'Shopping', 30, { parts: [{ name: 'Amazon', q: 'from:amazon.com', count: 30 }] });
  const deals = cat('deals', 'Local Deals', 10);
  const bank = cat('bank', 'Banking', 20);
  const nameOf = (c: { name: string }) => c.name;

  const r = applyMerges([shop, deals, bank], { deals: 'shop' }, nameOf);
  assert.deepEqual(r.cats.map((c) => c.key), ['shop', 'bank']); // Local Deals is no longer a row of its own
  const merged = r.cats[0];
  assert.equal(merged.count, 40);
  assert.deepEqual(merged.ids, ['shop1', 'deals1']);
  assert.equal(merged.q, '(from:shop) OR (from:deals)');
  assert.deepEqual(merged.parts!.map((p) => p.name), ['Amazon', 'Local Deals']);
  assert.deepEqual(r.into.get('shop'), [{ key: 'deals', name: 'Local Deals', count: 10, q: 'from:deals' }]);

  // Into one of your own labels (not a suggestion): it leaves the list and is listed under that label.
  const own = applyMerges([shop, deals], { deals: 'custom:a' }, nameOf, ['custom:a']);
  assert.deepEqual(own.cats.map((c) => c.key), ['shop']);
  assert.equal(own.into.get('custom:a')![0].q, 'from:deals');

  // A target that's gone, one that's merged itself, or To Delete can't hold a merge: those suggestions stay.
  assert.deepEqual(applyMerges([shop, deals], { deals: 'nowhere' }, nameOf).cats.map((c) => c.key), ['shop', 'deals']);
  assert.deepEqual(applyMerges([shop, deals, bank], { deals: 'shop', shop: 'bank' }, nameOf).cats.map((c) => c.key), ['deals', 'bank']);
  assert.equal(joinQ(['a']), 'a');
});

test('a company left out of a group leaves its count, and the search skips it', () => {
  const group = { key: 'group:shop', name: 'Shopping', q: 'from:(amazon.com OR etsy.com)', kind: 'group' as const, count: 10, share: 0.5, ids: [], topSenders: [],
    parts: [{ name: 'Amazon', q: 'from:amazon.com', count: 7 }, { name: 'Etsy', q: 'from:etsy.com', count: 3 }] };
  const { cats } = applyMerges([group], {}, (c) => c.name, [], { 'group:shop': ['from:amazon.com'] });
  assert.equal(cats[0].count, 3);
  assert.equal(cats[0].q, '(from:(amazon.com OR etsy.com)) -(from:amazon.com)');
  assert.deepEqual(cats[0].parts?.map((p) => p.name), ['Etsy']);
  assert.deepEqual(cats[0].left?.map((p) => p.name), ['Amazon']);
  assert.equal(applyMerges([group], {}, (c) => c.name).cats[0].count, 10);
});

test('a sender left out of a row with no company list leaves its count, and the search skips it', () => {
  const tab = { key: 'promotions', name: 'Promotions', q: 'category:promotions', kind: 'builtin' as const, count: 3, share: 0.3, ids: ['a', 'b', 'c'], topSenders: [] };
  const dom: Record<string, string> = { a: 'amazon.com', b: 'amazon.com', c: 'gap.com' };
  const { cats } = applyMerges([tab], {}, (c) => c.name, [], { promotions: ['from:amazon.com'] }, (id) => dom[id]);
  assert.equal(cats[0].count, 1);
  assert.deepEqual(cats[0].ids, ['c']);
  assert.equal(cats[0].q, '(category:promotions) -(from:amazon.com)');
  assert.equal(cats[0].left?.[0].count, 2);
});
