'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Category, Proposal } from '@/lib/categorize';
import { propose } from '@/lib/categorize';
import { buildQuery, describe, type CustomDef } from '@/lib/customRule';
import type { MessageSummary } from '@/lib/gmail';
import { Art, Avatar } from './art';
import { CustomRule } from './CustomRule';
import { when } from './format';
import { CheckIcon, PencilIcon } from './icons';
import { SignedOut, gather } from './labeling';
import { Packs } from './Packs';
import { loadCustom, loadNames, loadRules, saveCustom, saveNames, saveRules, type SavedRule } from './rules';
import { Sheet } from './Sheet';
import styles from './Sort.module.css';

const BATCH = 25;
const SIZES: [label: string, size: number][] = [['250', 250], ['500', 500], ['1,000', 1000], ['Everything', 0]];

type Open = { kind: 'cat'; key: string } | { kind: 'custom'; id: string };

export function Sort({ onSearch, onSignedOut }: { onSearch: (q: string) => void; onSignedOut: () => void }) {
  const [size, setSize] = useState(500);
  const [phase, setPhase] = useState<'idle' | 'scanning' | 'done'>('idle');
  const [progress, setProgress] = useState({ done: 0, of: 0 });
  const [status, setStatus] = useState('');
  const [sample, setSample] = useState<MessageSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [partial, setPartial] = useState(false);
  const [result, setResult] = useState<Proposal | null>(null);
  const [error, setError] = useState('');
  const [rules, setRules] = useState<SavedRule[]>([]);
  const [names, setNames] = useState<Record<string, string>>({});
  const [customs, setCustoms] = useState<CustomDef[]>([]);
  const [open, setOpen] = useState<Open | null>(null);
  const [emails, setEmails] = useState(false); // inside the category sheet, showing its sampled emails
  const [draft, setDraft] = useState<string | null>(null); // the name being typed while renaming
  const [form, setForm] = useState<CustomDef | 'new' | null>(null);
  const [packs, setPacks] = useState(false);
  const stop = useRef(false);
  const byId = useMemo(() => new Map(sample.map((m) => [m.id, m])), [sample]);

  useEffect(() => {
    setRules(loadRules());
    setNames(loadNames());
    setCustoms(loadCustom());
  }, []);

  // Your own name for a category wins over the suggested one, and it becomes the Gmail label's name.
  const nameOf = (c: Category) => names[c.key] ?? c.name;
  const keptKey = (key: string) => rules.some((r) => r.key === key);
  const close = () => { setOpen(null); setEmails(false); setDraft(null); };

  const rename = (c: Category, raw: string) => {
    const name = raw.replace(/\//g, '-').trim().slice(0, 40);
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

  const toggle = (c: Category) => {
    const next = keptKey(c.key) ? rules.filter((r) => r.key !== c.key) : [...rules, { key: c.key, name: nameOf(c), q: c.q }];
    setRules(next);
    saveRules(next);
  };

  // A rule you wrote is kept from the start, and it takes priority over the suggested categories.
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
    if (!confirm(`Remove ${def.name}?`)) return;
    const nextDefs = customs.filter((c) => c.id !== def.id);
    setCustoms(nextDefs);
    saveCustom(nextDefs);
    const nextRules = rules.filter((r) => r.key !== `custom:${def.id}`);
    setRules(nextRules);
    saveRules(nextRules);
    close();
  };

  // A few failures in a row are usually just Gmail asking us to slow down, so each batch gets a few tries.
  const fetchBatch = async (batch: string[]): Promise<MessageSummary[]> => {
    for (let attempt = 0; ; attempt++) {
      const res = await fetch(`/api/scan/batch?ids=${batch.join(',')}`);
      if (res.status === 401) throw new SignedOut();
      if (res.ok) return (await res.json()).messages;
      if (attempt >= 3) throw new Error((await res.json()).error ?? 'The scan stopped early');
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
    }
  };

  const scan = async () => {
    setPhase('scanning');
    setError('');
    setResult(null);
    setProgress({ done: 0, of: 0 });
    stop.current = false;
    try {
      let ids: string[];
      if (size === 0) {
        // Everything: list every id, then read them all. Takes a few minutes because Gmail limits how fast we can read.
        setStatus('Listing your mail');
        ids = await gather('', (found) => setProgress({ done: found, of: 0 }));
        setTotal(ids.length);
        setPartial(false);
      } else {
        const planRes = await fetch(`/api/scan/plan?size=${size}`);
        if (planRes.status === 401) return onSignedOut();
        if (!planRes.ok) throw new Error((await planRes.json()).error ?? 'Could not start the scan');
        const plan: { ids: string[]; total: number; partial: boolean } = await planRes.json();
        ids = plan.ids;
        setTotal(plan.total);
        setPartial(plan.partial);
      }
      const batches: string[][] = [];
      for (let i = 0; i < ids.length; i += BATCH) batches.push(ids.slice(i, i + BATCH));
      const got: MessageSummary[] = [];
      let next = 0;
      // Two batches at a time stays under Gmail's speed limit.
      const worker = async () => {
        while (next < batches.length && !stop.current) {
          got.push(...(await fetchBatch(batches[next++])));
          setProgress({ done: got.length, of: ids.length });
        }
      };
      await Promise.all([worker(), worker()]);
      if (!got.length) throw new Error('No mail was read');
      setSample(got);
      setResult(propose(got));
      setPhase('done');
    } catch (e) {
      if (e instanceof SignedOut) return onSignedOut();
      setError(e instanceof Error ? e.message : 'The scan stopped early');
      setPhase('idle');
    }
  };

  // The sample is a slice of the mailbox, so scale its share up to a rough size for the whole thing.
  const estimate = (c: Category) => Math.max(c.count, Math.round(c.share * total));
  const cat = open?.kind === 'cat' ? result?.categories.find((c) => c.key === open.key) : undefined;
  const custom = open?.kind === 'custom' ? customs.find((d) => d.id === open.id) : undefined;
  const minutes = Math.max(1, Math.round((progress.of - progress.done) / 2700));

  return (
    <section>
      {phase !== 'done' && (
        <div className={styles.hero}>
          <h2>{phase === 'scanning' ? 'Reading Your Mail' : 'Find Your Categories'}</h2>
          {phase === 'scanning' ? (
            <>
              <div className="progress"><div style={{ width: `${progress.of ? (progress.done / progress.of) * 100 : 5}%` }} /></div>
              <p className="muted">
                {progress.of ? `${progress.done.toLocaleString()} of ${progress.of.toLocaleString()}${progress.of > 1500 ? ` · about ${minutes} min left` : ''}` : `${status || 'Picking a sample'} · ${progress.done.toLocaleString()}`}
              </p>
              {size === 0 && progress.of > 0 && <button className="btn btnSmall" onClick={() => { stop.current = true; }}>Stop</button>}
            </>
          ) : (
            <>
              <div className={styles.sizes}>
                {SIZES.map(([label, s]) => <button key={s} className={`chip ${size === s ? 'chipOn' : ''}`} onClick={() => setSize(s)}>{label}</button>)}
              </div>
              <button className="btn btnPrimary btnWide" onClick={scan}>Scan Sample</button>
            </>
          )}
        </div>
      )}
      {error && <p className="error">{error}</p>}

      <div className={styles.tools}>
        <button className="btn btnSoft" onClick={() => setForm('new')}>New Category</button>
        <button className="btn" onClick={() => setPacks(true)}>Starter Packs</button>
      </div>

      {result && (
        <div className={styles.summary}>
          <span><b>{result.sampleSize.toLocaleString()}</b> of ~{total.toLocaleString()}{partial ? ' newest' : ''}</span>
          <span><b>{result.unmatched.toLocaleString()}</b> for Review</span>
          {rules.length > 0 && <span className={styles.kept}>{rules.length} Kept</span>}
          <button className="btn btnGhost btnSmall" onClick={scan}>Rescan</button>
        </div>
      )}

      {(customs.length > 0 || result) && (
        <ul className={styles.grid}>
          {customs.map((d) => (
            <li key={d.id}>
              <button className={`${styles.tile} ${styles.tileOn}`} onClick={() => setOpen({ kind: 'custom', id: d.id })}>
                <div className={styles.tileArt}><Art seed={`custom:${d.id}`} /></div>
                <span className={styles.badge}><CheckIcon /></span>
                <span className={styles.tileName}>{d.name}</span>
                <span className={styles.tileSub}>Yours</span>
              </button>
            </li>
          ))}
          {result?.categories.map((c) => (
            <li key={c.key}>
              <button className={`${styles.tile} ${keptKey(c.key) ? styles.tileOn : ''}`} onClick={() => setOpen({ kind: 'cat', key: c.key })}>
                <div className={styles.tileArt}><Art seed={c.key} /></div>
                {keptKey(c.key) && <span className={styles.badge}><CheckIcon /></span>}
                <span className={styles.count}>~{estimate(c).toLocaleString()}</span>
                <span className={styles.tileName}>{nameOf(c)}</span>
                <span className={styles.tileSub}>{c.topSenders.join(' · ')}</span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {cat && (
        <Sheet title={emails ? `${nameOf(cat)} · ${cat.count}` : nameOf(cat)} onClose={close}>
          {emails ? (
            <>
              <button className="btn btnGhost btnSmall" onClick={() => setEmails(false)}>‹ Back</button>
              <ul className={styles.list}>
                {cat.ids.map((id) => {
                  const m = byId.get(id)!;
                  return (
                    <li key={id}>
                      <Avatar name={m.fromName} size={38} />
                      <span className={styles.text}>
                        <span className={styles.top}><span className={styles.from}>{m.fromName}</span><span className="muted">{when(m.date)}</span></span>
                        <span className={styles.subject}>{m.subject}</span>
                      </span>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <>
              <div className={styles.sheetArt}><Art seed={cat.key} /></div>
              <p className={styles.big}>About {estimate(cat).toLocaleString()} <span>emails</span></p>
              <p className="muted">{cat.topSenders.join(' · ')}</p>
              {draft === null ? (
                <div className={styles.actions}>
                  <button className={`btn ${keptKey(cat.key) ? 'btnSoft' : 'btnPrimary'}`} onClick={() => toggle(cat)}>{keptKey(cat.key) ? <><CheckIcon /> Kept</> : 'Keep'}</button>
                  <button className="btn" onClick={() => setDraft(nameOf(cat))}><PencilIcon /> Rename</button>
                </div>
              ) : (
                <form className={styles.rename} onSubmit={(e) => { e.preventDefault(); rename(cat, draft); }}>
                  <input className="field" autoFocus value={draft} maxLength={40} aria-label="Name" onChange={(e) => setDraft(e.target.value)} />
                  <button className="btn btnPrimary">Save</button>
                </form>
              )}
              <div className={styles.actions}>
                <button className="btn" onClick={() => setEmails(true)}>See {cat.count} Emails</button>
                <button className="btn" onClick={() => { const q = cat.q; close(); onSearch(q); }}>Search All</button>
              </div>
            </>
          )}
        </Sheet>
      )}

      {custom && (
        <Sheet title={custom.name} onClose={close}>
          <div className={styles.sheetArt}><Art seed={`custom:${custom.id}`} /></div>
          <p className={styles.mine}>{describe(custom)}</p>
          <div className={styles.actions}>
            <button className="btn btnPrimary" onClick={() => { const d = custom; close(); setForm(d); }}>Edit</button>
            <button className="btn" onClick={() => { const q = buildQuery(custom); close(); onSearch(q); }}>Search All</button>
          </div>
          <button className="btn btnGhost btnWide" onClick={() => removeCustom(custom)}>Remove</button>
        </Sheet>
      )}

      {packs && <Packs onClose={() => setPacks(false)} onPick={(d) => { setPacks(false); setForm(d); }} />}
      {form && <CustomRule initial={form === 'new' ? null : form} onSave={saveCustomRule} onClose={() => setForm(null)} onSignedOut={onSignedOut} />}
    </section>
  );
}
