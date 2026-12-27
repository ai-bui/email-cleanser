// How long Gmail's speed limit makes big jobs take. These are rough, so the screens say "about".
// Reading speed is measured: each finished scan saves how fast it really went, and the next estimate uses that.
const READ_PER_MIN = 1700; // emails read per minute until a scan has been timed: Google's cap now allows about 3,000
const LABEL_PER_MIN = 15000; // emails labeled per minute; a call changes up to 1,000 at once
// A new name, so speeds measured under the old, lower limit aren't used.
const RATE = 'cleanser.readRate3';

const savedRate = (): number => {
  try {
    const r = Number(localStorage.getItem(RATE));
    return r > 200 && r < 20000 ? r : READ_PER_MIN;
  } catch {
    return READ_PER_MIN;
  }
};

/** Remembers how fast a scan really read, once it read enough emails to say. Blends with the last number so one slow run doesn't swing it. */
export function saveReadRate(emails: number, ms: number) {
  if (emails < 200 || ms < 5000) return;
  const now = emails / (ms / 60000);
  try {
    const old = Number(localStorage.getItem(RATE));
    localStorage.setItem(RATE, String(Math.round(old > 0 ? (old + now) / 2 : now)));
  } catch { /* storage is full or off, so estimates stay on the default */ }
}

// Labeling speed is measured the same way, under its own name.
const LABEL_RATE = 'cleanser.labelRate1';
const savedLabelRate = (): number => {
  try {
    const r = Number(localStorage.getItem(LABEL_RATE));
    return r > 200 && r < 200000 ? r : LABEL_PER_MIN;
  } catch {
    return LABEL_PER_MIN;
  }
};

/** Remembers how fast labeling really went, once it labeled enough emails to say. */
export function saveLabelRate(emails: number, ms: number) {
  if (emails < 500 || ms < 3000) return;
  const now = emails / (ms / 60000);
  try {
    const old = Number(localStorage.getItem(LABEL_RATE));
    localStorage.setItem(LABEL_RATE, String(Math.round(old > 0 ? (old + now) / 2 : now)));
  } catch { /* storage is full or off, so estimates stay on the default */ }
}

/** Minutes to read or label this many emails, as a fraction. `rate` is this run's own speed, once it has one. */
export const scanMinutes = (emails: number) => emails / savedRate();
export const applyMinutes = (emails: number, rate?: number) => emails / (rate ?? savedLabelRate());

/** Only ask "are you sure you want to wait" when the job runs past this many minutes. */
export const LONG_MINUTES = 2;

/** For a bar that is filling: "a few seconds", "about 25 seconds", "about 4 minutes". Seconds go in fives so the number doesn't jitter. */
export function timeLeft(m: number) {
  if (m < 0.1) return 'a few seconds';
  if (m < 0.75) return `about ${Math.max(10, Math.round((m * 60) / 5) * 5)} seconds`;
  return minutesWords(m);
}

/** "under a minute", "about a minute", "about 4 minutes". */
export function minutesWords(m: number) {
  if (m < 0.75) return 'under a minute';
  const r = Math.round(m);
  return r <= 1 ? 'about a minute' : `about ${r} minutes`;
}
