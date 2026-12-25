// How long Gmail's speed limit makes big jobs take. These are rough, so the screens say "about".
// Reading speed is measured: each finished scan saves how fast it really went, and the next estimate uses that.
const READ_PER_MIN = 1000; // emails read per minute until a scan has been timed: Google's cap allows about 1,080
const LABEL_PER_MIN = 15000; // emails labeled per minute; a call changes up to 1,000 at once
// A new name, so speeds measured while scans were going too fast and being turned away aren't used.
const RATE = 'cleanser.readRate2';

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

/** Minutes to read or label this many emails, as a fraction. */
export const scanMinutes = (emails: number) => emails / savedRate();
export const applyMinutes = (emails: number) => emails / LABEL_PER_MIN;

/** Only ask "are you sure you want to wait" when the job runs past this many minutes. */
export const LONG_MINUTES = 2;

/** "under a minute", "about a minute", "about 4 minutes". */
export function minutesWords(m: number) {
  if (m < 0.75) return 'under a minute';
  const r = Math.round(m);
  return r <= 1 ? 'about a minute' : `about ${r} minutes`;
}
