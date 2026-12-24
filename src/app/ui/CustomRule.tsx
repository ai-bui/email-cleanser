'use client';

import { useState } from 'react';
import { FIELD_NAMES, MAX_CONDS, buildQuery, cleanName, type Cond, type CustomDef, type Field } from '@/lib/customRule';
import { when } from './format';
import { CloseIcon, PlusIcon } from './icons';
import { OFFLINE, errorOf } from './labeling';
import { Sheet } from './Sheet';
import styles from './CustomRule.module.css';

type Peek = { estimate: number; messages: { id: string; fromName: string; subject: string; date: number }[] };
const HINT: Record<Field, string> = { from: 'chase.com', subject: 'statement', text: 'tracking number' };

/** Makes or edits a label of your own. `editing` is false for a new one, including one started from a Starter Pack. */
export function CustomRule({ initial, editing, onSave, onClose, onSignedOut }: { initial: CustomDef | null; editing: boolean; onSave: (d: CustomDef) => void; onClose: () => void; onSignedOut: () => void }) {
  const [name, setName] = useState(initial?.name ?? '');
  const [mode, setMode] = useState<'any' | 'all'>(initial?.mode ?? 'any');
  const [conds, setConds] = useState<Cond[]>(initial?.conds.length ? initial.conds : [{ field: 'from', value: '' }]);
  const [peek, setPeek] = useState<Peek | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const q = buildQuery({ mode, conds });
  const change = (fn: () => void) => {
    fn();
    setPeek(null); // what's shown no longer matches the rule
  };
  const setCond = (i: number, patch: Partial<Cond>) => change(() => setConds((cs) => cs.map((c, j) => (j === i ? { ...c, ...patch } : c))));

  const preview = async () => {
    setBusy(true);
    setError('');
    const res = await fetch(`/api/messages?${new URLSearchParams({ q, max: '5' })}`).catch(() => null);
    setBusy(false);
    if (!res) return setError(OFFLINE);
    if (res.status === 401) return onSignedOut();
    if (!res.ok) return setError(await errorOf(res, 'Could not preview it.'));
    const j = await res.json();
    setPeek({ estimate: j.estimate, messages: j.messages });
  };

  const clean = cleanName(name);
  const save = () => onSave({ id: initial?.id ?? Math.random().toString(36).slice(2, 8), name: clean, mode, conds: conds.filter((c) => c.value.trim()) });

  return (
    <Sheet title={editing ? 'Edit Label' : 'New Label'} onClose={onClose}>
      <label className={`eyebrow ${styles.label}`} htmlFor="rule-name">Name</label>
      <input id="rule-name" className="field" value={name} maxLength={40} placeholder="Bank Statements" onChange={(e) => setName(e.target.value)} />

      <p className={`eyebrow ${styles.label} ${styles.condHead}`}>Conditions</p>
      {/* Any or All only matters once there are two conditions to combine. */}
      {conds.length > 1 && (
        <div className={styles.modes} role="group" aria-label="Match">
          <button className={`chip ${mode === 'any' ? 'chipOn' : ''}`} onClick={() => change(() => setMode('any'))}>Match Any</button>
          <button className={`chip ${mode === 'all' ? 'chipOn' : ''}`} onClick={() => change(() => setMode('all'))}>Match All</button>
        </div>
      )}

      <ul className={styles.conds}>
        {conds.map((c, i) => (
          <li key={i}>
            <select className={styles.select} value={c.field} aria-label="Field" onChange={(e) => setCond(i, { field: e.target.value as Field })}>
              {(Object.keys(FIELD_NAMES) as Field[]).map((f) => <option key={f} value={f}>{FIELD_NAMES[f]}</option>)}
            </select>
            <input className="field" value={c.value} placeholder={HINT[c.field]} aria-label="Contains" onChange={(e) => setCond(i, { value: e.target.value })} />
            {conds.length > 1 && <button className={styles.x} aria-label="Remove Condition" onClick={() => change(() => setConds((cs) => cs.filter((_, j) => j !== i)))}><CloseIcon /></button>}
          </li>
        ))}
      </ul>
      {conds.length < MAX_CONDS && <button className="btn btnGhost btnSmall" onClick={() => change(() => setConds((cs) => [...cs, { field: 'subject', value: '' }]))}><PlusIcon /> Add Condition</button>}
      {error && <p className="error">{error}</p>}
      {peek && (
        <div className={styles.peek}>
          <h3 className="serif">{peek.estimate ? `About ${peek.estimate.toLocaleString()} ${peek.estimate === 1 ? 'Email' : 'Emails'}` : 'No Emails Match'}</h3>
          <ul>
            {peek.messages.map((m) => (
              <li key={m.id}><span className={styles.from}>{m.fromName}</span><span className="muted">{when(m.date)}</span><span className={styles.subject}>{m.subject}</span></li>
            ))}
          </ul>
        </div>
      )}

      <div className={styles.foot}>
        <button className="btn btnSoft" disabled={!q || busy} onClick={preview}>{busy ? 'Looking…' : 'Preview'}</button>
        <button className="btn btnPrimary" disabled={!clean || !q} onClick={save}>Save</button>
      </div>
      {(!clean || !q) && <p className={`muted ${styles.why}`}>{!clean ? 'Give it a name to save it.' : 'Fill in a condition to save it.'}</p>}
    </Sheet>
  );
}
