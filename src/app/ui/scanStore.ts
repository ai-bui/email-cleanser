import type { MessageSummary } from '@/lib/gmail';
import type { JunkOptions } from '@/lib/categorize';
import type { Grouping } from '@/lib/group';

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
export type SavedResult = { savedAt: number; total: number; got: MessageSummary[]; groups?: Grouping; unlabeled?: boolean; toDelete?: JunkOptions | null };
const WEEK = 7 * DAY;

export const saveResult = (r: Omit<SavedResult, 'savedAt'>) => run('readwrite', (st) => st.put({ ...r, savedAt: Date.now() }, 'result'));
export async function loadResult(): Promise<SavedResult | null> {
  const r = (await run<SavedResult | undefined>('readonly', (st) => st.get('result'))) ?? null;
  if (r && Date.now() - r.savedAt > WEEK) {
    run('readwrite', (st) => st.delete('result'));
    return null;
  }
  return r;
}

export const saveScan = (s: Omit<SavedScan, 'savedAt'>) => run('readwrite', (st) => st.put({ ...s, savedAt: Date.now() }, 'current'));
export const clearScan = () => run('readwrite', (st) => st.delete('current'));
export async function loadScan(): Promise<SavedScan | null> {
  const s = (await run<SavedScan | undefined>('readonly', (st) => st.get('current'))) ?? null;
  if (s && Date.now() - s.savedAt > DAY) {
    clearScan();
    return null;
  }
  return s;
}
