'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Category, Proposal } from '@/lib/categorize';
import { DEFAULT_JUNK, pickSample, propose, toDeleteRule, type JunkOptions } from '@/lib/categorize';
import { groupOf, sendersOf, type Grouping } from '@/lib/group';
import { buildQuery, cleanName, describe, type CustomDef } from '@/lib/customRule';
import type { MessageSummary } from '@/lib/gmail';
import { Avatar, Blaze } from './art';
import { Confirm } from './Confirm';
import { CustomRule } from './CustomRule';
import { FoldButton } from './FoldButton';
import { Info } from './Info';
import { when } from './format';
import { ArrowIcon, BoxIcon, CheckIcon, ChevronIcon, PencilIcon, PlusIcon, RescanIcon } from './icons';
import { Check } from './Check';
import { OFFLINE, SignedOut, countedLabels, errorOf, gather, isOurs, without } from './labeling';
import { minutesWords, saveReadRate, scanMinutes } from './pace';
import { Packs } from './Packs';
import { clearScan, loadResult, loadScan, saveResult, saveScan, type SavedScan } from './scanStore';
import { useKeepAwake } from './useKeepAwake';
import { SCAN_TO_DELETE, SCAN_TO_DELETE_OPTIONS, SCAN_UNLABELED, loadSetting, saveSetting, loadCustom, loadFlag, loadNames, loadRules, loadRuns, saveCustom, saveFlag, saveNames, saveRules, type SavedRule } from './rules';
import { Sheet } from './Sheet';
import styles from './Sort.module.css';

const BATCH = 25;
const SIZES: [label: string, size: number][] = [['250', 250], ['500', 500], ['1,000', 1000], ['Everything', 0]];

type Open = { kind: 'cat'; key: string };

const JUNK_AGES: [string, number][] = [['1 Month', 1], ['3 Months', 3], ['6 Months', 6], ['1 Year', 12]];

