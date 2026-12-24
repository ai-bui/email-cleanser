import { Blaze } from './art';
import { MailIcon } from './icons';
import styles from './Steps.module.css';

const MAILS = [
  { from: 'Amazon', label: 'Shopping' },
  { from: 'Target', label: 'Shopping' },
  { from: 'Chase', label: 'Money' },
];

/**
 * The whole idea in one picture: three loose mails, the two labels picked for them, and then each mail wearing its label
 * (the label's color mark beside the mail's name). Each step is one card whose rows line up with the other two.
 */
export function Steps() {
  return (
    <div className={styles.steps}>
      <div className={styles.col}>
        <span className={styles.num}>1</span>
        <b>Scan Mail</b>
        <div className={styles.box}>
          {MAILS.map((m) => <span key={m.from} className={styles.row}><MailIcon />{m.from}</span>)}
        </div>
      </div>
      <div className={styles.col}>
        <span className={styles.num}>2</span>
        <b>Pick Labels</b>
        <div className={styles.box}>
          <span className={`${styles.row} ${styles.tall}`}><Blaze name="Shopping" size={10} />Shopping</span>
          <span className={styles.row}><Blaze name="Money" size={10} />Money</span>
        </div>
      </div>
      <div className={styles.col}>
        <span className={styles.num}>3</span>
        <b>Apply Labels</b>
        <div className={styles.box}>
          {MAILS.map((m) => <span key={m.from} className={styles.row}><Blaze name={m.label} size={10} />{m.from}</span>)}
        </div>
      </div>
    </div>
  );
}
