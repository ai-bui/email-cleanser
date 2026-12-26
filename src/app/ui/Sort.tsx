'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Category, Proposal } from '@/lib/categorize';
import { DEFAULT_JUNK, applyMerges, joinQ, pickSample, propose, rootDomain, toDeleteRule, type JunkOptions, type ShortKind } from '@/lib/categorize';
import { groupOf, patternsOf, sendersOf, type Grouping, type Sorted } from '@/lib/group';
import { buildQuery, cleanName, describe, type CustomDef } from '@/lib/customRule';
import type { MessageSummary } from '@/lib/gmail';
import { Avatar, Blaze } from './art';
import { Confirm } from './Confirm';
import { CustomRule } from './CustomRule';
import { FoldButton } from './FoldButton';
import { Info } from './Info';
import { when } from './format';
import { ArrowIcon, BoxIcon, CheckIcon, ChevronIcon, CloseIcon, PencilIcon, PlusIcon, RescanIcon } from './icons';
import { Check } from './Check';
import { OFFLINE, SignedOut, countedLabels, errorOf, gather, isOurs, without } from './labeling';
import { minutesWords, saveReadRate, scanMinutes } from './pace';
import { Packs } from './Packs';
import { clearScan, loadResult, loadScan, saveResult, saveScan, updateResult, type SavedScan } from './scanStore';
import { useKeepAwake } from './useKeepAwake';
import { SCAN_TO_DELETE, SCAN_TO_DELETE_OPTIONS, SCAN_UNLABELED, loadSetting, saveSetting, loadCustom, loadFlag, loadLeave, loadMerges, loadNames, loadRules, loadRuns, saveCustom, saveFlag, saveLeave, saveMerges, saveNames, saveRules, type SavedRule } from './rules';
import { Sheet } from './Sheet';
import styles from './Sort.module.css';

// Google caps each account at 6,000 Gmail units a minute for this app, and reading an email costs 5, so 20 emails a
// second at most; past that, Gmail turns requests away until the minute clears. So the scan reads one batch at a time,
// on a steady beat of 15 a second, which leaves room for listing the mailbox (spent in the same minute) and for retries.
const BATCH = 25;
const PER_SECOND = 15;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Suggestions need a sender to make up about 1% of the sample (5 emails), which reading far more barely improves
// on, so every scan reads 500 emails drawn from the whole mailbox: under a minute, with no size to choose.
const SAMPLE = 500;

// A suggestion's emails, or one To Delete row's.
type Open = { kind: 'cat' | 'row'; key: string };

const JUNK_AGES: [string, number][] = [['1 Month', 1], ['3 Months', 3], ['6 Months', 6], ['1 Year', 12]];

