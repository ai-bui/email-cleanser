// Browser side of labeling: finds the emails, makes the labels, and applies them a thousand at a time. Every write
// goes through /api/label/apply, whose wrapper only ever adds or removes labels people made, never system ones.
import type { OurFilter } from '@/lib/gmail';
import { countOf, dropRun, pushRun, type Run, type UndoEntry } from './rules';

export const PARENT = 'Cleanser';
export const TO_DELETE = `${PARENT}/To Delete`;
const CHUNK = 1000;

export class SignedOut extends Error {}

export const labelNameFor = (category: string) => `${PARENT}/${category.replace(/\//g, '-').slice(0, 100)}`;

export const OFFLINE = 'Lost the connection. Check your internet, then try again.';

/** The error a failed response carries, or a plain one when the server sent back a page instead of JSON. */
export async function errorOf(res: Response, fallback = 'Something went wrong. Try again.'): Promise<string> {
  const j = await res.json().catch(() => null);
  return typeof j?.error === 'string' ? j.error : fallback;
}

async function call<T>(url: string, body?: unknown): Promise<T> {
  // Gmail's speed limit clears in a few seconds, so wait quietly and try again; the screen already shows it working.
  // A dropped connection or a server hiccup gets a couple of quick retries too, since a long apply shouldn't die on one.
  let res: Response | null = null;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined).catch(() => null);
    const retry = res === null || res.status >= 500 ? attempt < 2 : res.status === 429 && attempt < 5;
    if (!retry) break;
    await new Promise((r) => setTimeout(r, (res?.status === 429 ? 3000 : 1500) * (attempt + 1)));
  }
  if (!res) throw new Error(OFFLINE);
  if (res.status === 401) throw new SignedOut();
  if (!res.ok) throw new Error(await errorOf(res));
  return (await res.json()) as T;
}

/** A Gmail search that leaves out every Cleanser label that exists. Listed one by one, so it never depends on how Gmail treats nested labels. */
export const without = (names: string[]) => names.map((n) => `-label:"${n}"`).join(' ');

export type CountedLabel = { id: string; name: string; type: string; count: number };

/** Every Gmail label with how many emails it holds. Ours always come counted; yours only with `all`, since that takes a call each. */
export async function countedLabels(all = false): Promise<CountedLabel[]> {
  const r = await call<{ labels: (Omit<CountedLabel, 'count'> & { count?: number })[] }>(`/api/labels${all ? '?all=1' : ''}`);
  return r.labels.map((l) => ({ ...l, count: l.count ?? 0 }));
}

/** The filters this app made, or null when this login didn't allow filters (sign in again to turn them on). */
export async function listFilters(): Promise<OurFilter[] | null> {
  const res = await fetch('/api/filters').catch(() => null);
  if (!res) throw new Error(OFFLINE);
  if (res.status === 401) throw new SignedOut();
  if (res.status === 403) {
    const j = await res.clone().json().catch(() => null);
    if (j?.error === 'needs-permission') return null;
  }
  if (!res.ok) throw new Error(await errorOf(res));
  return ((await res.json()) as { filters: OurFilter[] }).filters;
}

/** A Gmail filter that puts one of our labels on new mail matching `q`. */
export const makeFilter = async (labelId: string, q: string) => (await call<{ filter: OurFilter }>('/api/filters', { add: { labelId, q } })).filter;
export const removeFilter = (id: string) => call('/api/filters', { remove: id });

export const isOurs = (name: string) => name.startsWith(`${PARENT}/`);

// The most emails one search reaches, newest first. Undo keeps every id it changed in the browser's small storage, and
// a run this big (with the copy an unfinished apply keeps) is about as much as fits.
export const MAX_EMAILS = 100_000;

/** Ids from a search, with `more` set when the search found more than `MAX_EMAILS` and only the newest are here. */
export type Gathered = string[] & { more?: boolean };

/** Every email id matching a Gmail search, a page of 500 at a time, up to `MAX_EMAILS`. */
export async function gather(q: string, onProgress?: (found: number) => void): Promise<Gathered> {
  const ids: string[] = [];
  let page = '';
  do {
    const p = new URLSearchParams({ q });
    if (page) p.set('page', page);
    const r = await call<{ ids: string[]; next?: string }>(`/api/label/ids?${p}`);
    ids.push(...r.ids);
    onProgress?.(Math.min(ids.length, MAX_EMAILS));
    page = r.next ?? '';
  } while (page && ids.length < MAX_EMAILS);
  return Object.assign(ids.slice(0, MAX_EMAILS), { more: ids.length > MAX_EMAILS || !!page });
}

/** Said after a job that stopped at the limit, so it never looks like every match was done. */
export const newestWords = `Only the newest ${MAX_EMAILS.toLocaleString()} were done.`;

export async function ensure(names: string[]): Promise<Record<string, string>> {
  return (await call<{ ids: Record<string, string> }>('/api/label/ensure', { names })).ids;
}

