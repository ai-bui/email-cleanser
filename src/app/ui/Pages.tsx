import { ShieldIcon, UndoIcon } from './icons';
import { Sheet } from './Sheet';
import { Steps } from './Steps';
import styles from './Pages.module.css';

export function Help({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="How It Works" onClose={onClose}>
      <Steps />
      <ul className={styles.points}>
        <li><ShieldIcon /><span><b>Never Deletes</b><small>Junk gets a To Delete label instead.</small></span></li>
        <li><UndoIcon /><span><b>Undo Any Run</b><small>Your last three runs, one tap each, on the Apply tab.</small></span></li>
      </ul>
    </Sheet>
  );
}

export function About({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="About" onClose={onClose}>
      <div className={styles.prose}>
        <p>Email Cleanser sorts Gmail into tidy labels. It suggests labels for your mail by sender and kind, and you pick which to apply.</p>
        <h3 className="eyebrow">Your Mail</h3>
        <p>It only adds and removes its own labels. It can never delete, send, or edit an email.</p>
        <h3 className="eyebrow">Your Data</h3>
        <p>No AI and no outside services. Your sign-in sits in an encrypted cookie, and your picks and run history stay in this browser. Nothing is stored on a server.</p>
      </div>
    </Sheet>
  );
}