export function Sort({ rev, dismiss, onSearch, onSignedOut, onKept, onGoLabel, onOpenMail }: { rev: number; dismiss: number; onSearch: (q: string) => void; onOpenMail: (m: MessageSummary) => void; onSignedOut: () => void; onKept: (n: number) => void; onGoLabel: () => void }) {
  const [phase, setPhase] = useState<'idle' | 'scanning' | 'done'>('idle');
  const [progress, setProgress] = useState({ done: 0, of: 0 });
  const [sample, setSample] = useState<MessageSummary[]>([]);
  const [onlyNew, setOnlyNew] = useState(true); // the checkbox: sample only mail this app hasn't labeled
  const [findJunk, setFindJunk] = useState(true); // the checkbox: suggest To Delete for mail that looks safe to delete
  const [junkOpen, setJunkOpen] = useState(false); // To Delete's choices are showing, rather than its one-line summary
  const [junkOpts, setJunkOpts] = useState<JunkOptions>(DEFAULT_JUNK); // what counts as safe to delete
  const junk = useRef<JunkOptions | null>(null); // the To Delete options of the scan on screen (or running), if it suggests one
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
  const [waiting, setWaiting] = useState(0); // which retry Gmail has made the scan wait for (0 for none), so a spinner shows instead of an error
  const [overAsk, setOverAsk] = useState(false);
  const [saved, setSaved] = useState<SavedScan | null>(null); // a scan that was cut off and can be carried on
  const [grouping, setGrouping] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle'); // Claude gathering senders into groups
  const [whyNot, setWhyNot] = useState(''); // what the server said when grouping failed
  const [scannedAt, setScannedAt] = useState(0); // when the suggestions on screen were made
  const [appliedAt, setAppliedAt] = useState(0); // the newest apply, which may have labeled what they suggest
  const [deleteAsk, setDeleteAsk] = useState<CustomDef | null>(null);
  const [merges, setMerges] = useState<Record<string, string>>({}); // suggestions merged into another row, by key
  const [fold, setFold] = useState<Category | null>(null); // the suggestion choosing which label to merge into
  const [mergedView, setMergedView] = useState<{ key: string; name: string } | null>(null); // the row whose merged-in labels are showing
  const [pullIn, setPullIn] = useState<{ key: string; name: string } | null>(null); // your own label choosing which suggestions to take in
  const [leave, setLeave] = useState<Record<string, string[]>>({}); // companies taken out of a group, by the group's key
  // Who To Delete's real search catches across the whole mailbox (the first couple hundred matches), since the scan's
  // 500 emails miss senders the search still reaches. Null until it arrives; a failure keeps the scan's own list.
  const [realSenders, setRealSenders] = useState<{ d: string; name: string; count: number }[] | null>(null);
  const [realBusy, setRealBusy] = useState(false);
  const [typedSender, setTypedSender] = useState(''); // a sender typed into the To Delete leave-out sheet
  const [leaveDelete, setLeaveDelete] = useState(false); // choosing senders to keep out of To Delete
  const [leaveView, setLeaveView] = useState<string | null>(null); // the group whose companies are showing
  const [mergeAsk, setMergeAsk] = useState<{ src: Category; target: { key: string; name: string } } | null>(null);
  useKeepAwake(phase === 'scanning');
  const pause = useRef(false);
  const groupRun = useRef(0); // lets a new scan ignore a grouping answer for the one before it
  const live = useRef<Omit<SavedScan, 'savedAt'> | null>(null); // what the running scan would save right now
  // What Claude found for the scan on screen, and the To Delete rows switched off. A ref, since the scan's async steps read it.
  const found = useRef<{ groups?: Grouping; keep: string[]; kinds: ShortKind[]; dropped: string[] }>({ keep: [], kinds: [], dropped: [] });
  const byId = useMemo(() => new Map(sample.map((m) => [m.id, m])), [sample]);

  useEffect(() => {
    setRules(loadRules());
    setNames(loadNames());
    setMerges(loadMerges());
    setLeave(loadLeave());
    setCustoms(loadCustom());
    setOnlyNew(loadFlag(SCAN_UNLABELED, true));
    setFindJunk(loadFlag(SCAN_TO_DELETE, true));
    setJunkOpts(loadSetting(SCAN_TO_DELETE_OPTIONS, DEFAULT_JUNK));
    // The last finished scan's suggestions come back; a cut-off scan, if there is one, shows above them.
    Promise.all([loadScan(), showLast()]).then(([s, had]) => {
      if (s && s.next < s.ids.length) setSaved(s);
      else if (had) setPhase('done');
    });
    // Only on first load: showLast is remade every render, and running this again would undo what's on screen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  // Which company sent an email in the scan, for taking one sender out of a row that lists no companies.
  const domainFor = (id: string) => { const m = byId.get(id); return m ? rootDomain(m.fromAddress) : ''; };

  // Merged suggestions have left the list, and their mail counts under the row they joined (`into` says what joined each).
  const { cats, into } = applyMerges(result?.categories ?? [], merges, nameOf, customs.map((d) => `custom:${d.id}`), leave, domainFor);
  const customQ = (d: CustomDef) => joinQ([buildQuery(d), ...(into.get(`custom:${d.id}`) ?? []).map((m) => m.q)]);

  // Rewrites the picks a merge touched: a pick that joined another row goes, and the row it joined carries both searches.
  const refreshPicks = (next: Record<string, string>, touched: string[], nextLeave = leave) => {
    const view = applyMerges(result?.categories ?? [], next, nameOf, customs.map((d) => `custom:${d.id}`), nextLeave, domainFor);
    const catQ = new Map(view.cats.map((c) => [c.key, c.q]));
    const joined = new Set([...view.into.values()].flat().map((m) => m.key));
    const picks = loadRules().flatMap((r) => {
      if (joined.has(r.key)) return [];
      if (!touched.includes(r.key)) return [r];
      const d = customs.find((x) => `custom:${x.id}` === r.key);
      const want = d ? joinQ([buildQuery(d), ...(view.into.get(r.key) ?? []).map((m) => m.q)]) : catQ.get(r.key);
      return [want ? { ...r, q: want } : r];
    });
    saveRules(picks);
    setRules(picks);
  };

  const doMerge = (src: Category, target: { key: string; name: string }) => {
    const next = { ...merges };
    for (const [k, t] of Object.entries(next)) if (t === src.key) next[k] = target.key; // what joined it follows it
    next[src.key] = target.key;
    setMerges(next);
    saveMerges(next);
    // A picked suggestion carries its pick to the row it joined.
    if (keptKey(src.key) && !keptKey(target.key)) saveRules([...loadRules(), { key: target.key, name: target.name, q: '' }]);
    refreshPicks(next, [src.key, target.key]);
  };

  // Asks Gmail for the emails To Delete's search matches, a page at a time, and tallies their senders.
  const loadRealSenders = async (q: string) => {
    setRealBusy(true);
    const tally = new Map<string, { name: string; count: number }>();
    let page = '';
    try {
      for (let i = 0; i < 8; i++) {
        const params = new URLSearchParams({ q });
        if (page) params.set('page', page);
        const res = await fetch(`/api/messages?${params}`);
        if (res.status === 401) { setRealBusy(false); return onSignedOut(); }
        if (!res.ok) break;
        const j = (await res.json()) as { messages: { fromName: string; fromAddress: string }[]; nextPageToken?: string };
        for (const m of j.messages) {
          const d = rootDomain(m.fromAddress);
          const cur = tally.get(d) ?? { name: m.fromName, count: 0 };
          cur.count++;
          tally.set(d, cur);
        }
        setRealSenders([...tally].map(([d, v]) => ({ d, ...v })));
        if (!j.nextPageToken) break;
        page = j.nextPageToken;
      }
    } catch { /* offline: the list from the scan stays */ }
    setRealBusy(false);
  };

  // Takes a company out of a group (or puts it back). A picked group's saved search follows.
  const setLeft = (key: string, q: string, out: boolean) => {
    const now = leave[key] ?? [];
    const next = { ...leave, [key]: out ? [...new Set([...now, q])] : now.filter((x) => x !== q) };
    setLeave(next);
    saveLeave(next);
    if (key === 'delete') return remake(sample); // To Delete is made from the scan again, skipping these senders
    refreshPicks(merges, [key], next);
  };

  const undoMerge = (srcKey: string) => {
    const next = { ...merges };
    const target = next[srcKey];
    delete next[srcKey];
    setMerges(next);
    saveMerges(next);
    refreshPicks(next, [target]);
  };

  // "2 merged in" under a row's name: tapping it lists what joined, each with its own Undo. A span rather than a button,
  // since it sits inside the row's button, so its tap is kept from also opening the row.
  const mergedLink = (key: string, name: string) => {
    const count = into.get(key)?.length ?? 0;
    if (!count) return null;
    return <> · <span role="button" className={styles.mergedLink} onClick={(e) => { e.stopPropagation(); setMergedView({ key, name }); }}>{count} merged in</span></>;
  };

  // What joined a row, as chips that undo the merge when tapped.
  const mergedChips = (key: string) => {
    const list = into.get(key);
    if (!list?.length) return null;
    return (
      <>
        <h4 className={`eyebrow ${styles.panelHead}`}>Merged In · Tap To Undo</h4>
        <div className={styles.parts}>
          {list.map((m) => <button key={m.key} className="chip" aria-label={`Undo merge of ${m.name}`} onClick={() => undoMerge(m.key)}>{m.name}<small>{m.count.toLocaleString()}</small><CloseIcon /></button>)}
        </div>
      </>
    );
  };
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
    const next = keptKey(key) ? rules.filter((r) => r.key !== key) : [...rules, { key, name: d.name, q: customQ(d) }];
    setRules(next);
    saveRules(next);
  };

  // A label you wrote starts out picked, and it takes priority over the suggested ones.
  const saveCustomRule = (def: CustomDef) => {
    const nextDefs = customs.some((c) => c.id === def.id) ? customs.map((c) => (c.id === def.id ? def : c)) : [...customs, def];
    setCustoms(nextDefs);
    saveCustom(nextDefs);
    const rule = { key: `custom:${def.id}`, name: def.name, q: customQ(def) };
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
      junk.current = r.toDelete ?? null;
      found.current = { groups: r.groups, keep: r.keep ?? [], kinds: r.kinds ?? [], dropped: r.dropped ?? [] };
      remake(r.got);
      setGrouping(r.groups ? 'done' : 'idle');
      setScannedAt(r.savedAt);
      return true;
    });

  // Makes the suggestions from a sample with what Claude found and the To Delete rows switched off.
  const remake = (got: MessageSummary[]) => {
    const f = found.current;
    const p = propose(got, undefined, f.groups ? groupOf(f.groups) : {}, junk.current && { opts: junk.current, keep: [...(loadLeave().delete ?? []), ...f.keep], kinds: f.kinds, dropped: f.dropped });
    setResult(p);
    syncDelete(p);
  };

  // A picked To Delete carries the search it had when picked, so it follows the rows as they're switched on and off. With
  // every row off there's nothing to label, so the pick goes.
  const syncDelete = (p: Proposal) => {
    const d = p.categories.find((c) => c.kind === 'delete');
    const saved = loadRules();
    if (!d || !saved.some((r) => r.key === 'delete')) return;
    const next = d.q ? saved.map((r) => (r.key === 'delete' ? { ...r, q: d.q } : r)) : saved.filter((r) => r.key !== 'delete');
    saveRules(next);
    setRules(next);
  };

  const toggleRow = (key: string) => {
    const f = found.current;
    f.dropped = f.dropped.includes(key) ? f.dropped.filter((k) => k !== key) : [...f.dropped, key];
    remake(sample);
    updateResult({ dropped: f.dropped });
  };

  // After a scan, Claude gathers its company senders into broad groups, and finds short-lived mail and senders to keep
  // for To Delete (it gets sender names and domains, and subject patterns with numbers blanked out). If it fails, the
  // suggestions stay sender by sender and To Delete keeps to promotions, so a scan never breaks because of it.
  const group = async (got: MessageSummary[], total: number, unlabeled: boolean) => {
    const senders = sendersOf(got);
    if (!senders.length) return;
    const id = ++groupRun.current;
    setGrouping('busy');
    const res = await fetch('/api/scan/group', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ senders, patterns: patternsOf(got) }) }).catch(() => null);
    if (res?.status === 401) return onSignedOut();
    const body = res ? await res.json().catch(() => undefined) : undefined;
    const answer: Sorted | undefined = res?.ok ? body : undefined;
    setWhyNot(!res ? OFFLINE : res.ok ? 'Claude found no groups in this sample.' : typeof body?.reason === 'string' ? body.reason : `Error ${res.status}`);
    if (id !== groupRun.current) return; // a newer scan started meanwhile, so this answer is about old mail
    if (!answer) return setGrouping('failed');
    const { groups = [], keep = [], kinds = [] } = answer;
    found.current = { ...found.current, groups, keep, kinds };
    remake(got);
    setGrouping(groups.length ? 'done' : 'failed');
    saveResult({ total, got, groups, keep, kinds, dropped: found.current.dropped, unlabeled, toDelete: junk.current });
  };

  // A few failures in a row are usually just Gmail asking us to slow down, so each batch gets a few tries.
  // The server sends back the emails it read and names the ones Gmail turned away (`missed`); only those are asked for
  // again after a short wait, so a busy moment never costs a whole batch twice.
  const fetchBatch = async (batch: string[]): Promise<MessageSummary[]> => {
    const out: MessageSummary[] = [];
    let want = batch;
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`/api/scan/batch?ids=${want.join(',')}`).catch(() => null); // null: the connection dropped
      if (res?.status === 401) throw new SignedOut();
      if (res?.ok) {
        const j: { messages: MessageSummary[]; missed?: string[] } = await res.json();
        out.push(...j.messages);
        want = j.missed ?? [];
        if (!want.length) { setWaiting(0); return out; }
        setWaiting(attempt + 1);
      }
      if (attempt >= 8) throw new Error(res && !res.ok ? await errorOf(res, 'The scan stopped early.') : res ? 'Gmail is busy. Wait a minute, then resume.' : OFFLINE);
      await sleep(1500 * (attempt + 1));
    }
  };

  const scan = async () => {
    groupRun.current++;
    setGrouping('idle');
    setPhase('scanning');
    setWaiting(0);
    setError('');
    setResult(null);
    setProgress({ done: 0, of: 0 });
    pause.current = false;
    clearScan();
    setSaved(null);
    try {
      // Every scan first lists the mailbox (ids only, 500 at a time, up to the newest 100,000), so a sample can be drawn from all of
      // it. Listing happens here rather than on the server, so the count climbs on screen instead of sitting at zero.
      // With the box checked, mail that already has one of this app's labels is left out, so the scan finds what's left.
      const unlabeled = onlyNew;
      junk.current = findJunk ? junkOpts : null;
      const q = unlabeled ? without((await countedLabels()).filter((l) => isOurs(l.name)).map((l) => l.name)) : '';
      const all = await gather(q, (found) => setProgress({ done: found, of: 0 }));
      if (!all.length) throw new Error(unlabeled ? 'All your mail already has a label from this app.' : 'No mail was found.');
      await read(pickSample(all, SAMPLE), [], 0, all.length, SAMPLE, unlabeled);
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
    // Rounded down, so a batch only partly read before (or read in a different size) is read again rather than skipped.
    for (let i = 0; i < Math.floor(from / BATCH); i++) finished.add(i);
    const seen = new Set(got.map((m) => m.id));
    const began = Date.now();
    const had = got.length; // only what this run read counts toward its speed
    let next = finished.size;
    let failed = false;
    // Each save writes everything read so far, so big scans save less often to keep a phone smooth: every 500 emails, or every 2,000 past 10,000.
    const every = ids.length > 10000 ? 80 : 20;
    // Only the unbroken run of finished batches counts as safely read.
    const state = () => {
      let safe = 0;
      while (finished.has(safe)) safe++;
      return { size: sz, total: all, ids, next: Math.min(safe * BATCH, ids.length), got, unlabeled, toDelete: junk.current };
    };
    live.current = state();
    setProgress({ done: state().next, of: ids.length });
    // A batch waits for its start time on a steady beat. Being turned away doesn't slow the beat: the few emails Gmail
    // refuses are asked for again after a short wait, which costs far less than slowing every batch after them.
    const gap = (BATCH / PER_SECOND) * 1000;
    let beat = Date.now();
    const worker = async () => {
      while (next < batches.length && !pause.current && !failed) {
        const at = next++;
        const start = Math.max(beat, Date.now());
        beat = start + gap;
        await sleep(start - Date.now());
        if (pause.current) break; // paused during the wait: this batch was never read, so it is read on resume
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
      await worker();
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
    found.current = { keep: [], kinds: [], dropped: [] };
    remake(got);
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
    setWaiting(0);
    setError('');
    setResult(null);
    junk.current = s.toDelete ?? null;
    pause.current = false;
    read(s.ids, [...s.got], s.next, s.total, s.size, !!s.unlabeled).catch(failScan);
  };

  const startOver = () => {
    clearScan();
    setSaved(null);
  };

  // A label's share of what was scanned ranks the suggestions honestly; a whole-mailbox count from a sample would be a guess.
  const percent = (f: number) => (f < 0.01 ? 'Under 1%' : `${Math.round(f * 100)}%`);
  const cat = open?.kind === 'cat' ? cats.find((c) => c.key === open.key) : undefined;
  // The busiest few senders among some scanned emails, so a To Delete row says who it's taking mail from.
  const fromWho = (ids: string[]) => {
    const tally = new Map<string, number>();
    for (const id of ids) { const n = byId.get(id)?.fromName; if (n) tally.set(n, (tally.get(n) ?? 0) + 1); }
    const top = [...tally].sort((x, y) => y[1] - x[1]);
    return top.slice(0, 3).map(([n]) => n).join(', ') + (top.length > 3 ? `, and ${top.length - 3} more` : '');
  };
  const row = open?.kind === 'row' ? result?.categories.find((c) => c.kind === 'delete')?.rows?.find((r) => r.key === open.key) : undefined;
  // The emails a sheet lists: a whole suggestion's, or one To Delete row's.
  const listing = cat ? { title: nameOf(cat), ids: cat.ids } : row ? { title: row.name, ids: row.ids } : undefined;
  const left = scanMinutes(progress.of - progress.done);

  // The list waits for Claude's groups, so it doesn't show one row per sender and then reshuffle a few seconds later.
  const thinking = phase === 'done' && grouping === 'busy';

  return (
    <section>
      {(phase !== 'done' || thinking) && (
        <div className={`card ${styles.hero}`}>
          {thinking ? (
            <>
              <h2 className="serif">Sorting Your Emails…</h2>
              <div className="progress"><div style={{ width: '100%' }} /></div>
              <p className="muted"><span className="spinner" />Claude is sorting your emails into labels.</p>
            </>
          ) : phase === 'scanning' ? (
            <>
              {/* Until the sample is picked there is no total yet, so the heading says what it is doing instead. */}
              <h2 className="serif">{progress.of ? 'Scanning Samples…' : 'Scanning Mail for Samples…'}</h2>
              <div className="progress"><div style={{ width: `${progress.of ? (progress.done / progress.of) * 100 : 5}%` }} /></div>
              <p className="muted">
                {progress.of ? `${progress.done.toLocaleString()} of ${progress.of.toLocaleString()}${left >= 0.75 ? ` · ${minutesWords(left)} left` : ''}` : <><span className="spinner" />{progress.done ? `${progress.done.toLocaleString()} emails so far` : 'Starting…'}</>}
              </p>
              {waiting > 0 && <p className="muted"><span className="spinner" />Waiting on Gmail{waiting > 1 ? ` · try ${waiting}` : ''}</p>}
              {/* The scan runs in this page, so it stops if the app is closed; what it read so far is saved and can be resumed. */}
              <p className={styles.lede}>Keep this screen open until it finishes. If you leave, you can pick up where it stopped.</p>
              {progress.of > 0 && (
                <div className={styles.sizes}>
                  <button className="btn btnSmall" onClick={() => { pause.current = true; }}>Pause</button>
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
              {/* What counts as safe to delete, folded to one line; the choices and the exact search open only when wanted.
                  Starred and important mail is always left out, so that isn't a choice. */}
              {findJunk && (
                <div className={styles.junk}>
                  <button className={styles.junkToggle} aria-expanded={junkOpen} onClick={() => setJunkOpen((o) => !o)}>
                    <span>{toDeleteRule(junkOpts).brief}</span>
                    <span className={styles.junkChange}>Change<span className={`${styles.chev} ${junkOpen ? styles.chevOpen : ''}`}><ChevronIcon /></span></span>
                  </button>
                  {junkOpen && (
                    <>
                      <p className="eyebrow">Older Than</p>
                      <div className={styles.sizes}>
                        {JUNK_AGES.map(([label, m]) => <button key={m} className={`chip ${junkOpts.months === m ? 'chipOn' : ''}`} onClick={() => pickJunk({ ...junkOpts, months: m })}>{label}</button>)}
                      </div>
                      <Check
                        checked={junkOpts.unreadOnly}
                        onChange={(on) => pickJunk({ ...junkOpts, unreadOnly: on })}
                        title="Unread Only"
                        note={junkOpts.unreadOnly ? 'Promotions you opened stay in their topic label' : 'Opened promotions can go in To Delete too'}
                      />
                      <DeleteSearch words={toDeleteRule(junkOpts).words} q={toDeleteRule(junkOpts).q} onSearch={onSearch} />
                    </>
                  )}
                </div>
              )}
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
      {/* Brings back the scan card, so a new scan can be run. These suggestions stay until it starts. */}
      {phase === 'done' && !thinking && (
        <button className={`btn btnSoft btnWide ${styles.rescan}`} onClick={() => { setPhase('idle'); window.scrollTo({ top: 0, behavior: 'smooth' }); }}><RescanIcon /> Rescan</button>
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
                  <span className={styles.text}><b>{d.name}</b><small>{describe(d)}{mergedLink(`custom:${d.id}`, d.name)}</small></span>
                  <span className={`${styles.chev} ${isOpen ? styles.chevOpen : ''}`}><ChevronIcon /></span>
                </button>
                <button className={styles.keep} aria-pressed={keptKey(`custom:${d.id}`)} aria-label={`Pick ${d.name}`} onClick={() => toggleCustom(d)}><span><CheckIcon size={16} /></span></button>
                {isOpen && (
                  <div className={styles.panel}>
                    {mergedChips(`custom:${d.id}`)}
                    <div className={styles.actions}>
                      <button className="btn btnSoft btnSmall" onClick={() => setForm(d)}><PencilIcon /> Edit</button>
                      <button className="btn btnSoft btnSmall" onClick={() => onSearch(buildQuery(d))}>Search All</button>
                      <button className="btn btnSoft btnSmall" onClick={() => setPullIn({ key: `custom:${d.id}`, name: d.name })}>Merge In…</button>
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
        <button className="btn btnSoft" onClick={() => setForm('new')}><PlusIcon /> New Label</button>
        <button className="btn btnSoft" onClick={() => setPacks(true)}><BoxIcon /> Starter Packs</button>
      </div>

      {result && !thinking && (
        <>
          <div className={styles.head}>
            <h3 className="eyebrow">Suggested <span className={styles.read}>· {result.sampleSize.toLocaleString()} scanned</span></h3>
            <span className={styles.bulk}>
              <button className="btn btnGhost btnSmall" onClick={() => setAll(!allKept)}>{allKept ? 'Deselect All' : 'Select All'}</button>
              <FoldButton allOpen={cats.every((c) => expanded.includes(c.key))} onClick={() => foldAll(cats.map((c) => c.key))} />
            </span>
          </div>
          {grouping === 'failed' && <p className={`muted ${styles.unfit}`}>Couldn&rsquo;t group senders, so these are one per sender.{whyNot && <><br />{whyNot}</>}</p>}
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
                    <span className={styles.text}><b>{nameOf(c)}</b><small>{percent(c.share)} of scanned mail{mergedLink(c.key, nameOf(c))}</small></span>
                    <span className={`${styles.chev} ${isOpen ? styles.chevOpen : ''}`}><ChevronIcon /></span>
                  </button>
                  <button className={styles.keep} aria-pressed={on} disabled={!c.q} aria-label={`Pick ${nameOf(c)}`} onClick={() => toggle(c)}><span><CheckIcon size={16} /></span></button>
                  {isOpen && (
                    <div className={styles.panel}>
                      {/* A group lists its companies, each a search of its own, so one can still be looked at (or labeled) alone. */}
                      {/* To Delete says what's in it, so you know why each email landed there before picking it. */}
                      {/* To Delete as rows, one per kind of mail, so it's plain what's in it; each can be switched off. */}
                      {c.kind === 'delete' && c.rows && (
                        <div className={styles.junkWords}>
                          <p>Only the rows switched on go in To Delete. Tap a row to see its emails.</p>
                          <ul className={styles.junkRows}>
                            {c.rows.map((row) => (
                              <li key={row.key} className={row.on ? '' : styles.rowOff}>
                                <button className={styles.rowMain} onClick={() => setOpen({ kind: 'row', key: row.key })}>
                                  <b>{row.name}</b>
                                  <small>{row.count.toLocaleString()} {row.count === 1 ? 'email' : 'emails'}{fromWho(row.ids) ? ` · from ${fromWho(row.ids)}` : ''}</small>
                                  {row.example && <small>“{row.example}”</small>}
                                </button>
                                <button className={styles.switch} role="switch" aria-checked={row.on} aria-label={`Include ${row.name}`} onClick={() => toggleRow(row.key)}><span /></button>
                              </li>
                            ))}
                          </ul>
                          {c.q && <DeleteSearch q={c.q} />}
                          <div className={styles.parts}>
                            <button className="chip" onClick={() => { setLeaveDelete(true); setRealSenders(null); if (c.q) void loadRealSenders(c.q); }}>Leave Senders Out…</button>
                          </div>
                          {!!leave.delete?.length && (
                            <>
                              <h4 className={`eyebrow ${styles.panelHead}`}>Left Out · Tap To Put Back</h4>
                              <div className={styles.parts}>
                                {leave.delete.map((d) => <button key={d} className="chip" aria-label={`Put back ${d}`} onClick={() => setLeft('delete', d, false)}>{d}<CloseIcon /></button>)}
                              </div>
                            </>
                          )}
                        </div>
                      )}
                      {c.kind === 'delete' ? null : c.parts ? (
                        <>
                        <h4 className={`eyebrow ${styles.panelHead}`}>Companies</h4>
                        <div className={styles.parts}>
                          {c.parts.map((p) => <button key={p.q} className="chip" onClick={() => onSearch(p.q)}>{p.name}<small>{p.count.toLocaleString()}</small></button>)}
                          <button className="chip" onClick={() => setLeaveView(c.key)}>Leave Out…</button>
                        </div>
                        {!!c.left?.length && (
                          <>
                            <h4 className={`eyebrow ${styles.panelHead}`}>Left Out · Tap To Put Back</h4>
                            <div className={styles.parts}>
                              {c.left.map((p) => <button key={p.q} className="chip" aria-label={`Put back ${p.name}`} onClick={() => setLeft(c.key, p.q, false)}>{p.name}<small>{p.count.toLocaleString()}</small><CloseIcon /></button>)}
                            </div>
                          </>
                        )}
                        </>
                      ) : (
                        <>
                          <h4 className={`eyebrow ${styles.panelHead}`}>Mostly From</h4>
                          <p className="muted">{c.topSenders.join(' · ')}</p>
                          {c.kind !== 'sender' && (
                            <div className={styles.parts}>
                              <button className="chip" onClick={() => setLeaveView(c.key)}>Leave Out…</button>
                            </div>
                          )}
                          {!!c.left?.length && (
                            <>
                              <h4 className={`eyebrow ${styles.panelHead}`}>Left Out · Tap To Put Back</h4>
                              <div className={styles.parts}>
                                {c.left.map((p) => <button key={p.q} className="chip" aria-label={`Put back ${p.name}`} onClick={() => setLeft(c.key, p.q, false)}>{p.name}<CloseIcon /></button>)}
                              </div>
                            </>
                          )}
                        </>
                      )}
                      {c.kind !== 'delete' && mergedChips(c.key)}
                      {draft?.key === c.key ? (
                        <form className={styles.rename} onSubmit={(e) => { e.preventDefault(); rename(c, draft.value); }}>
                          <input className="field" autoFocus value={draft.value} maxLength={40} aria-label="Name" onChange={(e) => setDraft({ key: c.key, value: e.target.value })} />
                          <button type="button" className="btn btnSmall" onClick={() => setDraft(null)}>Cancel</button>
                          <button className="btn btnPrimary btnSmall">Save</button>
                        </form>
                      ) : (
                        <div className={styles.actions}>
                          {/* To Delete keeps its name, since that's the label Gmail cleanup works from. */}
                          <button className="btn btnSoft btnSmall" onClick={() => setOpen({ kind: 'cat', key: c.key })}>Show {c.count.toLocaleString()} {c.count === 1 ? 'Email' : 'Emails'}</button>
                          <button className="btn btnSoft btnSmall" onClick={() => onSearch(c.q)}>Search All</button>
                          {c.kind !== 'delete' && <button className="btn btnSoft btnSmall" onClick={() => setDraft({ key: c.key, value: nameOf(c) })}><PencilIcon /> Rename</button>}
                          {c.kind !== 'delete' && <button className="btn btnSoft btnSmall" onClick={() => setFold(c)}>Merge Into…</button>}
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

      {listing && (
        <Sheet title={`${listing.title} · ${listing.ids.length.toLocaleString()}`} onClose={close}>
          <ul className={styles.emails}>
            {listing.ids.map((id) => {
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

      {fold && (() => {
        const c = fold;
        // Your own labels first, then the other suggestions on the list.
        const choices = [...customs.map((d) => ({ key: `custom:${d.id}`, name: d.name })), ...cats.filter((x) => x.kind !== 'delete' && x.key !== c.key).map((x) => ({ key: x.key, name: nameOf(x) }))];
        return (
          <Sheet title="Merge Into Another Label" onClose={() => setFold(null)}>
            <p className={`muted ${styles.foldNote}`}>Mail from <b>{nameOf(c)}</b> goes under the label you pick, and {nameOf(c)} leaves this list. You&rsquo;ll be asked to confirm.</p>
            <ul className={styles.foldList}>
              {choices.map((t) => (
                <li key={t.key}><button onClick={() => { setFold(null); setMergeAsk({ src: c, target: t }); }}><Blaze name={t.name} size={12} /><span>{t.name}</span></button></li>
              ))}
            </ul>
            {!choices.length && <p className="muted">No other labels yet. Make another label first, then merge this one into it.</p>}
          </Sheet>
        );
      })()}
      {leaveDelete && (() => {
        const tally = new Map<string, { name: string; count: number }>();
        for (const id of cats.find((x) => x.kind === 'delete')?.ids ?? []) {
          const m = byId.get(id);
          if (!m) continue;
          const d = rootDomain(m.fromAddress);
          const cur = tally.get(d) ?? { name: m.fromName, count: 0 };
          cur.count++;
          tally.set(d, cur);
        }
        // What Gmail says the search catches comes first; senders the scan saw fill in what it hasn't reached yet.
        const out = new Set(leave.delete ?? []);
        const all = new Map<string, { name: string; count: number }>(tally);
        for (const r of realSenders ?? []) if (!out.has(r.d)) all.set(r.d, { name: r.name, count: Math.max(r.count, all.get(r.d)?.count ?? 0) });
        const senders = [...all].sort((a, b) => a[1].name.localeCompare(b[1].name, undefined, { sensitivity: 'base' }));
        return (
          <Sheet title="Leave Senders Out Of To Delete" onClose={() => setLeaveDelete(false)}>
            <form className={styles.rename} onSubmit={(e) => {
              e.preventDefault();
              // An address or a website both mean the company: ann@news.gap.com and www.gap.com become gap.com.
              const d = typedSender.trim().toLowerCase().replace(/^.*@/, '').replace(/^https?:\/\//, '').replace(/[/?#].*$/, '');
              if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d)) return;
              setLeft('delete', rootDomain(`x@${d}`), true);
              setTypedSender('');
            }}>
              <input className="field" value={typedSender} maxLength={80} placeholder="Sender or website, like gap.com" aria-label="Sender to leave out" autoCapitalize="none" autoCorrect="off" onChange={(e) => setTypedSender(e.target.value)} />
              <button className="btn btnPrimary btnSmall">Add</button>
            </form>
            <p className={`muted ${styles.foldNote}`}>Or tap a sender below. You can put either back anytime.</p>
            <ul className={styles.foldList}>
              {senders.map(([d, v]) => (
                <li key={d}><button onClick={() => { setLeft('delete', d, true); if (senders.length <= 1) setLeaveDelete(false); }}><span>{v.name}<small className="muted"> · {v.count.toLocaleString()}</small></span></button></li>
              ))}
            </ul>
            {realBusy && <p className="muted">Checking Gmail for more senders…</p>}
            {!senders.length && !realBusy && <p className="muted">No senders left to take out.</p>}
          </Sheet>
        );
      })()}
      {leaveView && (() => {
        const c = cats.find((x) => x.key === leaveView);
        // A group lists its companies; any other row lists the senders of its scanned emails.
        const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' });
        const choices = [...(c?.parts ?? [])].sort(byName).concat(c?.parts ? [] : (() => {
          const t = new Map<string, { name: string; q: string; count: number }>();
          for (const id of c?.ids ?? []) { const m = byId.get(id); if (!m) continue; const q = `from:${rootDomain(m.fromAddress)}`; const cur = t.get(q) ?? { name: m.fromName, q, count: 0 }; cur.count++; t.set(q, cur); }
          return [...t.values()].sort(byName);
        })());
        return (
          <Sheet title={`Leave Out Of ${c ? nameOf(c) : 'Label'}`} onClose={() => setLeaveView(null)}>
            <p className={`muted ${styles.foldNote}`}>Tap a company to keep it out of this label. You can put it back anytime.</p>
            <ul className={styles.foldList}>
              {choices.map((p) => (
                <li key={p.q}><button onClick={() => { setLeft(leaveView, p.q, true); if (choices.length <= 1) setLeaveView(null); }}><span>{p.name}<small className="muted"> · {p.count.toLocaleString()}</small></span></button></li>
              ))}
            </ul>
            {!choices.length && <p className="muted">Nothing left to take out.</p>}
          </Sheet>
        );
      })()}
      {pullIn && (
        <Sheet title={`Merge Into ${pullIn.name}`} onClose={() => setPullIn(null)}>
          <p className={`muted ${styles.foldNote}`}>Pick a suggestion to fold under <b>{pullIn.name}</b>. You&rsquo;ll be asked to confirm.</p>
          <ul className={styles.foldList}>
            {cats.filter((x) => x.kind !== 'delete').map((x) => (
              <li key={x.key}><button onClick={() => { const t = pullIn; setPullIn(null); setMergeAsk({ src: x, target: t }); }}><Blaze name={nameOf(x)} size={12} /><span>{nameOf(x)}</span></button></li>
            ))}
          </ul>
          {!cats.some((x) => x.kind !== 'delete') && <p className="muted">No suggestions left to merge in.</p>}
        </Sheet>
      )}
      {mergedView && (() => {
        const list = into.get(mergedView.key) ?? [];
        return (
          <Sheet title={`Merged Into ${mergedView.name}`} onClose={() => setMergedView(null)}>
            <p className={`muted ${styles.foldNote}`}>These count under {mergedView.name}. Undo puts one back on the list.</p>
            <ul className={styles.foldList}>
              {list.map((m) => (
                <li key={m.key} className={styles.mergedRow}>
                  <Blaze name={m.name} size={12} />
                  <span>{m.name}<small>{m.count.toLocaleString()} {m.count === 1 ? 'email' : 'emails'}</small></span>
                  <button className="btn btnSoft btnSmall" onClick={() => { undoMerge(m.key); if (list.length === 1) setMergedView(null); }}>Undo</button>
                </li>
              ))}
            </ul>
            {!list.length && <p className="muted">Nothing is merged in.</p>}
          </Sheet>
        );
      })()}
      {mergeAsk && (
        <Confirm
          title={`Merge Into ${mergeAsk.target.name}?`}
          body={`Its ${mergeAsk.src.count.toLocaleString()} ${mergeAsk.src.count === 1 ? 'email' : 'emails'} move under ${mergeAsk.target.name}. You can undo it anytime.`}
          action="Merge"
          onCancel={() => setMergeAsk(null)}
          onConfirm={() => { const m = mergeAsk; setMergeAsk(null); doMerge(m.src, m.target); }}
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
function DeleteSearch({ words, q, onSearch }: { words?: string; q: string; onSearch?: (q: string) => void }) {
  return (
    <div className={styles.deleteSearch}>
      {words && <p className={styles.lede}>{words}</p>}
      <p className="eyebrow">Gmail Search</p>
      <p className={styles.query}>{q}</p>
      {onSearch && <button className="btn btnSoft btnSmall" onClick={() => onSearch(q)}>See Matching Mail</button>}
    </div>
  );
}
