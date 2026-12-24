import { CheckIcon } from './icons';
import styles from './Check.module.css';

/** A checkbox row with a title and a line under it that says what the current choice does. */
export function Check({ checked, onChange, title, note }: { checked: boolean; onChange: (on: boolean) => void; title: string; note: string }) {
  return (
    <label className={styles.check}>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span className={styles.box} aria-hidden><CheckIcon size={16} /></span>
      <span><b>{title}</b><small>{note}</small></span>
    </label>
  );
}
