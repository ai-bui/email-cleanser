import assert from 'node:assert/strict';
import { test } from 'node:test';
import { UnsafeRequest, assertSafe, extractText, gmailFetch, listMessages, parseFrom } from '../src/lib/gmail.ts';

test('reading mail is allowed', () => {
  assertSafe('GET', '/messages');
  assertSafe('GET', '/messages/18c2f0a');
  assertSafe('GET', '/labels');
  assertSafe('GET', '/labels/Label_12'); // a label's email count
});

test('nothing that deletes or trashes can get through', () => {
  const bad: [string, string][] = [
    ['DELETE', '/messages/abc'],
    ['POST', '/messages/abc/trash'],
    ['POST', '/messages/abc/untrash'],
    ['POST', '/messages/batchDelete'],
    ['POST', '/threads/abc/trash'],
    ['DELETE', '/labels/abc'],
    ['GET', '/messages/abc/trash'],
    ['POST', '/messages/abc/modify'], // not allowed until the labeling phase
    ['PUT', '/messages'],
  ];
  for (const [method, path] of bad) assert.throws(() => assertSafe(method, path), UnsafeRequest, `${method} ${path}`);
});

test('labels can be changed, but only our own', () => {
  const batch = (o: object) => JSON.stringify({ ids: ['a1'], ...o });
  assertSafe('POST', '/messages/batchModify', batch({ addLabelIds: ['Label_12'] }));
  assertSafe('POST', '/messages/batchModify', batch({ removeLabelIds: ['Label_12'] }));
  assertSafe('POST', '/labels', JSON.stringify({ name: 'Cleanser' }));
  assertSafe('POST', '/labels', JSON.stringify({ name: 'Cleanser/To Delete' }));
});

test('moving mail anywhere dangerous is refused, whatever the body says', () => {
  const batch = (o: object) => JSON.stringify({ ids: ['a1'], ...o });
  const bad: [string, string, string | undefined][] = [
    ['POST', '/messages/batchModify', batch({ addLabelIds: ['TRASH'] })],
    ['POST', '/messages/batchModify', batch({ addLabelIds: ['SPAM'] })], // spam is emptied after 30 days
    ['POST', '/messages/batchModify', batch({ removeLabelIds: ['INBOX'] })], // archiving is not this app's job
    ['POST', '/messages/batchModify', batch({ addLabelIds: ['Label_1', 'trash'] })],
    ['POST', '/messages/batchModify', batch({ addLabelIds: ['Label_1'], extra: 1 })],
    ['POST', '/messages/batchModify', batch({})],
    ['POST', '/messages/batchModify', JSON.stringify({ ids: [], addLabelIds: ['Label_1'] })],
    ['POST', '/messages/batchModify', JSON.stringify({ ids: Array.from({ length: 1001 }, (_, i) => 'a' + i), addLabelIds: ['Label_1'] })],
    ['POST', '/messages/batchModify', 'not json'],
    ['POST', '/messages/batchModify', undefined],
    ['POST', '/labels', JSON.stringify({ name: 'Work' })],
    ['POST', '/labels', JSON.stringify({ name: 'Cleanser/a/b' })],
    ['POST', '/labels', JSON.stringify({ name: 'Cleanser', color: 'x' })],
    ['DELETE', '/labels/Label_1', undefined],
  ];
  for (const [method, path, body] of bad) assert.throws(() => assertSafe(method, path, body), UnsafeRequest, `${method} ${path} ${body}`);
});

test('a refused request never reaches the network', async () => {
  let called = false;
  const spy = (async () => ((called = true), new Response('{}'))) as typeof fetch;
  await assert.rejects(gmailFetch('t', 'DELETE', '/messages/abc', {}, spy), UnsafeRequest);
  assert.equal(called, false);
});

test('senders are split into name and address', () => {
  assert.deepEqual(parseFrom('"Ann Lee" <Ann@X.com>'), { name: 'Ann Lee', address: 'ann@x.com' });
  assert.deepEqual(parseFrom('bob@y.org'), { name: 'bob@y.org', address: 'bob@y.org' });
  assert.deepEqual(parseFrom('<c@z.io>'), { name: 'c@z.io', address: 'c@z.io' });
});

test('email text prefers plain text and strips HTML otherwise', () => {
  const b64 = (s: string) => Buffer.from(s).toString('base64url');
  const both = { mimeType: 'multipart/alternative', parts: [{ mimeType: 'text/html', body: { data: b64('<p>Hi</p>') } }, { mimeType: 'text/plain', body: { data: b64('Hello') } }] };
  assert.equal(extractText(both), 'Hello');
  const htmlOnly = { mimeType: 'text/html', body: { data: b64('<style>x{}</style><p>Hi&nbsp;there</p><p>Bye</p>') } };
  assert.equal(extractText(htmlOnly), 'Hi there\nBye');
});

