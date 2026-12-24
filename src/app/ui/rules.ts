import type { CustomDef } from '@/lib/customRule';
// What the browser remembers: the categories you kept, and a short history of label runs so each can be undone.
export type SavedRule = { key: string; name: string; q: string };
export type UndoEntry = { labelId: string; name: string; ids: string[] };
/** What one run changed, so it can be undone. A `removed` run took its labels off, so undoing puts them back. */
export type Run = { at: number; what: string; entries: UndoEntry[]; removed?: boolean };

const RULES = 'cleanser.rules';
const RUNS = 'cleanser.runs';
const NAMES = 'cleanser.names';
const KEEP_RUNS = 3; // each run stores its email ids, so only the latest few are kept

function read<T>(key: string): T[] {
  try {
    return JSON.parse(localStorage.getItem(key) ?? '[]');
  } catch {
    return [];
  }
}

export const loadRules = () => read<SavedRule>(RULES);
export const saveRules = (rules: SavedRule[]) => localStorage.setItem(RULES, JSON.stringify(rules));

// Names you gave categories, keyed by the category's key.
export const loadNames = (): Record<string, string> => {
  try {
    return JSON.parse(localStorage.getItem(NAMES) ?? '{}');
  } catch {
    return {};
  }
};
export const saveNames = (names: Record<string, string>) => localStorage.setItem(NAMES, JSON.stringify(names));

export const loadRuns = () => read<Run>(RUNS);
export function pushRun(run: Run) {
  localStorage.setItem(RUNS, JSON.stringify([run, ...loadRuns()].slice(0, KEEP_RUNS)));
}
export const dropRun = (at: number) => localStorage.setItem(RUNS, JSON.stringify(loadRuns().filter((r) => r.at !== at)));
export const countOf = (run: Run) => run.entries.reduce((n, e) => n + e.ids.length, 0);

// Categories you wrote yourself. The definition is kept so a rule can be edited later; the search it makes is also
// saved as a kept rule so Label Now treats it like any other.
const CUSTOM = 'cleanser.custom';
export const loadCustom = () => read<CustomDef>(CUSTOM);
export const saveCustom = (defs: CustomDef[]) => localStorage.setItem(CUSTOM, JSON.stringify(defs));
