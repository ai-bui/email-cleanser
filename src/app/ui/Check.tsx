import { CheckIcon } from './icons';
import styles from './Check.module.css';

/** A checkbox row with a title and a line under it that says what the current choice does. */
export function Check({ checked, onChange, title, note, disabled }: { checked: boolean; onChange: (on: boolean) => void; title: string; note: string; disabled?: boolean }) {
  return (
    <label className={`${styles.check} ${disabled ? styles.off : ''}`}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className={styles.box} aria-hidden><CheckIcon size={16} /></span>
      <span><b>{title}</b><small>{note}</small></span>
    </label>
  );
}
