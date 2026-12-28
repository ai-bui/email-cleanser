import assert from 'node:assert/strict';
import { test } from 'node:test';
import { propose, rankOf } from '../src/lib/categorize.ts';
import type { MessageSummary } from '../src/lib/gmail.ts';
import { addressSplits, fromAnswer, fromNumbers, groupOf, groupingPrompt, sendersOf } from '../src/lib/group.ts';

const NOW = Date.UTC(2026, 11, 1);
let n = 0;
const mail = (fromAddress: string, fromName: string): MessageSummary => ({
  id: `g${n++}`, threadId: 't', fromName, fromAddress, subject: 'Hi', snippet: '', date: NOW - 1000, labelIds: ['INBOX'], unread: false, hasUnsubscribe: false,
});
const many = (k: number, address: string, name: string) => Array.from({ length: k }, () => mail(address, name));

test('only company senders are listed, busiest first, and personal addresses never leave', () => {
  const sample = [...many(3, 'deals@email.menards.com', 'Menards'), ...many(5, 'news@homedepot.com', 'The Home Depot'), ...many(9, 'ann@gmail.com', 'Ann Lee')];
  const senders = sendersOf(sample);
  assert.deepEqual(senders, [
    { domain: 'homedepot.com', name: 'The Home Depot', count: 5 },
    { domain: 'menards.com', name: 'Menards', count: 3 },
  ]);
  const prompt = groupingPrompt(senders);
  assert.match(prompt, /1\. homedepot\.com \(The Home Depot\), 5 emails/);
  assert.doesNotMatch(prompt, /gmail|Ann/);
});

test('numbers from the answer become domains; made-up and repeated numbers are dropped', () => {
  const senders = [{ domain: 'a.com', name: 'A', count: 2 }, { domain: 'b.com', name: 'B', count: 1 }];
  assert.deepEqual(fromNumbers(senders, [{ name: 'Promotions', senders: [1, 1, 7, 0] }, { name: 'newsletters', senders: [1, 2] }, { name: 'Travel', senders: [] }, { name: 'Made Up Label', senders: [2] }]), [
    { name: 'Promotions', domains: ['a.com'] },
    { name: 'Newsletters', domains: ['b.com'] },
  ]);
});

test('each group becomes one label with one Gmail search, and a domain belongs to one group', () => {
  const map = groupOf([{ name: 'Home Improvement', domains: ['menards.com', 'homedepot.com'] }, { name: 'home/improvement', domains: ['acehardware.com', 'menards.com'] }, { name: 'Banking', domains: ['chase.com'] }]);
  assert.equal(map['menards.com'].key, 'group:home-improvement');
  assert.equal(map['acehardware.com'].key, 'group:home-improvement'); // same name once cleaned, so the same label
  assert.equal(map['menards.com'].q, 'from:(menards.com OR homedepot.com OR acehardware.com)');
  assert.equal(map['chase.com'].q, 'from:chase.com');
  assert.equal(map['chase.com'].name, 'Banking');
});

test('grouped senders share one suggestion that lists each company inside it', () => {
  const sample = [...many(4, 'a@menards.com', 'Menards'), ...many(3, 'b@homedepot.com', 'Home Depot'), ...many(2, 'c@acehardware.com', 'Ace')];
  const groups = groupOf([{ name: 'Home Improvement', domains: ['menards.com', 'homedepot.com', 'acehardware.com'] }]);
  const { categories } = propose(sample, NOW, groups);
  const home = categories.find((c) => c.key === 'group:home-improvement');
  assert.ok(home);
  assert.equal(home.kind, 'group');
  assert.equal(home.count, 9);
  assert.deepEqual(home.parts?.map((p) => [p.name, p.count, p.q]), [['Menards', 4, 'from:menards.com'], ['Home Depot', 3, 'from:homedepot.com'], ['Ace', 2, 'from:acehardware.com']]);
  // Without groups, the same mail is split by sender as before.
  assert.ok(!propose(sample, NOW).categories.some((c) => c.kind === 'group'));
});

