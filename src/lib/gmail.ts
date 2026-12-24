// The only door to Gmail. Everything the app does to a mailbox goes through `gmailFetch`, which checks each request
// against a short allow-list first. Nothing here can delete or trash mail, and the tests keep it that way.

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

// Every request the app is allowed to make: method plus a path pattern. Reads, making our own labels, and adding or
// removing our own labels. There is no path here for trash, delete, or moving mail between folders.
const ALLOWED: [method: string, path: RegExp][] = [
  ['GET', /^\/profile$/],
  ['GET', /^\/labels$/],
  ['GET', /^\/labels\/Label_\d+$/],
  ['GET', /^\/messages$/],
  ['GET', /^\/messages\/[\w-]+$/],
  ['POST', /^\/labels$/],
  ['POST', /^\/messages\/batchModify$/],
];

// Belt and braces: even if the allow-list grows by mistake, any path that looks like a delete is refused.
const FORBIDDEN = /trash|delete|untrash|batchdelete/i;

export const PARENT = 'Cleanser';
export const MAX_BATCH = 1000;

export class UnsafeRequest extends Error {}

const refuse = (method: string, path: string, why = '') => new UnsafeRequest(`Refused: ${method} ${path}${why ? ` (${why})` : ''}`);

function parse(body: string | undefined): Record<string, unknown> | null {
  try {
    const v = JSON.parse(body ?? '');
    return v && typeof v === 'object' && !Array.isArray(v) ? v : null;
  } catch {
    return null;
  }
}

/** Throws unless the request is on the allow-list. `path` has no query string and starts with a slash. */
export function assertSafe(method: string, path: string, body?: string): void {
  if (FORBIDDEN.test(path)) throw refuse(method, path);
  if (!ALLOWED.some(([m, p]) => m === method && p.test(path))) throw refuse(method, path);
  if (method !== 'POST') return;

  const b = parse(body);
  if (!b) throw refuse(method, path, 'body');
  if (path === '/labels') {
    // Only labels under our own parent can be made, so nothing of yours is touched or shadowed.
    const nameOk = typeof b.name === 'string' && new RegExp(`^${PARENT}(/[^/]{1,100})?$`).test(b.name);
    const keysOk = Object.keys(b).every((k) => ['name', 'labelListVisibility', 'messageListVisibility'].includes(k));
    if (!nameOk || !keysOk) throw refuse(method, path, 'label name');
    return;
  }
  // batchModify: only labels people made (ids like Label_12), never system ones such as TRASH, SPAM, or INBOX.
  const labelIds = (v: unknown) => v === undefined || (Array.isArray(v) && v.every((x) => typeof x === 'string' && /^Label_\d+$/.test(x)));
  const ids = b.ids;
  const idsOk = Array.isArray(ids) && ids.length >= 1 && ids.length <= MAX_BATCH && ids.every((x) => typeof x === 'string' && /^[\w-]+$/.test(x));
  const keysOk = Object.keys(b).every((k) => ['ids', 'addLabelIds', 'removeLabelIds'].includes(k));
  const changes = [b.addLabelIds, b.removeLabelIds].some((v) => Array.isArray(v) && v.length);
  if (!idsOk || !keysOk || !labelIds(b.addLabelIds) || !labelIds(b.removeLabelIds) || !changes) throw refuse(method, path, 'labels');
}

type Fetch = typeof fetch;

// Gmail allows about ten requests at once per person and answers 429 past that. A page of mail reads 25 emails at
// once, and label counts and taps add more, so every request waits for a free slot here, and a 429 is retried after a
// short, growing pause. Scans and labeling run in the browser a few calls at a time, so this is the one place that
// sees all of a person's traffic.
const SLOTS = 6;
const TRIES = 5;
let running = 0;
const waiting: (() => void)[] = [];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function slot<T>(run: () => Promise<T>): Promise<T> {
  if (running >= SLOTS) await new Promise<void>((go) => waiting.push(go));
  running++;
  try {
    return await run();
  } finally {
    running--;
    waiting.shift()?.();
  }
}

