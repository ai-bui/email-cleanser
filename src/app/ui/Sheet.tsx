'use client';

import { useEffect, useRef } from 'react';
import { BackIcon, CloseIcon } from './icons';
import styles from './Sheet.module.css';

// Sheets can stack (an email opened from a label's list, a confirm over a drawer). The page stays locked until the
// last one closes, and Escape closes only the top one.
const stack: (() => void)[] = [];

/** A panel that slides up from the bottom. Tapping outside it, the close button, or Escape dismisses it. */
export function Sheet({ title, banner, onClose, onBack, actions, children }: { title?: React.ReactNode; banner?: React.ReactNode; onClose: () => void; onBack?: () => void; actions?: React.ReactNode; children: React.ReactNode }) {
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const mine = () => close.current();
    stack.push(mine);
    document.body.style.overflow = 'hidden';
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && stack.at(-1) === mine) mine(); };
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('keydown', esc);
      stack.splice(stack.indexOf(mine), 1);
      if (!stack.length) document.body.style.overflow = '';
    };
  }, []);

  return (
    <div className={styles.backdrop} onClick={onClose}>
      <div className={styles.panel} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : banner ? 'Account' : 'Dialog'} onClick={(e) => e.stopPropagation()}>
        {banner ? (
          // A full-width strip across the top, with the close button inside it.
          <header className={styles.banner}>
            <span>{banner}</span>
            <button className={styles.bannerClose} aria-label="Close" onClick={onClose}><CloseIcon /></button>
          </header>
        ) : (
          <>
            <div className={styles.grip} aria-hidden />
            <header className={styles.head}>
              {onBack && <button className={styles.close} aria-label="Back" onClick={onBack}><BackIcon /></button>}
              <h2 className="serif">{title}</h2>
              <div className={styles.actions}>
                {actions}
                <button className={styles.close} aria-label="Close" onClick={onClose}><CloseIcon /></button>
              </div>
            </header>
          </>
        )}
        <div className={styles.body}>{children}</div>
      </div>
    </div>
  );
}
