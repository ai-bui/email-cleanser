'use client';

import { useEffect, useRef, useState } from 'react';
import { rankOf } from '@/lib/categorize';
import { Blaze } from './art';
import { CheckIcon, ChevronIcon } from './icons';
import { Confirm } from './Confirm';
import { FoldButton } from './FoldButton';
import { useKeepAwake } from './useKeepAwake';
import { PARENT, SignedOut, TO_DELETE, change, cleanserLabels, ensure, gather, labelNameFor, undoRun, undoWords, undoneWords, without } from './labeling';
import { LONG_MINUTES, applyMinutes, minutesWords } from './pace';
import { clearJob, countOf, dropRun, loadJob, loadRuns, loadRules, pushRun, saveJob, saveRules, type Job, type Run, type SavedRule } from './rules';
import styles from './Label.module.css';

type Group = { key: string; name: string; labelName: string; ids: string[] };
type Plan = { groups: Group[] };

const when = (ms: number) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const n = (x: number) => x.toLocaleString();

export function Label({ active, rev, onSignedOut, onGoSort, onToast, onApplied }: { active: boolean; rev: number; onSignedOut: () => void; onGoSort: () => void; onToast: (text: string, run?: Run) => void; onApplied: () => void }) {
  const [rules, setRules] = useState<SavedRule[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [skip, setSkip] = useState(true);
  const [phase, setPhase] = useState<'idle' | 'finding' | 'ready' | 'applying' | 'undoing' | 'removing'>('idle');
  const [onMail, setOnMail] = useState<OnMailLabel[]>([]);
  const [status, setStatus] = useState('');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [fraction, setFraction] = useState(0);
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
    refreshLabels();
  }, [active, rev]);

  // The labels this app has put on your mail, with how many emails hold each.
  const refreshLabels = () =>
    fetch('/api/labels').then((r) => (r.ok ? r.json() : { labels: [] })).then((j: { labels: { id: string; name: string; count?: number }[] }) =>
      // Removing only takes a label off emails; the label itself stays in Gmail. Hide the empty ones so there's nothing left to remove.
      setOnMail(j.labels.filter((l) => l.name.startsWith(`${PARENT}/`) && (l.count ?? 0) > 0).map((l) => ({ id: l.id, name: l.name, count: l.count ?? 0 }))),
    ).catch(() => {});

  // Takes one of our labels off every email that has it. The label itself stays in Gmail, and the run can be undone.
  const strip = async (l: OnMailLabel) => {
    const short = l.name.replace(`${PARENT}/`, '');
    setPhase('removing');
    setError('');
    setStatus(short);
    try {
      const ids = await gather(`label:"${l.name}"`);
      if (!ids.length) {
        onToast('Nothing to remove');
      } else {
        await change(ids, [], [l.id], (k) => setFraction(k / ids.length));
        const run: Run = { at: Date.now(), what: `Removed ${short}`, entries: [{ labelId: l.id, name: l.name, ids }], removed: true };
        pushRun(run);
        setRuns(loadRuns());
        onToast(`${n(ids.length)} unlabeled`, run);
      }
      setPhase(plan ? 'ready' : 'idle');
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
      // Skipping leaves out any email that already has one of our labels; To Delete is always left alone.
      const existing = await cleanserLabels();
      const base = without(skip ? [...new Set([...existing, TO_DELETE])] : [TO_DELETE]);
      const claimed = new Set<string>();
      const groups: Group[] = [];
      const ordered = [...rules].sort((a, b) => rankOf(a.key) - rankOf(b.key));
      for (const r of ordered) {
        setStatus(r.name);
        const labelName = labelNameFor(r.name);
        // Mail that already wears this label is left out even when not skipping, so undoing this run never takes off
        // a label an earlier run put on. Only a label that exists is named, so the search never depends on a missing one.
        const found = await gather(`(${r.q}) ${base}${existing.includes(labelName) ? ` -label:"${labelName}"` : ''}`);
        const ids = found.filter((id) => !claimed.has(id));
        ids.forEach((id) => claimed.add(id));
        // Two picks with the same name (a renamed suggestion and your own label, say) fill one Gmail label, so they share a row.
        const same = groups.find((g) => g.labelName === labelName);
        if (same) same.ids.push(...ids);
        else groups.push({ key: r.key, name: r.name, labelName, ids });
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
    const todo = plan.groups.filter((g) => g.ids.length).map((g) => ({ labelName: g.labelName, ids: g.ids }));
    const next: Job = { at: Date.now(), todo };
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
      const total = j.todo.reduce((s, t) => s + t.ids.length, 0);
      setStatus('Making labels');
      const map = await ensure([PARENT, ...j.todo.map((t) => t.labelName)]);
      const prior = loadRuns().find((r) => r.at === j.at)?.entries ?? [];
      const entries: Run['entries'] = [];
      let done = 0;
      for (const t of j.todo) {
        setStatus(t.labelName.replace(`${PARENT}/`, ''));
        const start = prior.find((e) => e.name === t.labelName)?.ids.length ?? 0;
        const finished = await change(
          t.ids.slice(start),
          [map[t.labelName]],
          [],
          (k) => {
            setFraction((done + start + k) / total);
            pushRun({ at: j.at, what: 'Applied Labels', entries: [...entries, { labelId: map[t.labelName], name: t.labelName, ids: t.ids.slice(0, start + k) }] });
          },
          () => pause.current,
        );
        if (!finished) {
          setRuns(loadRuns());
          setPhase('idle');
          return onToast('Paused. You can pick up where it stopped.');
        }
        done += t.ids.length;
        entries.push({ labelId: map[t.labelName], name: t.labelName, ids: t.ids });
      }
      const run: Run = { at: j.at, what: 'Applied Labels', entries };
      pushRun(run);
      clearJob();
      setJob(null);
      setRuns(loadRuns());
      // The picks are used up, so clear them. The Labels tab and the badge on the Apply tab empty out with them.
      saveRules([]);
      setRules([]);
      onApplied();
      onToast(`${n(total)} emails labeled`, run);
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
          title={<>Remove <span className={styles.subject}><Blaze name={removeAsk.name} size={11} />{removeAsk.name.replace(`${PARENT}/`, '')}</span>?</>}
          body={`Takes this label off about ${n(removeAsk.count)} emails. Nothing is deleted, and you can undo it.`}
          action="Remove"
          tone="berry"
          onCancel={() => setRemoveAsk(null)}
          onConfirm={() => { const l = removeAsk; setRemoveAsk(null); strip(l); }}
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
        <OnMail labels={onMail} onRemove={setRemoveAsk} />
        {asks}
      </section>
    );
  }

  return (
    <section>
      {!plan && !busy && interrupted}
      {!plan && !busy && !job && (
        <div className={`card ${styles.card}`}>
          <h2 className="serif">Apply Labels</h2>
          <ul className={styles.rows}>{rules.map((r) => <li key={r.key}><Blaze name={r.name} /><span>{r.name}</span></li>)}</ul>
          <label className={styles.check}>
            <input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} />
            <span className={styles.box} aria-hidden><CheckIcon size={16} /></span>
            <span><b>Skip Already Labeled</b><small>{skip ? 'Leaves labeled mail alone' : 'Mail may get a second label'}</small></span>
          </label>
          <button className="btn btnPrimary btnWide" onClick={preview}>Preview Labels</button>
        </div>
      )}

      {busy && (
        <div className={`card ${styles.card}`}>
          <h2 className="serif">{phase === 'finding' ? 'Finding Emails…' : phase === 'applying' ? 'Labeling…' : phase === 'removing' ? 'Removing…' : 'Undoing…'}</h2>
          <div className="progress"><div style={{ width: phase === 'finding' ? '100%' : `${Math.max(4, fraction * 100)}%` }} /></div>
          <p className={styles.small}>{status}</p>
          {phase === 'applying' && <button className="btn btnSmall" onClick={() => { pause.current = true; }}>Pause</button>}
        </div>
      )}

      {plan && phase === 'ready' && (
        <div className={`card ${styles.card}`}>
          <p className={`serif ${styles.total}`}>{n(planTotal)} <span>emails to label</span></p>
          <p className={styles.small}>{planTotal ? `Nothing has changed in Gmail yet. Applying takes ${minutesWords(applyMinutes(planTotal))}.` : 'Nothing new to label. The matching mail already has a label.'}</p>
          <ul className={styles.rows}>
            {plan.groups.map((g) => (
              <li key={g.key}><Blaze name={g.name} /><span>{g.name}</span><b>{n(g.ids.length)}</b></li>
            ))}
          </ul>
          <div className={styles.actions}>
            <button className="btn" onClick={() => { setPlan(null); setPhase('idle'); }}>Cancel</button>
            <button className="btn btnPrimary" disabled={!planTotal} onClick={askApply}>Apply Labels</button>
          </div>
        </div>
      )}

      {error && <p className="error">{error}</p>}
      {!busy && !plan && runs.length > 0 && <Runs runs={runs} onUndo={setUndoAsk} onForget={setForgetAsk} />}
      {!busy && !plan && <OnMail labels={onMail} onRemove={setRemoveAsk} />}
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

/** Every label this app has put on your mail, each with a way to take it off all of those emails at once. */
function OnMail({ labels, onRemove }: { labels: OnMailLabel[]; onRemove: (l: OnMailLabel) => void }) {
  if (!labels.length) return null;
  return (
    <div className={styles.runs}>
      <h3 className="eyebrow">On Your Mail</h3>
      <ul className={`card ${styles.plain}`}>
        {labels.map((l) => (
          <li key={l.id}>
            <Blaze name={l.name} size={12} />
            <span><b>{l.name.replace(`${PARENT}/`, '')}</b><small>{n(l.count)} emails</small></span>
            <button className="btn btnSmall" onClick={() => onRemove(l)}>Remove</button>
          </li>
        ))}
      </ul>
    </div>
  );
}

const short = (name: string) => name.replace(`${PARENT}/`, '');

/** Runs saved before the wording changed say "Label Now" or "Apply Labels"; show them in the past tense like the rest. */
const titleOf = (r: Run) => (r.what === 'Label Now' || r.what === 'Apply Labels' ? 'Applied Labels' : r.what);

/** Past runs, newest first. Each row shows what it did and how many emails; open it for the label list, the date, and Undo. */
function Runs({ runs, onUndo, onForget }: { runs: Run[]; onUndo: (r: Run) => void; onForget: (r: Run) => void }) {
  const [open, setOpen] = useState<number[]>([]);
  const foldAll = () => setOpen((o) => (runs.every((r) => o.includes(r.at)) ? [] : runs.map((r) => r.at)));
  const toggle = (at: number) => setOpen((o) => (o.includes(at) ? o.filter((x) => x !== at) : [...o, at]));
  return (
    <div className={styles.runs}>
      <div className={styles.runsHead}>
        <h3 className="eyebrow">Recent Runs</h3>
        <FoldButton allOpen={runs.every((r) => open.includes(r.at))} onClick={foldAll} />
      </div>
      <ul className={`card ${styles.accordion}`}>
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
                    {r.entries.map((e) => <span key={e.labelId} className={styles.tag}><Blaze name={e.name} size={9} />{short(e.name)}</span>)}
                  </span>
                </span>
                <span className={`${styles.chev} ${on ? styles.chevOpen : ''}`}><ChevronIcon /></span>
              </button>
              {on && (
                <div className={styles.runBody}>
                  <ul>
                    {r.entries.map((e) => (
                      <li key={e.labelId}><Blaze name={e.name} size={11} /><span>{short(e.name)}</span><b>{n(e.ids.length)}</b></li>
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
      </ul>
    </div>
  );
}