test('people on the same webmail domain are listed as separate senders in a group', () => {
  const social = (address: string, name: string) => ({ ...mail(address, name), labelIds: ['INBOX', 'CATEGORY_SOCIAL'] });
  const sample = [...many(5, 'news@facebookmail.com', 'Facebook'), social('ann@gmail.com', 'Ann Lee'), social('ann@gmail.com', 'Ann Lee'), social('bo@gmail.com', 'Bo Park'), social('cy@yahoo.com', 'Cy Ray')];
  const { categories } = propose(sample, NOW, groupOf([{ name: 'Social', domains: ['facebookmail.com'] }]));
  const group = categories.find((c) => c.key === 'group:social');
  assert.deepEqual(group?.parts?.map((p) => [p.name, p.count, p.q]), [['Facebook', 5, 'from:facebookmail.com'], ['Ann Lee', 2, 'from:ann@gmail.com'], ['Bo Park', 1, 'from:bo@gmail.com'], ['Cy Ray', 1, 'from:cy@yahoo.com']]);
});

test('a person moved out of Personal takes only their own mail, and Personal\'s search skips them', () => {
  const sample = [...many(5, 'mom@gmail.com', 'Mom'), ...many(4, 'ann@gmail.com', 'Ann Lee'), ...many(3, 'bo@yahoo.com', 'Bo Park')];
  const { categories } = propose(sample, NOW, groupOf([], addressSplits({ 'mom@gmail.com': 'Family' })));
  const family = categories.find((c) => c.name === 'Family');
  const personal = categories.find((c) => c.key === 'personal');
  assert.equal(family?.count, 5);
  assert.equal(family?.q, 'from:mom@gmail.com');
  assert.deepEqual(personal?.parts?.map((p) => p.q), ['from:ann@gmail.com', 'from:bo@yahoo.com']);
  assert.match(personal!.q, / -from:\(mom@gmail\.com\)$/);
  assert.ok(!categories.some((c) => /gmail/i.test(c.name))); // no "From Gmail" row for everyone else
});

test('a single sender outranks the group it belongs to when both are picked', () => {
  assert.ok(rankOf('from:menards.com') < rankOf('group:home-improvement'));
  assert.ok(rankOf('group:home-improvement') < rankOf('subject:x'));
});

test('subject patterns come only from companies, repeat at least twice, and blank out numbers', async () => {
  const { patternsOf } = await import('../src/lib/group.ts');
  const at = (fromAddress: string, subject: string): MessageSummary => ({ ...mail(fromAddress, 'X'), subject });
  const sample = [at('a@app.com', 'Your code is 4821'), at('b@mail.app.com', 'Your code is 77'), at('ann@gmail.com', 'Your code is 9'), at('ann@gmail.com', 'Your code is 8'), at('c@shop.com', 'Sale ends soon')];
  const patterns = patternsOf(sample);
  assert.deepEqual(patterns, [{ text: 'your code is #', domain: 'app.com', count: 2 }]);
  const prompt = groupingPrompt([{ domain: 'app.com', name: 'App', count: 2 }], patterns);
  assert.match(prompt, /1\. "your code is #" from app\.com, 2 emails/);
  assert.doesNotMatch(prompt, /4821|gmail/);
});

test('a subject that belongs elsewhere is split off, and a split to its own label is no split', () => {
  const senders = [{ domain: 'venmo.com', name: 'Venmo', count: 9 }, { domain: 'shop.com', name: 'Shop', count: 5 }];
  const patterns = [{ text: 'you paid #', domain: 'venmo.com', count: 4 }, { text: 'sale ends soon', domain: 'venmo.com', count: 3 }, { text: 'your order shipped', domain: 'shop.com', count: 3 }];
  const out = fromAnswer(senders, patterns, {
    categories: [{ name: 'Money and Bills', senders: [1] }, { name: 'Promotions', senders: [2] }],
    splits: [{ name: 'Money and Bills', patterns: [1] }, { name: 'Promotions', patterns: [2, 2, 9] }, { name: 'Shipping and Delivery', patterns: [3] }, { name: 'Nonsense', patterns: [3] }],
  });
  assert.deepEqual(out.splits, [{ name: 'Promotions', domain: 'venmo.com', text: 'sale ends soon' }, { name: 'Shipping and Delivery', domain: 'shop.com', text: 'your order shipped' }]);
});

test('a split moves one company\'s subject to another label, in the searches and in the sort', () => {
  const groups = [{ name: 'Money and Bills', domains: ['venmo.com'] }, { name: 'Promotions', domains: ['shop.com'] }];
  const map = groupOf(groups, [{ name: 'Promotions', domain: 'venmo.com', text: 'sale ends soon' }]);
  assert.equal(map['venmo.com'].q, 'from:venmo.com -(from:venmo.com subject:("sale ends soon"))');
  assert.equal(map['shop.com'].q, '(from:shop.com) OR (from:venmo.com subject:("sale ends soon"))');
  const at = (subject: string) => ({ ...mail('hi@venmo.com', 'Venmo'), subject });
  const sample = [...Array.from({ length: 6 }, () => at('You paid Ann')), ...Array.from({ length: 6 }, () => at('Sale ends soon!')), ...many(6, 'x@shop.com', 'Shop')];
  const { categories } = propose(sample, NOW, map);
  assert.equal(categories.find((c) => c.name === 'Money and Bills')?.count, 6);
  assert.equal(categories.find((c) => c.name === 'Promotions')?.count, 12);
});