export function Sort({ rev, dismiss, onSearch, onSignedOut, onKept, onGoLabel, onOpenMail }: { rev: number; dismiss: number; onSearch: (q: string) => void; onOpenMail: (m: MessageSummary) => void; onSignedOut: () => void; onKept: (n: number) => void; onGoLabel: () => void }) {
  const [size, setSize] = useState(500);
  const [phase, setPhase] = useState<'idle' | 'scanning' | 'done'>('idle');
  const [progress, setProgress] = useState({ done: 0, of: 0 });
  const [sample, setSample] = useState<MessageSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [onlyNew, setOnlyNew] = useState(true); // the checkbox: sample only mail this app hasn't labeled
  const [scope, setScope] = useState(false); // whether the suggestions on screen came from unlabeled mail only
  const [findJunk, setFindJunk] = useState(true); // the checkbox: suggest To Delete for mail that looks safe to delete
  const [junkOpts, setJunkOpts] = useState<JunkOptions>(DEFAULT_JUNK); // what counts as safe to delete
  const junk = useRef<JunkOptions | null>(null); // the To Delete options of the scan on screen (or running), if it suggests one
  const [junkShown, setJunkShown] = useState<JunkOptions | null>(null); // the same, for showing the rule in words
  const setJunk = (o: JunkOptions | null) => { junk.current = o; setJunkShown(o); };
  const pickJunk = (o: JunkOptions) => { setJunkOpts(o); saveSetting(SCAN_TO_DELETE_OPTIONS, o); };
  const [result, setResult] = useState<Proposal | null>(null);
  const [error, setError] = useState('');
  const [rules, setRules] = useState<SavedRule[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [customs, setCustoms] = useState<CustomDef[]>([]);
  const [open, setOpen] = useState<Open | null>(null);
  const [draft, setDraft] = useState<{ key: string; value: string } | null>(null); // the name being typed while renaming
  const [expanded, setExpanded] = useState<string[]>([]); // suggested rows that are opened up
  const [form, setForm] = useState<CustomDef | 'new' | null>(null);
  const [packs, setPacks] = useState(false);
  const [longAsk, setLongAsk] = useState<{ emails: number; answer: (go: boolean) => void } | null>(null); // a big scan waits here for a yes
  const [waiting, setWaiting] = useState(false); // Gmail asked the scan to slow down, so show a spinner instead of an error
  const [overAsk, setOverAsk] = useState(false);
  const [saved, setSaved] = useState<SavedScan | null>(null); // a scan that was cut off and can be carried on
  const [grouping, setGrouping] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle'); // Claude gathering senders into groups
  const [scannedAt, setScannedAt] = useState(0); // when the suggestions on screen were made
  const [appliedAt, setAppliedAt] = useState(0); // the newest apply, which may have labeled what they suggest
  const [deleteAsk, setDeleteAsk] = useState<CustomDef | null>(null);
  useKeepAwake(phase === 'scanning');
  const stop = useRef(false);
  const pause = useRef(false);
  const groupRun = useRef(0); // lets a new scan ignore a grouping answer for the one before it
  const live = useRef<Omit<SavedScan, 'savedAt'> | null>(null); // what the running scan would save right now
  const byId = useMemo(() => new Map(sample.map((m) => [m.id, m])), [sample]);

  useEffect(() => {
    setRules(loadRules());
    setNames(loadNames());
    setCustoms(loadCustom());
    setOnlyNew(loadFlag(SCAN_UNLABELED, true));
    setFindJunk(loadFlag(SCAN_TO_DELETE, true));
    setJunkOpts(loadSetting(SCAN_TO_DELETE_OPTIONS, DEFAULT_JUNK));
    // The last finished scan's suggestions come back; a cut-off scan, if there is one, shows above them.
    Promise.all([loadScan(), showLast()]).then(([s, had]) => {
      if (s && s.next < s.ids.length) setSaved(s);
      else if (had) setPhase('done');
    });
  }, []);

  // Phones can close a page right after it is hidden, so save the scan's progress at that moment too.
  useEffect(() => {
    if (phase !== 'scanning') return;
    const hide = () => { if (document.visibilityState === 'hidden' && live.current) saveScan(live.current); };
    document.addEventListener('visibilitychange', hide);
    return () => document.removeEventListener('visibilitychange', hide);
  }, [phase]);

  // Applying labels clears the picks, so look again when told something changed elsewhere.
  useEffect(() => {
    setAppliedAt(Math.max(0, ...loadRuns().filter((r) => !r.removed && r.what === 'Applied Labels').map((r) => r.at)));
    if (rev) setRules(loadRules());
  }, [rev]);

  // Closing an email opened from a label's list with X closes the list as well; Back is the way to return to it.
  useEffect(() => { if (dismiss) setOpen(null); }, [dismiss]);

  // The tab bar shows how many are kept, so the way to the Label tab is always in view.
  useEffect(() => onKept(rules.length), [rules, onKept]);

  // Your own name for a category wins over the suggested one, and it becomes the Gmail label's name.
  const nameOf = (c: Category) => names[c.key] ?? c.name;
  const keptKey = (key: string) => rules.some((r) => r.key === key);
  const close = () => { setOpen(null); setDraft(null); };

  const rename = (c: Category, raw: string) => {
    const name = cleanName(raw);
    const next = { ...names };
    if (!name || name === c.name) delete next[c.key];
    else next[c.key] = name;
    setNames(next);
    saveNames(next);
    if (keptKey(c.key)) {
      const updated = rules.map((r) => (r.key === c.key ? { ...r, name: next[c.key] ?? c.name } : r));
      setRules(updated);
      saveRules(updated);
    }
    setDraft(null);
  };

  const cats = result?.categories ?? [];
  const allKept = cats.length > 0 && cats.every((c) => keptKey(c.key));
  // These two buttons sit in the Suggested list, so they only touch the suggestions.
  const setAll = (on: boolean) => {
    const next = on
      ? [...rules, ...cats.filter((c) => !keptKey(c.key)).map((c) => ({ key: c.key, name: nameOf(c), q: c.q }))]
      : rules.filter((r) => !cats.some((c) => c.key === r.key));
    setRules(next);
    saveRules(next);
  };
  // One button opens every row in a list, or closes them all once they are all open.
  const foldAll = (keys: string[]) => setExpanded((e) => (keys.every((k) => e.includes(k)) ? e.filter((k) => !keys.includes(k)) : [...new Set([...e, ...keys])]));
  const flip = (key: string) => {
    if (draft?.key === key) setDraft(null); // closing a row drops a rename that wasn't saved
    setExpanded((e) => (e.includes(key) ? e.filter((k) => k !== key) : [...e, key]));
  };

  const toggle = (c: Category) => {
    const next = keptKey(c.key) ? rules.filter((r) => r.key !== c.key) : [...rules, { key: c.key, name: nameOf(c), q: c.q }];
    setRules(next);
    saveRules(next);
  };

  // Picks or drops a label you wrote, the same way as a suggested one.
  const toggleCustom = (d: CustomDef) => {
    const key = `custom:${d.id}`;
    const next = keptKey(key) ? rules.filter((r) => r.key !== key) : [...rules, { key, name: d.name, q: buildQuery(d) }];
    setRules(next);
    saveRules(next);
  };

  // A label you wrote starts out picked, and it takes priority over the suggested ones.
  const saveCustomRule = (def: CustomDef) => {
    const nextDefs = customs.some((c) => c.id === def.id) ? customs.map((c) => (c.id === def.id ? def : c)) : [...customs, def];
    setCustoms(nextDefs);
    saveCustom(nextDefs);
    const rule = { key: `custom:${def.id}`, name: def.name, q: buildQuery(def) };
    const nextRules = keptKey(rule.key) ? rules.map((r) => (r.key === rule.key ? rule : r)) : [...rules, rule];
    setRules(nextRules);
    saveRules(nextRules);
    setForm(null);
  };

  const removeCustom = (def: CustomDef) => {
    const nextDefs = customs.filter((c) => c.id !== def.id);
    setCustoms(nextDefs);
    saveCustom(nextDefs);
    const nextRules = rules.filter((r) => r.key !== `custom:${def.id}`);
    setRules(nextRules);
    saveRules(nextRules);
  };

  // Puts the last finished scan's suggestions back: on opening, and when a new scan is cancelled, paused, or fails.
  const showLast = () =>
    loadResult().then((r) => {
      if (!r) return false;
      setSample(r.got);
      setTotal(r.total);
      setScope(!!r.unlabeled);
      // Set directly rather than through setJunk, so this stays safe to call from the first effect.
      junk.current = r.toDelete ?? null;
      setJunkShown(r.toDelete ?? null);
      setResult(propose(r.got, undefined, r.groups ? groupOf(r.groups) : {}, junk.current));
      setGrouping(r.groups ? 'done' : 'idle');
      setScannedAt(r.savedAt);
      return true;
    });

  // After a scan, Claude gathers its company senders into broad groups (only their domains and names are sent). If it
  // fails or has nothing to group, the suggestions stay sender by sender, so a scan never breaks because of it.
  const group = async (got: MessageSummary[], total: number, unlabeled: boolean) => {
    const senders = sendersOf(got);
    if (!senders.length) return;
    const id = ++groupRun.current;
    setGrouping('busy');
    const res = await fetch('/api/scan/group', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ senders }) }).catch(() => null);
    if (res?.status === 401) return onSignedOut();
    const groups: Grouping | undefined = res?.ok ? (await res.json()).groups : undefined;
    if (id !== groupRun.current) return; // a newer scan started meanwhile, so this answer is about old mail
    if (!groups?.length) return setGrouping('failed');
    setResult(propose(got, undefined, groupOf(groups), junk.current));
    setGrouping('done');
    saveResult({ total, got, groups, unlabeled, toDelete: junk.current });
  };

  // A few failures in a row are usually just Gmail asking us to slow down, so each batch gets a few tries.
  const fetchBatch = async (batch: string[]): Promise<MessageSummary[]> => {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`/api/scan/batch?ids=${batch.join(',')}`).catch(() => null); // null: the connection dropped
      if (res?.status === 401) throw new SignedOut();
      if (res?.ok) { setWaiting(false); return (await res.json()).messages; }
      if (attempt >= 6) throw new Error(res ? await errorOf(res, 'The scan stopped early.') : OFFLINE);
      // Gmail's per-minute budget takes a while to refill, so wait quietly with a spinner and keep going.
      if (res?.status === 429) setWaiting(true);
      await new Promise((r) => setTimeout(r, res?.status === 429 ? 4000 * (attempt + 1) : 1500 * (attempt + 1)));
    }
  };

  const scan = async () => {
    groupRun.current++;
    setGrouping('idle');
    setPhase('scanning');
    setWaiting(false);
    setError('');
    setResult(null);
    setProgress({ done: 0, of: 0 });
    stop.current = false;
    pause.current = false;
    clearScan();
    setSaved(null);
    try {
      // Every scan first lists the mailbox (ids only, 500 at a time, up to 20,000), so a sample can be drawn from all of
      // it. Listing happens here rather than on the server, so the count climbs on screen instead of sitting at zero.
      // With the box checked, mail that already has one of this app's labels is left out, so the scan finds what's left.
      const unlabeled = onlyNew;
      setJunk(findJunk ? junkOpts : null);
      const q = unlabeled ? without((await countedLabels()).filter((l) => isOurs(l.name)).map((l) => l.name)) : '';
      const all = await gather(q, (found) => setProgress({ done: found, of: 0 }));
      if (!all.length) throw new Error(unlabeled ? 'All your mail already has a label from this app.' : 'No mail was found.');
      setTotal(all.length);
      setScope(unlabeled);
      let ids = all;
      if (size === 0) {
        // Reading everything is the one scan whose length isn't known up front, so it always asks, with the real count.
        if (!(await new Promise<boolean>((answer) => setLongAsk({ emails: all.length, answer })))) {
          setPhase('idle');
          showLast();
          return;
        }
      } else {
        ids = pickSample(all, size);
      }
      await read(ids, [], 0, all.length, size, unlabeled);
    } catch (e) {
      failScan(e);
    }
  };

  const failScan = (e: unknown) => {
    if (e instanceof SignedOut) return onSignedOut();
    setError(e instanceof Error ? e.message : 'The scan stopped early.');
    setPhase('idle');
    loadScan().then((s) => { if (s && s.next < s.ids.length) setSaved(s); });
    showLast();
  };

  // Reads the emails two batches at a time, from where `from` says. Progress is kept in the browser's database every so
  // often, when paused, and when something goes wrong, so a cut-off scan can carry on.
  const read = async (ids: string[], got: MessageSummary[], from: number, all: number, sz: number, unlabeled: boolean) => {
    const batches: string[][] = [];
    for (let i = 0; i < ids.length; i += BATCH) batches.push(ids.slice(i, i + BATCH));
    const finished = new Set<number>();
    for (let i = 0; i < Math.ceil(from / BATCH); i++) finished.add(i);
    const seen = new Set(got.map((m) => m.id));
    const began = Date.now();
    const had = got.length; // only what this run read counts toward its speed
    let next = finished.size;
    let failed = false;
    // Each save writes everything read so far, so big scans save less often to keep a phone smooth: every 500 emails, or every 2,000 past 10,000.
    const every = ids.length > 10000 ? 80 : 20;
    // The two workers can be at different batches, so only the unbroken run of finished ones counts as safely read.
    const state = () => {
      let safe = 0;
      while (finished.has(safe)) safe++;
      return { size: sz, total: all, ids, next: Math.min(safe * BATCH, ids.length), got, unlabeled, toDelete: junk.current };
    };
    live.current = state();
    setProgress({ done: state().next, of: ids.length });
    const worker = async () => {
      while (next < batches.length && !stop.current && !pause.current && !failed) {
        const at = next++;
        try {
          for (const m of await fetchBatch(batches[at])) {
            if (seen.has(m.id)) continue;
            seen.add(m.id);
            got.push(m);
          }
        } catch (e) {
          failed = true;
          throw e;
        }
        finished.add(at);
        setProgress({ done: got.length, of: ids.length });
        live.current = state();
        if (finished.size % every === 0) saveScan(live.current);
      }
    };
    try {
      await Promise.all([worker(), worker()]);
    } catch (e) {
      await saveScan(state());
      throw e;
    }
    if (pause.current) {
      await saveScan(state());
      setSaved({ ...state(), savedAt: Date.now() });
      setPhase('idle');
      showLast();
      return;
    }
    if (!got.length) throw new Error('No mail was read. Try again.');
    saveReadRate(got.length - had, Date.now() - began);
    saveResult({ total: all, got, unlabeled, toDelete: junk.current });
    clearScan();
    setSaved(null);
    live.current = null;
    setSample(got);
    setScannedAt(Date.now());
    setResult(propose(got, undefined, {}, junk.current));
    setPhase('done');
    group(got, all, unlabeled);
  };

  const resume = () => {
    if (!saved) return;
    groupRun.current++;
    setGrouping('idle');
    const s = saved;
    setSaved(null);
    setPhase('scanning');
    setWaiting(false);
    setError('');
    setResult(null);
    setSize(s.size);
    setTotal(s.total);
    setScope(!!s.unlabeled);
    setJunk(s.toDelete ?? null);
    stop.current = false;
    pause.current = false;
    read(s.ids, [...s.got], s.next, s.total, s.size, !!s.unlabeled).catch(failScan);
  };

  const startOver = () => {
    clearScan();
    setSaved(null);
  };

  // A label's share of what was scanned ranks the suggestions honestly; a whole-mailbox count from a sample would be a guess.
  const percent = (f: number) => (f < 0.01 ? 'Under 1%' : `${Math.round(f * 100)}%`);
  const cat = open?.kind === 'cat' ? result?.categories.find((c) => c.key === open.key) : undefined;
  const left = scanMinutes(progress.of - progress.done);

  // The list waits for Claude's groups, so it doesn't show one row per sender and then reshuffle a few seconds later.
  const thinking = phase === 'done' && grouping === 'busy';

  return (
    <section>
      {(phase !== 'done' || thinking) && (
        <div className={`card ${styles.hero}`}>
          {thinking ? (
            <>
              <h2 className="serif">Grouping Your Senders…</h2>
              <div className="progress"><div style={{ width: '100%' }} /></div>
              <p className="muted"><span className="spinner" />Claude is sorting companies into labels.</p>
            </>
          ) : phase === 'scanning' ? (
            <>
              {/* Until the sample is picked there is no total yet, so the heading says what it is doing instead. */}
              <h2 className="serif">{progress.of ? 'Scanning Mail…' : 'Scanning Mail for Samples…'}</h2>
              <div className="progress"><div style={{ width: `${progress.of ? (progress.done / progress.of) * 100 : 5}%` }} /></div>
              <p className="muted">
                {progress.of ? `${progress.done.toLocaleString()} of ${progress.of.toLocaleString()}${left >= 0.75 ? ` · ${minutesWords(left)} left` : ''}` : <><span className="spinner" />{progress.done ? `${progress.done.toLocaleString()} emails so far` : 'Starting…'}</>}
              </p>
              {waiting && <p className="muted"><span className="spinner" />Waiting on Gmail</p>}
              {/* The scan runs in this page, so it stops if the app is closed; what it read so far is saved and can be resumed. */}
              <p className={styles.lede}>Keep this screen open until it finishes. If you leave, you can pick up where it stopped.</p>
              {progress.of > 0 && (
                <div className={styles.sizes}>
                  <button className="btn btnSmall" onClick={() => { pause.current = true; }}>Pause</button>
                  {size === 0 && <button className="btn btnSmall" onClick={() => { stop.current = true; }}>Stop Here</button>}
                </div>
              )}
            </>
          ) : saved ? (
            // A cut-off scan comes first; a new one would throw it away, so that only happens through Start Over.
            <div>
              <h2 className="serif">Scan Not Finished</h2>
              <p className={styles.lede}>{saved.next.toLocaleString()} of {saved.ids.length.toLocaleString()} read. The rest takes {minutesWords(scanMinutes(saved.ids.length - saved.next))}.</p>
              <div className={styles.pair}>
                <button className="btn" onClick={() => setOverAsk(true)}>Start Over</button>
                <button className="btn btnPrimary" onClick={resume}>Resume</button>
              </div>
            </div>
          ) : (
            <>
              <div>
                <h2 className="serif">Find Your Labels</h2>
                <p className={styles.lede}>Nothing changes in Gmail.</p>
              </div>
              <div>
                <p className="eyebrow">Sample Size</p>
                <div className={styles.sizes}>
                  {SIZES.map(([label, s]) => <button key={s} className={`chip ${size === s ? 'chipOn' : ''}`} onClick={() => setSize(s)}>{label}</button>)}
                </div>
              </div>
              <Check
                checked={onlyNew}
                onChange={(on) => { setOnlyNew(on); saveFlag(SCAN_UNLABELED, on); }}
                title="Only Unlabeled Mail"
                note={onlyNew ? 'Skips mail that already has a label from this app' : 'Samples from all your mail'}
              />
              <Check
                checked={findJunk}
                onChange={(on) => { setFindJunk(on); saveFlag(SCAN_TO_DELETE, on); }}
                title="Suggest To Delete"
                note={findJunk ? 'Mail that looks safe to delete gets its own suggestion' : 'Every email goes in a topic label'}
              />
              {/* What counts as safe to delete. Starred and important mail is always left out, so that isn't a choice. */}
              {findJunk && (
                <div className={styles.junk}>
                  <p className="eyebrow">Older Than</p>
                  <div className={styles.sizes}>
                    {JUNK_AGES.map(([label, m]) => <button key={m} className={`chip ${junkOpts.months === m ? 'chipOn' : ''}`} onClick={() => pickJunk({ ...junkOpts, months: m })}>{label}</button>)}
                  </div>
                  <Check
                    checked={junkOpts.unreadOnly}
                    onChange={(on) => pickJunk({ ...junkOpts, unreadOnly: on })}
                    title="Unread Only"
                    note={junkOpts.unreadOnly ? 'Mail you opened stays in its topic label' : 'Opened mail can go in To Delete too'}
                  />
                  <DeleteSearch opts={junkOpts} onSearch={onSearch} />
                </div>
              )}
              <p className={styles.lede}>{size ? `Takes ${minutesWords(scanMinutes(size))}.` : 'Takes a few minutes. You\'ll see the exact time first.'}</p>
              {/* Opened again with Rescan, so there's a way back to the suggestions without scanning. */}
              {result ? (
                <div className={styles.pair}>
                  <button className="btn" onClick={() => setPhase('done')}>Cancel</button>
                  <button className="btn btnPrimary" onClick={scan}>Scan Sample</button>
                </div>
              ) : (
                <button className="btn btnPrimary btnWide" onClick={scan}>Scan Sample</button>
              )}
            </>
          )}
        </div>
      )}
      {error && <p className="error">{error}</p>}
      {/* Brings back the scan card, so a different sample size can be picked. These suggestions stay until the new scan starts. */}
      {phase === 'done' && !thinking && (
        <button className={`btn btnWide ${styles.rescan}`} onClick={() => { setPhase('idle'); window.scrollTo({ top: 0, behavior: 'smooth' }); }}><RescanIcon /> Rescan</button>
      )}

      <div className={styles.head}>
        <h3 className={`eyebrow ${styles.key}`}>Custom Labels<Info text="Make your own label, or start from a template in Starter Packs." /></h3>
        {customs.length > 0 && <FoldButton allOpen={customs.every((d) => expanded.includes(d.id))} onClick={() => foldAll(customs.map((d) => d.id))} />}
      </div>
      {customs.length > 0 && (
        <ul className={`card ${styles.list}`}>
          {customs.map((d) => {
            const isOpen = expanded.includes(d.id);
            return (
              <li key={d.id} className={keptKey(`custom:${d.id}`) ? styles.on : ''}>
                <button className={styles.main} aria-expanded={isOpen} onClick={() => flip(d.id)}>
                  <Blaze name={d.name} />
                  <span className={styles.text}><b>{d.name}</b><small>{describe(d)}</small></span>
                  <span className={`${styles.chev} ${isOpen ? styles.chevOpen : ''}`}><ChevronIcon /></span>
                </button>
                <button className={styles.keep} aria-pressed={keptKey(`custom:${d.id}`)} aria-label={`Pick ${d.name}`} onClick={() => toggleCustom(d)}><span><CheckIcon size={16} /></span></button>
                {isOpen && (
                  <div className={styles.panel}>
                    <div className={styles.actions}>
                      <button className="btn btnSoft btnSmall" onClick={() => setForm(d)}><PencilIcon /> Edit</button>
                      <button className="btn btnSoft btnSmall" onClick={() => onSearch(buildQuery(d))}>Search All</button>
                      <button className="btn btnBerry btnSmall" onClick={() => setDeleteAsk(d)}>Delete</button>
                    </div>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className={styles.tools}>
        <button className="btn" onClick={() => setForm('new')}><PlusIcon /> New Label</button>
        <button className="btn" onClick={() => setPacks(true)}><BoxIcon /> Starter Packs</button>
      </div>

      {result && !thinking && (
        <>
          <div className={styles.head}>
            <h3 className="eyebrow">Suggested <span className={styles.read}>· {result.sampleSize.toLocaleString()} of ~{total.toLocaleString()}{scope ? ' unlabeled' : ''}</span></h3>
            <span className={styles.bulk}>
              <button className="btn btnGhost btnSmall" onClick={() => setAll(!allKept)}>{allKept ? 'Deselect All' : 'Select All'}</button>
              <FoldButton allOpen={cats.every((c) => expanded.includes(c.key))} onClick={() => foldAll(cats.map((c) => c.key))} />
            </span>
          </div>
          {grouping === 'failed' && <p className={`muted ${styles.unfit}`}>Couldn&rsquo;t group senders, so these are one per sender.</p>}
          {/* An apply since this scan has labeled some of what's suggested, so the shares here are out of date. */}
          {appliedAt > scannedAt && phase === 'done' && <p className={`muted ${styles.unfit}`}>You&rsquo;ve applied labels since this scan. Rescan to see what&rsquo;s left.</p>}
          <ul className={`card ${styles.list}`}>
            {cats.map((c) => {
              const on = keptKey(c.key);
              const isOpen = expanded.includes(c.key);
              return (
                <li key={c.key} className={`${on ? styles.on : ''} ${c.kind === 'delete' ? styles.junkRow : ''}`}>
                  <button className={styles.main} aria-expanded={isOpen} onClick={() => flip(c.key)}>
                    <Blaze name={nameOf(c)} />
                    <span className={styles.text}><b>{nameOf(c)}</b><small>{percent(c.share)} of scanned mail</small></span>
                    <span className={`${styles.chev} ${isOpen ? styles.chevOpen : ''}`}><ChevronIcon /></span>
                  </button>
                  <button className={styles.keep} aria-pressed={on} aria-label={`Pick ${nameOf(c)}`} onClick={() => toggle(c)}><span><CheckIcon size={16} /></span></button>
                  {isOpen && (
                    <div className={styles.panel}>
                      {/* A group lists its companies, each a search of its own, so one can still be looked at (or labeled) alone. */}
                      {/* To Delete says what's in it, so you know why each email landed there before picking it. */}
                      {c.kind === 'delete' && junkShown && (
                        <div className={styles.junkWords}>
                          <p>Picking it puts them in To Delete, not in the labels below.</p>
                          <DeleteSearch opts={junkShown} />
                        </div>
                      )}
                      {c.parts ? (
                        <div className={styles.parts}>
                          {c.parts.map((p) => <button key={p.q} className="chip" onClick={() => onSearch(p.q)}>{p.name}<small>{p.count.toLocaleString()}</small></button>)}
                        </div>
                      ) : (
                        <p className="muted">{c.topSenders.join(' · ')}</p>
                      )}
                      {draft?.key === c.key ? (
                        <form className={styles.rename} onSubmit={(e) => { e.preventDefault(); rename(c, draft.value); }}>
                          <input className="field" autoFocus value={draft.value} maxLength={40} aria-label="Name" onChange={(e) => setDraft({ key: c.key, value: e.target.value })} />
                          <button type="button" className="btn btnSmall" onClick={() => setDraft(null)}>Cancel</button>
                          <button className="btn btnPrimary btnSmall">Save</button>
                        </form>
                      ) : (
                        <div className={styles.actions}>
                          {/* To Delete keeps its name, since that's the label Gmail cleanup works from. */}
                          {c.kind !== 'delete' && <button className="btn btnSoft btnSmall" onClick={() => setDraft({ key: c.key, value: nameOf(c) })}><PencilIcon /> Rename</button>}
                          <button className="btn btnSoft btnSmall" onClick={() => setOpen({ kind: 'cat', key: c.key })}>Show {c.count.toLocaleString()} {c.count === 1 ? 'Email' : 'Emails'}</button>
                          <button className="btn btnSoft btnSmall" onClick={() => onSearch(c.q)}>Search All</button>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {/* Mail no suggestion fits is a hint to make your own label for it. */}
          {result.unmatched > 0 && <p className={`muted ${styles.unfit}`}>{percent(result.unmatched / result.sampleSize)} of scanned mail fits no suggestion.</p>}
        </>
      )}

      {rules.length > 0 && (
        <>
          <div className={styles.spacer} />
          <div className={styles.next}>
            <b>{rules.length} Picked</b>
            <button className="btn btnPrimary btnSmall" onClick={onGoLabel}>Apply Them <ArrowIcon /></button>
          </div>
        </>
      )}

      {cat && (
        <Sheet title={`${nameOf(cat)} · ${cat.count.toLocaleString()}`} onClose={close}>
          <ul className={styles.emails}>
            {cat.ids.map((id) => {
              const m = byId.get(id)!;
              return (
                <li key={id}>
                  <button className={styles.mailRow} onClick={() => onOpenMail(m)}>
                    <Avatar name={m.fromName} size={36} />
                    <span className={styles.mail}>
                      <span className={styles.mailTop}><span className={styles.from}>{m.fromName}</span><span className="muted">{when(m.date)}</span></span>
                      <span className={styles.subject}>{m.subject}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </Sheet>
      )}

      {longAsk && (
        <Confirm
          title="Scan All Your Mail?"
          body={`Reading ${longAsk.emails.toLocaleString()} emails takes ${minutesWords(scanMinutes(longAsk.emails))}. Keep this screen open until it finishes. Nothing changes in Gmail.`}
          action="Start Scan"
          onCancel={() => { longAsk.answer(false); setLongAsk(null); }}
          onConfirm={() => { longAsk.answer(true); setLongAsk(null); }}
        />
      )}
      {deleteAsk && (
        <Confirm
          title={`Delete ${deleteAsk.name}?`}
          body="Forgets this label's conditions. Mail it already labeled keeps the label in Gmail; remove that on the Apply tab."
          action="Delete"
          tone="berry"
          onCancel={() => setDeleteAsk(null)}
          onConfirm={() => { const d = deleteAsk; setDeleteAsk(null); removeCustom(d); }}
        />
      )}
      {overAsk && (
        <Confirm
          title="Start Over?"
          body="Throws away what this scan has read so far. Nothing changes in Gmail."
          action="Start Over"
          tone="berry"
          onCancel={() => setOverAsk(false)}
          onConfirm={() => { setOverAsk(false); startOver(); }}
        />
      )}
      {packs && <Packs onClose={() => setPacks(false)} onPick={(d) => { setPacks(false); setForm(d); }} />}
      {form && <CustomRule initial={form === 'new' ? null : form} editing={form !== 'new' && customs.some((c) => c.id === form.id)} onSave={saveCustomRule} onClose={() => setForm(null)} onSignedOut={onSignedOut} />}
    </section>
  );
}

/** What To Delete targets, in words and as the exact Gmail search, so it's clear why any email would land there. */
function DeleteSearch({ opts, onSearch }: { opts: JunkOptions; onSearch?: (q: string) => void }) {
  const rule = toDeleteRule(opts);
  return (
    <div className={styles.deleteSearch}>
      <p className={styles.lede}>{rule.words}</p>
      <p className="eyebrow">Gmail Search</p>
      <p className={styles.query}>{rule.q}</p>
      {onSearch && <button className="btn btnSoft btnSmall" onClick={() => onSearch(rule.q)}>See Matching Mail</button>}
    </div>
  );
}
