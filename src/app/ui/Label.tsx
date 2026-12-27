'use client';

import { useEffect, useRef, useState } from 'react';
import { rankOf } from '@/lib/categorize';
import { Blaze } from './art';
import { ChevronIcon } from './icons';
import { Check } from './Check';
import { Confirm } from './Confirm';
import { FoldButton } from './FoldButton';
import { Sheet, afterSheet } from './Sheet';
import { useKeepAwake } from './useKeepAwake';
import type { OurFilter } from '@/lib/gmail';
import { MAX_EMAILS, PARENT, SignedOut, change, countedLabels, deleteLabel, ensure, gather, isOurs, labelNameFor, listFilters, makeFilter, newestWords, removeFilter, undoRun, undoWords, undoneWords, without } from './labeling';
import { LONG_MINUTES, applyMinutes, minutesWords, saveLabelRate, timeLeft } from './pace';
import { APPLY_FILTERS, APPLY_UNLABELED, clearJob, countOf, dropRun, loadJob, loadRuns, loadFlag, loadRules, loadSeen, pushRun, saveFlag, saveJob, saveRules, type Job, type Run, type SavedRule, type UndoEntry } from './rules';
import styles from './Label.module.css';

// `old` is the labels an earlier run put on some of these emails, which come off as this one goes on. `q` is the
// label's search, kept for a filter that labels new mail.
type Group = { key: string; name: string; labelName: string; ids: string[]; old: UndoEntry[]; q: string; more?: boolean };
type Plan = { groups: Group[] };

/** The Gmail filters this app made, each labeling new mail, with a way to stop one. */
function Filters({ filters, onOpen }: { filters: OurFilter[]; onOpen: (f: OurFilter) => void }) {
  const [shown, setShown] = useState(true);
  if (!filters.length) return null;
  return (
    <div className={styles.runs}>
      <div className={styles.runsHead}>
        <SectionTitle title="Filters Created From This App" open={shown} onToggle={() => setShown((v) => !v)} />
      </div>
      {shown && <ul className={`card ${styles.plain}`}>
        {filters.map((f) => (
          <li key={f.id} className={styles.tap}>
            <button className={styles.tapRow} onClick={() => onOpen(f)}>
              <Blaze name={f.name} size={12} />
              <span><b>{shortName(f.name)}</b><small>{matchWords(f.q)}</small></span>
              <span className={styles.chev}><ChevronIcon /></span>
            </button>
          </li>
        ))}
      </ul>}
    </div>
  );
}

/** The companies a filter's search names, when it's the plain "from these senders" kind this app makes from a scan. */
const sendersIn = (q: string) => {
  const m = q.match(/^from:\((.+)\)$/) ?? q.match(/^from:(\S+)$/);
  return m ? m[1].split(' OR ').map((x) => x.trim()).filter(Boolean) : null;
};

/** A filter's search in words: "From a, b, and c" for senders, or the search itself. */
const matchWords = (q: string) => {
  const from = sendersIn(q);
  return from ? `From ${listed(from)}` : q;
};

/** Everything about one filter: what it matches, what it does, when it was made, and ways to see its mail or stop it. */
function FilterSheet({ filter, count, madeAt, onSearch, onRemove, onClose }: { filter: OurFilter; count?: number; madeAt?: number; onSearch: (q: string) => void; onRemove: () => void; onClose: () => void }) {
  const from = sendersIn(filter.q);
  const name = shortName(filter.name);
  return (
    <Sheet title={<span className={styles.subject}><Blaze name={filter.name} size={11} />{name}</span>} onClose={onClose}>
      <div className={styles.filterInfo}>
        <p>New mail that matches gets the <b>{name}</b> label as it arrives in Gmail, even when this app is closed.</p>
        <h3 className="eyebrow">{from ? 'From These Senders' : 'Matches This Search'}</h3>
        {from ? <div className={styles.senders}>{from.map((d) => <span key={d} className="chip">{d}</span>)}</div> : <p className={styles.query}>{filter.q}</p>}
        <h3 className="eyebrow">Details</h3>
        <ul className={styles.facts}>
          {count !== undefined && <li><span>Emails with this label now</span><b>{n(count)}</b></li>}
          <li><span>Made</span><b>{madeAt ? when(madeAt) : 'Before this browser'}</b></li>
        </ul>
        <div className={styles.actions}>
          <button className="btn btnSoft" onClick={() => onSearch(filter.q)}>Show Matching Mail</button>
          <button className="btn btnBerry" onClick={onRemove}>Remove Filter</button>
        </div>
      </div>
    </Sheet>
  );
}

