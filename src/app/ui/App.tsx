'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Art, Avatar, Logo } from './art';
import { Banner } from './Banner';
import { when } from './format';
import { MailIcon, ScanIcon, SearchIcon, TagIcon } from './icons';
import { Label } from './Label';
import { SignedOut, TO_DELETE, gather, markToDelete, undoRun, without } from './labeling';
import type { Run } from './rules';
import { Sheet } from './Sheet';
import { Sort } from './Sort';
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

const TITLES: Record<Tab, string> = { mail: 'Mail', sort: 'Scan', label: 'Label' };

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
  const [toast, setToast] = useState<{ text: string; run?: Run } | null>(null);
  const [open, setOpen] = useState<Detail | null>(null);
  const [menu, setMenu] = useState(false);
  const bodies = useRef(new Map<string, Promise<Detail | null>>()); // emails already asked for, so a second tap is instant
  const run = useRef(0); // lets a newer search win over an older one that finishes late

  useEffect(() => {
    fetch('/api/me').then((r) => r.json()).then((j) => setMe(j.email));
  }, []);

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

  const show = async (m: Msg) => {
    setOpen({ ...m, body: 'Loading…' });
    const d = await fetchBody(m);
    setOpen((cur) => (cur?.id !== m.id ? cur : d ?? { ...m, body: 'Could not load this email.' }));
  };

  // Labeling is the only thing this app writes, and it can always be undone from the toast or the Label tab.
  const mark = async (ids: string[]) => {
    setToast({ text: 'Marking…' });
    try {
      const run = await markToDelete(ids);
      setToast({ text: `${ids.length.toLocaleString()} marked To Delete`, run });
    } catch (e) {
      if (e instanceof SignedOut) return setMe(null);
      setToast({ text: e instanceof Error ? e.message : 'Could not label' });
    }
  };

  const markAll = async () => {
    if (!confirm(`Label about ${estimate.toLocaleString()} emails To Delete? Nothing is deleted, and you can undo it.`)) return;
    setToast({ text: 'Finding emails…' });
    try {
      await mark(await gather(`(${q}) -label:"${TO_DELETE}"`));
    } catch (e) {
      if (e instanceof SignedOut) return setMe(null);
      setToast({ text: e instanceof Error ? e.message : 'Could not find emails' });
    }
  };

  const undoToast = async (run: Run) => {
    setToast({ text: 'Undoing…' });
    try {
      await undoRun(run);
      setToast({ text: 'Undone' });
    } catch (e) {
      setToast({ text: e instanceof Error ? e.message : 'Could not undo' });
    }
  };

  if (me === undefined) return <main className={styles.page} />;
  if (!me) {
    const err = typeof window !== 'undefined' ? new URLSearchParams(location.search).get('error') : null;
    return (
      <main className={`${styles.page} ${styles.login}`}>
        <div className={styles.scene}><Art seed="login" /></div>
        <div className={styles.mark}><Logo size={76} /></div>
        <h1 className={styles.mega}>Email <span>Cleanser</span></h1>
        <p className={styles.tag}>Sort Gmail with labels. Never deletes.</p>
        {err && <p className="error">{err === 'scope' ? 'Tick the Gmail box, then try again.' : 'Sign-in did not finish. Try again.'}</p>}
        <a className="btn btnPrimary btnWide" href="/api/auth/google">Sign In With Google</a>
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
  const chip = (on: boolean) => `chip ${on ? 'chipOn' : ''}`;

  const groups: { name: string; items: Msg[] }[] = [];
  for (const m of msgs) {
    const g = groupOf(m.date);
    if (groups.at(-1)?.name === g) groups.at(-1)!.items.push(m);
    else groups.push({ name: g, items: [m] });
  }

  return (
    <main className={styles.page}>
      <Banner
        seed={tab}
        title={TITLES[tab]}
        right={<button className={styles.me} aria-label="Account" onClick={() => setMenu(true)}><Avatar name={me} size={36} /></button>}
      />

      <div hidden={tab !== 'sort'}>
        <Sort onSignedOut={() => setMe(null)} onSearch={(query) => { setLabelId(''); setTyped(query); setQ(query); setTab('mail'); }} />
      </div>
      <div hidden={tab !== 'label'}>
        <Label active={tab === 'label'} onSignedOut={() => setMe(null)} onGoSort={() => setTab('sort')} />
      </div>

      <div hidden={tab !== 'mail'}>
        <form className={styles.search} onSubmit={(e) => { e.preventDefault(); setLabelId(''); setQ(typed.trim()); }}>
          <SearchIcon />
          <input value={typed} onChange={(e) => setTyped(e.target.value)} placeholder="Search Gmail" aria-label="Search" />
        </form>

        {sorted.length > 0 && (
          <div className={styles.piles}>
            <button className={`${styles.pile} ${!labelId && q === reviewQ ? styles.pileOn : ''}`} onClick={() => { setLabelId(''); setTyped(reviewQ); setQ(reviewQ); }}>
              <span className={styles.pileArt}><Art seed="Review" /></span><span className={styles.pileName}>Review</span>
            </button>
            {sorted.map((l) => (
              <button key={l.id} className={`${styles.pile} ${labelId === l.id ? styles.pileOn : ''}`} onClick={() => pick(l.id)}>
                <span className={styles.pileArt}><Art seed={l.name} /></span>
                <span className={styles.pileCount}>{(l.count ?? 0).toLocaleString()}</span>
                <span className={styles.pileName}>{l.name.replace('Cleanser/', '')}</span>
              </button>
            ))}
          </div>
        )}

        <div className={styles.chips}>
          {QUICK.map((c) => (
            <button key={c.name} className={chip(!labelId && q === c.q)} onClick={() => { setLabelId(''); setTyped(c.q); setQ(c.q); }}>{c.name}</button>
          ))}
          {userLabels.map((l) => (
            <button key={l.id} className={chip(labelId === l.id)} onClick={() => pick(l.id)}>{l.name}</button>
          ))}
        </div>

        {error && <p className="error">{error}</p>}
        <div className={styles.countRow}>
          <span className="muted">{busy && !msgs.length ? 'Loading…' : `${estimate.toLocaleString()} emails`}</span>
          {q && !labelId && estimate > 0 && <button className="btn btnSoft btnSmall" onClick={markAll}>Mark All To Delete</button>}
        </div>

        {groups.map((g, gi) => (
          <section key={`${gi}-${g.name}`} className={styles.group}>
            <h3>{g.name}</h3>
            <ul>
              {g.items.map((m) => (
                <li key={m.id}>
                  <button className={`${styles.row} ${m.unread ? styles.unread : ''}`} onPointerDown={() => fetchBody(m)} onClick={() => show(m)}>
                    <Avatar name={m.fromName} size={44} />
                    <span className={styles.text}>
                      <span className={styles.top}><span className={styles.from}>{m.fromName}</span><span className={styles.when}>{when(m.date)}</span></span>
                      <span className={styles.subject}>{m.subject}</span>
                      <span className={styles.snippet}>{m.snippet}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
        {next && <button className="btn btnSoft btnWide" disabled={busy} onClick={() => load(q, labelId, next)}>{busy ? 'Loading…' : 'Load More'}</button>}
      </div>

      <nav className={styles.nav}>
        {([['mail', 'Mail', <MailIcon key="m" />], ['sort', 'Scan', <ScanIcon key="s" />], ['label', 'Label', <TagIcon key="l" />]] as const).map(([id, name, icon]) => (
          <button key={id} className={tab === id ? styles.navOn : ''} onClick={() => setTab(id)}>{icon}<span>{name}</span></button>
        ))}
      </nav>

      {open && (
        <Sheet title={open.fromName} onClose={() => setOpen(null)} actions={<button className="btn btnGold btnSmall" onClick={() => mark([open.id])}>To Delete</button>}>
          <h3 className={styles.mailSubject}>{open.subject}</h3>
          <p className="muted">{open.fromAddress} · {new Date(open.date).toLocaleDateString([], { month: 'short', day: 'numeric', year: 'numeric' })}</p>
          <pre className={styles.body}>{open.body}</pre>
        </Sheet>
      )}

      {menu && (
        <Sheet title="Account" onClose={() => setMenu(false)}>
          <div className={styles.account}>
            <Avatar name={me} size={56} />
            <b>{me}</b>
          </div>
          <button className="btn btnWide" onClick={() => fetch('/api/auth/logout', { method: 'POST' }).then(() => { setMenu(false); setMe(null); })}>Sign Out</button>
        </Sheet>
      )}

      {toast && (
        <div className={styles.toast} role="status">
          <span>{toast.text}</span>
          {toast.run && <button onClick={() => undoToast(toast.run!)}>Undo</button>}
          <button aria-label="Dismiss" onClick={() => setToast(null)}>×</button>
        </div>
      )}
    </main>
  );
}