test('a sender moved by hand leaves its label for the one chosen, which is made if it is missing', async () => {
  const { applyMoves, domainFrom } = await import('../src/lib/group.ts');
  const groups = [{ name: 'Promotions', domains: ['venmo.com', 'shop.com'] }, { name: 'Travel', domains: ['delta.com'] }];
  assert.deepEqual(applyMoves(groups, { 'venmo.com': 'money and bills', 'delta.com': 'Promotions' }), [
    { name: 'Promotions', domains: ['shop.com', 'delta.com'] },
    { name: 'Money and Bills', domains: ['venmo.com'] },
  ]);
  assert.deepEqual(applyMoves(groups, {}), groups);
  assert.equal(domainFrom('ann@news.gap.com'), 'gap.com');
  assert.equal(domainFrom('https://www.gap.com/sale?x=1'), 'gap.com');
  assert.equal(domainFrom('Gap'), null);
});

test('a Gmail tab with the same name as one of Claude\'s labels joins it: one label, both searches', () => {
  const promo = (address: string) => ({ ...mail(address, 'Shop'), labelIds: ['INBOX', 'CATEGORY_PROMOTIONS'] });
  const sample = [...Array.from({ length: 8 }, (_, i) => promo(`a${i}@shop.com`)), ...Array.from({ length: 6 }, (_, i) => promo(`b@small${i}.com`))];
  // Only shop.com is in Claude's Promotions, so the Gmail tab catches the small senders, and they join it.
  const { categories } = propose(sample, NOW, groupOf([{ name: 'Promotions', domains: ['shop.com'] }]));
  const names = categories.map((c) => c.name);
  assert.deepEqual(names, ['Promotions']);
  assert.equal(categories[0].count, 14);
  assert.equal(categories[0].q, '(from:shop.com) OR (category:promotions)');
  assert.equal(categories[0].kind, 'group');
});

test('one address of a company can go to another label while the rest stays', () => {
  const map = groupOf([{ name: 'Receipts and Orders', domains: ['amazon.com'] }], [{ name: 'Promotions', domain: 'amazon.com', address: 'deals@amazon.com' }]);
  assert.equal(map['amazon.com'].q, 'from:amazon.com -(from:deals@amazon.com)');
  assert.equal(map['amazon.com'].splits?.[0].address, 'deals@amazon.com');
  const sample = [...many(6, 'orders@amazon.com', 'Amazon'), ...many(6, 'deals@amazon.com', 'Amazon Deals')];
  const { categories } = propose(sample, NOW, map);
  assert.equal(categories.find((c) => c.name === 'Receipts and Orders')?.count, 6);
  const promo = categories.find((c) => c.name === 'Promotions');
  assert.equal(promo?.count, 6);
  assert.equal(promo?.q, 'from:deals@amazon.com');
});

test('removing one address from a group takes only its emails and skips only it in the search', async () => {
  const { applyMerges } = await import('../src/lib/categorize.ts');
  const dom: Record<string, string> = { a: 'amazon.com', b: 'amazon.com', c: 'amazon.com' };
  const adr: Record<string, string> = { a: 'orders@amazon.com', b: 'deals@amazon.com', c: 'deals@amazon.com' };
  const group = { key: 'group:shop', name: 'Shopping', q: 'from:amazon.com', kind: 'group' as const, count: 3, share: 0.3, ids: ['a', 'b', 'c'], topSenders: [], parts: [{ name: 'Amazon', q: 'from:amazon.com', count: 3 }] };
  const { cats } = applyMerges([group], {}, (c) => c.name, [], { 'group:shop': ['from:deals@amazon.com'] }, (id) => dom[id], (id) => adr[id]);
  assert.equal(cats[0].count, 1);
  assert.equal(cats[0].q, '(from:amazon.com) -(from:deals@amazon.com)');
  assert.equal(cats[0].parts?.[0].count, 1);
  assert.equal(cats[0].left?.[0].count, 2);
});
