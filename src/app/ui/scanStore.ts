import type { MessageSummary } from '@/lib/gmail';
import type { JunkOptions, ShortKind } from '@/lib/categorize';
import type { Grouping } from '@/lib/group';
import { mine } from './account';

// A scan in progress, kept in the browser's database (IndexedDB) because thousands of emails are too big for the
// small storage the rest of the app uses. It lets a scan that was cut off carry on instead of starting over.
// `unlabeled`: the sample came only from mail without a label from this app. `toDelete`: the To Delete options, when likely junk got its own suggestion.
export type SavedScan = { savedAt: number; size: number; total: number; ids: string[]; next: number; got: MessageSummary[]; unlabeled?: boolean; toDelete?: JunkOptions | null };

const DAY = 24 * 60 * 60 * 1000; // the mailbox changes, so an old scan isn't worth carrying on
const NAME = 'cleanser';
const STORE = 'scan';

const open = () =>
  new Promise<IDBDatabase>((ok, fail) => {
    const req = indexedDB.open(NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => ok(req.result);
    req.onerror = () => fail(req.error);
  });

async function run<T>(mode: IDBTransactionMode, go: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  try {
    const db = await open();
    return await new Promise<T>((ok, fail) => {
      const tx = db.transaction(STORE, mode);
      const req = go(tx.objectStore(STORE));
      tx.oncomplete = () => { db.close(); ok(req.result); };
      tx.onerror = tx.onabort = () => { db.close(); fail(tx.error); };
    });
  } catch {
    return null; // private browsing or a full disk: the scan just can't be resumed
  }
}

// The last finished scan, so its suggestions are still there after the phone closes the app. Kept for a week, since
// they describe patterns in your mail rather than exact counts.
// `keep` and `kinds` are what Claude found for To Delete, and `dropped` the To Delete rows you switched off.
export type SavedResult = { savedAt: number; total: number; got: MessageSummary[]; groups?: Grouping; unlabeled?: boolean; toDelete?: JunkOptions | null; keep?: string[]; kinds?: ShortKind[]; dropped?: string[] };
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
