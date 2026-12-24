'use client';

import { useEffect, useRef, useState } from 'react';
import { InfoIcon } from './icons';
import styles from './Info.module.css';

/** A small (i) that opens a one-line explanation under its heading. Put it inside a heading that is `position: relative`. */
export function Info({ text }: { text: string }) {
  const [x, setX] = useState<number | null>(null); // where the bubble's arrow points; null while closed
  const wrap = useRef<HTMLSpanElement>(null);

  // Tapping anywhere else closes it, another (i) included, so only one bubble is ever open.
  useEffect(() => {
    if (x === null) return;
    const close = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setX(null); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [x]);

  return (
    <span ref={wrap} className={styles.wrap}>
      <button className={styles.info} aria-label="What is this?" aria-expanded={x !== null} onClick={(e) => setX(x === null ? e.currentTarget.offsetLeft + e.currentTarget.offsetWidth / 2 : null)}><InfoIcon /></button>
      {x !== null && <span className={styles.hint} style={{ '--arrow': `${x}px` } as React.CSSProperties} role="note">{text}</span>}
    </span>
  );
}
