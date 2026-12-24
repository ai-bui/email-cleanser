'use client';

import { useEffect } from 'react';
import { Logo, Scene, skyTop, type MoodName } from './art';
import styles from './Masthead.module.css';

/** Points the phone's status bar at the top of the current sky, so the picture runs to the edge of the screen. */
export function useSkyBar(mood: MoodName) {
  useEffect(() => {
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', skyTop(mood));
  }, [mood]);
}

/** A short strip of forest at that screen's time of day, with the screen's name sitting on the treetops. */
export function Masthead({ mood, title, right }: { mood: MoodName; title: string; right?: React.ReactNode }) {
  return (
    <header className={styles.masthead} style={{ background: skyTop(mood) }}>
      <div className={styles.scene}><Scene seed={mood} mood={mood} height={74} depth={0.5} /></div>
      <div className={styles.top}>
        <div className={styles.left}><Logo size={32} bare /><h1 className="serif">{title}</h1></div>
        {right}
      </div>
    </header>
  );
}
