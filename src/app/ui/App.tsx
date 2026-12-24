'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Avatar, Blaze, Logo, Scene, type MoodName } from './art';
import { when } from './format';
import { ArrowIcon, CheckIcon, InfoIcon, MailIcon, SearchIcon, ShieldIcon, TagIcon, UndoIcon } from './icons';
import { Label } from './Label';
import { About, Help } from './Pages';
import { Confirm } from './Confirm';
import { SignedOut, TO_DELETE, gather, markToDelete, undoRun, undoWords, without } from './labeling';
import { Masthead, useSkyBar } from './Masthead';
import { loadRules, type Run } from './rules';
import { Sheet } from './Sheet';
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
  const [toast, setToast] = useState<{ text: string; run?: Run; busy?: boolean } | null>(null); // busy ones stay up until replaced
  const [rev, setRev] = useState(0); // bumps after an undo from the toast or after labels are applied, so the other tabs look again
  const [ask, setAsk] = useState<{ title: string; body: string; action: string; tone?: 'berry'; go: () => void } | null>(null);
  const [open, setOpen] = useState<Detail | null>(null);
  const [fromList, setFromList] = useState(false); // opened from a label's email list, so the sheet gets a Back button to that list
  const [menu, setMenu] = useState(false);
  const [page, setPage] = useState<'help' | 'about' | null>(null); // a help page opened from the account drawer
  const [hint, setHint] = useState<{ id: 'gmail' | 'ours'; x: number } | null>(null); // which key's explanation is open, and where its arrow points
  const bodies = useRef(new Map<string, Promise<Detail | null>>()); // emails already asked for, so a second tap is instant
  const run = useRef(0); // lets a newer search win over an older one that finishes late

  useEffect(() => {
    fetch('/api/me').then((r) => r.json()).then((j) => setMe(j.email));
    setKept(loadRules().length);
  }, []);

  // Tapping anywhere else closes an open explanation.
  useEffect(() => {
    if (!hint) return;
    const close = (e: PointerEvent) => { if (!(e.target as Element).closest('[data-info]')) setHint(null); };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, [hint]);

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
    const p = new URLSearchParams();
    if (query) p.set('q', query);
    if (label) p.set('label', label);
    if (page) p.set('page', page);
    const res = await fetch(`/api/messages?${p}`);
    if (id !== run.current) return;
    setBusy(false);
    if (res.status === 401) return setMe(null);
    const j = await res.json();
    if (!res.ok) return setError(j.error ?? 'Could not load your mail');
    setMsgs((old) => (page ? [...old, ...j.messages] : j.messages));
    setNext(j.nextPageToken);
    setEstimate(j.estimate);
  }, []);

  // Counts change after labeling or undoing, so look again each time the Mail tab is opened.
  useEffect(() => {
    if (!me || tab !== 'mail') return;
    fetch('/api/labels').then((r) => (r.ok ? r.json() : { labels: [] })).then((j) => setLabels(j.labels));
  }, [me, tab]);

  useEffect(() => {
    if (me) load(q, labelId);
  }, [me, q, labelId, load]);

  // A new tab starts at the top, under the forest, rather than wherever the last one was scrolled to.
  const go = (t: Tab) => {
    setTab(t);
    window.scrollTo({ top: 0 });
  };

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

  // Labeling is the only thing this app writes, and it can always be undone from the toast or the Label tab.
  const mark = async (ids: string[]) => {
    setToast({ text: 'Marking…', busy: true });
    try {
      const run = await markToDelete(ids);
      setToast({ text: `${ids.length.toLocaleString()} marked To Delete`, run });
    } catch (e) {
      if (e instanceof SignedOut) return setMe(null);
      setToast({ text: e instanceof Error ? e.message : 'Could not label' });
    }
  };

  const markAll = async () => {
    setToast({ text: 'Finding emails…', busy: true });
    try {
      await mark(await gather(`(${q}) -label:"${TO_DELETE}"`));
    } catch (e) {
      if (e instanceof SignedOut) return setMe(null);
      setToast({ text: e instanceof Error ? e.message : 'Could not find emails' });
    }
  };

  // Marking and undoing both change your mail, so each asks first.
  const askMarkAll = () => setAsk({ title: 'Mark To Delete?', body: `Adds the To Delete label to about ${estimate.toLocaleString()} emails. Nothing is deleted, and you can undo it.`, action: 'Mark To Delete', tone: 'berry', go: markAll });
  const askUndo = (run: Run) => setAsk({ title: 'Undo This?', body: undoWords(run), action: 'Undo', go: () => undoToast(run) });

  const undoToast = async (run: Run) => {
    setToast({ text: 'Undoing…', busy: true });
    try {
      await undoRun(run);
      setRev((r) => r + 1);
      setToast({ text: 'Undone' });
    } catch (e) {
      setToast({ text: e instanceof Error ? e.message : 'Could not undo' });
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
  // The piles this app made: biggest first, To Delete last.
  const weight = (l: Label) => (l.name === TO_DELETE ? Infinity : -(l.count ?? 0));
  const sorted = mine.filter((l) => l.name.startsWith('Cleanser/')).sort((a, b) => weight(a) - weight(b) || a.name.localeCompare(b.name));
  const userLabels = mine.filter((l) => l.name !== 'Cleanser' && !l.name.startsWith('Cleanser/')).sort((a, b) => a.name.localeCompare(b.name));
  // Review is not a label: it's every email with none of our labels, so it shrinks as mail gets sorted.
  const reviewQ = without(sorted.map((l) => l.name));
  const pick = (id: string) => { setQ(''); setTyped(''); setLabelId(id); };
  const search = (query: string) => { setLabelId(''); setTyped(query); setQ(query); };
  const chip = (on: boolean) => `chip ${on ? 'chipOn' : ''}`;
  const short = (name: string) => name.replace('Cleanser/', '');

  // Says what the list is showing, so a pile, a filter, and a typed search all read the same way.
  const viewName = labelId
    ? short(labels.find((l) => l.id === labelId)?.name ?? 'Label')
    : !q ? 'All Mail' : q === reviewQ ? 'Review' : QUICK.find((c) => c.q === q)?.name ?? `“${q}”`;

  const groups: { name: string; items: Msg[] }[] = [];
  for (const m of msgs) {
    const g = groupOf(m.date);
    if (groups.at(-1)?.name === g) groups.at(-1)!.items.push(m);
    else groups.push({ name: g, items: [m] });
  }
  const current = TABS.find((t) => t.id === tab)!;
  // The small (i) beside a key's heading opens a one-line explanation under it.
  const info = (id: 'gmail' | 'ours', text: string) => (
    <span className={styles.infoWrap} data-info>
      <button className={styles.info} aria-label="What is this?" aria-expanded={hint?.id === id} onClick={(e) => setHint(hint?.id === id ? null : { id, x: e.currentTarget.offsetLeft + 8 })}><InfoIcon /></button>
      {hint?.id === id && <span className={styles.hint} style={{ '--arrow': `${hint.x}px` } as React.CSSProperties} role="note">{text}</span>}
    </span>
  );

  return (
    <main className={styles.page}>
      <Masthead
        mood={current.mood}
        title={current.name}
        right={<button className={styles.me} aria-label="Account" onClick={() => setMenu(true)}><Avatar name={me} size={32} /></button>}
      />

      <div hidden={tab !== 'sort'}>
        <Sort rev={rev} onOpenMail={(m) => show(m, true)} onSignedOut={() => setMe(null)} onKept={setKept} onGoLabel={() => go('label')} onSearch={(query) => { search(query); go('mail'); }} />
      </div>
      <div hidden={tab !== 'label'}>
        <Label active={tab === 'label'} rev={rev} onSignedOut={() => setMe(null)} onGoSort={() => go('sort')} onToast={(text, run) => setToast({ text, run })} onApplied={() => setRev((r) => r + 1)} />
      </div>

      <div hidden={tab !== 'mail'}>
        <form className={styles.search} onSubmit={(e) => { e.preventDefault(); setLabelId(''); setQ(typed.trim()); }}>
          <SearchIcon />
          <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search Gmail" aria-label="Search" enterKeyHint="search" />
        </form>

        <h3 className={`eyebrow ${styles.caption} ${styles.key}`}>Gmail Defaults{info('gmail', 'Gmail\u2019s built-in tabs and filters.')}</h3>
        <div className={styles.chips}>
          {QUICK.map((c) => (
            <button key={c.name} className={chip(!labelId && q === c.q)} onClick={() => search(c.q)}>{c.name}</button>
          ))}
        </div>

        {sorted.length > 0 && (
          <>
            <h3 className={`eyebrow ${styles.caption} ${styles.key}`}>Email Cleanser Labels{info('ours', 'Labels this app added to your mail.')}</h3>
            <div className={styles.piles}>
              <button className={`${styles.pile} ${!labelId && q === reviewQ ? styles.pileOn : ''}`} onClick={() => search(reviewQ)}>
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
            <h3 className={`eyebrow ${styles.caption} ${styles.key}`}>Your Labels</h3>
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
          {q && !labelId && estimate > 0 && <button className="btn btnBerry btnSmall" onClick={askMarkAll}>Mark All To Delete</button>}
        </div>

        {!busy && !error && msgs.length === 0 && <p className={styles.none}>Nothing here.</p>}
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
        {next && <button className={`btn btnWide ${styles.more}`} disabled={busy} onClick={() => load(q, labelId, next)}>{busy ? 'Loading…' : 'Load More'}</button>}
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
        <Sheet title={open.fromName} onClose={() => setOpen(null)} onBack={fromList ? () => setOpen(null) : undefined} actions={<button className="btn btnBerry btnSmall" onClick={() => mark([open.id])}>Mark To Delete</button>}>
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
