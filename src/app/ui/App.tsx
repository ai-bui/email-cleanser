'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, Blaze, Logo, Scene, type MoodName } from './art';
import { when } from './format';
import { ArrowIcon, CheckIcon, CloseIcon, MailIcon, PlusIcon, SearchIcon, ShieldIcon, TagIcon, UndoIcon } from './icons';
import { cleanName } from '@/lib/customRule';
import { Info } from './Info';
import { Label } from './Label';
import { About, Help } from './Pages';
import { Confirm } from './Confirm';
import { OFFLINE, PARENT, SignedOut, TO_DELETE, errorOf, gather, isOurs, labelNameFor, moveTo, oursOn, unlabel, undoRun, undoWords, undoneWords, without } from './labeling';
import { Masthead, useSkyBar } from './Masthead';
import { setAccount } from './account';
import { countOf, type Run, type UndoEntry } from './rules';
import { Sheet, sheetPops } from './Sheet';
import { Sort } from './Sort';
import { Toast } from './Toast';
import { Steps } from './Steps';
import styles from './App.module.css';

type Msg = { id: string; fromName: string; fromAddress: string; subject: string; snippet: string; date: number; unread: boolean; labelIds: string[] };
type Detail = Msg & { body: string };
type Label = { id: string; name: string; type: string; count?: number };
type Tab = 'mail' | 'sort' | 'label';

// Quick filters are plain Gmail searches, so what you see here matches what Gmail would show for the same words.
const QUICK: { name: string; q: string }[] = [
  { name: 'All', q: '' },
  { name: 'Inbox', q: 'in:inbox' },
  { name: 'Unread', q: 'is:unread' },
  { name: 'Promotions', q: 'category:promotions' },
  { name: 'Social', q: 'category:social' },
  { name: 'Updates', q: 'category:updates' },
  { name: 'Over a Year Old', q: 'older_than:1y' },
  { name: 'Large', q: 'larger:5M' },
  { name: 'Attachments', q: 'has:attachment' },
];

/** A label in Gmail on the web, opened in the signed-in account even when the browser holds several. */
const gmailLabelUrl = (account: string, label: string) =>
  `https://mail.google.com/mail/?authuser=${encodeURIComponent(account)}#label/${encodeURIComponent(label).replace(/%20/g, '+')}`;

// Stands in for the Review search in `q`, since the real search changes whenever a label is made.
const REVIEW = '\u0000review';

// The tabs run in the order you'd use them the first time, and the day passes as you go: noon, sunset, then night.
// Each tab's button in the bar takes a tint from its sky.
const TABS: { id: Tab; name: string; mood: MoodName; tint: string; tone: string; icon: React.ReactNode }[] = [
  { id: 'mail', name: 'Mail', mood: 'day', tint: '#d6e9f6', tone: '#1c5f9e', icon: <MailIcon /> },
  // Burnt orange rather than red, so red stays the color of To Delete.
  { id: 'sort', name: 'Labels', mood: 'sunset', tint: '#fde4cf', tone: '#a9521a', icon: <TagIcon /> },
  { id: 'label', name: 'Apply', mood: 'night', tint: '#d3eedf', tone: '#1d5a48', icon: <CheckIcon size={24} /> },
];

/** Which heading an email sits under, so a long list reads in chunks. */
function groupOf(ms: number): string {
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(new Date()) - day(new Date(ms))) / 86400000);
  if (diff <= 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  if (diff < 7) return 'This Week';
  if (diff < 31) return 'This Month';
  return new Date(ms).toLocaleDateString([], { month: 'long', year: 'numeric' });
}

