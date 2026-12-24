'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Avatar, Blaze, Logo, Scene, type MoodName } from './art';
import { when } from './format';
import { ArrowIcon, CheckIcon, MailIcon, SearchIcon, ShieldIcon, TagIcon, UndoIcon } from './icons';
import { Info } from './Info';
import { Label } from './Label';
import { About, Help } from './Pages';
import { Confirm } from './Confirm';
import { OFFLINE, PARENT, SignedOut, TO_DELETE, errorOf, gather, markToDelete, undoRun, undoWords, undoneWords, without } from './labeling';
import { Masthead, useSkyBar } from './Masthead';
import { loadRules, type Run } from './rules';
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
  { id: 'sort', name: 'Labels', mood: 'sunset', tint: '#fbe0d2', tone: '#a8443e', icon: <TagIcon /> },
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
  const [reload, setReload] = useState(0); // bumps after Mark All, so whatever list is showing then is fetched again
  const [toast, setToast] = useState<{ text: string; run?: Run; busy?: boolean } | null>(null); // busy ones stay up until replaced
  const [rev, setRev] = useState(0); // bumps after labels change (marked, applied, or undone), so every tab looks again
  const [ask, setAsk] = useState<{ title: string; body: string; action: string; tone?: 'berry'; go: () => void } | null>(null);
  const [open, setOpen] = useState<Detail | null>(null);
  const [fromList, setFromList] = useState(false); // opened from a label's email list, so the sheet gets a Back button to that list
  const [dismiss, setDismiss] = useState(0); // bumps when an email opened from a list is closed with X, so the list closes too
  const [menu, setMenu] = useState(false);
  const [page, setPage] = useState<'help' | 'about' | null>(null); // a help page opened from the account drawer
  const bodies = useRef(new Map<string, Promise<Detail | null>>()); // emails already asked for, so a second tap is instant
  const run = useRef(0); // lets a newer search win over an older one that finishes late
  const madeId = useRef(''); // To Delete's id once a mark has made it, before the label list has been fetched again

  useEffect(() => {
    // If the check itself fails (offline), show the sign-in screen rather than a blank page.
    fetch('/api/me').then((r) => r.json()).then((j) => setMe(j.email ?? null)).catch(() => setMe(null));
    setKept(loadRules().length);
  }, []);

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
    if (res.status === 401) return setMe(null);
    if (!res.ok) return setError(await errorOf(res, 'Could not load your mail.'));
    const j = await res.json();
    setMsgs((old) => (page ? [...old, ...j.messages] : j.messages));
    setNext(j.nextPageToken);
    setEstimate(j.estimate);
  }, []);

  // Counts change after labeling or undoing, so look again each time the Mail tab is opened or labels change.
  useEffect(() => {
    if (!me || tab !== 'mail') return;
    fetch('/api/labels').then((r) => (r.ok ? r.json() : { labels: [] })).then((j) => setLabels(j.labels)).catch(() => {});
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

  // Labeling is the only thing this app writes, and it can always be undone from the toast or the Apply tab.
  // Returns whether anything was marked.
  const mark = async (ids: string[]) => {
    // Emails that already had To Delete are left out, so undoing this never takes off a label an earlier run put on.
    if (!ids.length) {
      setToast({ text: 'Already marked To Delete' });
      return false;
    }
    setToast({ text: 'Marking…', busy: true });
    try {
      const run = await markToDelete(ids);
      const toDeleteId = run.entries[0].labelId;
      madeId.current = toDeleteId;
      setOpen((cur) => (cur && ids.includes(cur.id) ? { ...cur, labelIds: [...cur.labelIds, toDeleteId] } : cur));
      setRev((r) => r + 1);
      setToast({ text: `${ids.length.toLocaleString()} marked To Delete`, run });
      return true;
    } catch (e) {
      if (e instanceof SignedOut) setMe(null);
      else setToast({ text: e instanceof Error ? e.message : 'Could not mark it.' });
      return false;
    }
  };

  const markAll = async (query: string) => {
    setToast({ text: 'Finding emails…', busy: true });
    try {
      if (await mark(await gather(`(${query}) -label:"${TO_DELETE}"`))) setReload((r) => r + 1);
    } catch (e) {
      if (e instanceof SignedOut) setMe(null);
      else setToast({ text: e instanceof Error ? e.message : 'Could not find the emails.' });
    }
  };

  // Marking and undoing both change your mail, so each asks first.
  const askMarkAll = (query: string) => setAsk({ title: 'Mark All To Delete?', body: `Adds the To Delete label to about ${estimate.toLocaleString()} ${estimate === 1 ? 'email' : 'emails'}. Nothing is deleted, and you can undo it.`, action: 'Mark To Delete', tone: 'berry', go: () => markAll(query) });
  const askUndo = (run: Run) => setAsk({ title: 'Undo This Run?', body: undoWords(run), action: 'Undo', go: () => undoToast(run) });

  const undoToast = async (run: Run) => {
    setToast({ text: 'Undoing…', busy: true });
    try {
      await undoRun(run);
      setRev((r) => r + 1);
      setToast({ text: undoneWords(run) });
    } catch (e) {
      if (e instanceof SignedOut) setMe(null);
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
    : !q ? 'All Mail' : q === REVIEW ? 'Review' : QUICK.find((c) => c.q === q)?.name ?? `“${q}”`;
  // Mark All works on any search, and on this app's own piles, but not on To Delete itself or on your own labels.
  const markQuery = labelId
    ? viewLabel && viewLabel.name.startsWith(`${PARENT}/`) && viewLabel.name !== TO_DELETE ? `label:"${viewLabel.name}"` : ''
    : query;
  const toDeleteId = labels.find((l) => l.name === TO_DELETE)?.id ?? madeId.current;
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
        <Sort rev={rev} dismiss={dismiss} onOpenMail={(m) => show(m, true)} onSignedOut={() => setMe(null)} onKept={setKept} onGoLabel={() => go('label')} onSearch={(query) => { leaveTo('sort'); search(query, true); go('mail'); }} />
      </div>
      <div hidden={tab !== 'label'}>
        <Label active={tab === 'label'} rev={rev} onSignedOut={() => setMe(null)} onGoSort={() => go('sort')} onToast={(text, run) => setToast({ text, run })} onApplied={() => setRev((r) => r + 1)} onSearch={(query) => { leaveTo('label'); search(query, true); go('mail'); }} />
      </div>

      <div hidden={tab !== 'mail'}>
        <form className={styles.search} onSubmit={(e) => { e.preventDefault(); setLabelId(''); setQ(typed.trim()); }}>
          <SearchIcon />
          <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search Gmail" aria-label="Search" enterKeyHint="search" />
        </form>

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
          {markQuery && estimate > 0 && !busy && <button className="btn btnBerry btnSmall" onClick={() => askMarkAll(markQuery)}>Mark All To Delete</button>}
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
          actions={toDeleteId && open.labelIds.includes(toDeleteId)
            ? <button className="btn btnBerry btnSmall" disabled>Marked</button>
            : <button className="btn btnBerry btnSmall" onClick={() => mark([open.id])}>Mark To Delete</button>}
        >
          <h3 className={`serif ${styles.mailSubject}`}>{open.subject || '(No Subject)'}</h3>
          <p className="muted">{open.fromAddress} · {new Date(open.date).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}</p>
          <pre className={styles.body}>{open.body}</pre>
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