export async function gmailFetch<T>(
  token: string,
  method: string,
  path: string,
  query: Record<string, string | string[]> = {},
  doFetch: Fetch = fetch,
  body?: string,
): Promise<T> {
  assertSafe(method, path, body);
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) for (const one of Array.isArray(v) ? v : [v]) params.append(k, one);
  const qs = params.size ? `?${params}` : '';
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (body) headers['Content-Type'] = 'application/json';
  for (let attempt = 0; ; attempt++) {
    const res = await slot(() => doFetch(`${API}${path}${qs}`, { method, headers, body }));
    if (res.status === 429 && attempt < TRIES - 1) {
      await sleep(300 * 2 ** attempt + Math.random() * 200); // the pause is outside the slot, so others can use it
      continue;
    }
    if (!res.ok) {
      const text = await res.text();
      // Gmail also has a per-minute budget, and it answers 403 "Quota exceeded" when a scan spends it too fast. That
      // clears on its own, so wait a little longer than for a 429, then report it as "busy" so the app can slow down.
      if (res.status === 403 && /quota exceeded|rateLimitExceeded/i.test(text)) {
        if (attempt < 2) {
          await sleep(2000 * 2 ** attempt + Math.random() * 500);
          continue;
        }
        throw new GmailError(429, text);
      }
      throw new GmailError(res.status, text);
    }
    const text = await res.text(); // batchModify answers with nothing at all
    return (text ? JSON.parse(text) : {}) as T;
  }
}

export class GmailError extends Error {
  status: number;
  constructor(status: number, text: string) {
    super(`Gmail ${status}: ${text.slice(0, 200)}`);
    this.status = status;
  }
}

export type MessageSummary = {
  id: string;
  threadId: string;
  fromName: string;
  fromAddress: string;
  subject: string;
  snippet: string;
  date: number; // milliseconds
  labelIds: string[];
  unread: boolean;
  hasUnsubscribe: boolean; // mailing-list mail carries a List-Unsubscribe header
};

type RawHeader = { name: string; value: string };
type RawPart = { mimeType?: string; body?: { data?: string }; parts?: RawPart[]; headers?: RawHeader[] };
type RawMessage = { id: string; threadId: string; snippet?: string; labelIds?: string[]; internalDate?: string; payload?: RawPart };

const header = (m: RawMessage, name: string) => m.payload?.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? '';

/** "Ann Lee <ann@x.com>" or a bare address, split into name and address. */
export function parseFrom(raw: string): { name: string; address: string } {
  const match = raw.match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/);
  const address = (match ? match[2] : raw).trim().toLowerCase();
  const name = match?.[1].trim() || address;
  return { name, address };
}

export function summarize(m: RawMessage): MessageSummary {
  const from = parseFrom(header(m, 'from'));
  return {
    id: m.id,
    threadId: m.threadId,
    fromName: from.name,
    fromAddress: from.address,
    subject: header(m, 'subject') || '(No Subject)',
    snippet: m.snippet ?? '',
    date: Number(m.internalDate ?? 0),
    labelIds: m.labelIds ?? [],
    unread: (m.labelIds ?? []).includes('UNREAD'),
    hasUnsubscribe: !!header(m, 'list-unsubscribe'),
  };
}

