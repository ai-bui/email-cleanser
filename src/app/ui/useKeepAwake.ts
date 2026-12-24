import { useEffect } from 'react';

/** Asks the phone not to dim and lock the screen while a long job runs, since the job lives in the browser and stops if the page sleeps. */
export function useKeepAwake(on: boolean) {
  useEffect(() => {
    if (!on || !('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let gone = false;
    const grab = () => navigator.wakeLock.request('screen').then((l) => { if (gone) l.release(); else lock = l; }).catch(() => {});
    grab();
    // The lock is dropped when the page is hidden, so take it again when the person comes back.
    const back = () => { if (document.visibilityState === 'visible') grab(); };
    document.addEventListener('visibilitychange', back);
    return () => { gone = true; document.removeEventListener('visibilitychange', back); lock?.release().catch(() => {}); };
  }, [on]);
}
