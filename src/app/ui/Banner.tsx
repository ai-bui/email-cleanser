import { Art } from './art';
import styles from './Banner.module.css';

/** The scene across the top of each screen, with its title over the trees. */
export function Banner({ seed, title, right }: { seed: string; title: string; right?: React.ReactNode }) {
  return (
    <header className={styles.banner}>
      <Art seed={seed} />
      <div className={styles.scrim} />
      <h1>{title}</h1>
      {right && <div className={styles.right}>{right}</div>}
    </header>
  );
}
