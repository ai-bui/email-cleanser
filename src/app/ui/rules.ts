import type { CustomDef } from '@/lib/customRule';
import type { OurFilter } from '@/lib/gmail';
import { mine } from './account';
// What the browser remembers: the categories you kept, and a short history of label runs so each can be undone.
export type SavedRule = { key: string; name: string; q: string };
/** `old` lists the labels from an earlier run that came off these emails when this one went on, so undo can put them back. */
export type UndoEntry = { labelId: string; name: string; ids: string[]; old?: UndoEntry[] };
/** What one run changed, so it can be undone. A `removed` run took its labels off, so undoing puts them back. `filters` are
 * the Gmail filters it made (or, for a removal, took away), which undo takes away (or makes again). */
export type Run = { at: number; what: string; entries: UndoEntry[]; removed?: boolean; filters?: OurFilter[] };

const RULES = 'cleanser.rules';
const RUNS = 'cleanser.runs';
const NAMES = 'cleanser.names';
// Each run stores its email ids so it can be undone. The browser gives a site about 5 million characters, and an id takes
// about 19, so keep up to 10 runs and drop the oldest once all of them together pass 100,000 emails.
const MAX_RUNS = 10;
const MAX_IDS = 100_000;

function read<T>(key: string): T[] {
  try {
    return JSON.parse(localStorage.getItem(mine(key)) ?? '[]');
  } catch {
    return [];
  }
}

// A To Delete pick from before the scan stopped suggesting it has no row to show or change, so it's dropped.
export const loadRules = () => read<SavedRule>(RULES).filter((r) => r.key !== 'delete');
export const saveRules = (rules: SavedRule[]) => localStorage.setItem(mine(RULES), JSON.stringify(rules));

// Every suggestion from the last scan with its search, picked or not. The preview needs the unpicked ones too: an email
// belongs to the most specific suggestion that fits, so mail an unpicked one owns must not fall into a picked one.
const SEEN = 'cleanser.seen';
export const loadSeen = () => read<SavedRule>(SEEN);
export const saveSeen = (seen: SavedRule[]) => localStorage.setItem(mine(SEEN), JSON.stringify(seen));

// Names you gave categories, keyed by the category's key.
export const loadNames = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(mine(NAMES)) ?? '{}');
  } catch {
    return {};
  }
};
export const saveNames = (names: Record<string, string>) => localStorage.setItem(mine(NAMES), JSON.stringify(names));

// Suggestions merged into another label, keyed by the suggestion's key, with the key of the row it joined.
const MERGES = 'cleanser.merges';
export const loadMerges = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(mine(MERGES)) ?? '{}');
  } catch {
    return {};
  }
};
export const saveMerges = (merges: Record<string, string>) => localStorage.setItem(mine(MERGES), JSON.stringify(merges));

// Companies taken out of a suggested group, keyed by the group's key, as the search for each company.
const LEAVE = 'cleanser.leave';
export const loadLeave = (): Record<string, string[]> => {
  try {
    return JSON.parse(localStorage.getItem(mine(LEAVE)) ?? '{}');
  } catch {
    return {};
  }
};
export const saveLeave = (leave: Record<string, string[]>) => localStorage.setItem(mine(LEAVE), JSON.stringify(leave));

// An apply in progress: the emails for each label, saved before it starts so it can carry on after an interruption.
// How far it got is in the run saved under the same `at`.
// `q` is the label's search, and `filters` says to make a Gmail filter from it once the labeling is done.
export type Job = { at: number; todo: { labelName: string; ids: string[]; old?: UndoEntry[]; q?: string }[]; filters?: boolean };
const JOB = 'cleanser.job';
export const loadJob = (): Job | null => {
  try {
    return JSON.parse(localStorage.getItem(mine(JOB)) ?? 'null');
  } catch {
    return null;
  }
};
export const saveJob = (job: Job) => {
  try { localStorage.setItem(mine(JOB), JSON.stringify(job)); } catch { /* storage is full, so this one can't be resumed */ }
};
export const clearJob = () => localStorage.removeItem(mine(JOB));

export const loadRuns = () => read<Run>(RUNS);
export function pushRun(run: Run) {
  // A run is saved as it goes, so a later save of the same run replaces the earlier one.
  const runs = [run, ...loadRuns().filter((r) => r.at !== run.at)].slice(0, MAX_RUNS);
  while (runs.length > 1 && runs.reduce((n, r) => n + countOf(r), 0) > MAX_IDS) runs.pop();
  try {
    localStorage.setItem(mine(RUNS), JSON.stringify(runs));
  } catch {
    // The browser's storage is full, so keep just this run, the one most likely to be undone.
    try { localStorage.setItem(mine(RUNS), JSON.stringify([run])); } catch { /* nothing more to try */ }
  }
}
export const dropRun = (at: number) => localStorage.setItem(mine(RUNS), JSON.stringify(loadRuns().filter((r) => r.at !== at)));
export const countOf = (run: Run) => run.entries.reduce((n, e) => n + e.ids.length, 0);

// Categories you wrote yourself. The definition is kept so a rule can be edited later; the search it makes is also
// saved as a kept rule so Label Now treats it like any other.
const CUSTOM = 'cleanser.custom';
export const loadCustom = () => read<CustomDef>(CUSTOM);
export const saveCustom = (defs: CustomDef[]) => localStorage.setItem(mine(CUSTOM), JSON.stringify(defs));

// Yes-or-no choices that stick between visits, such as scanning only unlabeled mail.
export const SCAN_UNLABELED = 'cleanser.scanUnlabeled';
export const APPLY_UNLABELED = 'cleanser.applyUnlabeled';
export const APPLY_FILTERS = 'cleanser.applyFilters';
export const loadFlag = (key: string, fallback: boolean) => {
  const v = localStorage.getItem(key);
  return v === null ? fallback : v === '1';
};
export const saveFlag = (key: string, on: boolean) => localStorage.setItem(key, on ? '1' : '0');
/** A saved setting that's more than yes or no, falling back when it's missing or unreadable. */
export const loadSetting = <T,>(key: string, fallback: T): T => {
  try {
    return { ...fallback, ...JSON.parse(localStorage.getItem(key) ?? '{}') };
  } catch {
    return fallback;
  }
};
export const saveSetting = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));

// Senders you moved to another label by hand: the company's domain, and the name of the label it goes to.
const MOVES = 'cleanser.moves';
export const loadMoves = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(mine(MOVES)) ?? '{}');
  } catch {
    return {};
  }
};
export const saveMoves = (moves: Record<string, string>) => localStorage.setItem(mine(MOVES), JSON.stringify(moves));

// Single addresses moved to another label by hand (a company can write from several), as address and label name.
const ADDRESS_MOVES = 'cleanser.addressMoves';
export const loadAddressMoves = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(mine(ADDRESS_MOVES)) ?? '{}');
  } catch {
    return {};
  }
};
export const saveAddressMoves = (moves: Record<string, string>) => localStorage.setItem(mine(ADDRESS_MOVES), JSON.stringify(moves));
