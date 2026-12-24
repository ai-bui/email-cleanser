import { ShieldIcon } from './icons';
import { Sheet } from './Sheet';
import { Steps } from './Steps';
import styles from './Pages.module.css';

export function Help({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="How It Works" onClose={onClose}>
      <Steps />
      <ol className={styles.how}>
        <li>
          <b>Scan Mail</b>
          <p>On the Labels tab, scan a sample of your emails. Bigger scans are more thorough but take longer. A sample is picked at random, so each scan is a fresh look. Check Only Unlabeled Mail to skip what youA sample is picked at random from all your mail, so each scan is a fresh look.rsquo;ve already labeled. It suggests labels based on who sent each email and what kind it is.</p>
        </li>
        <li>
          <b>Pick Labels</b>
          <p>Pick the suggestions you like. You can also make your own labels and preview which emails each one would match.</p>
        </li>
        <li>
          <b>Apply Labels</b>
          <p>On the Apply tab, preview your picks, then apply them to your real emails. You can undo any recent run from the same tab. Check Label New Mail Too to keep labeling mail as it arrives.</p>
        </li>
      </ol>
      <p className={styles.tip}><ShieldIcon /><span><b>Never Deletes.</b> This app never deletes anything. To clean up, open a label in Gmail and delete its emails there.</span></p>
    </Sheet>
  );
}

export function About({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="About" onClose={onClose}>
      <div className={styles.prose}>
        <p>Email Cleanser sorts Gmail into tidy labels. It suggests labels for your mail by sender and kind, and you pick which to apply.</p>
        <h3 className="eyebrow">Your Mail</h3>
        <p>It adds and removes its own labels, and takes yours off mail only when you tap Remove. If you check Label New Mail Too, it makes Gmail filters that only add its labels to new mail. It can never delete, send, or edit an email.</p>
        <h3 className="eyebrow">Your Data</h3>
        <p>After a scan, the names and web addresses of the companies that email you go to Claude, Anthropic&rsquo;s AI, to group them into labels. Subjects, email text, and the addresses of people you know are never sent. Your sign-in sits in an encrypted cookie, and your picks and run history stay in this browser. Nothing is stored on a server.</p>
      </div>
    </Sheet>
  );
}
