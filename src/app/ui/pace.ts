// How long Gmail's speed limit makes big jobs take. These are rough, so the screens say "about".
const READ_PER_MIN = 2700; // emails read per minute while scanning
const LABEL_PER_MIN = 15000; // emails labeled per minute; a call changes up to 1,000 at once

/** Minutes to read or label this many emails, as a fraction. */
export const scanMinutes = (emails: number) => emails / READ_PER_MIN;
export const applyMinutes = (emails: number) => emails / LABEL_PER_MIN;

/** Only ask "are you sure you want to wait" when the job runs past this many minutes. */
export const LONG_MINUTES = 2;

/** "under a minute", "about a minute", "about 4 minutes". */
export function minutesWords(m: number) {
  if (m < 0.75) return 'under a minute';
  const r = Math.round(m);
  return r <= 1 ? 'about a minute' : `about ${r} minutes`;
}
