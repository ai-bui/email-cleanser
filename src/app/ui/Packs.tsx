'use client';

import type { CustomDef } from '@/lib/customRule';
import { PACKS } from '@/lib/packs';
import { Blaze } from './art';
import { Sheet } from './Sheet';
import styles from './Packs.module.css';

/** Ready-made categories. Picking one opens it in the rule editor, where it can be previewed and changed. */
export function Packs({ onPick, onClose }: { onPick: (d: CustomDef) => void; onClose: () => void }) {
  return (
    <Sheet title="Starter Packs" onClose={onClose}>
      <ul className={`card ${styles.list}`}>
        {PACKS.map((p) => (
          <li key={p.name}>
            <Blaze name={p.name} />
            <div className={styles.text}>
              <b>{p.name}</b>
              <small>{p.about}</small>
            </div>
            <button className="btn btnSoft btnSmall" onClick={() => onPick({ id: Math.random().toString(36).slice(2, 8), name: p.name, mode: p.mode, conds: p.conds })}>Use</button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
