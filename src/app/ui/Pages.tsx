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
          <p>On the Labels tab, scan 1,000 random emails. The first scan takes a couple of minutes; later ones are quicker, since emails already read are remembered in this browser. Claude sorts senders into kinds of mail, like Receipts and Orders, Money and Bills, or Promotions, and splits a sender&rsquo;s mail when it differs.</p>
        </li>
        <li>
          <b>Pick Labels</b>
          <p>Tap the circle beside a suggestion to pick it. Open one to rename it, merge it into another label, move or remove its companies, or add a sender. You can also make your own labels or start from a Starter Pack.</p>
        </li>
        <li>
          <b>Apply Labels</b>
          <p>On the Apply tab, preview your picks, then apply them. A label goes on all matching mail, not just the sample. Each email keeps one label from this app, so an older one moves to the new one unless you check Skip Labeled Mail. Undo any apply from Recent Runs.</p>
        </li>
        <li>
          <b>Label by Hand</b>
          <p>On the Mail tab, open an email and tap Label, or tap Label All on a list or search. Remove Label takes it off instead.</p>
        </li>
        <li>
          <b>Label New Mail</b>
          <p>Check Label New Mail Too before applying, and the app makes a Gmail filter for each label, so new mail is labeled even with this app closed.</p>
        </li>
        <li>
          <b>Manage Labels and Filters</b>
          <p>The Apply tab lists every label and filter this app made, and your own Gmail labels. Removing one of the app&rsquo;s labels deletes it from Gmail and takes it off every email; removing one of yours only takes it off the mail. Removing a filter stops new mail getting that label.</p>
        </li>
      </ol>
      <p className={styles.tip}><ShieldIcon /><span><b>Never Deletes.</b> This app can&rsquo;t delete, send, or edit an email, and every change can be undone. To clean up, open a label in Gmail and delete its emails there.</span></p>
      <div className={styles.prose}>
        <h3 className="eyebrow">Your Data</h3>
        <p>After a scan, the names and web addresses of the companies that email you go to Claude, Anthropic&rsquo;s AI, with the subjects that repeat in their mail, numbers blanked out. Email text, and anything from people you know, is never sent. Your sign-in sits in an encrypted cookie, and your picks, run history, and the sender, subject, and date of scanned emails stay in this browser, apart for each Google account. Nothing is stored on a server.</p>
      </div>
    </Sheet>
  );
}
