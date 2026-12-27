'use client';

import { useEffect, useRef } from 'react';
import { BackIcon, CloseIcon } from './icons';
import styles from './Sheet.module.css';

// Sheets can stack (an email opened from a label's list, a picker over an email). The page stays locked until the
// last one closes, and Escape or Back closes only the top one.
type Entry = { close: () => void; step: boolean; popped: boolean };
const stack: Entry[] = [];

// The phone's Back gesture should close the top sheet, not leave the app, so each sheet adds one history step as it
// opens. Back uses that step up and closes the sheet; closing a sheet any other way takes its step back off.
//
// A step is only ever added right after a tap (a sheet opening). Chrome skips Back over history a page adds on its own
// without a tap, which once made Back leave the app; so a sheet opened with no tap behind it gets no step.
let skip = 0; // Back calls we made ourselves, whose popstate should be ignored
let owed = 0; // steps of sheets closed by a tap, still to be taken off

// Takes the owed steps off in one go, after the commit that closed them, so a sheet replacing another lands right.
const settle = () => {
  if (!owed) return;
  const n = owed;
  owed = 0;
  skip++;
  history.go(-n);
};

/** Back presses a sheet used up, so other history listeners (the tabs) leave them alone. */
export const sheetPops = new WeakSet<Event>();

if (typeof window !== 'undefined') {
  // Added when this file loads, before any component's listener, so it always sees a Back press first.
  window.addEventListener('popstate', (e) => {
    if (skip) {
      skip--;
      sheetPops.add(e);
      return;
    }
    const top = stack.at(-1);
    if (!top) return;
    sheetPops.add(e);
    // That Back used up the highest step still there: normally the top sheet's own, or the next one down's when the top
    // sheet never had one.
    const owner = [...stack].reverse().find((x) => x.step && !x.popped);
    if (owner) owner.popped = true;
    top.close();
  });
}

/** Whether the person just tapped, so a history step added now won't be skipped by Back. Unknown counts as yes. */
const tapped = () => (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive ?? true;

/**
 * A drawer gives back its Back-button step as it closes. Waiting for that before jumping to Mail lets the jump add its
 * own step after it, so Back from Mail returns here. The timer covers a close that had no step to give back.
 */
export function afterSheet(run: () => void) {
  let done = false;
  const go = () => {
    if (done) return;
    done = true;
    window.removeEventListener('popstate', go);
    run();
  };
  window.addEventListener('popstate', go);
  setTimeout(go, 500);
}

/** A panel that slides up from the bottom. Tapping outside it, the close button, or Escape dismisses it. */
export function Sheet({ title, banner, onClose, onBack, actions, children }: { title?: React.ReactNode; banner?: React.ReactNode; onClose: () => void; onBack?: () => void; actions?: React.ReactNode; children: React.ReactNode }) {
  const close = useRef(onClose);
  close.current = onClose;
  // The phone's Back steps back like the sheet's own Back button when it has one (an email opened from a list returns
  // to that list), and only closes the sheet when it doesn't.
  const back = useRef(onBack);
  back.current = onBack;
  const panel = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  // Pulling the sheet down sends it away, from the top strip or from the body once it is scrolled to the top.
  useEffect(() => {
    const el = panel.current;
    if (!el) return;
    let startY = 0;
    let startT = 0;
    let pull = 0;
    let live = false; // a pull is under way
    let eligible = false;
    const start = (e: TouchEvent) => {
      startY = e.touches[0].clientY;
      startT = Date.now();
      pull = 0;
      live = false;
      // Inside the scrolling body, only a body at its very top can be pulled.
      eligible = !scroller.current?.contains(e.target as Node) || scroller.current.scrollTop <= 0;
    };
    const move = (e: TouchEvent) => {
      if (!eligible) return;
      const dy = e.touches[0].clientY - startY;
      if (!live) {
        if (dy < 8 || (scroller.current && scroller.current.scrollTop > 0)) return;
        live = true;
        el.style.transition = 'none';
      }
      pull = Math.max(0, dy);
      if (e.cancelable) e.preventDefault(); // keeps the browser from scrolling or refreshing under the pull
      el.style.transform = `translateY(${pull}px)`;
    };
    const end = () => {
      if (!live) return;
      live = false;
      el.style.transition = 'transform 0.18s ease-out';
      // A long pull or a quick flick sends it away; anything less springs back.
      if (pull > 110 || (pull > 40 && pull / (Date.now() - startT) > 0.5)) {
        el.style.transform = 'translateY(100%)';
        setTimeout(() => close.current(), 150);
      } else {
        el.style.transform = '';
      }
    };
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', move, { passive: false });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', move);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, []);

  useEffect(() => {
    const mine: Entry = { close: () => (back.current ?? close.current)(), step: tapped(), popped: false };
    stack.push(mine);
    if (mine.step) history.pushState({ sheet: true }, '');
    document.body.style.overflow = 'hidden';
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && stack.at(-1) === mine) mine.close(); };
    document.addEventListener('keydown', esc);
    return () => {
      document.removeEventListener('keydown', esc);
      stack.splice(stack.indexOf(mine), 1);
      if (!stack.length) document.body.style.overflow = '';
      // Closed by a tap (or along with another sheet), so its step is still there: take it off.
      if (mine.step && !mine.popped) {
        owed++;
        setTimeout(settle, 0);
      }
    };
  }, []);

  return (
    <div className={styles.backdrop} onClick={onClose}>
      <div ref={panel} className={styles.panel} role="dialog" aria-modal="true" aria-label={typeof title === 'string' ? title : banner ? 'Account' : 'Dialog'} onClick={(e) => e.stopPropagation()}>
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
        <div ref={scroller} className={styles.body}>{children}</div>
      </div>
    </div>
  );
}