const decode = (data: string) => Buffer.from(data.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');

/** Plain text of an email. Prefers the text part, and falls back to the HTML part with its tags stripped. */
export function extractText(part: RawPart | undefined): string {
  if (!part) return '';
  const find = (p: RawPart, type: string): string | undefined => {
    if (p.mimeType === type && p.body?.data) return decode(p.body.data);
    for (const child of p.parts ?? []) {
      const hit = find(child, type);
      if (hit) return hit;
    }
    return undefined;
  };
  const plain = find(part, 'text/plain');
  if (plain) return plain.trim();
  const html = find(part, 'text/html');
  if (!html) return '';
  return html
    .replace(/<(style|script)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const META = ['From', 'Subject', 'Date', 'List-Unsubscribe'];

/** Sender, subject, date, and labels for each id, fetched side by side. */
export async function summaries(token: string, ids: string[], doFetch: Fetch = fetch): Promise<MessageSummary[]> {
  const raws = await Promise.all(ids.map((id) => gmailFetch<RawMessage>(token, 'GET', `/messages/${id}`, { format: 'metadata', metadataHeaders: META }, doFetch)));
  return raws.map(summarize);
}

/** One page of messages matching a Gmail search, with sender, subject, and date filled in. */
export async function listMessages(token: string, opts: { q?: string; labelId?: string; pageToken?: string; max?: number }, doFetch: Fetch = fetch) {
  const query: Record<string, string | string[]> = { maxResults: String(opts.max ?? 25) };
  if (opts.q) query.q = opts.q;
  if (opts.labelId) query.labelIds = opts.labelId;
  if (opts.pageToken) query.pageToken = opts.pageToken;
  const page = await gmailFetch<{ messages?: { id: string }[]; nextPageToken?: string; resultSizeEstimate?: number }>(token, 'GET', '/messages', query, doFetch);
  const messages = await summaries(token, (page.messages ?? []).map((x) => x.id), doFetch);
  return { messages, nextPageToken: page.nextPageToken, estimate: page.resultSizeEstimate ?? 0 };
}

export async function getMessage(token: string, id: string, doFetch: Fetch = fetch) {
  const raw = await gmailFetch<RawMessage>(token, 'GET', `/messages/${id}`, { format: 'full' }, doFetch);
  return { ...summarize(raw), body: extractText(raw.payload) };
}

export type Label = { id: string; name: string; type: string };

export async function listLabels(token: string, doFetch: Fetch = fetch): Promise<Label[]> {
  const res = await gmailFetch<{ labels?: Label[] }>(token, 'GET', '/labels', {}, doFetch);
  return res.labels ?? [];
}

/** One label with its email count, for showing how big each sorted pile is. */
export async function getLabel(token: string, id: string, doFetch: Fetch = fetch) {
  return gmailFetch<Label & { messagesTotal?: number }>(token, 'GET', `/labels/${id}`, {}, doFetch);
}

/** Ids of up to `maxPages` x 500 messages, newest first, and whether there were more. Ids are cheap to list. */
export async function listIds(token: string, maxPages = 10, doFetch: Fetch = fetch) {
  const ids: string[] = [];
  let pageToken: string | undefined;
  let more = false;
  for (let i = 0; i < maxPages; i++) {
    const query: Record<string, string> = { maxResults: '500', fields: 'messages/id,nextPageToken' };
    if (pageToken) query.pageToken = pageToken;
    const page = await gmailFetch<{ messages?: { id: string }[]; nextPageToken?: string }>(token, 'GET', '/messages', query, doFetch);
    for (const m of page.messages ?? []) ids.push(m.id);
    pageToken = page.nextPageToken;
    if (!pageToken) break;
    more = i === maxPages - 1;
  }
  return { ids, more };
}

export async function getTotal(token: string, doFetch: Fetch = fetch): Promise<number> {
  return (await gmailFetch<{ messagesTotal?: number }>(token, 'GET', '/profile', {}, doFetch)).messagesTotal ?? 0;
}

/** One page of up to 500 ids for a Gmail search, for building up the full list a few pages at a time. */
export async function listIdPage(token: string, opts: { q?: string; labelId?: string; pageToken?: string }, doFetch: Fetch = fetch) {
  const query: Record<string, string> = { maxResults: '500', fields: 'messages/id,nextPageToken' };
  if (opts.q) query.q = opts.q;
  if (opts.labelId) query.labelIds = opts.labelId;
  if (opts.pageToken) query.pageToken = opts.pageToken;
  const page = await gmailFetch<{ messages?: { id: string }[]; nextPageToken?: string }>(token, 'GET', '/messages', query, doFetch);
  return { ids: (page.messages ?? []).map((m) => m.id), next: page.nextPageToken };
}

/** Makes any of these labels that don't exist yet and returns name to id. List the parent first. */
export async function ensureLabels(token: string, names: string[], doFetch: Fetch = fetch): Promise<Record<string, string>> {
  const byName = new Map((await listLabels(token, doFetch)).map((l) => [l.name, l.id]));
  const out: Record<string, string> = {};
  for (const name of names) {
    let id = byName.get(name);
    if (!id) {
      try {
        const made = await gmailFetch<Label>(token, 'POST', '/labels', {}, doFetch, JSON.stringify({ name, labelListVisibility: 'labelShow', messageListVisibility: 'show' }));
        id = made.id;
      } catch (e) {
        if (!(e instanceof GmailError && e.status === 409)) throw e;
        id = (await listLabels(token, doFetch)).find((l) => l.name === name)?.id; // someone made it a moment ago
        if (!id) throw e;
      }
      byName.set(name, id);
    }
    out[name] = id;
  }
  return out;
}

/** Adds and removes our own labels on up to 1,000 emails at once. The only write the app can do to mail. */
export async function modifyLabels(token: string, ids: string[], add: string[], remove: string[], doFetch: Fetch = fetch): Promise<void> {
  const body: Record<string, string[]> = { ids };
  if (add.length) body.addLabelIds = add;
  if (remove.length) body.removeLabelIds = remove;
  await gmailFetch<unknown>(token, 'POST', '/messages/batchModify', {}, doFetch, JSON.stringify(body));
}
