// Browser side of labeling: finds the emails, makes the labels, and applies them a thousand at a time. Every write
// goes through /api/label/apply, whose wrapper only ever adds or removes our own labels.
import { countOf, dropRun, pushRun, type Run } from './rules';

export const PARENT = 'Cleanser';
export const TO_DELETE = `${PARENT}/To Delete`;
const CHUNK = 1000;

export class SignedOut extends Error {}

export const labelNameFor = (category: string) => `${PARENT}/${category.replace(/\//g, '-').slice(0, 100)}`;

async function call<T>(url: string, body?: unknown): Promise<T> {
  // Gmail's speed limit clears in a few seconds, so wait quietly and try again; the screen already shows it working.
  let res: Response;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined);
    if (res.status !== 429 || attempt >= 5) break;
    await new Promise((r) => setTimeout(r, 3000 * (attempt + 1)));
  }
  if (res.status === 401) throw new SignedOut();
  const j = await res.json();
  if (!res.ok) throw new Error(j.error ?? 'Something went wrong');
  return j as T;
}

/** A Gmail search that leaves out every Cleanser label that exists. Listed one by one, so it never depends on how Gmail treats nested labels. */
export const without = (names: string[]) => names.map((n) => `-label:"${n}"`).join(' ');

/** Names of the labels this app has made so far, To Delete included. */
export async function cleanserLabels(): Promise<string[]> {
  const r = await call<{ labels: { name: string }[] }>('/api/labels');
  return r.labels.map((l) => l.name).filter((n) => n.startsWith(`${PARENT}/`));
}

/** Every email id matching a Gmail search, a page of 500 at a time. */
export async function gather(q: string, onProgress?: (found: number) => void, cap = 20000): Promise<string[]> {
  const ids: string[] = [];
  let page = '';
  do {
    const p = new URLSearchParams({ q });
    if (page) p.set('page', page);
    const r = await call<{ ids: string[]; next?: string }>(`/api/label/ids?${p}`);
    ids.push(...r.ids);
    onProgress?.(ids.length);
    page = r.next ?? '';
  } while (page && ids.length < cap);
  return ids;
}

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

/** Puts one label on a list of emails and remembers it, so it can be undone. */
export async function addLabel(what: string, labelName: string, ids: string[], onProgress?: (done: number) => void): Promise<Run> {
  const map = await ensure([PARENT, labelName]);
  await change(ids, [map[labelName]], [], onProgress);
  const run = { at: Date.now(), what, entries: [{ labelId: map[labelName], name: labelName, ids }] };
  pushRun(run);
  return run;
}

export const markToDelete = (ids: string[]) => addLabel('Marked To Delete', TO_DELETE, ids);

/** What an undo would do, in words, for the "are you sure" screen. */
export const undoWords = (run: Run) =>
  run.removed
    ? `Puts the label back on ${countOf(run).toLocaleString()} emails.`
    : `Takes the label off ${countOf(run).toLocaleString()} emails. Nothing is deleted.`;

export async function undoRun(run: Run, onProgress?: (done: number) => void) {
  let done = 0;
  for (const e of run.entries) {
    // Undoing a run that added a label takes it off again; undoing one that removed it puts it back.
    await change(e.ids, run.removed ? [e.labelId] : [], run.removed ? [] : [e.labelId], (n) => onProgress?.(done + n));
    done += e.ids.length;
  }
  dropRun(run.at);
}