export function App() {
  const [me, setMe] = useState<string | null | undefined>(undefined);
  const [msgs, setMsgs] = useState<Msg[]>([]);
  const [next, setNext] = useState<string | undefined>();
  const [estimate, setEstimate] = useState(0);
  const [q, setQ] = useState('');
  const [typed, setTyped] = useState('');
  const [labelId, setLabelId] = useState('');
  const [labels, setLabels] = useState<Label[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState<Tab>('mail');
  const [kept, setKept] = useState(0);
  const [reload, setReload] = useState(0); // bumps after Label All, so whatever list is showing then is fetched again
  const [toast, setToast] = useState<{ text: string; run?: Run; busy?: boolean } | null>(null); // busy ones stay up until replaced
  const [rev, setRev] = useState(0); // bumps after labels change (marked, applied, or undone), so every tab looks again
  const [ask, setAsk] = useState<{ title: string; body: string; action: string; tone?: 'berry'; go: () => void } | null>(null);
  const [open, setOpen] = useState<Detail | null>(null);
  const [picking, setPicking] = useState<{ kind: 'one' } | { kind: 'all'; query: string } | null>(null); // the label list, for the open email or the whole list
  const [fromList, setFromList] = useState(false); // opened from a label's email list, so the sheet gets a Back button to that list
  const [dismiss, setDismiss] = useState(0); // bumps when an email opened from a list is closed with X, so the list closes too
  const [menu, setMenu] = useState(false);
  const [page, setPage] = useState<'help' | 'about' | null>(null); // a help page opened from the account drawer
  const bodies = useRef(new Map<string, Promise<Detail | null>>()); // emails already asked for, so a second tap is instant
  const run = useRef(0); // lets a newer search win over an older one that finishes late
  const madeId = useRef(''); // To Delete's id once a mark has made it, before the label list has been fetched again
  const [expired, setExpired] = useState(false); // signed out by Google rather than by Sign Out, so the sign-in screen says why
  const [labelsIn, setLabelsIn] = useState(false); // the label list has arrived, so an empty one really means no labels yet
  const [newName, setNewName] = useState<string | null>(null); // the name being typed for a new label in the label list

  useEffect(() => {
    // If the check itself fails (offline), show the sign-in screen rather than a blank page.
    fetch('/api/me').then((r) => r.json()).then((j) => setMe(j.email ?? null)).catch(() => setMe(null));
  }, []);

  // Sign-in runs out every week while the app is in Google's testing mode, which can happen mid-task.
  const expire = useCallback(() => {
    setExpired(true);
    setMe(null);
  }, []);

  // Set while rendering, not in an effect: the tabs read their saved picks and runs in their own first effects, which
  // run before this component's.
  if (me) setAccount(me);

  // A result message goes away on its own; a longer wait when it carries an Undo.
  useEffect(() => {
    if (!toast || toast.busy) return;
    const t = setTimeout(() => setToast(null), toast.run ? 8000 : 4000);
    return () => clearTimeout(t);
  }, [toast]);

  useSkyBar(me ? TABS.find((t) => t.id === tab)!.mood : 'day');

  const load = useCallback(async (query: string, label: string, page?: string) => {
    const id = ++run.current;
    setBusy(true);
    setError('');
    // A new view starts empty, so the old list and its count never sit under the new view's name.
    if (!page) {
      setMsgs([]);
      setNext(undefined);
    }
    const p = new URLSearchParams();
    if (query) p.set('q', query);
    if (label) p.set('label', label);
    if (page) p.set('page', page);
    const res = await fetch(`/api/messages?${p}`).catch(() => null);
    if (id !== run.current) return;
    setBusy(false);
    if (!res) return setError(OFFLINE);
    if (res.status === 401) return expire();
    if (!res.ok) return setError(await errorOf(res, 'Could not load your mail.'));
    const j = await res.json();
    setMsgs((old) => (page ? [...old, ...j.messages] : j.messages));
    setNext(j.nextPageToken);
    setEstimate(j.estimate);
  }, [expire]);

  // Counts change after labeling or undoing, so look again each time the Mail tab is opened or labels change.
  useEffect(() => {
    if (!me || tab !== 'mail') return;
    fetch('/api/labels').then((r) => (r.ok ? r.json() : { labels: [] })).then((j) => { setLabels(j.labels); setLabelsIn(true); }).catch(() => {});
  }, [me, tab, rev]);

  // Review is not a label: it's every email with none of our labels, so it shrinks as mail gets sorted. Its search is
  // built from whichever labels exist now, so a label made while it's open (To Delete, say) is left out straight away.
  const reviewQ = useMemo(() => without(labels.filter((l) => l.type === 'user' && l.name.startsWith(`${PARENT}/`)).map((l) => l.name)), [labels]);
  const query = q === REVIEW ? reviewQ : q;

  useEffect(() => {
    if (me) load(query, labelId);
  }, [me, query, labelId, load, reload]);

  // A new tab starts at the top, under the forest, rather than wherever the last one was scrolled to.
  const go = (t: Tab) => {
    setTab(t);
    window.scrollTo({ top: 0 });
  };

  // Jumping from a Labels row or an Apply filter to its mail adds a history step, so the phone's Back returns to it.
  const leaveTo = (from: Tab) => {
    history.replaceState({ ...history.state, tab: from, y: window.scrollY }, '');
    history.pushState({ ...history.state, tab: 'mail', y: 0 }, '');
  };

  useEffect(() => {
    const back = (e: PopStateEvent) => {
      if (sheetPops.has(e)) return;
      const s = e.state as { tab?: Tab; y?: number } | null;
      if (!s?.tab) return;
      setTab(s.tab);
      requestAnimationFrame(() => window.scrollTo({ top: s.y ?? 0 }));
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);

  // Starts the download as soon as a finger lands, which is usually 100ms or more before the tap finishes.
  const fetchBody = useCallback((m: Msg) => {
    let p = bodies.current.get(m.id);
    if (!p) {
      p = fetch(`/api/messages/${m.id}`).then((r) => (r.ok ? (r.json() as Promise<Detail>) : null)).catch(() => null);
      bodies.current.set(m.id, p);
      p.then((d) => { if (!d) bodies.current.delete(m.id); }); // a failed try shouldn't stick
    }
    return p;
  }, []);

  const show = async (m: Msg, list = false) => {
    setFromList(list);
    setOpen({ ...m, body: 'Loading…' });
    const d = await fetchBody(m);
    setOpen((cur) => (cur?.id !== m.id ? cur : d ?? { ...m, body: 'Could not load this email.' }));
  };

  // Labeling is the only thing this app writes, and it can always be undone from the toast or the Apply tab. To Delete
  // is just one of the labels here: picking it, or any other, replaces the label an email had from this app.
  const nameOfLabel = (labelName: string) => labelName.replace(`${PARENT}/`, '');
  const whatOf = (labelName: string) => (labelName === TO_DELETE ? 'Marked To Delete' : `Labeled ${nameOfLabel(labelName)}`);

  // The labels of ours an email has, so a new one can take their place and undo can put them back.
  const oldOf = (m: Detail): UndoEntry[] => labels.filter((l) => isOurs(l.name) && m.labelIds.includes(l.id)).map((l) => ({ labelId: l.id, name: l.name, ids: [m.id] }));

  const labelOpen = async (labelName: string) => {
    if (!open) return;
    const m = open;
    setToast({ text: 'Labeling…', busy: true });
    try {
      const run = await moveTo(whatOf(labelName), labelName, [m.id], oldOf(m));
      const added = run.entries[0].labelId;
      if (labelName === TO_DELETE) madeId.current = added;
      const gone = new Set(run.entries[0].old?.map((o) => o.labelId));
      setOpen((cur) => (cur?.id === m.id ? { ...cur, labelIds: [...cur.labelIds.filter((x) => !gone.has(x)), added] } : cur));
      setRev((r) => r + 1);
      setToast({ text: `Labeled ${nameOfLabel(labelName)}`, run });
    } catch (e) {
      if (e instanceof SignedOut) expire();
      else setToast({ text: e instanceof Error ? e.message : 'Could not label it.' });
    }
  };

  // Every email the list's search finds gets the label, except ones that already have it, so undo never takes off a
  // label an earlier run put on.
  const labelAll = async (query: string, labelName: string) => {
    setToast({ text: 'Finding emails…', busy: true });
    try {
      const ids = await gather(`(${query}) -label:"${labelName}"`);
      if (!ids.length) return setToast({ text: `Already labeled ${nameOfLabel(labelName)}` });
      setToast({ text: 'Labeling…', busy: true });
      const run = await moveTo(whatOf(labelName), labelName, ids, await oursOn(ids));
      if (labelName === TO_DELETE) madeId.current = run.entries[0].labelId;
      setRev((r) => r + 1);
      setReload((r) => r + 1);
      setToast({ text: `${ids.length.toLocaleString()} labeled ${nameOfLabel(labelName)}`, run });
    } catch (e) {
      if (e instanceof SignedOut) expire();
      else setToast({ text: e instanceof Error ? e.message : 'Could not label them.' });
    }
  };

  // Takes this app's label off the open email, or off every email the list shows. Your own labels stay.
  const unlabelOpen = async () => {
    if (!open) return;
    const m = open;
    setToast({ text: 'Removing…', busy: true });
    try {
      const old = oldOf(m);
      const run = await unlabel('Removed Label', old);
      if (!run) return setToast({ text: 'No label from this app' });
      const gone = new Set(old.map((o) => o.labelId));
      setOpen((cur) => (cur?.id === m.id ? { ...cur, labelIds: cur.labelIds.filter((x) => !gone.has(x)) } : cur));
      setRev((r) => r + 1);
      setToast({ text: 'Label removed', run });
    } catch (e) {
      if (e instanceof SignedOut) expire();
      else setToast({ text: e instanceof Error ? e.message : 'Could not remove it.' });
    }
  };

  const unlabelAll = async (query: string) => {
    setToast({ text: 'Finding emails…', busy: true });
    try {
      const old = await oursOn(await gather(query));
      setToast({ text: 'Removing…', busy: true });
      const run = await unlabel('Removed Labels', old);
      if (!run) return setToast({ text: 'No labels from this app here' });
      setRev((r) => r + 1);
      setReload((r) => r + 1);
      const count = new Set(old.flatMap((o) => o.ids)).size;
      setToast({ text: `${count.toLocaleString()} unlabeled`, run });
    } catch (e) {
      if (e instanceof SignedOut) expire();
      else setToast({ text: e instanceof Error ? e.message : 'Could not remove them.' });
    }
  };

  const pickRemove = () => {
    const target = picking;
    setPicking(null);
    if (!target) return;
    if (target.kind === 'one') return void unlabelOpen();
    setAsk({
      title: 'Remove Labels?',
      body: `Takes this app's labels off the ${estimate.toLocaleString()} ${estimate === 1 ? 'email' : 'emails'} here. Your own Gmail labels stay. Nothing is deleted, and you can undo it.`,
      action: 'Remove',
      tone: 'berry',
      go: () => unlabelAll(target.query),
    });
  };

  // A pick from the label list: one email changes straight away (it's easy to undo); a whole list asks first.
  const pickLabel = (labelName: string) => {
    const target = picking;
    setPicking(null);
    if (!target) return;
    if (target.kind === 'one') return void labelOpen(labelName);
    const name = nameOfLabel(labelName);
    setAsk({
      title: `Label All ${name}?`,
      body: `Puts ${name} on about ${estimate.toLocaleString()} ${estimate === 1 ? 'email' : 'emails'}, in place of any label they have from this app. Your own Gmail labels stay. Nothing is deleted, and you can undo it.`,
      action: 'Label All',
      tone: labelName === TO_DELETE ? 'berry' : undefined,
      go: () => labelAll(target.query, labelName),
    });
  };

  // A half-typed new label name doesn't carry over to the next time the list opens.
  useEffect(() => { if (!picking) setNewName(null); }, [picking]);

  // Undoing changes your mail, so it asks first.
  const askUndo = (run: Run) => setAsk({ title: 'Undo This Run?', body: undoWords(run), action: 'Undo', go: () => undoToast(run) });

  const undoToast = async (run: Run) => {
    setToast({ text: 'Undoing…', busy: true });
    // A big apply takes a while to undo, so the message counts up rather than sitting still.
    const total = countOf(run);
    try {
      await undoRun(run, (k) => { if (total > 1000) setToast({ text: `Undoing… ${Math.round((k / total) * 100)}%`, busy: true }); });
      setRev((r) => r + 1);
      setToast({ text: undoneWords(run) });
    } catch (e) {
      if (e instanceof SignedOut) expire();
      else setToast({ text: e instanceof Error ? e.message : 'Could not undo it.' });
    }
  };

  if (me === undefined) return <main className={styles.page} />;
  if (!me) {
    const err = typeof window !== 'undefined' ? new URLSearchParams(location.search).get('error') : null;
    return (
      <main className={styles.login}>
        <div className={styles.loginScene}><Scene seed="welcome" mood="day" height={146} depth={0.5} /></div>
        <div className={styles.loginHead}>
          <div className={styles.brandRow}><Logo size={44} /><h1 className="serif">Email Cleanser</h1></div>
          <p>Sort your email into tidy labels.</p>
        </div>
        <div className={styles.loginBody}>
          <Steps />
          <ul className={styles.promises}>
            <li><ShieldIcon /><span><b>Never Deletes</b><small>Junk gets a To Delete label instead.</small></span></li>
            <li><UndoIcon /><span><b>Undo Any Run</b><small>Your recent runs, one tap each.</small></span></li>
          </ul>
          {err && <p className="error">{err === 'scope' ? 'Tick the Gmail box, then try again.' : 'Sign-in did not finish. Try again.'}</p>}
          {!err && expired && <p className={styles.expired}>Your sign-in ran out. Sign in again to pick up where you left off.</p>}
          <a className="btn btnPrimary btnWide" href="/api/auth/google">Sign in with Google</a>
        </div>
      </main>
    );
  }

  const mine = labels.filter((l) => l.type === 'user');
  // The piles this app made: biggest first, To Delete last. Undoing or removing a label leaves it in Gmail with no mail,
  // so the empty ones are hidden, as on the Apply tab.
  const weight = (l: Label) => (l.name === TO_DELETE ? Infinity : -(l.count ?? 0));
  const sorted = mine.filter((l) => l.name.startsWith(`${PARENT}/`) && (l.count ?? 0) > 0).sort((a, b) => weight(a) - weight(b) || a.name.localeCompare(b.name));
  // The label list: To Delete first (it's always offered, and made on first use), then the rest of ours by name.
  const pickable = [{ id: labels.find((l) => l.name === TO_DELETE)?.id ?? madeId.current, name: TO_DELETE }, ...mine.filter((l) => isOurs(l.name) && l.name !== TO_DELETE).sort((a, b) => a.name.localeCompare(b.name))];
  const userLabels = mine.filter((l) => l.name !== 'Cleanser' && !l.name.startsWith('Cleanser/')).sort((a, b) => a.name.localeCompare(b.name));
  const pick = (id: string) => { setQ(''); setTyped(''); setLabelId(id); };
  // A filter or the Review pile leaves the box empty, since their searches are long; a search sent from Labels shows its words.
  const search = (text: string, show = false) => { setLabelId(''); setTyped(show ? text : ''); setQ(text); };
  const chip = (on: boolean) => `chip ${on ? 'chipOn' : ''}`;
  const short = (name: string) => name.replace(`${PARENT}/`, '');

  // Says what the list is showing, so a pile, a filter, and a typed search all read the same way.
  const viewLabel = labels.find((l) => l.id === labelId);
  const viewName = labelId
    ? short(viewLabel?.name ?? 'Label')
    : !q ? 'All Mail' : q === REVIEW ? 'Review' : QUICK.find((c) => c.q === q)?.name ?? 'Search Results';
  // A typed search (or one sent from another tab) rather than a filter or label, so clearing the box ends it.
  const searching = !labelId && !!q && q !== REVIEW && !QUICK.some((c) => c.q === q);
  const clearSearch = () => {
    setTyped('');
    if (searching) setQ('');
  };
  // Label All works on any search or label shown, but not on all mail at once.
  const allQuery = labelId ? (viewLabel ? `label:"${viewLabel.name}"` : '') : query;
  const toDeleteId = labels.find((l) => l.name === TO_DELETE)?.id ?? madeId.current;
  // The open email's label from this app. To Delete made a moment ago may not be in the fetched list yet.
  const openLabel = !open ? undefined : labels.find((l) => isOurs(l.name) && open.labelIds.includes(l.id)) ?? (toDeleteId && open.labelIds.includes(toDeleteId) ? { name: TO_DELETE } : undefined);
  const closeMail = () => {
    setOpen(null);
    if (fromList) setDismiss((d) => d + 1);
  };

  const groups: { name: string; items: Msg[] }[] = [];
  for (const m of msgs) {
    const g = groupOf(m.date);
    if (groups.at(-1)?.name === g) groups.at(-1)!.items.push(m);
    else groups.push({ name: g, items: [m] });
  }
  const current = TABS.find((t) => t.id === tab)!;

  return (
    <main className={styles.page}>
      <Masthead
        mood={current.mood}
        title={current.name}
        right={<button className={styles.me} aria-label="Account" onClick={() => setMenu(true)}><Avatar name={me} size={32} /></button>}
      />

      <div hidden={tab !== 'sort'}>
        <Sort rev={rev} dismiss={dismiss} onOpenMail={(m) => show(m, true)} onSignedOut={expire} onKept={setKept} onGoLabel={() => go('label')} onSearch={(query) => { leaveTo('sort'); search(query, true); go('mail'); }} />
      </div>
      <div hidden={tab !== 'label'}>
        <Label active={tab === 'label'} rev={rev} onSignedOut={expire} onGoSort={() => go('sort')} onToast={(text, run) => setToast({ text, run })} onApplied={() => setRev((r) => r + 1)} onSearch={(query) => { leaveTo('label'); search(query, true); go('mail'); }} />
      </div>

      <div hidden={tab !== 'mail'}>
        <form className={styles.search} onSubmit={(e) => { e.preventDefault(); setLabelId(''); setQ(typed.trim()); }}>
          <SearchIcon />
          <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search Gmail" aria-label="Search" enterKeyHint="search" />
          {(typed || searching) && <button type="button" className={styles.clear} aria-label="Clear Search" onClick={clearSearch}><CloseIcon /></button>}
        </form>

        {/* Mail is the first tab but the last step, so someone new is pointed to where sorting starts. */}
        {labelsIn && !mine.some((l) => isOurs(l.name)) && (
          <div className={`card ${styles.start}`}>
            <span><b className="serif">Start With a Scan</b><small>Scan a sample on the Labels tab, and the app suggests labels for your mail.</small></span>
            <button className="btn btnPrimary btnSmall" onClick={() => go('sort')}>Go To Labels</button>
          </div>
        )}

        <h3 className={`eyebrow ${styles.caption} ${styles.key}`}>Quick Filters<Info text="Common Gmail searches, like Unread or Promotions." /></h3>
        <div className={styles.chips}>
          {QUICK.map((c) => (
            <button key={c.name} className={chip(!labelId && q === c.q)} onClick={() => search(c.q)}>{c.name}</button>
          ))}
        </div>

        {sorted.length > 0 && (
          <>
            <h3 className={`eyebrow ${styles.caption} ${styles.key}`}>Labels From This App<Info text="Labels this app added to your mail. Review is mail with none of them yet." /></h3>
            <div className={styles.piles}>
              <button className={`${styles.pile} ${!labelId && q === REVIEW ? styles.pileOn : ''}`} onClick={() => search(REVIEW)}>
                <Blaze name="Review" size={12} />
                <span className={styles.pileText}><b>Review</b><small>Not sorted yet</small></span>
              </button>
              {sorted.map((l) => (
                <button key={l.id} className={`${styles.pile} ${labelId === l.id ? styles.pileOn : ''}`} onClick={() => pick(l.id)}>
                  <Blaze name={l.name} size={12} />
                  <span className={styles.pileText}><b>{short(l.name)}</b><small>{(l.count ?? 0).toLocaleString()} emails</small></span>
                </button>
              ))}
            </div>
          </>
        )}

        {userLabels.length > 0 && (
          <>
            <h3 className={`eyebrow ${styles.caption} ${styles.key}`}>Your Labels In Gmail</h3>
            <div className={styles.chips}>
              {userLabels.map((l) => (
                <button key={l.id} className={chip(labelId === l.id)} onClick={() => pick(l.id)}>{l.name}</button>
              ))}
            </div>
          </>
        )}

        {error && <p className="error">{error}</p>}
        <div className={styles.countRow}>
          <span className={styles.view}>
            <b className="serif">{viewName}</b>
            <span>{busy && !msgs.length ? 'Loading…' : `${estimate.toLocaleString()} ${estimate === 1 ? 'email' : 'emails'}`}</span>
          </span>
          {allQuery && estimate > 0 && !busy && <button className="btn btnSoft btnSmall" onClick={() => setPicking({ kind: 'all', query: allQuery })}><TagIcon /> Label All</button>}
          {/* Deleting is the one step this app leaves to you, so To Delete links straight to the same label in Gmail. */}
          {viewLabel?.name === TO_DELETE && <a className="btn btnBerry btnSmall" href={gmailLabelUrl(me, TO_DELETE)} target="_blank" rel="noopener noreferrer">Open in Gmail</a>}
        </div>

        {!busy && !error && msgs.length === 0 && <p className={styles.none}>No emails here.</p>}
        {groups.map((g, gi) => (
          <section key={`${gi}-${g.name}`} className={styles.group}>
            <h3 className="eyebrow">{g.name}</h3>
            <ul>
              {g.items.map((m) => (
                <li key={m.id}>
                  <button className={`${styles.row} ${m.unread ? styles.unread : ''}`} onPointerDown={() => fetchBody(m)} onClick={() => show(m)}>
                    <Avatar name={m.fromName} size={40} />
                    <span className={styles.text}>
                      <span className={styles.top}><span className={styles.from}>{m.fromName}</span><span className={styles.when}>{when(m.date)}</span></span>
                      <span className={styles.subject}>{m.subject || '(No Subject)'}</span>
                      <span className={styles.snippet}>{m.snippet}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {next && <button className={`btn btnWide ${styles.more}`} disabled={busy} onClick={() => load(query, labelId, next)}>{busy ? 'Loading…' : 'Load More'}</button>}
      </div>

      <nav className={styles.nav}>
        {TABS.map((t) => (
          <button key={t.id} className={tab === t.id ? styles.navOn : ''} style={{ '--tint': t.tint, '--tone': t.tone } as React.CSSProperties} aria-current={tab === t.id ? 'page' : undefined} onClick={() => go(t.id)}>
            <span className={styles.navIcon}>
              {t.icon}
              {t.id === 'label' && kept > 0 && <i className={styles.badge} aria-label={`${kept} picked`}>{kept}</i>}
            </span>
            <span>{t.name}</span>
          </button>
        ))}
      </nav>

      {open && (
        <Sheet
          title={open.fromName}
          onClose={closeMail}
          onBack={fromList ? () => setOpen(null) : undefined}
          actions={<button className="btn btnSoft btnSmall" onClick={() => setPicking({ kind: 'one' })}><TagIcon /> Label</button>}
        >
          <h3 className={`serif ${styles.mailSubject}`}>{open.subject || '(No Subject)'}</h3>
          <p className="muted">{open.fromAddress} · {new Date(open.date).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}</p>
          {/* Which of this app's labels it has, so the Label button's choice is clear. */}
          {openLabel && <p className={styles.mailLabel}><Blaze name={openLabel.name} size={10} />{short(openLabel.name)}</p>}
          <pre className={styles.body}>{open.body}</pre>
        </Sheet>
      )}

      {/* One list of this app's labels, To Delete first, for one email or every email the list shows. Picking one
          replaces the label each email had from this app, so each keeps one. */}
      {picking && (picking.kind === 'all' || open) && (
        <Sheet title={picking.kind === 'one' ? 'Label This Email' : `Label All ${estimate.toLocaleString()} ${estimate === 1 ? 'Email' : 'Emails'}`} onClose={() => setPicking(null)}>
          <ul className={styles.pick}>
            {pickable.map((l) => {
              const on = picking.kind === 'one' ? !!open?.labelIds.includes(l.id) : labelId === l.id;
              return (
                <li key={l.name}>
                  <button disabled={on} className={l.name === TO_DELETE ? styles.pickDelete : ''} onClick={() => pickLabel(l.name)}>
                    <Blaze name={l.name} size={12} />
                    <span>{short(l.name)}</span>
                    {on && <small>Current</small>}
                  </button>
                </li>
              );
            })}
          </ul>
          {/* A label made here, so a search can be labeled without first writing it up on the Labels tab. */}
          {newName === null ? (
            <button className={`btn btnSoft btnWide ${styles.pickRemove}`} onClick={() => setNewName('')}><PlusIcon /> New Label</button>
          ) : (
            <form className={styles.newLabel} onSubmit={(e) => { e.preventDefault(); if (cleanName(newName)) pickLabel(labelNameFor(cleanName(newName))); }}>
              <input className="field" autoFocus value={newName} maxLength={40} placeholder="School" aria-label="New Label Name" onChange={(e) => setNewName(e.target.value)} />
              <button type="button" className="btn" onClick={() => setNewName(null)}>Cancel</button>
              <button className="btn btnPrimary" disabled={!cleanName(newName)}>{picking.kind === 'one' ? 'Label' : 'Label All'}</button>
            </form>
          )}
          {/* Taking the label off without putting another on: for one email only when it has one of ours. */}
          {(picking.kind === 'all' || openLabel) && (
            <button className={`btn btnBerry btnWide ${styles.pickRemove}`} onClick={pickRemove}>{picking.kind === 'one' ? 'Remove Label' : 'Remove Labels From These'}</button>
          )}
          <p className={`muted ${styles.pickNote}`}>Replaces the label it has from this app, if any. Your own Gmail labels stay. Nothing is deleted, and you can undo it.</p>
        </Sheet>
      )}

      {menu && (
        <Sheet banner={<><Logo size={26} /><b className="serif">Email Cleanser</b></>} onClose={() => setMenu(false)}>
          <ul className={styles.menu}>
            {([['help', 'How It Works'], ['about', 'About']] as const).map(([id, name]) => (
              <li key={id}><button onClick={() => { setMenu(false); setPage(id); }}>{name}<ArrowIcon /></button></li>
            ))}
          </ul>
          <div className={styles.account}>
            <Avatar name={me} size={52} />
            <span><small className="eyebrow">Signed In As</small><b>{me}</b></span>
          </div>
          <button className="btn btnWide" onClick={() => fetch('/api/auth/logout', { method: 'POST' }).then(() => { setMenu(false); setMe(null); })}>Sign Out</button>
        </Sheet>
      )}

      {page === 'help' && <Help onClose={() => setPage(null)} />}
      {page === 'about' && <About onClose={() => setPage(null)} />}

      {toast && <Toast text={toast.text} onUndo={toast.run ? () => askUndo(toast.run!) : undefined} onDismiss={() => setToast(null)} />}
      {ask && <Confirm title={ask.title} body={ask.body} action={ask.action} tone={ask.tone} onCancel={() => setAsk(null)} onConfirm={() => { const go = ask.go; setAsk(null); go(); }} />}
    </main>
  );
}
