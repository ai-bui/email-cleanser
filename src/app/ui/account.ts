// Picks, custom labels, run history, and saved scans belong to one Gmail account. Sign-in lets you choose among several,
// so each of those is kept under the signed-in address; switching accounts never shows or undoes another one's work.
// Preferences such as Only Unlabeled Mail stay shared, since they're about how you like to work, not about a mailbox.
let current = '';

// What was saved before this split had no address on it. The first account to sign in afterwards takes it over.
const LEGACY = ['cleanser.rules', 'cleanser.runs', 'cleanser.names', 'cleanser.job', 'cleanser.custom'];

/** A storage key for the signed-in account. */
export const mine = (key: string) => `${key}:${current}`;

export function setAccount(email: string) {
  if (email === current) return;
  current = email;
  try {
    for (const key of LEGACY) {
      const old = localStorage.getItem(key);
      if (old === null) continue;
      if (localStorage.getItem(mine(key)) === null) localStorage.setItem(mine(key), old);
      localStorage.removeItem(key);
    }
  } catch { /* storage is off or full, so there's nothing to carry over */ }
}
