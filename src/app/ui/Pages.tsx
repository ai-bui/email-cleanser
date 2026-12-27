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
          <p>On the Labels tab, scan 1,000 emails picked at random from all your mail. The first scan takes a couple of minutes; later ones are quicker, since emails it has already read are remembered in this browser. Check Only Unlabeled Mail to skip mail this app already labeled. Suggestions are kinds of mail, like Receipts and Orders, Money and Bills, Accounts and Security, and Promotions. Claude places each sender by what its mail is, and splits one sender&rsquo;s mail when it differs: Venmo receipts under Money and Bills, its ads under Promotions.</p>
        </li>
        <li>
          <b>Pick Labels</b>
          <p>Tap the circle beside a suggestion to pick it. Open one to rename it, merge it into another label (Local Deals into Shopping, say; tap its chip there to undo), see the emails it found, or search all your mail for it. Open a label to see its companies: tap one to move it to another label or leave it out, or tap Add Sender to put one in. You can also make your own labels, or start from a Starter Pack.</p>
        </li>
        <li>
          <b>Apply Labels</b>
          <p>On the Apply tab, preview your picks, then apply them. A label goes on all matching mail, not just the sample. Each email keeps one label from this app: mail with an older one moves to the new one, unless you check Only Unlabeled Mail. Undo any apply from Recent Runs.</p>
        </li>
        <li>
          <b>Label From the Mail Tab</b>
          <p>Open an email and tap Label, or tap Label All on a list or search, to put it under one of this app&rsquo;s labels, or a new one you name. It replaces the label it had from this app. Remove Label in the same list takes it off instead. You can undo either.</p>
        </li>
        <li>
          <b>Label New Mail</b>
          <p>Check Label New Mail Too before applying, and the app makes a Gmail filter for each label. New mail gets the label as it arrives, even with this app closed. The filters are listed under Filters Created From This App.</p>
        </li>
        <li>
          <b>Manage Labels and Filters</b>
          <p>The Apply tab also lists every label and filter this app made, and your own Gmail labels. Remove under Labels From This App deletes that label from Gmail, takes it off every email, and removes its filter. Remove under Your Labels In Gmail takes your label off every email but keeps it in Gmail&rsquo;s list. Both can be undone, and your emails always stay. Remove under Filters Created From This App stops new mail getting that label; emails that already have it keep it.</p>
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
        <p>It adds, removes, and deletes its own labels, and takes yours off mail only when you tap Remove. If you check Label New Mail Too, it makes Gmail filters that only add its labels to new mail. It can never delete, send, or edit an email.</p>
        <h3 className="eyebrow">Your Data</h3>
        <p>After a scan, the names and web addresses of the companies that email you go to Claude, Anthropic&rsquo;s AI, with the subjects that repeat in their mail, numbers blanked out. Claude sorts them into kinds of mail, like receipts, bills, and promotions. Email text, and anything from people you know, is never sent. Your sign-in sits in an encrypted cookie, and your picks, run history, and the sender, subject, and date of emails already scanned stay in this browser, kept apart for each Google account. Nothing is stored on a server.</p>
      </div>
    </Sheet>
  );
}
