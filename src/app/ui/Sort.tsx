'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Category, Proposal } from '@/lib/categorize';
import { applyMerges, isPersonal, joinQ, pickSample, propose, senderId } from '@/lib/categorize';
import { KINDS, addressSplits, applyMoves, domainFrom, groupOf, patternsOf, sendersOf, type Grouping, type Sorted, type Split } from '@/lib/group';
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
import { minutesWords, saveReadRate, scanMinutes, timeLeft } from './pace';
import { Packs } from './Packs';
import { clearResult, clearScan, loadMail, loadResult, loadScan, rememberMail, saveResult, saveScan, type SavedScan } from './scanStore';
import { useKeepAwake } from './useKeepAwake';
import { SCAN_UNLABELED, loadCustom, loadFlag, loadAddressMoves, loadLeave, loadMerges, loadMoves, loadNames, loadRules, loadRuns, saveCustom, saveFlag, saveAddressMoves, saveLeave, saveMerges, saveMoves, saveNames, saveRules, saveSeen, type SavedRule } from './rules';
import { Sheet, afterSheet, sheetPops } from './Sheet';
import styles from './Sort.module.css';

// Google now caps each account at 15,000 Gmail units a minute for this app, and reading an email costs 5, so 50 emails a
// second at most; past that, Gmail turns requests away until the minute clears. So the scan reads one batch at a time,
// on a steady beat of 30 a second, which leaves room for listing the mailbox (spent in the same minute) and for retries.
const BATCH = 25;
const PER_SECOND = 30;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Suggestions need a sender to make up about 1% of the sample (5 emails), which reading far more barely improves
// on, so every scan reads 1,000 emails drawn from the whole mailbox, reusing ones read before, with no size to choose.
const SAMPLE = 1000;

// The suggestion whose emails are showing.
type Open = { kind: 'cat'; key: string };