test('a page of mail gets its sender and subject filled in', async () => {
  const fake = (async (url: string) => {
    if (String(url).includes('/messages?')) return new Response(JSON.stringify({ messages: [{ id: 'a' }], nextPageToken: 'n' }));
    return new Response(JSON.stringify({ id: 'a', threadId: 't', internalDate: '5', labelIds: ['INBOX', 'UNREAD'], payload: { headers: [{ name: 'From', value: 'Ann <a@x.com>' }, { name: 'Subject', value: 'Hi' }] } }));
  }) as unknown as typeof fetch;
  const page = await listMessages('t', { q: 'is:unread' }, fake);
  assert.equal(page.nextPageToken, 'n');
  assert.equal(page.messages[0].fromName, 'Ann');
  assert.equal(page.messages[0].subject, 'Hi');
  assert.equal(page.messages[0].unread, true);
});

test('listing ids and the account total are allowed reads', async () => {
  const { listIds, getTotal } = await import('../src/lib/gmail.ts');
  const fake = (async (url: string) => (String(url).includes('/profile') ? new Response('{"messagesTotal":9}') : new Response('{"messages":[{"id":"a"},{"id":"b"}]}'))) as unknown as typeof fetch;
  assert.deepEqual(await listIds('t', 3, fake), { ids: ['a', 'b'], more: false });
  assert.equal(await getTotal('t', fake), 9);
});

test('ensureLabels makes only the missing labels and returns their ids', async () => {
  const { ensureLabels } = await import('../src/lib/gmail.ts');
  const made: string[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    if (init.method === 'POST') {
      const name = JSON.parse(String(init.body)).name;
      made.push(name);
      return new Response(JSON.stringify({ id: 'Label_9', name, type: 'user' }));
    }
    return new Response(JSON.stringify({ labels: [{ id: 'Label_1', name: 'Cleanser', type: 'user' }] }));
  }) as unknown as typeof fetch;
  assert.deepEqual(await ensureLabels('t', ['Cleanser', 'Cleanser/Promotions'], fake), { Cleanser: 'Label_1', 'Cleanser/Promotions': 'Label_9' });
  assert.deepEqual(made, ['Cleanser/Promotions']);
});

test('modifyLabels sends one batch and copes with an empty answer', async () => {
  const { modifyLabels } = await import('../src/lib/gmail.ts');
  let sent = '';
  const fake = (async (_u: string, init: RequestInit) => ((sent = String(init.body)), new Response(null, { status: 204 }))) as unknown as typeof fetch;
  await modifyLabels('t', ['a', 'b'], ['Label_2'], [], fake);
  assert.deepEqual(JSON.parse(sent), { ids: ['a', 'b'], addLabelIds: ['Label_2'] });
  await assert.rejects(modifyLabels('t', ['a'], ['TRASH'], [], fake), UnsafeRequest);
});

test('a 429 from Gmail is retried, and other errors are not', async () => {
  let calls = 0;
  const busy = (async () => {
    calls++;
    return calls < 3 ? new Response('{"error":{"code":429}}', { status: 429 }) : new Response('{"ok":true}');
  }) as typeof fetch;
  assert.deepEqual(await gmailFetch('t', 'GET', '/profile', {}, busy), { ok: true });
  assert.equal(calls, 3);

  let tries = 0;
  const denied = (async () => (tries++, new Response('no', { status: 403 }))) as typeof fetch;
  await assert.rejects(gmailFetch('t', 'GET', '/profile', {}, denied), /Gmail 403/);
  assert.equal(tries, 1);
});

test('a 403 for the per-minute quota is retried, and then reported as busy', async () => {
  const quota = "Quota exceeded for quota metric 'Total Query Cost' and limit 'Units per minute per user'";
  let calls = 0;
  const once = (async () => (calls++, calls < 2 ? new Response(quota, { status: 403 }) : new Response('{"ok":true}'))) as typeof fetch;
  assert.deepEqual(await gmailFetch('t', 'GET', '/profile', {}, once), { ok: true });
  assert.equal(calls, 2);

  const always = (async () => new Response(quota, { status: 403 })) as typeof fetch;
  await assert.rejects(gmailFetch('t', 'GET', '/profile', {}, always), /Gmail 429/);
});

test('no more than a handful of requests are in flight at once', async () => {
  let live = 0;
  let peak = 0;
  const slow = (async () => {
    peak = Math.max(peak, ++live);
    await new Promise((r) => setTimeout(r, 5));
    live--;
    return new Response('{}');
  }) as typeof fetch;
  await Promise.all(Array.from({ length: 30 }, () => gmailFetch('t', 'GET', '/profile', {}, slow)));
  assert.ok(peak <= 6, `peak was ${peak}`);
});

test('listing ids follows every page up to the limit and says when there was more', async () => {
  const { listIds } = await import('../src/lib/gmail.ts');
  let calls = 0;
  const fake = (async () => {
    calls++;
    return new Response(JSON.stringify({ messages: [{ id: `m${calls}` }], nextPageToken: `p${calls}` }));
  }) as unknown as typeof fetch;
  assert.deepEqual(await listIds('t', 3, fake), { ids: ['m1', 'm2', 'm3'], more: true });
});
