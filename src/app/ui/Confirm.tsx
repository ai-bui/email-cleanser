'use client';

import { Sheet } from './Sheet';
import styles from './Confirm.module.css';

/** A small "are you sure" screen. Cancel is always the left button; the action sits on the right. */
export function Confirm({ title, body, action, tone = 'primary', onConfirm, onCancel }: { title: React.ReactNode; body: string; action: string; tone?: 'primary' | 'berry'; onConfirm: () => void; onCancel: () => void }) {
  return (
    <Sheet title={title} onClose={onCancel}>
      <p className={styles.body}>{body}</p>
      <div className={styles.actions}>
        <button className="btn" onClick={onCancel}>Cancel</button>
        <button className={`btn ${tone === 'berry' ? 'btnBerry' : 'btnPrimary'}`} onClick={onConfirm}>{action}</button>
      </div>
    </Sheet>
  );
}