export function Sort({ rev, dismiss, onSearch, onSignedOut, onKept, onGoLabel, onOpenMail }: { rev: number; dismiss: number; onSearch: (q: string) => void; onOpenMail: (m: MessageSummary) => void; onSignedOut: () => void; onKept: (n: number) => void; onGoLabel: () => void }) {
  const [phase, setPhase] = useState<'idle' | 'scanning' | 'done'>('idle');
  const [progress, setProgress] = useState({ done: 0, of: 0 });
  const [sample, setSample] = useState<MessageSummary[]>([]);
  const [onlyNew, setOnlyNew] = useState(true); // the checkbox: sample only mail this app hasn't labeled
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
  const [clearAsk, setClearAsk] = useState(false);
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
  // A sender that was tapped: the company, or one of its addresses once one is picked.
  const [company, setCompany] = useState<{ name: string; domain: string; key: string } | null>(null);
  const [picked, setPicked] = useState<string[]>([]); // the addresses ticked in the sender sheet; none ticked means the whole company
  const [movePick, setMovePick] = useState<{ name: string; domain: string; key: string; addresses: string[] } | null>(null); // choosing the label a company moves to
  const [addTo, setAddTo] = useState<{ key: string; name: string } | null>(null); // typing a sender to add to this label
  const [typedSender, setTypedSender] = useState('');
  const [allSenders, setAllSenders] = useState<string[]>([]); // suggestions showing every sender, not just the busiest few
  const [mergeAsk, setMergeAsk] = useState<{ src: Category; target: { key: string; name: string } } | null>(null);
  useKeepAwake(phase === 'scanning');
  const pause = useRef(false);
  // The scan card opened again with Rescan is a screen of its own, so it takes a history step and the phone's Back
  // returns to the suggestions instead of leaving the app. The refs let the listener see what's on screen now.
  const rescanStep = useRef(false);
  const shown = useRef({ phase, hasResult: !!result });
  shown.current = { phase, hasResult: !!result };
  useEffect(() => {
    const back = (e: PopStateEvent) => {
      if (sheetPops.has(e) || !rescanStep.current) return;
      rescanStep.current = false;
      if (shown.current.phase === 'idle' && shown.current.hasResult) setPhase('done');
    };
    window.addEventListener('popstate', back);
    return () => window.removeEventListener('popstate', back);
  }, []);
  const openRescan = () => {
    history.pushState({ rescan: true }, '');
    rescanStep.current = true;
    setPhase('idle');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };
  // Leaving the card any way but Back gives its step back, so Back later doesn't seem to do nothing.
  const closeRescan = () => {
    if (rescanStep.current) {
      rescanStep.current = false;
      history.back();
    }
  };
  const groupRun = useRef(0); // lets a new scan ignore a grouping answer for the one before it
  const live = useRef<Omit<SavedScan, 'savedAt'> | null>(null); // what the running scan would save right now
  // What Claude found for the scan on screen. A ref, since the scan's async steps read it.
  const found = useRef<{ groups?: Grouping; splits: Split[] }>({ splits: [] });
  const byId = useMemo(() => new Map(sample.map((m) => [m.id, m])), [sample]);

  useEffect(() => {
    setRules(loadRules());
    setNames(loadNames());
    setMerges(loadMerges());
    setLeave(loadLeave());
    setCustoms(loadCustom());
    setOnlyNew(loadFlag(SCAN_UNLABELED, true));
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

  // Which sender (a company, or one person's address) sent an email in the scan, for taking one out of a row.
  const domainFor = (id: string) => { const m = byId.get(id); return m ? senderId(m.fromAddress) : ''; };
  const addressFor = (id: string) => byId.get(id)?.fromAddress ?? '';

  // Merged suggestions have left the list, and their mail counts under the row they joined (`into` says what joined each).
  // Two suggestions with one name fill one Gmail label, so they show as one row too (the busier one, or your own label of that
  // name, keeps it). A merge you made yourself wins.
  const same: Record<string, string> = {};
  const owner = new Map(customs.map((d) => [d.name.toLowerCase(), `custom:${d.id}`]));
  for (const c of [...(result?.categories ?? [])].sort((a, b) => b.count - a.count)) {
    const name = nameOf(c).toLowerCase();
    const to = owner.get(name);
    if (to) same[c.key] = to;
    else owner.set(name, c.key);
  }
  const { cats, into } = applyMerges(result?.categories ?? [], { ...same, ...merges }, nameOf, customs.map((d) => `custom:${d.id}`), leave, domainFor, addressFor);
  const customQ = (d: CustomDef) => joinQ([buildQuery(d), ...(into.get(`custom:${d.id}`) ?? []).map((m) => m.q)]);

  // The Apply tab's preview reads these, so a suggestion you didn't pick still keeps its own mail out of the ones you did.
  const seenJson = JSON.stringify(cats.map((c) => ({ key: c.key, name: nameOf(c), q: c.q })));
  useEffect(() => {
    if (result) saveSeen(JSON.parse(seenJson));
  }, [seenJson, result]);

  // A pick that joined a same-named row moves to it, so nothing is picked out of sight.
  const sameJson = JSON.stringify(same);
  useEffect(() => {
    const to: Record<string, string> = JSON.parse(sameJson);
    const picks = loadRules();
    if (!picks.some((r) => to[r.key])) return;
    const next = picks.filter((r) => !to[r.key]);
    for (const r of picks) {
      const t = to[r.key];
      if (!t || next.some((x) => x.key === t)) continue;
      const d = customs.find((x) => `custom:${x.id}` === t);
      const c = cats.find((x) => x.key === t);
      if (d) next.push({ key: t, name: d.name, q: customQ(d) });
      else if (c) next.push({ key: t, name: nameOf(c), q: c.q });
    }
    saveRules(next);
    setRules(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sameJson]);

  // The senders in a suggestion, busiest first: a group already lists its companies; any other row is worked out from its
  // scanned emails. A single-sender row has only the one, so it lists none.
  const sendersIn = (c: Category) => {
    if (c.parts) return c.parts;
    if (c.kind === 'sender') return [];
    const by = new Map<string, { name: string; q: string; count: number }>();
    for (const id of c.ids) {
      const m = byId.get(id);
      if (!m) continue;
      const q = `from:${senderId(m.fromAddress)}`;
      const cur = by.get(q) ?? { name: m.fromName, q, count: 0 };
      cur.count++;
      by.set(q, cur);
    }
    return [...by.values()].sort((a, b) => b.count - a.count);
  };
  const SHOWN = 5;
  // What an opened suggestion says about its senders: the busiest few as plain rows (tap one for what to do with it),
  // the ones you removed (tap to add back), and a way to add one.
  const senderList = (c: Category) => {
    const people = sendersIn(c);
    const all = allSenders.includes(c.key);
    const shown = all ? people : people.slice(0, SHOWN);
    return (
      <>
        {people.length > 0 && (
          <>
            <h4 className={`eyebrow ${styles.panelHead}`}>Senders</h4>
            <ul className={styles.people}>
              {shown.map((p) => (
                <li key={p.q}>
                  <button onClick={() => (/^from:[^\s()]+$/.test(p.q) ? (setPicked([]), setCompany({ name: p.name, domain: p.q.slice(5), key: c.key })) : onSearch(p.q))}>
                    <span>{p.name}</span><small>{p.count.toLocaleString()}</small><ChevronIcon />
                  </button>
                </li>
              ))}
            </ul>
          </>
        )}
        {(people.length > SHOWN || c.parts) && (
          <div className={styles.peopleMore}>
            {people.length > SHOWN ? <button className={styles.linkBtn} onClick={() => setAllSenders((l) => (all ? l.filter((k) => k !== c.key) : [...l, c.key]))}>{all ? 'Show Fewer' : `Show All ${people.length}`}</button> : <span />}
            {c.parts && <button className={styles.linkBtn} onClick={() => { setTypedSender(''); setAddTo({ key: c.key, name: c.name }); }}>Add Sender</button>}
          </div>
        )}
        {!!c.left?.length && (
          <>
            <h4 className={`eyebrow ${styles.panelHead}`}>Removed · Tap To Add Back</h4>
            <div className={styles.parts}>
              {c.left.map((p) => <button key={p.q} className="chip" aria-label={`Add back ${p.name}`} onClick={() => setLeft(c.key, p.q, false)}>{p.name}<CloseIcon /></button>)}
            </div>
          </>
        )}
      </>
    );
  };

  // Rewrites the picks a merge touched: a pick that joined another row goes, and the row it joined carries both searches.
  const refreshPicks = (next: Record<string, string>, touched: string[], nextLeave = leave, base = result?.categories ?? []) => {
    const view = applyMerges(base, next, nameOf, customs.map((d) => `custom:${d.id}`), nextLeave, domainFor, addressFor);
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

  // Takes a company out of a group (or puts it back). A picked group's saved search follows.
  const setLeft = (key: string, q: string | string[], out: boolean) => {
    const qs = Array.isArray(q) ? q : [q];
    const now = leave[key] ?? [];
    const next = { ...leave, [key]: out ? [...new Set([...now, ...qs])] : now.filter((x) => !qs.includes(x)) };
    setLeave(next);
    saveLeave(next);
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
      found.current = { groups: r.groups, splits: r.splits ?? [] };
      remake(r.got);
      setGrouping(r.groups ? 'done' : 'idle');
      setScannedAt(r.savedAt);
      return true;
    });

  // Makes the suggestions from a sample with what Claude found.
  const remake = (got: MessageSummary[]) => {
    const f = found.current;
    const p = propose(got, undefined, groupOf(applyMoves(f.groups ?? [], loadMoves()), [...f.splits, ...addressSplits(loadAddressMoves())]));
    setResult(p);
    return p;
  };

  // Moves a company's mail to another label (made if it isn't on the list yet), and remembers it for later scans. The
  // picks of the labels it left and joined are rewritten to match.
  const moveDomain = (domain: string, label: string) => {
    const moves = { ...loadMoves(), [domain]: label };
    saveMoves(moves);
    const p = remake(sample);
    refreshPicks(merges, p.categories.filter((c) => c.kind === 'group').map((c) => c.key), leave, p.categories);
  };
  // Puts a company back where Claude had it.
  const unmoveDomain = (domain: string) => {
    const moves = loadMoves();
    delete moves[domain];
    saveMoves(moves);
    const p = remake(sample);
    refreshPicks(merges, p.categories.filter((c) => c.kind === 'group').map((c) => c.key), leave, p.categories);
  };

  // The same for one address of a company, so the rest of its mail can stay where it is.
  const moveAddress = (addresses: string[], label: string | null) => {
    const moves = { ...loadAddressMoves() };
    for (const a of addresses) {
      if (label) moves[a] = label;
      else delete moves[a];
    }
    saveAddressMoves(moves);
    const p = remake(sample);
    refreshPicks(merges, p.categories.filter((c) => c.kind === 'group').map((c) => c.key), leave, p.categories);
  };

  // After a scan, Claude sorts its company senders into kinds of mail, and finds subjects that belong under a different
  // label than their sender's (it gets sender names and domains, and subject patterns with numbers blanked out). If it
  // fails, the suggestions stay sender by sender, so a scan never breaks because of it.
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
    const { groups = [], splits = [] } = answer;
    found.current = { groups, splits };
    remake(got);
    setGrouping(groups.length ? 'done' : 'failed');
    saveResult({ total, got, groups, splits, unlabeled });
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
    closeRescan();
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
      const q = unlabeled ? without((await countedLabels()).filter((l) => isOurs(l.name)).map((l) => l.name)) : '';
      const all = await gather(q, (found) => setProgress({ done: found, of: 0 }));
      if (!all.length) throw new Error(unlabeled ? 'All your mail already has a label from this app.' : 'No mail was found.');
      // Emails read in earlier scans come first, since they cost nothing; random ones fill the rest. Only whole batches
      // of them count as done, so a resumed scan lines up with where its batches begin.
      const cached = await loadMail();
      const have = all.filter((id) => cached.has(id));
      const keep = pickSample(have, have.length - (have.length % BATCH) > SAMPLE ? SAMPLE : have.length - (have.length % BATCH));
      const kept = new Set(keep);
      const fresh = pickSample(all.filter((id) => !kept.has(id)), SAMPLE - keep.length);
      await read([...keep, ...fresh], keep.map((id) => cached.get(id)!), keep.length, all.length, SAMPLE, unlabeled);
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
      return { size: sz, total: all, ids, next: Math.min(safe * BATCH, ids.length), got, unlabeled };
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
      rememberMail(got);
      throw e;
    }
    if (pause.current) {
      await saveScan(state());
      rememberMail(got);
      setSaved({ ...state(), savedAt: Date.now() });
      setPhase('idle');
      showLast();
      return;
    }
    if (!got.length) throw new Error('No mail was read. Try again.');
    saveReadRate(got.length - had, Date.now() - began);
    rememberMail(got);
    saveResult({ total: all, got, unlabeled });
    clearScan();
    setSaved(null);
    live.current = null;
    setSample(got);
    setScannedAt(Date.now());
    found.current = { splits: [] };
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
    pause.current = false;
    read(s.ids, [...s.got], s.next, s.total, s.size, !!s.unlabeled).catch(failScan);
  };

  // Forgets the suggestions and everything done to them (picks, names, merges), for a fresh start. Your own labels and
  // senders you moved by hand stay.
  const clearSuggestions = () => {
    const keep = loadRules().filter((r) => r.key.startsWith('custom:'));
    saveRules(keep);
    setRules(keep);
    setNames({});
    saveNames({});
    setMerges({});
    saveMerges({});
    setLeave({});
    saveLeave({});
    saveSeen([]);
    clearResult();
    found.current = { splits: [] };
    setSample([]);
    setResult(null);
    setGrouping('idle');
    setExpanded([]);
    setPhase('idle');
  };

  const startOver = () => {
    clearScan();
    setSaved(null);
  };

  // A label's share of what was scanned ranks the suggestions honestly; a whole-mailbox count from a sample would be a guess.
  const percent = (f: number) => (f < 0.01 ? 'Under 1%' : `${Math.round(f * 100)}%`);
  const cat = open?.kind === 'cat' ? cats.find((c) => c.key === open.key) : undefined;
  // The emails a sheet lists: a whole suggestion's.
  const listing = cat ? { title: nameOf(cat), ids: cat.ids } : undefined;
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
                {progress.of ? `${progress.done.toLocaleString()} of ${progress.of.toLocaleString()}${left > 0 ? ` · ${timeLeft(left)} left` : ''}` : <><span className="spinner" />{progress.done ? `${progress.done.toLocaleString()} emails so far` : 'Starting…'}</>}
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
                <p className={styles.lede}>Nothing changes in Gmail. A scan takes {minutesWords(scanMinutes(SAMPLE))}.</p>
              </div>
              <Check
                checked={onlyNew}
                onChange={(on) => { setOnlyNew(on); saveFlag(SCAN_UNLABELED, on); }}
                title="Skip Labeled Mail"
                note={onlyNew ? 'Scans only mail with no label from this app' : 'Scans all your mail, labeled or not'}
              />
              {/* Opened again with Rescan, so there's a way back to the suggestions without scanning. */}
              {result ? (
                <div className={styles.pair}>
                  <button className="btn" onClick={() => { closeRescan(); setPhase('done'); }}>Cancel</button>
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
        <button className={`btn btnSoft btnWide ${styles.rescan}`} onClick={openRescan}><RescanIcon /> Rescan</button>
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
              <button className="btn btnGhost btnSmall" onClick={() => setClearAsk(true)}>Clear</button>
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
                <li key={c.key} className={on ? styles.on : ''}>
                  <button className={styles.main} aria-expanded={isOpen} onClick={() => flip(c.key)}>
                    <Blaze name={nameOf(c)} />
                    <span className={styles.text}><b>{nameOf(c)}</b><small>{percent(c.share)} of scanned mail{mergedLink(c.key, nameOf(c))}</small></span>
                    <span className={`${styles.chev} ${isOpen ? styles.chevOpen : ''}`}><ChevronIcon /></span>
                  </button>
                  <button className={styles.keep} aria-pressed={on} disabled={!c.q} aria-label={`Pick ${nameOf(c)}`} onClick={() => toggle(c)}><span><CheckIcon size={16} /></span></button>
                  {isOpen && (
                    <div className={styles.panel}>
                      {/* A group lists its companies, each a search of its own, so one can still be looked at (or labeled) alone. */}
                      {senderList(c)}
                      {mergedChips(c.key)}
                      {draft?.key === c.key ? (
                        <form className={styles.rename} onSubmit={(e) => { e.preventDefault(); rename(c, draft.value); }}>
                          <input className="field" autoFocus value={draft.value} maxLength={40} aria-label="Name" onChange={(e) => setDraft({ key: c.key, value: e.target.value })} />
                          <button type="button" className="btn btnSmall" onClick={() => setDraft(null)}>Cancel</button>
                          <button className="btn btnPrimary btnSmall">Save</button>
                        </form>
                      ) : (
                        <div className={styles.actions}>
                          <button className="btn btnSoft btnSmall" onClick={() => setOpen({ kind: 'cat', key: c.key })}>Scanned Emails</button>
                          <button className="btn btnSoft btnSmall" onClick={() => onSearch(c.q)}>Search Gmail</button>
                          <button className="btn btnSoft btnSmall" onClick={() => setDraft({ key: c.key, value: nameOf(c) })}><PencilIcon /> Rename</button>
                          <button className="btn btnSoft btnSmall" onClick={() => setFold(c)}>Merge Into…</button>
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
        const choices = [...customs.map((d) => ({ key: `custom:${d.id}`, name: d.name })), ...cats.filter((x) => x.key !== c.key).map((x) => ({ key: x.key, name: nameOf(x) }))];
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
      {company && (() => {
        const addrs = new Map<string, number>(); // the real addresses it wrote from in the scan, busiest first
        for (const m of sample) if (senderId(m.fromAddress) === company.domain) addrs.set(m.fromAddress, (addrs.get(m.fromAddress) ?? 0) + 1);
        const list = [...addrs].sort((a, b) => b[1] - a[1]);
        const many = list.length > 1;
        // With some addresses ticked, the buttons act on those alone; with none ticked, on the whole company.
        const chosen = many ? picked.filter((a) => addrs.has(a)) : [];
        const partial = chosen.length > 0;
        // A person (one Gmail address, say) is moved and put back as that address, never as all of gmail.com.
        const person = company.domain.includes('@');
        const moved = loadAddressMoves();
        const back = (partial ? chosen : person ? [company.domain] : []).filter((a) => moved[a]);
        const companyMoved = !partial && !person ? loadMoves()[company.domain] : undefined;
        const tick = (a: string) => setPicked((l) => (l.includes(a) ? l.filter((x) => x !== a) : [...l, a]));
        return (
          <Sheet title={company.name} onClose={() => setCompany(null)}>
            {many ? (
              <>
                <h4 className={`eyebrow ${styles.panelHead}`}>Addresses · Tick To Pick Some</h4>
                <ul className={styles.people}>
                  {list.map(([a, n]) => (
                    <li key={a}>
                      <button role="checkbox" aria-checked={chosen.includes(a)} onClick={() => tick(a)}>
                        <span className={`${styles.tick} ${chosen.includes(a) ? styles.tickOn : ''}`}>{chosen.includes(a) && <CheckIcon size={14} />}</span>
                        <span>{a}{moved[a] && <small className={styles.movedTag}> · in {moved[a]}</small>}</span><small>{n.toLocaleString()}</small>
                      </button>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className={`muted ${styles.foldNote}`}>{list[0]?.[0] ?? company.domain}</p>
            )}
            <div className={styles.companyActions}>
              <button className="btn btnSoft" onClick={() => { const q = `from:${partial ? (chosen.length === 1 ? chosen[0] : `(${chosen.join(' OR ')})`) : company.domain}`; setCompany(null); afterSheet(() => onSearch(q)); }}>{partial ? `Show Mail From ${chosen.length} Selected` : 'Show All Mail'}</button>
              <button className="btn btnSoft" onClick={() => { const c = company; setCompany(null); setMovePick({ ...c, addresses: person ? [c.domain] : chosen }); }}>{partial ? `Move ${chosen.length} Selected To…` : 'Move All To…'}</button>
              <button className="btn btnSoft" onClick={() => { const c = company; setCompany(null); setLeft(c.key, partial ? chosen.map((a) => `from:${a}`) : `from:${c.domain}`, true); }}>{partial ? `Remove ${chosen.length} Selected` : 'Remove All From Label'}</button>
            </div>
            {!!back.length && <p className={`muted ${styles.foldNote}`}>{back.length} of these {back.length === 1 ? 'was' : 'were'} moved by you. <button className={styles.linkBtn} onClick={() => { moveAddress(back, null); setCompany(null); }}>Put {back.length === 1 ? 'It' : 'Them'} Back</button></p>}
            {!!companyMoved && <p className={`muted ${styles.foldNote}`}>You moved this to {companyMoved}. <button className={styles.linkBtn} onClick={() => { unmoveDomain(company.domain); setCompany(null); }}>Put It Back</button></p>}
          </Sheet>
        );
      })()}
      {movePick && (
        <Sheet title={`Move ${movePick.domain.includes('@') ? movePick.name : movePick.addresses.length === 1 ? movePick.addresses[0] : movePick.addresses.length ? `${movePick.addresses.length} Addresses` : movePick.name} To`} onClose={() => setMovePick(null)}>
          <p className={`muted ${styles.foldNote}`}>{movePick.domain.includes('@') ? `All mail from ${movePick.domain}` : movePick.addresses.length ? 'Mail from the addresses you ticked' : `All mail from ${movePick.domain}`} goes under the label you pick, on this and later scans.</p>
          <ul className={styles.foldList}>
            {KINDS.map(([k]) => (
              <li key={k}><button onClick={() => { const m = movePick; setMovePick(null); if (m.addresses.length) moveAddress(m.addresses, k); else moveDomain(m.domain, k); }}><Blaze name={k} size={12} /><span>{k}</span></button></li>
            ))}
          </ul>
        </Sheet>
      )}
      {addTo && (() => {
        // A company is added whole; a person on Gmail or the like only by their own address, never all of gmail.com.
        const d = domainFrom(typedSender);
        const address = typedSender.trim().toLowerCase();
        const adding = !d ? null : !isPersonal(d) ? { domain: d } : /^[^\s@]+@[^\s@]+$/.test(address) ? { address } : null;
        return (
        <Sheet title={`Add A Sender To ${addTo.name}`} onClose={() => setAddTo(null)}>
          <form className={styles.rename} onSubmit={(e) => {
            e.preventDefault();
            if (!adding) return;
            const to = addTo;
            setAddTo(null);
            if (adding.address) moveAddress([adding.address], to.name);
            else if (adding.domain) moveDomain(adding.domain, to.name);
          }}>
            <input className="field" autoFocus value={typedSender} maxLength={80} placeholder="Website or address, like gap.com" aria-label="Sender to add" autoCapitalize="none" autoCorrect="off" onChange={(e) => setTypedSender(e.target.value)} />
            <button className="btn btnPrimary btnSmall" disabled={!adding}>Add</button>
          </form>
          <p className={`muted ${styles.foldNote}`}>All its mail goes under {addTo.name}. An address or a website both work.</p>
        </Sheet>
        );
      })()}
      {pullIn && (
        <Sheet title={`Merge Into ${pullIn.name}`} onClose={() => setPullIn(null)}>
          <p className={`muted ${styles.foldNote}`}>Pick a suggestion to fold under <b>{pullIn.name}</b>. You&rsquo;ll be asked to confirm.</p>
          <ul className={styles.foldList}>
            {cats.map((x) => (
              <li key={x.key}><button onClick={() => { const t = pullIn; setPullIn(null); setMergeAsk({ src: x, target: t }); }}><Blaze name={nameOf(x)} size={12} /><span>{nameOf(x)}</span></button></li>
            ))}
          </ul>
          {!cats.length && <p className="muted">No suggestions left to merge in.</p>}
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
      {clearAsk && (
        <Confirm
          title="Clear Suggestions?"
          body="Removes the suggested labels, and your picks, names, and merges for them. Your own labels stay. Nothing changes in Gmail."
          action="Clear"
          tone="berry"
          onCancel={() => setClearAsk(false)}
          onConfirm={() => { setClearAsk(false); clearSuggestions(); }}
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
