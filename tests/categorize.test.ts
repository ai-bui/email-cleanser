import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyMerges, joinQ, pickSample, propose, rankOf, rootDomain, senderGroup, senderRows } from '../src/lib/categorize.ts';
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

test('people share one Personal suggestion, company mail is grouped by company', () => {
  assert.equal(senderGroup(mail({ fromAddress: 'ann@gmail.com', fromName: 'Ann' })).key, 'personal');
  assert.equal(senderGroup(mail({ fromAddress: 'bo@yahoo.com', fromName: 'Bo' })).key, 'personal');
  assert.equal(senderGroup(mail({ fromAddress: 'deals@mail.shop.com', fromName: 'Shop' })).name, 'From Shop');
  assert.equal(senderGroup(mail({ fromAddress: 'deals@mail.shop.com' })).q, 'from:shop.com');
});

test('each email lands in one category, the most specific that fits', () => {
  const sample = [
    ...Array.from({ length: 6 }, () => mail({ fromAddress: 'deals@shop.com', fromName: 'Shop' })),
    mail({ subject: 'Your order has shipped', hasUnsubscribe: true }),
    mail({ labelIds: ['CATEGORY_PROMOTIONS'], hasUnsubscribe: true }),
    mail({ labelIds: ['CATEGORY_PROMOTIONS'] }),
    mail({ date: NOW - 3 * 365 * 24 * 3600 * 1000, labelIds: ['CATEGORY_SOCIAL'] }),
    mail({ fromAddress: 'friend@gmail.com', fromName: 'Friend' }),
  ];
  const p = propose(sample, NOW);
  const by = (k: string) => p.categories.find((c) => c.key === k);
  assert.equal(by('from:shop.com')?.count, 6); // mail Gmail has no signal for gets its sender's row
  assert.equal(by('receipts')?.count, 1); // receipts beat Mailing Lists
  assert.equal(by('lists')?.count, 1); // a promo with an unsubscribe header counts as a mailing list
  assert.equal(by('promotions')?.count, 1); // only the promo nothing more specific claimed
  assert.equal(by('social')?.count, 1); // a Gmail tab beats age
  assert.equal(by('old'), undefined);
  assert.equal(by('personal'), undefined); // one email is not enough for its own category
  assert.equal(p.unmatched, 1);
  assert.equal(p.categories.reduce((s, c) => s + c.count, 0) + p.unmatched, p.sampleSize); // nothing counted twice
  assert.deepEqual(by('from:shop.com')?.topSenders, ['Shop']);
});

test('a sender Claude did not place only gets its own row for mail Gmail has no signal for', () => {
  const sample = [
    ...Array.from({ length: 8 }, () => mail({ fromAddress: 'deals@promo.com', fromName: 'Promo', labelIds: ['CATEGORY_PROMOTIONS'] })),
    ...Array.from({ length: 6 }, () => mail({ fromAddress: 'hello@plain.com', fromName: 'Plain' })),
  ];
  const p = propose(sample, NOW);
  assert.equal(p.categories.find((c) => c.key === 'from:promo.com'), undefined); // its promos belong in Promotions
  assert.equal(p.categories.find((c) => c.key === 'promotions')?.count, 8);
  assert.equal(p.categories.find((c) => c.key === 'from:plain.com')?.count, 6); // the rare sender row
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

test('mail from people is one Personal suggestion listing each person, and Gmail\'s signals still win', () => {
  const sample = [
    ...Array.from({ length: 4 }, () => mail({ fromAddress: 'ann@gmail.com', fromName: 'Ann Lee' })),
    ...Array.from({ length: 3 }, () => mail({ fromAddress: 'bo@yahoo.com', fromName: 'Bo Park' })),
    mail({ fromAddress: 'shop@gmail.com', fromName: 'Etsy Shop', labelIds: ['CATEGORY_PROMOTIONS'] }),
    mail({ fromAddress: 'cy@gmail.com', fromName: 'Cy', subject: 'Your receipt' }),
  ];
  const p = propose(sample, NOW);
  const personal = p.categories.find((c) => c.key === 'personal');
  assert.equal(personal?.name, 'Personal');
  assert.equal(personal?.count, 7);
  assert.deepEqual(personal?.parts?.map((x) => [x.name, x.count, x.q]), [['Ann Lee', 4, 'from:ann@gmail.com'], ['Bo Park', 3, 'from:bo@yahoo.com']]);
  assert.ok(!p.categories.some((c) => c.key.startsWith('from:') && c.key.includes('@'))); // no label per person
  assert.equal(p.categories.find((c) => c.key === 'promotions')?.count, 1);
  assert.equal(p.categories.find((c) => c.key === 'receipts')?.count, 1);
  assert.equal(rankOf('personal'), rankOf('from:shop.com'));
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

test('a rank puts your own labels first, then a sender, a group, a subject, and Gmail tabs', () => {
  assert.ok(rankOf('custom:a') < rankOf('from:shop.com') && rankOf('from:shop.com') < rankOf('group:shopping'));
  assert.ok(rankOf('group:shopping') < rankOf('subject:x') && rankOf('subject:x') < rankOf('receipts'));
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

test('senders with the same name are one row, listing each of their addresses', () => {
  const rows = senderRows([
    { name: 'Ann Lee', q: 'from:ann@gmail.com', count: 4 },
    { name: 'Bo Park', q: 'from:bo@yahoo.com', count: 3 },
    { name: 'ann  lee', q: 'from:ann.lee@outlook.com', count: 2 },
    { name: 'cy@gmail.com', q: 'from:cy@gmail.com', count: 1 },
    { name: 'cy@gmail.com', q: 'from:cy@icloud.com', count: 1 }, // a bare address as a name says nothing, so no match
    { name: 'Ann Lee', q: 'category:social', count: 1 }, // not a plain sender, so it stays its own row
  ]);
  assert.deepEqual(rows.map((r) => [r.name, r.count, r.q, r.from]), [
    ['Ann Lee', 6, 'from:(ann@gmail.com OR ann.lee@outlook.com)', ['ann@gmail.com', 'ann.lee@outlook.com']],
    ['Bo Park', 3, 'from:bo@yahoo.com', ['bo@yahoo.com']],
    ['cy@gmail.com', 1, 'from:cy@gmail.com', ['cy@gmail.com']],
    ['cy@gmail.com', 1, 'from:cy@icloud.com', ['cy@icloud.com']],
    ['Ann Lee', 1, 'category:social', []],
  ]);
});
