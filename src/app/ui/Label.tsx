'use client';

import { useEffect, useState } from 'react';
import { rankOf } from '@/lib/categorize';
import { Blaze } from './art';
import { CheckIcon, CloseIcon } from './icons';
import { PARENT, SignedOut, TO_DELETE, change, cleanserLabels, ensure, gather, labelNameFor, undoRun, without } from './labeling';
import { countOf, dropRun, loadRuns, loadRules, pushRun, type Run, type SavedRule } from './rules';
import styles from './Label.module.css';

type Group = { key: string; name: string; labelName: string; ids: string[] };
type Plan = { groups: Group[] };

const when = (ms: number) => new Date(ms).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
const n = (x: number) => x.toLocaleString();

export function Label({ active, onSignedOut, onGoSort }: { active: boolean; onSignedOut: () => void; onGoSort: () => void }) {
  const [rules, setRules] = useState<SavedRule[]>([]);
  const [runs, setRuns] = useState<Run[]>([]);
  const [skip, setSkip] = useState(true);
  const [phase, setPhase] = useState<'idle' | 'finding' | 'ready' | 'applying' | 'undoing'>('idle');
  const [status, setStatus] = useState('');
  const [plan, setPlan] = useState<Plan | null>(null);
  const [fraction, setFraction] = useState(0);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');

  // Kept categories and past runs live in the browser, so look again whenever this tab is opened.
  useEffect(() => {
    if (!active) return;
    setRules(loadRules());
    setRuns(loadRuns());
  }, [active]);

  const fail = (e: unknown) => {
    if (e instanceof SignedOut) return onSignedOut();
    setError(e instanceof Error ? e.message : 'Something went wrong');
    setPhase(plan ? 'ready' : 'idle');
  };

  // Finds what each kept category would label, and writes nothing. The most specific category claims an email first.
  const preview = async () => {
    setPhase('finding');
    setError('');
    setNote('');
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
        const found = await gather(`(${r.q}) ${base}`);
        const ids = found.filter((id) => !claimed.has(id));
        ids.forEach((id) => claimed.add(id));
        groups.push({ key: r.key, name: r.name, labelName: labelNameFor(r.name), ids });
      }
      setPlan({ groups });
      setPhase('ready');
    } catch (e) {
      fail(e);
    }
  };

  const apply = async () => {
    if (!plan) return;
    setPhase('applying');
    setError('');
    try {
      const todo = plan.groups.filter((g) => g.ids.length).map((g) => ({ labelName: g.labelName, ids: g.ids }));
      const total = todo.reduce((s, t) => s + t.ids.length, 0);
      setStatus('Making labels');
      const map = await ensure([PARENT, ...todo.map((t) => t.labelName)]);
      let done = 0;
      const entries = [];
      for (const t of todo) {
        setStatus(t.labelName.replace(`${PARENT}/`, ''));
        await change(t.ids, [map[t.labelName]], [], (k) => setFraction((done + k) / total));
        done += t.ids.length;
        entries.push({ labelId: map[t.labelName], name: t.labelName, ids: t.ids });
      }
      pushRun({ at: Date.now(), what: 'Apply Labels', entries });
      setRuns(loadRuns());
      setNote(`${n(total)} labeled`);
      setPlan(null);
      setPhase('idle');
    } catch (e) {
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
      setNote(`${n(countOf(run))} unlabeled`);
      setPhase('idle');
    } catch (e) {
      fail(e);
    }
  };

  const forget = (run: Run) => {
    dropRun(run.at);
    setRuns(loadRuns());
  };

  const busy = phase === 'finding' || phase === 'applying' || phase === 'undoing';
  const planTotal = plan ? plan.groups.reduce((s, g) => s + g.ids.length, 0) : 0;

  if (!rules.length && phase === 'idle') {
    return (
      <section className={styles.empty}>
        <h2 className="serif">Nothing Picked Yet</h2>
        <p>Pick a label first.</p>
        <button className="btn btnPrimary" onClick={onGoSort}>Go To Labels</button>
        {note && <p className={styles.note}><CheckIcon /> {note}</p>}
        {runs.length > 0 && <Runs runs={runs} onUndo={undo} onForget={forget} />}
      </section>
    );
  }

  return (
    <section>
      {!plan && !busy && (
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
          <h2 className="serif">{phase === 'finding' ? 'Finding Emails…' : phase === 'applying' ? 'Labeling…' : 'Undoing…'}</h2>
          <div className="progress"><div style={{ width: phase === 'finding' ? '100%' : `${Math.max(4, fraction * 100)}%` }} /></div>
          <p className={styles.small}>{status}</p>
        </div>
      )}

      {plan && phase === 'ready' && (
        <div className={`card ${styles.card}`}>
          <p className={`serif ${styles.total}`}>{n(planTotal)} <span>emails to label</span></p>
          <p className={styles.small}>Nothing has changed in Gmail yet.</p>
          <ul className={styles.rows}>
            {plan.groups.map((g) => (
              <li key={g.key}><Blaze name={g.name} /><span>{g.name}</span><b>{n(g.ids.length)}</b></li>
            ))}
          </ul>
          <div className={styles.actions}>
            <button className="btn" onClick={() => { setPlan(null); setPhase('idle'); }}>Cancel</button>
            <button className="btn btnPrimary" disabled={!planTotal} onClick={apply}>Apply Labels</button>
          </div>
        </div>
      )}

      {note && <p className={styles.note}><CheckIcon /> {note}</p>}
      {error && <p className="error">{error}</p>}
      {!busy && !plan && runs.length > 0 && <Runs runs={runs} onUndo={undo} onForget={forget} />}
    </section>
  );
}

function Runs({ runs, onUndo, onForget }: { runs: Run[]; onUndo: (r: Run) => void; onForget: (r: Run) => void }) {
  return (
    <div className={styles.runs}>
      <h3 className="eyebrow">Recent Runs</h3>
      <ul className="card">
        {runs.map((r) => (
          <li key={r.at}>
            <span><b>{r.what}</b><small>{n(countOf(r))} emails · {when(r.at)}</small></span>
            <button className="btn btnSmall" onClick={() => onUndo(r)}>Undo</button>
            <button className={styles.x} aria-label="Forget" onClick={() => onForget(r)}><CloseIcon /></button>
          </li>
        ))}
      </ul>
    </div>
  );
}
