'use client';

import { useEffect } from 'react';
import { BackIcon, CloseIcon } from './icons';
import styles from './Sheet.module.css';

/** A panel that slides up from the bottom. Tapping outside it, or the close button, dismisses it. */
export function Sheet({ title, banner, onClose, onBack, actions, children }: { title?: React.ReactNode; banner?: React.ReactNode; onClose: () => void; onBack?: () => void; actions?: React.ReactNode; children: React.ReactNode }) {
  useEffect(() => {
    // The page behind shouldn't scroll while a sheet is open.
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  return (
    <div className={styles.backdrop} onClick={onClose}>
      <div className={styles.panel} role="dialog" aria-label={typeof title === 'string' ? title : banner ? 'Account' : 'Dialog'} onClick={(e) => e.stopPropagation()}>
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
