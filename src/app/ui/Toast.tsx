'use client';

import { useRef, useState } from 'react';
import styles from './Toast.module.css';

/** A short message at the bottom. Swipe it sideways or down to send it away; the owner also hides it after a few seconds. */
export function Toast({ text, onUndo, onDismiss }: { text: string; onUndo?: () => void; onDismiss: () => void }) {
  const start = useRef<{ x: number; y: number } | null>(null);
  const [drag, setDrag] = useState({ x: 0, y: 0 });

  const end = () => {
    if (!start.current) return;
    start.current = null;
    if (Math.abs(drag.x) > 70 || drag.y > 40) return onDismiss();
    setDrag({ x: 0, y: 0 });
  };

  return (
    <div className={styles.wrap}>
      <div
        className={styles.toast}
        role="status"
        style={{ transform: `translate(${drag.x}px, ${Math.max(0, drag.y)}px)`, opacity: 1 - Math.min(0.6, Math.abs(drag.x) / 250), transition: start.current ? 'none' : undefined }}
        onPointerDown={(e) => { if ((e.target as Element).closest('button')) return; start.current = { x: e.clientX, y: e.clientY }; e.currentTarget.setPointerCapture(e.pointerId); }}
        onPointerMove={(e) => { if (start.current) setDrag({ x: e.clientX - start.current.x, y: e.clientY - start.current.y }); }}
        onPointerUp={end}
        onPointerCancel={end}
      >
        <span>{text}</span>
        {onUndo && <button className={styles.undo} onClick={onUndo}>Undo</button>}
      </div>
    </div>
  );
}