const shortName = (name: string) => name.replace(`${PARENT}/`, '');
const when = (ms: number) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const n = (x: number) => x.toLocaleString();
/** Names in a list the way people write them: a, b, and c. */
const listed = (xs: string[]) => (xs.length < 3 ? xs.join(' and ') : `${xs.slice(0, -1).join(', ')}, and ${xs[xs.length - 1]}`);
const movedOf = (old: UndoEntry[] = []) => old.reduce((s, o) => s + o.ids.length, 0);

/** Adds one email's old labels to a group's list, one entry per label. */
function addOld(old: UndoEntry[], id: string, labels: { id: string; name: string }[]) {
  for (const l of labels) {
    const e = old.find((o) => o.labelId === l.id);
    if (e) e.ids.push(id);
    else old.push({ labelId: l.id, name: l.name, ids: [id] });
  }
}

/** The part of a group's old labels that belongs to the emails done so far. */
const oldFor = (old: UndoEntry[] = [], done: string[]) => {
  const set = new Set(done);
  return old.map((o) => ({ ...o, ids: o.ids.filter((id) => set.has(id)) })).filter((o) => o.ids.length);
};

export function Label({ active, rev, onSignedOut, onGoSort, onToast, onApplied, onSearch }: { active: boolean; rev: number; onSignedOut: () => void; onGoSort: () => void; onToast: (text: string, run?: Run) => void; onApplied: () => void; onSearch: (q: string) => void }) {
  const [rules, setRules] = useState<SavedRule[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [phase, setPhase] = useState<'idle' | 'finding' | 'ready' | 'applying' | 'undoing' | 'removing'>('idle');
  const [onMail, setOnMail] = useState<OnMailLabel[]>([]);
  const [yours, setYours] = useState<OnMailLabel[]>([]);
  const [onlyNew, setOnlyNew] = useState(true); // the checkbox: leave mail that already has one of our labels alone
  const [newMail, setNewMail] = useState(false); // the checkbox: also make a Gmail filter for each label
  const [filters, setFilters] = useState<OurFilter[]>([]);
  const [canFilter, setCanFilter] = useState(true); // false when this login didn't allow filters
  const [filterAsk, setFilterAsk] = useState<OurFilter | null>(null);
  const [filterOpen, setFilterOpen] = useState<OurFilter | null>(null); // the filter whose details are showing
  const [status, setStatus] = useState('');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [fraction, setFraction] = useState(0);
  const [leftMin, setLeftMin] = useState(0); // minutes the labeling has left, for the progress card
  const [error, setError] = useState('');
  const [undoAsk, setUndoAsk] = useState<Run | null>(null);
  const [forgetAsk, setForgetAsk] = useState<Run | null>(null);
  const [discardAsk, setDiscardAsk] = useState(false);
  useKeepAwake(phase === 'applying' || phase === 'undoing' || phase === 'removing');
  const [job, setJob] = useState<Job | null>(null); // an apply that was cut off and can be carried on
  const pause = useRef(false);
  const [applyAsk, setApplyAsk] = useState(false); // a very big apply waits here for a yes
  const [removeAsk, setRemoveAsk] = useState<OnMailLabel | null>(null);

  // Kept categories and past runs live in the browser, so look again whenever this tab is opened.
  useEffect(() => {
    if (!active) return;
    setRules(loadRules());
    setRuns(loadRuns());
    setJob(loadJob());
    setOnlyNew(loadFlag(APPLY_UNLABELED, true));
    setNewMail(loadFlag(APPLY_FILTERS, false));
    refreshLabels();
  }, [active, rev]);

  // The labels on your mail, ours and yours, with how many emails hold each. Ours show even when empty, so a leftover
  // can be deleted; yours only show with mail on them, since Remove just takes them off emails.
  const refreshLabels = () => {
    countedLabels(true).then((all) => {
      const rows = all.map(({ id, name, count, type }) => ({ id, name, count, type }));
      setOnMail(rows.filter((l) => isOurs(l.name)));
      setYours(rows.filter((l) => l.count > 0 && l.type === 'user' && !isOurs(l.name) && l.name !== PARENT));
    }).catch(() => {});
    listFilters().then((f) => {
      setCanFilter(f !== null);
      setFilters(f ?? []);
    }).catch(() => {});
  };

  // Takes a label off every email that has it, and the run can be undone. One of ours is then deleted from Gmail, and
  // its filters go too, so nothing is left behind; undo makes the label and filters again. Yours stays in Gmail's list.
  const strip = async (l: OnMailLabel) => {
    const short = shortName(l.name);
    setPhase('removing');
    setError('');
    setStatus(short);
    try {
      const ids = await gather(`label:"${l.name}"`);
      const gone = filters.filter((f) => f.labelId === l.id);
      for (const f of gone) await removeFilter(f.id);
      const ours = isOurs(l.name);
      if (!ids.length && !gone.length && !ours) {
        onToast('Nothing to remove');
      } else {
        await change(ids, [], [l.id], (k) => setFraction(k / ids.length));
        if (ours) {
          await deleteLabel(l.id);
          // The Cleanser parent goes too once its last label is gone, so Gmail's list has nothing of ours left.
          const left = await countedLabels();
          const parent = left.find((x) => x.name === PARENT);
          if (parent && !left.some((x) => isOurs(x.name))) await deleteLabel(parent.id);
        }
        const run: Run = { at: Date.now(), what: `${ours ? 'Deleted' : 'Removed'} ${short}`, entries: [{ labelId: l.id, name: l.name, ids }], removed: true, filters: gone };
        pushRun(run);
        setRuns(loadRuns());
        // Deleting our label takes it off every email in Gmail, but Undo can only put it back on the ones listed.
        const past = ids.more ? (ours ? `. Undo puts it back on the newest ${n(ids.length)}.` : `. ${newestWords}`) : '';
        onToast(ours ? `${short} deleted${past}` : `${n(ids.length)} unlabeled${past}`, run);
      }
      setPhase(plan ? 'ready' : 'idle');
      refreshLabels();
    } catch (e) {
      fail(e);
    }
  };

  // A filter on its own: removing it changes no email, so there's nothing to undo.
  const dropFilter = async (f: OurFilter) => {
    setError('');
    try {
      await removeFilter(f.id);
      onToast('Filter removed');
      refreshLabels();
    } catch (e) {
      fail(e);
    }
  };

  const fail = (e: unknown) => {
    if (e instanceof SignedOut) return onSignedOut();
    setError(e instanceof Error ? e.message : 'Something went wrong');
    setPhase(plan ? 'ready' : 'idle');
  };

  // Finds what each kept category would label, and writes nothing. The most specific category claims an email first.
  const preview = async () => {
    setPhase('finding');
    setError('');
    setPlan(null);
    try {
      // Each email keeps one label from this app, the newest. So mail an earlier run labeled moves to the new label, and
      // undoing this run puts its old one back.
      // With the box checked, mail with any of our labels is left out instead, and nothing moves.
      const ours = (await countedLabels()).filter((l) => isOurs(l.name));
      const base = without(ours.filter(() => onlyNew).map((l) => l.name));
      const had = new Map<string, { id: string; name: string }[]>();
      for (const l of onlyNew ? [] : ours.filter((l) => l.count > 0)) {
        setStatus(`Checking ${shortName(l.name)}`);
        for (const id of await gather(`label:"${l.name}"`)) had.set(id, [...(had.get(id) ?? []), { id: l.id, name: l.name }]);
      }
      const claimed = new Set<string>();
      const groups: Group[] = [];
      // Suggestions you didn't pick still own their mail, as in the scan, so they go through the order too and only keep
      // mail out of the picked ones. Any after the last pick can't take anything from it, so they're skipped.
      const picked = new Set(rules.map((r) => r.key));
      const lastPick = Math.max(...rules.map((r) => rankOf(r.key)));
      const skipped = loadSeen().filter((s) => !picked.has(s.key) && s.q && rankOf(s.key) < lastPick);
      const ordered = [...rules.map((r) => ({ ...r, pick: true })), ...skipped.map((s) => ({ ...s, pick: false }))].sort((a, b) => rankOf(a.key) - rankOf(b.key));
      for (const r of ordered) {
        if (!r.pick) {
          setStatus(`Checking ${r.name}`);
          for (const id of await gather(`(${r.q}) ${base}`)) claimed.add(id);
          continue;
        }
        setStatus(r.name);
        const labelName = labelNameFor(r.name);
        const found = await gather(`(${r.q}) ${base}`);
        const mine = found.filter((id) => !claimed.has(id));
        mine.forEach((id) => claimed.add(id));
        // Two picks with the same name (a renamed suggestion and your own label, say) fill one Gmail label, so they share a row.
        let g = groups.find((x) => x.labelName === labelName);
        if (!g) groups.push((g = { key: r.key, name: r.name, labelName, ids: [], old: [], q: r.q }));
        else g.q = `(${g.q}) OR (${r.q})`;
        if (found.more) g.more = true;
        for (const id of mine) {
          const before = had.get(id) ?? [];
          // Already under this label, so there's nothing to change.
          if (before.some((l) => l.name === labelName)) continue;
          g.ids.push(id);
          addOld(g.old, id, before);
        }
      }
      setPlan({ groups });
      setPhase('ready');
    } catch (e) {
      fail(e);
    }
  };

  const askApply = () => {
    const total = plan?.groups.reduce((s, g) => s + g.ids.length, 0) ?? 0;
    if (applyMinutes(total) >= LONG_MINUTES) setApplyAsk(true);
    else apply();
  };

  // Starting an apply saves the whole plan first, so an interruption can be carried on from where it stopped.
  const apply = async () => {
    if (!plan) return;
    // With filters on, a label with nothing to do right now still gets its filter, so it's kept in the job.
    const todo = plan.groups.filter((g) => g.ids.length || willFilter).map((g) => ({ labelName: g.labelName, ids: g.ids, old: g.old, q: g.q }));
    const next: Job = { at: Date.now(), todo, filters: willFilter };
    saveJob(next);
    setJob(next);
    setPlan(null);
    await runJob(next);
  };

  // Labels a thousand emails at a time. Each step is saved as a run, so a job picks up after the emails already done,
  // and whatever was labeled can be undone even if the page is closed halfway.
  const runJob = async (j: Job) => {
    setPhase('applying');
    setError('');
    pause.current = false;
    try {
      const total = j.todo.reduce((s, t) => s + t.ids.length, 0) || 1;
      setLeftMin(applyMinutes(total)); // so the estimate is there from the first moment, before a batch finishes
      setStatus('Making labels');
      const map = await ensure([PARENT, ...j.todo.map((t) => t.labelName)]);
      const prior = loadRuns().find((r) => r.at === j.at)?.entries ?? [];
      const before = prior.reduce((s, e) => s + e.ids.length, 0); // already labeled when this run began, so it isn't counted as speed
      const began = Date.now();
      const entries: Run['entries'] = [];
      let done = 0;
      for (const t of j.todo) {
        setStatus(shortName(t.labelName));
        const start = prior.find((e) => e.name === t.labelName)?.ids.length ?? 0;
        // Taking off a label an email doesn't have does nothing, so each batch can drop every old label in the group.
        const finished = await change(
          t.ids.slice(start),
          [map[t.labelName]],
          (t.old ?? []).map((o) => o.labelId),
          (k) => {
            setFraction((done + start + k) / total);
            // This run's own speed beats the saved one once there's enough to go on; the first batch can be slow to start.
            const did = done + start + k - before;
            const ms = Date.now() - began;
            setLeftMin(applyMinutes(total - (done + start + k), did >= 300 && ms >= 3000 ? did / (ms / 60000) : undefined));
            const ids = t.ids.slice(0, start + k);
            pushRun({ at: j.at, what: 'Applied Labels', entries: [...entries, { labelId: map[t.labelName], name: t.labelName, ids, old: oldFor(t.old, ids) }] });
          },
          () => pause.current,
        );
        if (!finished) {
          setRuns(loadRuns());
          setPhase('idle');
          return onToast('Paused. You can pick up where it stopped.');
        }
        done += t.ids.length;
        if (t.ids.length) entries.push({ labelId: map[t.labelName], name: t.labelName, ids: t.ids, old: t.old });
      }
      saveLabelRate(total - before, Date.now() - began);
      // Filters come last, once the mail you have is labeled. Making one that already exists just finds it, so a resumed
      // job doesn't make doubles. One that Gmail turns down (a search too long, say) doesn't undo the rest.
      const made: OurFilter[] = [];
      const missed: string[] = [];
      if (j.filters) {
        setStatus('Making filters');
        for (const t of j.todo) {
          if (!t.q) continue;
          try {
            made.push(await makeFilter(map[t.labelName], t.q));
          } catch (e) {
            if (e instanceof SignedOut) throw e;
            missed.push(shortName(t.labelName));
          }
        }
      }
      const run: Run = { at: j.at, what: 'Applied Labels', entries, filters: made.length ? made : undefined };
      pushRun(run);
      clearJob();
      setJob(null);
      setRuns(loadRuns());
      // The picks are used up, so clear them. The Labels tab and the badge on the Apply tab empty out with them.
      saveRules([]);
      setRules([]);
      onApplied();
      const labeled = countOf(run);
      onToast(made.length ? `${n(labeled)} labeled · ${made.length} ${made.length === 1 ? 'filter' : 'filters'} made` : `${n(labeled)} emails labeled`, run);
      if (missed.length) setError(`Couldn't make a filter for ${listed(missed)}. Their labels are on, but new mail won't get them.`);
      setPhase('idle');
      refreshLabels();
    } catch (e) {
      setRuns(loadRuns());
      fail(e);
    }
  };

  const undo = async (run: Run) => {
    setPhase('undoing');
    setError('');
    setStatus('Undoing');
    try {
      await undoRun(run, (k) => setFraction(k / countOf(run)));
      setRuns(loadRuns());
      onApplied(); // the other tabs look again too, so the Labels tab's "applied since this scan" note goes with the run
      onToast(undoneWords(run));
      setPhase('idle');
      refreshLabels();
    } catch (e) {
      fail(e);
    }
  };

  const forget = (run: Run) => {
    dropRun(run.at);
    setRuns(loadRuns());
  };

  const busy = phase === 'finding' || phase === 'applying' || phase === 'undoing' || phase === 'removing';
  const planTotal = plan ? plan.groups.reduce((s, g) => s + g.ids.length, 0) : 0;
  const willFilter = newMail && canFilter;
  const planMoved = plan ? plan.groups.reduce((s, g) => s + movedOf(g.old), 0) : 0;

  // The "are you sure" screens for undoing a run and for taking a label off every email.
  const asks = (
    <>
      {undoAsk && <Confirm title="Undo This Run?" body={undoWords(undoAsk)} action="Undo" onCancel={() => setUndoAsk(null)} onConfirm={() => { const r = undoAsk; setUndoAsk(null); undo(r); }} />}
      {discardAsk && (
        <Confirm
          title="Discard This Apply?"
          body="Stops here and drops the rest of the plan. Emails already labeled stay labeled, and you can undo them from Recent Runs."
          action="Discard"
          tone="berry"
          onCancel={() => setDiscardAsk(false)}
          onConfirm={() => { setDiscardAsk(false); clearJob(); setJob(null); }}
        />
      )}
      {forgetAsk && (
        <Confirm
          title="Clear From History?"
          body="Removes this run from your history, so you can no longer undo it. Your mail stays as it is."
          action="Clear"
          tone="berry"
          onCancel={() => setForgetAsk(null)}
          onConfirm={() => { const r = forgetAsk; setForgetAsk(null); forget(r); }}
        />
      )}
      {applyAsk && plan && (
        <Confirm
          title="Apply Labels?"
          body={`Labeling ${n(planTotal)} emails takes ${minutesWords(applyMinutes(planTotal))}. Keep this screen open until it finishes. Nothing is deleted, and you can undo it.`}
          action="Apply Labels"
          onCancel={() => setApplyAsk(false)}
          onConfirm={() => { setApplyAsk(false); apply(); }}
        />
      )}
      {removeAsk && (
        <Confirm
          title={<>Remove <span className={styles.subject}><Blaze name={removeAsk.name} size={11} />{shortName(removeAsk.name)}</span>?</>}
          body={isOurs(removeAsk.name)
            ? `${removeAsk.count ? `Deletes this label from Gmail and takes it off ${n(removeAsk.count)} ${removeAsk.count === 1 ? 'email' : 'emails'}` : 'Deletes this empty label from Gmail'}${filters.some((f) => f.labelId === removeAsk.id) ? '. Its filter stops labeling new mail' : ''}. Your emails stay, and you can undo it.`
            : `Takes your label off about ${n(removeAsk.count)} emails. The label stays in Gmail, your emails stay, and you can undo it.`}
          action="Remove"
          tone="berry"
          onCancel={() => setRemoveAsk(null)}
          onConfirm={() => { const l = removeAsk; setRemoveAsk(null); strip(l); }}
        />
      )}
      {filterOpen && (
        <FilterSheet
          filter={filterOpen}
          count={onMail.find((l) => l.id === filterOpen.labelId)?.count}
          madeAt={runs.find((r) => !r.removed && r.filters?.some((f) => f.id === filterOpen.id))?.at}
          onSearch={(q) => { setFilterOpen(null); afterSheet(() => onSearch(q)); }}
          onRemove={() => { setFilterAsk(filterOpen); setFilterOpen(null); }}
          onClose={() => setFilterOpen(null)}
        />
      )}
      {filterAsk && (
        <Confirm
          title={<>Remove Filter for <span className={styles.subject}><Blaze name={filterAsk.name} size={11} />{shortName(filterAsk.name)}</span>?</>}
          body="New mail stops getting this label. Emails that already have it keep it."
          action="Remove"
          tone="berry"
          onCancel={() => setFilterAsk(null)}
          onConfirm={() => { const f = filterAsk; setFilterAsk(null); dropFilter(f); }}
        />
      )}
    </>
  );

  const interrupted = job && <Interrupted job={job} runs={runs} onResume={() => runJob(job)} onDiscard={() => setDiscardAsk(true)} />;

  if (!rules.length && phase === 'idle') {
    return (
      <section>
        {interrupted}
        <div className={styles.empty}>
          <h2 className="serif">Nothing Picked Yet</h2>
          <p>Pick labels on the Labels tab, then apply them here.</p>
          <button className="btn btnPrimary" onClick={onGoSort}>Go To Labels</button>
        </div>
        {error && <p className="error">{error}</p>}
        {runs.length > 0 && <Runs runs={runs} onUndo={setUndoAsk} onForget={setForgetAsk} />}
        <Filters filters={filters} onOpen={setFilterOpen} />
        <OnMail title="Labels From This App" labels={onMail} onRemove={setRemoveAsk} />
        <OnMail title="Your Labels In Gmail" labels={yours} onRemove={setRemoveAsk} />
        {asks}
      </section>
    );
  }

  return (
    <section>
      {!plan && !busy && interrupted}
      {!plan && !busy && !job && (
        <div className={`card ${styles.card}`}>
          {/* The picks are made on the Labels tab, so changing them goes back there. */}
          <div className={styles.cardHead}>
            <h2 className="serif">Apply Labels</h2>
            <button className="btn btnGhost btnSmall" onClick={onGoSort}>Change Picks</button>
          </div>
          <ul className={styles.rows}>{rules.map((r) => <li key={r.key}><Blaze name={r.name} /><span>{r.name}</span></li>)}</ul>
          <Check
            checked={onlyNew}
            onChange={(on) => { setOnlyNew(on); saveFlag(APPLY_UNLABELED, on); }}
            title="Skip Labeled Mail"
            note={onlyNew ? 'Mail already labeled by this app stays as it is' : 'Mail already labeled by this app can move to a new label'}
          />
          <Check
            checked={willFilter}
            disabled={!canFilter}
            onChange={(on) => { setNewMail(on); saveFlag(APPLY_FILTERS, on); }}
            title="Label New Mail Too"
            note={!canFilter ? 'Sign out and back in, and allow Gmail settings, to turn this on' : newMail ? 'Adds a Gmail filter for each label, so new mail gets it' : 'Only labels the mail you have now'}
          />
          <button className="btn btnPrimary btnWide" onClick={preview}>Preview Labels</button>
        </div>
      )}

      {busy && (
        <div className={`card ${styles.card}`}>
          <h2 className="serif">{phase === 'finding' ? 'Finding Emails…' : phase === 'applying' ? 'Labeling…' : phase === 'removing' ? 'Removing…' : 'Undoing…'}</h2>
          <div className="progress"><div style={{ width: phase === 'finding' ? '100%' : `${Math.max(4, fraction * 100)}%` }} /></div>
          <p className={styles.small}>{status}{phase === 'applying' && leftMin > 0 ? ` · ${timeLeft(leftMin)} left` : ''}</p>
          {phase !== 'finding' && <p className={styles.small}>Keep this screen open until it finishes.</p>}
          {phase === 'applying' && <button className="btn btnSmall" onClick={() => { pause.current = true; }}>Pause</button>}
        </div>
      )}

      {plan && phase === 'ready' && (
        <div className={`card ${styles.card}`}>
          <p className={`serif ${styles.total}`}>{n(planTotal)} <span>emails to label</span></p>
          <p className={styles.small}>
            {planTotal
              ? `${planMoved ? `${n(planMoved)} of these move from an older label. ` : ''}Nothing has changed in Gmail yet. Applying takes ${minutesWords(applyMinutes(planTotal))}.`
              : willFilter
                ? 'Nothing to label right now. Applying makes the filters, so new mail gets these labels.'
                : 'Nothing to change. The matching mail already has these labels.'}
          </p>
          {plan.groups.some((g) => g.more) && <p className={styles.small}>Some labels match over {n(MAX_EMAILS)} emails. Only the newest {n(MAX_EMAILS)} of each get labeled.</p>}
          <ul className={styles.rows}>
            {plan.groups.map((g) => (
              <li key={g.key}><Blaze name={g.name} /><span>{g.name}</span><b>{n(g.ids.length)}</b></li>
            ))}
          </ul>
          <div className={styles.actions}>
            <button className="btn" onClick={() => { setPlan(null); setPhase('idle'); }}>Cancel</button>
            <button className="btn btnPrimary" disabled={!planTotal && !willFilter} onClick={askApply}>Apply Labels</button>
          </div>
        </div>
      )}

      {error && <p className="error">{error}</p>}
      {!busy && !plan && runs.length > 0 && <Runs runs={runs} onUndo={setUndoAsk} onForget={setForgetAsk} />}
      {!busy && !plan && <Filters filters={filters} onOpen={setFilterOpen} />}
      {!busy && !plan && <OnMail title="Labels From This App" labels={onMail} onRemove={setRemoveAsk} />}
      {!busy && !plan && <OnMail title="Your Labels In Gmail" labels={yours} onRemove={setRemoveAsk} />}
      {asks}
    </section>
  );
}

/** An apply that stopped partway: how far it got, and a way to carry on or let it go. What was labeled stays in Recent Runs to undo. */
function Interrupted({ job, runs, onResume, onDiscard }: { job: Job; runs: Run[]; onResume: () => void; onDiscard: () => void }) {
  const total = job.todo.reduce((s, t) => s + t.ids.length, 0);
  const done = runs.find((r) => r.at === job.at);
  const left = total - (done ? countOf(done) : 0);
  return (
    <div className={`card ${styles.card}`}>
      <h2 className="serif">Apply Not Finished</h2>
      <p className={styles.small}>{n(total - left)} of {n(total)} emails labeled. The rest takes {minutesWords(applyMinutes(left))}.</p>
      <div className={styles.actions}>
        <button className="btn" onClick={onDiscard}>Discard</button>
        <button className="btn btnPrimary" onClick={onResume}>Resume</button>
      </div>
    </div>
  );
}

type OnMailLabel = { id: string; name: string; count: number };

/** A section heading with a caret that opens or closes the section under it. */
function SectionTitle({ title, open, onToggle }: { title: string; open: boolean; onToggle: () => void }) {
  return (
    <button className={styles.sectionBtn} aria-expanded={open} onClick={onToggle}>
      <span className={`${styles.chev} ${open ? styles.chevOpen : ''}`}><ChevronIcon /></span>
      <h3 className="eyebrow">{title}</h3>
    </button>
  );
}

/** Labels on your mail, each with a way to take it off all of those emails at once. */
function OnMail({ title, labels, onRemove }: { title: string; labels: OnMailLabel[]; onRemove: (l: OnMailLabel) => void }) {
  const [shown, setShown] = useState(true);
  if (!labels.length) return null;
  return (
    <div className={styles.runs}>
      <div className={styles.runsHead}>
        <SectionTitle title={title} open={shown} onToggle={() => setShown((v) => !v)} />
      </div>
      {shown && <ul className={`card ${styles.plain}`}>
        {labels.map((l) => (
          <li key={l.id}>
            <Blaze name={l.name} size={12} />
            <span><b>{shortName(l.name)}</b><small>{n(l.count)} {l.count === 1 ? 'email' : 'emails'}</small></span>
            <button className="btn btnSmall" onClick={() => onRemove(l)}>Remove</button>
          </li>
        ))}
      </ul>}
    </div>
  );
}

/** Runs saved before the wording changed say "Label Now" or "Apply Labels"; show them in the past tense like the rest. */
const titleOf = (r: Run) => (r.what === 'Label Now' || r.what === 'Apply Labels' ? 'Applied Labels' : r.what);

/** Past runs, newest first. Each row shows what it did and how many emails; open it for the label list, the date, and Undo. */
function Runs({ runs, onUndo, onForget }: { runs: Run[]; onUndo: (r: Run) => void; onForget: (r: Run) => void }) {
  const [open, setOpen] = useState<number[]>([]);
  const [shown, setShown] = useState(true);
  const foldAll = () => setOpen((o) => (runs.every((r) => o.includes(r.at)) ? [] : runs.map((r) => r.at)));
  const toggle = (at: number) => setOpen((o) => (o.includes(at) ? o.filter((x) => x !== at) : [...o, at]));
  return (
    <div className={styles.runs}>
      <div className={styles.runsHead}>
        <SectionTitle title="Recent Runs" open={shown} onToggle={() => setShown((v) => !v)} />
        {shown && <FoldButton allOpen={runs.every((r) => open.includes(r.at))} onClick={foldAll} />}
      </div>
      {shown && <ul className={`card ${styles.accordion}`}>
        {runs.map((r) => {
          const on = open.includes(r.at);
          return (
            <li key={r.at}>
              <button className={styles.runHead} aria-expanded={on} onClick={() => toggle(r.at)}>
                <span className={styles.runText}>
                  <span className={styles.runTop}>
                    <b>{titleOf(r)} <small>{n(countOf(r))} emails</small></b>
                    <time>{when(r.at)}</time>
                  </span>
                  <span className={styles.tags}>
                    {r.entries.map((e) => <span key={e.labelId} className={styles.tag}><Blaze name={e.name} size={9} />{shortName(e.name)}</span>)}
                  </span>
                </span>
                <span className={`${styles.chev} ${on ? styles.chevOpen : ''}`}><ChevronIcon /></span>
              </button>
              {on && (
                <div className={styles.runBody}>
                  <ul>
                    {r.entries.map((e) => (
                      <li key={e.labelId}><Blaze name={e.name} size={11} /><span>{shortName(e.name)}</span><b>{n(e.ids.length)}</b></li>
                    ))}
                  </ul>
                  <div className={styles.runActions}>
                    <button className="btn btnGhost btnSmall" onClick={() => onForget(r)}>Clear From History</button>
                    <button className="btn btnSmall" onClick={() => onUndo(r)}>Undo</button>
                  </div>
                </div>
              )}
            </li>
          );
        })}
      </ul>}
    </div>
  );
}
