// The only door to Gmail. Everything the app does to a mailbox goes through `gmailFetch`, which checks each request
// against a short allow-list first. Nothing here can delete or trash mail, and the tests keep it that way.

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';

// Every request the app is allowed to make: method plus a path pattern. Reads, making our own labels, and adding or
// removing labels people made (ours, or yours when you ask), and deleting our own labels. There is no path here for
// trashing or deleting mail, or moving it between folders.
const ALLOWED: [method: string, path: RegExp][] = [
  ['GET', /^\/profile$/],
  ['GET', /^\/labels$/],
  ['GET', /^\/labels\/Label_\d+$/],
  ['GET', /^\/messages$/],
  ['GET', /^\/messages\/[\w-]+$/],
  ['POST', /^\/labels$/],
  ['POST', /^\/messages\/batchModify$/],
  // Deleting a label takes it off every email and drops it from the list; the emails stay. Only ours: see deleteOurLabel.
  ['DELETE', /^\/labels\/Label_\d+$/],
  // Gmail filters that label new mail as it arrives. Each one may only add one of our labels (checked below), and
  // removing a filter changes no email.
  ['GET', /^\/settings\/filters$/],
  ['GET', /^\/settings\/filters\/[\w-]+$/],
  ['POST', /^\/settings\/filters$/],
  ['DELETE', /^\/settings\/filters\/[\w-]+$/],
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
  if (path === '/settings/filters') {
    // A filter may match on a search and add one label, nothing else: no forwarding, archiving, marking read, or
    // sending to the trash. The route also checks that the label is one of ours before asking.
    const c = b.criteria as Record<string, unknown> | undefined;
    const a = b.action as Record<string, unknown> | undefined;
    const keysOk = Object.keys(b).every((k) => k === 'criteria' || k === 'action');
    const queryOk = !!c && Object.keys(c).length === 1 && typeof c.query === 'string' && c.query.length > 0 && c.query.length <= 1500;
    const add = a?.addLabelIds;
    const actionOk = !!a && Object.keys(a).length === 1 && Array.isArray(add) && add.length === 1 && typeof add[0] === 'string' && /^Label_\d+$/.test(add[0]);
    if (!keysOk || !queryOk || !actionOk) throw refuse(method, path, 'filter');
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
  retry = true, // false hands a refusal straight back, for a caller that paces itself and retries later
): Promise<T> {
  assertSafe(method, path, body);
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(query)) for (const one of Array.isArray(v) ? v : [v]) params.append(k, one);
  const qs = params.size ? `?${params}` : '';
  const headers: Record<string, string> = { Authorization: `Bearer ${token}` };
  if (body) headers['Content-Type'] = 'application/json';
  for (let attempt = 0; ; attempt++) {
    const res = await slot(() => doFetch(`${API}${path}${qs}`, { method, headers, body }));
    if (retry && res.status === 429 && attempt < TRIES - 1) {
      await sleep(300 * 2 ** attempt + Math.random() * 200); // the pause is outside the slot, so others can use it
      continue;
    }
    if (!res.ok) {
      const text = await res.text();
      // Gmail also has a per-minute budget, and it answers 403 "Quota exceeded" when a scan spends it too fast. That
      // clears on its own, so wait a little longer than for a 429, then report it as "busy" so the app can slow down.
      if (res.status === 403 && /quota exceeded|rateLimitExceeded/i.test(text)) {
        if (retry && attempt < 2) {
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

/**
 * Like `summaries`, but one email Gmail won't give right now doesn't sink the rest: emails it turned away come back as
 * `missed` to be asked for again, and emails deleted since the scan listed them are left out. Signed out still throws.
 */
export async function summariesSettled(token: string, ids: string[], doFetch: Fetch = fetch, spacingMs = 0): Promise<{ messages: MessageSummary[]; missed: string[] }> {
  // Gmail turns away a rush of requests even when the minute's total is low, so each starts a little after the one
  // before it, and a refused one isn't retried here: it comes back as `missed` and the page asks again after a pause.
  const got = await Promise.allSettled(ids.map(async (id, i) => {
    if (spacingMs) await sleep(i * spacingMs);
    return gmailFetch<RawMessage>(token, 'GET', `/messages/${id}`, { format: 'metadata', metadataHeaders: META }, doFetch, undefined, false);
  }));
  const messages: MessageSummary[] = [];
  const missed: string[] = [];
  got.forEach((r, i) => {
    if (r.status === 'fulfilled') return void messages.push(summarize(r.value));
    const status = r.reason instanceof GmailError ? r.reason.status : 0;
    if (status === 401) throw r.reason;
    if (status !== 404) missed.push(ids[i]);
  });
  return { messages, missed };
}

/** One page of messages matching a Gmail search, with sender, subject, and date filled in. */
export async function listMessages(token: string, opts: { q?: string; labelId?: string; pageToken?: string; max?: number }, doFetch: Fetch = fetch) {
  const query: Record<string, string | string[]> = { maxResults: String(opts.max ?? 25) };
  if (opts.q) query.q = opts.q;
  if (opts.labelId) query.labelIds = opts.labelId;
  if (opts.pageToken) query.pageToken = opts.pageToken;
  const page = await gmailFetch<{ messages?: { id: string }[]; nextPageToken?: string; resultSizeEstimate?: number }>(token, 'GET', '/messages', query, doFetch);
  const messages = await summaries(token, (page.messages ?? []).map((x) => x.id), doFetch);
  // With no search, Gmail's own estimate is a rough guess (a few hundred for a big mailbox), so count from the mailbox
  // and label totals instead (the mailbox total includes spam and trash, which is close enough for "about"). A search keeps Gmail's estimate, since only it knows what matches.
  let estimate = page.resultSizeEstimate ?? 0;
  if (!opts.q && !opts.pageToken) {
    try {
      if (opts.labelId) estimate = (await getLabel(token, opts.labelId, doFetch)).messagesTotal ?? estimate;
      else {
        const me = await gmailFetch<{ messagesTotal?: number }>(token, 'GET', '/profile', {}, doFetch);
        if (me.messagesTotal) estimate = me.messagesTotal;
      }
    } catch { /* the estimate is only a number to show, so keep Gmail's */ }
  }
  return { messages, nextPageToken: page.nextPageToken, estimate };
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

/** One page of up to 500 ids for a Gmail search, for building up the full list a few pages at a time. */
export async function listIdPage(token: string, opts: { q?: string; labelId?: string; pageToken?: string }, doFetch: Fetch = fetch) {
  const query: Record<string, string> = { maxResults: '500', fields: 'messages/id,nextPageToken' };
  if (opts.q) query.q = opts.q;
  if (opts.labelId) query.labelIds = opts.labelId;
  if (opts.pageToken) query.pageToken = opts.pageToken;
  const page = await gmailFetch<{ messages?: { id: string }[]; nextPageToken?: string }>(token, 'GET', '/messages', query, doFetch);
  return { ids: (page.messages ?? []).map((m) => m.id), next: page.nextPageToken };
}

/**
 * Several pages of ids in one go, up to `pages` of them. The server is close to Gmail, so asking for many pages here
 * saves the phone a slow round trip for each one.
 */
export async function listIdPages(token: string, opts: { q?: string; labelId?: string; pageToken?: string }, pages: number, doFetch: Fetch = fetch) {
  const ids: string[] = [];
  let next = opts.pageToken;
  for (let i = 0; i < pages; i++) {
    const page = await listIdPage(token, { ...opts, pageToken: next }, doFetch);
    ids.push(...page.ids);
    next = page.next;
    if (!next) break;
  }
  return { ids, next };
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

type RawFilter = { id: string; criteria?: Record<string, unknown>; action?: { addLabelIds?: string[]; [k: string]: unknown } };
/** A filter this app made: it matches a search and adds one of our labels to new mail. */
export type OurFilter = { id: string; labelId: string; name: string; q: string };

/** Our labels by id, so a filter can be checked as ours before it is shown, made, or removed. */
async function ourLabelNames(token: string, doFetch: Fetch) {
  return new Map((await listLabels(token, doFetch)).filter((l) => l.name.startsWith(`${PARENT}/`)).map((l) => [l.id, l.name]));
}

// Ours means it does exactly what this app makes filters do, so a filter you set up yourself in Gmail is never touched.
function asOurs(f: RawFilter, names: Map<string, string>): OurFilter | null {
  const add = f.action?.addLabelIds ?? [];
  const onlyAdds = Object.keys(f.action ?? {}).length === 1 && add.length === 1 && names.has(add[0]);
  const onlyQuery = Object.keys(f.criteria ?? {}).length === 1 && typeof f.criteria?.query === 'string';
  return onlyAdds && onlyQuery ? { id: f.id, labelId: add[0], name: names.get(add[0])!, q: f.criteria!.query as string } : null;
}

export async function listOurFilters(token: string, doFetch: Fetch = fetch): Promise<OurFilter[]> {
  const [names, res] = await Promise.all([ourLabelNames(token, doFetch), gmailFetch<{ filter?: RawFilter[] }>(token, 'GET', '/settings/filters', {}, doFetch)]);
  return (res.filter ?? []).map((f) => asOurs(f, names)).filter((f): f is OurFilter => !!f);
}

/** Makes a filter that adds one of our labels to new mail matching `q`, or returns the one that already does. */
export async function createOurFilter(token: string, labelId: string, q: string, doFetch: Fetch = fetch): Promise<OurFilter> {
  const names = await ourLabelNames(token, doFetch);
  if (!names.has(labelId)) throw new UnsafeRequest(`Refused: filter for a label that isn't ours (${labelId})`);
  const same = (await listOurFilters(token, doFetch)).find((f) => f.labelId === labelId && f.q === q);
  if (same) return same;
  const body = JSON.stringify({ criteria: { query: q }, action: { addLabelIds: [labelId] } });
  const made = await gmailFetch<RawFilter>(token, 'POST', '/settings/filters', {}, doFetch, body);
  return { id: made.id, labelId, name: names.get(labelId)!, q };
}

/** Removes one of our filters. Emails it already labeled keep the label. One that's already gone counts as done. */
export async function removeOurFilter(token: string, id: string, doFetch: Fetch = fetch): Promise<void> {
  let f: RawFilter;
  try {
    f = await gmailFetch<RawFilter>(token, 'GET', `/settings/filters/${id}`, {}, doFetch);
  } catch (e) {
    if (e instanceof GmailError && e.status === 404) return;
    throw e;
  }
  if (!asOurs(f, await ourLabelNames(token, doFetch))) throw new UnsafeRequest(`Refused: filter ${id} isn't one this app made`);
  await gmailFetch<unknown>(token, 'DELETE', `/settings/filters/${id}`, {}, doFetch);
}

/** Deletes one of our labels from Gmail. Gmail takes it off every email first; no email is deleted. Yours are refused. */
export async function deleteOurLabel(token: string, id: string, doFetch: Fetch = fetch): Promise<void> {
  const label = await gmailFetch<Label>(token, 'GET', `/labels/${id}`, {}, doFetch);
  if (label.name !== PARENT && !label.name.startsWith(`${PARENT}/`)) throw new UnsafeRequest(`Refused: ${id} isn't a label this app made`);
  await gmailFetch<unknown>(token, 'DELETE', `/labels/${id}`, {}, doFetch);
}
