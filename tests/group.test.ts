import assert from 'node:assert/strict';
import { test } from 'node:test';
import { propose, rankOf } from '../src/lib/categorize.ts';
import type { MessageSummary } from '../src/lib/gmail.ts';
import { fromNumbers, groupOf, groupingPrompt, sendersOf } from '../src/lib/group.ts';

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
  assert.deepEqual(fromNumbers(senders, [{ name: 'Shops', senders: [1, 1, 7, 0] }, { name: 'Other Shops', senders: [1, 2] }, { name: 'Empty', senders: [] }]), [
    { name: 'Shops', domains: ['a.com'] },
    { name: 'Other Shops', domains: ['b.com'] },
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

test('the answer keeps senders by domain, and a pattern from a sender to keep is never short-lived', async () => {
  const { fromAnswer } = await import('../src/lib/group.ts');
  const senders = [{ domain: 'chase.com', name: 'Chase', count: 9 }, { domain: 'app.com', name: 'App', count: 5 }];
  const patterns = [{ text: 'your code is #', domain: 'app.com', count: 4 }, { text: 'your statement is ready', domain: 'chase.com', count: 3 }];
  const out = fromAnswer(senders, patterns, { categories: [], keep: [1, 9], shortLived: [{ name: 'Codes', patterns: [1, 2, 1, 7] }, { name: 'Empty', patterns: [] }] });
  assert.deepEqual(out.keep, ['chase.com']);
  assert.deepEqual(out.kinds, [{ name: 'Codes', patterns: ['your code is #'] }]);
});