/** Returns false if `paused` said to stop before every email was done. */
export async function change(ids: string[], add: string[], remove: string[], onProgress?: (done: number) => void, paused?: () => boolean): Promise<boolean> {
  for (let i = 0; i < ids.length; i += CHUNK) {
    if (paused?.()) return false;
    await call('/api/label/apply', { ids: ids.slice(i, i + CHUNK), add, remove });
    onProgress?.(Math.min(i + CHUNK, ids.length));
  }
  return true;
}

/**
 * Puts one of our labels on these emails and takes off the other labels of ours they had (`old`), so each keeps one.
 * Saved as a run, so undo takes the new label off and puts the old ones back.
 */
export async function moveTo(what: string, labelName: string, ids: string[], old: UndoEntry[] = []): Promise<Run> {
  const map = await ensure([PARENT, labelName]);
  const target = map[labelName];
  const drop = old.filter((o) => o.labelId !== target && o.ids.length);
  await change(ids, [target], drop.map((o) => o.labelId));
  const run: Run = { at: Date.now(), what, entries: [{ labelId: target, name: labelName, ids, ...(drop.length ? { old: drop } : {}) }] };
  pushRun(run);
  return run;
}

/** Which of our labels each of these emails has, To Delete included, found label by label, for `moveTo`. */
export async function oursOn(ids: string[]): Promise<UndoEntry[]> {
  const want = new Set(ids);
  const out: UndoEntry[] = [];
  for (const l of (await countedLabels()).filter((x) => isOurs(x.name) && x.count > 0)) {
    const on = (await gather(`label:"${l.name}"`)).filter((id) => want.has(id));
    if (on.length) out.push({ labelId: l.id, name: l.name, ids: on });
  }
  return out;
}

/** Takes our labels off these emails (`old` says which each has) and adds none. Saved as a run, so undo puts them back. */
export async function unlabel(what: string, old: UndoEntry[]): Promise<Run | null> {
  const has = old.filter((o) => o.ids.length);
  if (!has.length) return null;
  for (const o of has) await change(o.ids, [], [o.labelId]);
  const run: Run = { at: Date.now(), what, entries: has, removed: true };
  pushRun(run);
  return run;
}

export const markToDelete = (ids: string[], old: UndoEntry[] = []) => moveTo('Marked To Delete', TO_DELETE, ids, old);

const emails = (n: number) => `${n.toLocaleString()} ${n === 1 ? 'email' : 'emails'}`;

/** What an undo would do, in words, for the "are you sure" screen. */
export const undoWords = (run: Run) => {
  const label = run.entries.length > 1 ? 'labels' : 'label';
  const filters = run.filters?.length ? (run.removed ? ' Its filter labels new mail again.' : ` ${run.filters.length === 1 ? 'Its filter stops' : 'Its filters stop'} labeling new mail.`) : '';
  if (run.removed) return `Puts the ${label} back on ${emails(countOf(run))}.${filters}`;
  const moved = run.entries.some((e) => e.old?.some((o) => o.ids.length));
  return `Takes the ${label} off ${emails(countOf(run))}${moved ? ', and emails that moved from an older label get it back' : ''}.${filters} Nothing is deleted.`;
};

/** What an undo did, for the message afterwards. Both Undo buttons say the same thing. */
export const undoneWords = (run: Run) => `${countOf(run).toLocaleString()} ${run.removed ? 'labeled again' : 'unlabeled'}`;

/** Deletes one of our labels from Gmail, which takes it off every email. The emails stay. */
export const deleteLabel = (id: string) => call('/api/label/delete', { id });

export async function undoRun(run: Run, onProgress?: (done: number) => void) {
  // Labels are found by name: one of ours that Remove deleted comes back as a new label with a new id. One that's gone
  // has nothing left to take off.
  const live = new Map((await countedLabels()).map((l) => [l.name, l.id]));
  const back = async (name: string, oldId: string) => {
    const id = live.get(name);
    if (id) return id;
    if (!isOurs(name)) return oldId;
    const made = await ensure([PARENT, name]);
    live.set(name, made[name]);
    return made[name];
  };
  let done = 0;
  for (const e of run.entries) {
    // Undoing a run that added a label takes it off again; undoing one that removed it puts it back.
    if (run.removed) await change(e.ids, [await back(e.name, e.labelId)], [], (n) => onProgress?.(done + n));
    else if (live.has(e.name)) await change(e.ids, [], [live.get(e.name)!], (n) => onProgress?.(done + n));
    // Emails this run moved from an older label go back to it.
    for (const o of e.old ?? []) if (o.ids.length) await change(o.ids, [await back(o.name, o.labelId)], []);
    done += e.ids.length;
  }
  // Filters go with the run: undoing an apply takes away the ones it made, and undoing a removal makes them again.
  for (const f of run.filters ?? []) {
    if (run.removed) await makeFilter(await back(f.name, f.labelId), f.q);
    else await removeFilter(f.id);
  }
  dropRun(run.at);
}
