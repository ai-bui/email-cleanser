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
    ['DELETE', '/labels/INBOX', undefined], // deleting our own labels is allowed; see the test for deleteOurLabel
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

test('with no search, the count is the mailbox total, not Gmail\'s rough estimate', async () => {
  const fake = (async (url: string) => {
    const u = String(url);
    if (u.includes('/messages?')) return new Response(JSON.stringify({ resultSizeEstimate: 201 }));
    if (u.includes('/profile')) return new Response(JSON.stringify({ messagesTotal: 32000 }));
    if (u.includes('/labels/Label_1')) return new Response(JSON.stringify({ messagesTotal: 40 }));
    return new Response('{}');
  }) as unknown as typeof fetch;
  assert.equal((await listMessages('t', {}, fake)).estimate, 32000);
  assert.equal((await listMessages('t', { labelId: 'Label_1' }, fake)).estimate, 40);
  assert.equal((await listMessages('t', { q: 'x' }, fake)).estimate, 201);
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

test('a page of ids for a search is an allowed read and passes on the next page', async () => {
  const { listIdPage } = await import('../src/lib/gmail.ts');
  let asked = '';
  const fake = (async (url: string) => {
    asked = String(url);
    return new Response('{"messages":[{"id":"a"},{"id":"b"}],"nextPageToken":"p2"}');
  }) as unknown as typeof fetch;
  assert.deepEqual(await listIdPage('t', { q: 'in:inbox', pageToken: 'p1' }, fake), { ids: ['a', 'b'], next: 'p2' });
  assert.match(asked, /maxResults=500/);
  assert.match(asked, /pageToken=p1/);
});

test('several pages of ids come back together, stopping at the last page or the most asked for', async () => {
  const { listIdPages } = await import('../src/lib/gmail.ts');
  const pages: Record<string, string> = { '': '{"messages":[{"id":"a"}],"nextPageToken":"p2"}', p2: '{"messages":[{"id":"b"}],"nextPageToken":"p3"}', p3: '{"messages":[{"id":"c"}]}' };
  const fake = (async (url: string) => new Response(pages[new URL(url).searchParams.get('pageToken') ?? ''])) as unknown as typeof fetch;
  assert.deepEqual(await listIdPages('t', {}, 10, fake), { ids: ['a', 'b', 'c'], next: undefined });
  assert.deepEqual(await listIdPages('t', {}, 2, fake), { ids: ['a', 'b'], next: 'p3' });
});

test('a filter may only match a search and add one label people made', () => {
  const filter = (o: object) => JSON.stringify(o);
  assertSafe('GET', '/settings/filters');
  assertSafe('GET', '/settings/filters/ANe1Bm');
  assertSafe('DELETE', '/settings/filters/ANe1Bm');
  assertSafe('POST', '/settings/filters', filter({ criteria: { query: 'from:(homedepot.com OR lowes.com)' }, action: { addLabelIds: ['Label_12'] } }));
  const bad: [string, string, string | undefined][] = [
    ['POST', '/settings/filters', filter({ criteria: { query: 'x' }, action: { addLabelIds: ['TRASH'] } })],
    ['POST', '/settings/filters', filter({ criteria: { query: 'x' }, action: { addLabelIds: ['Label_1'], removeLabelIds: ['INBOX'] } })], // archiving
    ['POST', '/settings/filters', filter({ criteria: { query: 'x' }, action: { addLabelIds: ['Label_1'], forward: 'someone@else.com' } })],
    ['POST', '/settings/filters', filter({ criteria: { query: 'x' }, action: { addLabelIds: ['Label_1', 'Label_2'] } })],
    ['POST', '/settings/filters', filter({ criteria: { query: 'x', from: 'y' }, action: { addLabelIds: ['Label_1'] } })],
    ['POST', '/settings/filters', filter({ criteria: { query: '' }, action: { addLabelIds: ['Label_1'] } })],
    ['POST', '/settings/filters', filter({ criteria: { query: 'x' }, action: { addLabelIds: ['Label_1'] }, extra: 1 })],
    ['DELETE', '/settings/filters', undefined],
    ['PUT', '/settings/filters/ANe1Bm', undefined],
    ['POST', '/settings/forwardingAddresses', filter({ forwardingEmail: 'a@b.com' })],
  ];
  for (const [method, path, body] of bad) assert.throws(() => assertSafe(method, path, body), UnsafeRequest, `${method} ${path} ${body}`);
});

test('only filters this app made are listed or removed', async () => {
  const { listOurFilters, removeOurFilter, createOurFilter } = await import('../src/lib/gmail.ts');
  const labels = { labels: [{ id: 'Label_1', name: 'Cleanser/Shopping', type: 'user' }, { id: 'Label_2', name: 'Receipts', type: 'user' }] };
  const all = [
    { id: 'ours', criteria: { query: 'from:target.com' }, action: { addLabelIds: ['Label_1'] } },
    { id: 'yours', criteria: { query: 'from:boss.com' }, action: { addLabelIds: ['Label_2'] } },
    { id: 'archives', criteria: { query: 'from:x.com' }, action: { addLabelIds: ['Label_1'], removeLabelIds: ['INBOX'] } },
  ];
  const deleted: string[] = [];
  const posted: string[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    const u = String(url);
    if (u.endsWith('/labels')) return new Response(JSON.stringify(labels));
    if (init.method === 'DELETE') return (deleted.push(u.split('/').pop()!), new Response(null, { status: 204 }));
    if (init.method === 'POST') return (posted.push(String(init.body)), new Response(JSON.stringify({ id: 'new' })));
    if (u.endsWith('/settings/filters')) return new Response(JSON.stringify({ filter: all }));
    const one = all.find((f) => u.endsWith(`/${f.id}`));
    return one ? new Response(JSON.stringify(one)) : new Response('gone', { status: 404 });
  }) as unknown as typeof fetch;

  assert.deepEqual(await listOurFilters('t', fake), [{ id: 'ours', labelId: 'Label_1', name: 'Cleanser/Shopping', q: 'from:target.com' }]);
  await removeOurFilter('t', 'ours', fake);
  await removeOurFilter('t', 'missing', fake); // already gone counts as done
  await assert.rejects(removeOurFilter('t', 'yours', fake), UnsafeRequest);
  await assert.rejects(removeOurFilter('t', 'archives', fake), UnsafeRequest);
  assert.deepEqual(deleted, ['ours']);

  assert.equal((await createOurFilter('t', 'Label_1', 'from:target.com', fake)).id, 'ours'); // the same one isn't made twice
  assert.equal((await createOurFilter('t', 'Label_1', 'from:walmart.com', fake)).id, 'new');
  await assert.rejects(createOurFilter('t', 'Label_2', 'from:walmart.com', fake), UnsafeRequest); // your label, not ours
  assert.equal(posted.length, 1);
});

test('only labels this app made can be deleted, and never a system one', async () => {
  const { deleteOurLabel } = await import('../src/lib/gmail.ts');
  assertSafe('DELETE', '/labels/Label_12');
  for (const path of ['/labels/INBOX', '/labels/TRASH', '/labels/abc', '/labels']) assert.throws(() => assertSafe('DELETE', path), UnsafeRequest, path);
  const names: Record<string, string> = { Label_1: 'Cleanser/Shopping', Label_2: 'Receipts', Label_3: 'Cleanser' };
  const deleted: string[] = [];
  const fake = (async (url: string, init: RequestInit) => {
    const id = String(url).split('/').pop()!;
    if (init.method === 'DELETE') return (deleted.push(id), new Response(null, { status: 204 }));
    return new Response(JSON.stringify({ id, name: names[id], type: 'user' }));
  }) as unknown as typeof fetch;
  await deleteOurLabel('t', 'Label_1', fake);
  await deleteOurLabel('t', 'Label_3', fake); // the empty parent, once its labels are gone
  await assert.rejects(deleteOurLabel('t', 'Label_2', fake), UnsafeRequest); // yours
  assert.deepEqual(deleted, ['Label_1', 'Label_3']);
});

test('a batch keeps what it read: a deleted email is left out and one Gmail turned away is named to ask again', async () => {
  const { summariesSettled } = await import('../src/lib/gmail.ts');
  const ok = (id: string) => JSON.stringify({ id, threadId: 't', labelIds: ['UNREAD'], internalDate: '1', payload: { headers: [{ name: 'From', value: 'Shop <a@shop.com>' }] } });
  const fake = (async (url: string) => {
    const id = new URL(url).pathname.split('/').pop()!;
    if (id === 'gone') return new Response('{}', { status: 404 });
    if (id === 'busy') return new Response('{}', { status: 500 });
    return new Response(ok(id));
  }) as unknown as typeof fetch;
  const r = await summariesSettled('t', ['a', 'gone', 'busy', 'b'], fake);
  assert.deepEqual(r.messages.map((m) => m.id), ['a', 'b']);
  assert.deepEqual(r.missed, ['busy']);

  const signedOut = (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch;
  await assert.rejects(summariesSettled('t', ['a'], signedOut));
});

test('a caller that paces itself gets a refusal straight back instead of the app retrying it', async () => {
  let calls = 0;
  const busy = (async () => ((calls++), new Response('{}', { status: 429 }))) as unknown as typeof fetch;
  await assert.rejects(gmailFetch('t', 'GET', '/messages/a', {}, busy, undefined, false));
  assert.equal(calls, 1);
});
