import type { MessageSummary } from '@/lib/gmail';
import type { Grouping, Split } from '@/lib/group';
import { mine } from './account';

// A scan in progress, kept in the browser's database (IndexedDB) because thousands of emails are too big for the
// small storage the rest of the app uses. It lets a scan that was cut off carry on instead of starting over.
// `unlabeled`: the sample came only from mail without a label from this app.
export type SavedScan = { savedAt: number; size: number; total: number; ids: string[]; next: number; got: MessageSummary[]; unlabeled?: boolean };

const DAY = 24 * 60 * 60 * 1000; // the mailbox changes, so an old scan isn't worth carrying on
const NAME = 'cleanser';
const STORE = 'scan';
const MAIL = 'mail';

const open = () =>
  new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open(NAME, 2);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE);
      if (!req.result.objectStoreNames.contains(MAIL)) req.result.createObjectStore(MAIL);
    };
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });

async function run<T>(mode: IDBTransactionMode, go: (s: IDBObjectStore) => IDBRequest<T>, store = STORE): Promise<T | null> {
  try {
    const db = await open();
    return await new Promise<T>((ok, fail) => {
      const tx = db.transaction(store, mode);
      const req = go(tx.objectStore(store));
      tx.oncomplete = () => { db.close(); ok(req.result); };
      tx.onerror = tx.onabort = () => { db.close(); fail(tx.error); };
    });
  } catch {
    return null; // private browsing or a full disk: the scan just can't be resumed
  }
}

// The last finished scan, so its suggestions are still there after the phone closes the app. Kept for a week, since
// they describe patterns in your mail rather than exact counts.
export type SavedResult = { savedAt: number; total: number; got: MessageSummary[]; groups?: Grouping; unlabeled?: boolean; splits?: Split[] };
const WEEK = 7 * DAY;

// Each account keeps its own scans. One saved before that split had no address on it, so the first account to look
// takes it over.
async function claim<T>(key: string): Promise<T | null> {
  const own = await run<T | undefined>('readonly', (st) => st.get(mine(key)));
  if (own) return own;
  const old = await run<T | undefined>('readonly', (st) => st.get(key));
  if (!old) return null;
  await run('readwrite', (st) => st.put(old, mine(key)));
  await run('readwrite', (st) => st.delete(key));
  return old;
}

export const clearResult = () => run('readwrite', (st) => st.delete(mine('result')));
export const saveResult = (r: Omit<SavedResult, 'savedAt'>) => run('readwrite', (st) => st.put({ ...r, savedAt: Date.now() }, mine('result')));
/** Changes part of the last scan's result, keeping when it was made, so switching a row off doesn't make it look new. */
export async function updateResult(patch: Partial<Omit<SavedResult, 'savedAt'>>) {
  const r = await loadResult();
  if (r) await run('readwrite', (st) => st.put({ ...r, ...patch }, mine('result')));
}
export async function loadResult(): Promise<SavedResult | null> {
  const r = await claim<SavedResult>('result');
  if (r && Date.now() - r.savedAt > WEEK) {
    run('readwrite', (st) => st.delete(mine('result')));
    return null;
  }
  return r;
}

export const saveScan = (s: Omit<SavedScan, 'savedAt'>) => run('readwrite', (st) => st.put({ ...s, savedAt: Date.now() }, mine('current')));
export const clearScan = () => run('readwrite', (st) => st.delete(mine('current')));
export async function loadScan(): Promise<SavedScan | null> {
  const s = await claim<SavedScan>('current');
  if (s && Date.now() - s.savedAt > DAY) {
    clearScan();
    return null;
  }
  return s;
}

// Emails read in earlier scans, kept so a rescan only has to read the ones it hasn't seen: reading is what takes the
// time, since Gmail limits how fast. Sender, subject, and date only, never the text, and only in this browser. They go
// stale (read, labeled, moved), so one is trusted for a month, and the pile is capped to stay small.
const REMEMBER_FOR = 30 * DAY;
const REMEMBER_MAX = 6000;
type Remembered = { m: MessageSummary; at: number }[];

export async function loadMail(): Promise<Map<string, MessageSummary>> {
  const all = (await run<Remembered | undefined>('readonly', (st) => st.get(mine('mail')), MAIL)) ?? [];
  const fresh = Date.now() - REMEMBER_FOR;
  return new Map(all.filter((r) => r.at > fresh).map((r) => [r.m.id, r.m]));
}

export async function rememberMail(got: MessageSummary[]) {
  const old = (await run<Remembered | undefined>('readonly', (st) => st.get(mine('mail')), MAIL)) ?? [];
  const now = Date.now();
  const fresh = now - REMEMBER_FOR;
  const have = new Set(got.map((m) => m.id));
  // What was just read comes first, so when the pile is full it's the oldest that go.
  const next: Remembered = [...got.map((m) => ({ m, at: now })), ...old.filter((r) => !have.has(r.m.id) && r.at > fresh)].slice(0, REMEMBER_MAX);
  await run('readwrite', (st) => st.put(next, mine('mail')), MAIL);
}
