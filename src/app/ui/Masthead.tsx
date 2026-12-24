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

/** The forest across the top of each screen, at that screen's time of day, with its name over the sky. */
export function Masthead({ mood, title, right }: { mood: MoodName; title: string; right?: React.ReactNode }) {
  return (
    <header className={styles.masthead}>
      <div className={styles.scene}><Scene seed={mood} mood={mood} height={150} depth={0.62} /></div>
      <div className={styles.top}>
        <span className={styles.brand}><Logo size={22} />Email Cleanser</span>
        {right}
      </div>
      <h1 className="serif">{title}</h1>
    </header>
  );
}
