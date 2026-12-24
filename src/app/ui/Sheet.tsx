'use client';

import { useEffect, useRef } from 'react';
import { BackIcon, CloseIcon } from './icons';
import styles from './Sheet.module.css';

// Sheets can stack (an email opened from a label's list, a confirm over a drawer). The page stays locked until the
// last one closes, and Escape closes only the top one.
const stack: (() => void)[] = [];

// The phone's Back gesture should close the top sheet, not leave the app. While any sheet is open, one extra history
// entry sits on top; Back uses it up and closes a sheet, and closing the last sheet any other way takes it back off.
let held = false; // our entry is on top of the history
let skip = 0; // Back calls we made ourselves, whose popstate should be ignored

const hold = () => {
  if (held || !stack.length) return;
  history.pushState({ sheet: true }, '');
  held = true;
};

if (typeof window !== 'undefined') {
  window.addEventListener('popstate', () => {
    if (skip) return void skip--;
    if (!held) return;
    held = false;
    stack.at(-1)?.();
    // A sheet underneath is still open, so put the entry back for the next Back.
    setTimeout(hold, 0);
  });
}

/** A panel that slides up from the bottom. Tapping outside it, the close button, or Escape dismisses it. */
export function Sheet({ title, banner, onClose, onBack, actions, children }: { title?: React.ReactNode; banner?: React.ReactNode; onClose: () => void; onBack?: () => void; actions?: React.ReactNode; children: React.ReactNode }) {
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const mine = () => close.current();
    stack.push(mine);
    hold();
    document.body.style.overflow = 'hidden';
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && stack.at(-1) === mine) mine(); };
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('keydown', esc);
      stack.splice(stack.indexOf(mine), 1);
      if (!stack.length) document.body.style.overflow = '';
      // Waits a moment because one sheet often replaces another (the account drawer opening How It Works); the entry
      // only comes off once nothing has taken its place.
      setTimeout(() => {
        if (stack.length || !held) return;
        held = false;
        skip++;
        history.back();
      }, 0);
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
