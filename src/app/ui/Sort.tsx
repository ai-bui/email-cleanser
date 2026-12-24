'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type { Category, Proposal } from '@/lib/categorize';
import { propose } from '@/lib/categorize';
import { buildQuery, describe, type CustomDef } from '@/lib/customRule';
import type { MessageSummary } from '@/lib/gmail';
import { Avatar, Blaze } from './art';
import { CustomRule } from './CustomRule';
import { FoldButton } from './FoldButton';
import { when } from './format';
import { ArrowIcon, BoxIcon, CheckIcon, ChevronIcon, PencilIcon, PlusIcon } from './icons';
import { SignedOut, gather } from './labeling';
import { Packs } from './Packs';
import { loadCustom, loadNames, loadRules, saveCustom, saveNames, saveRules, type SavedRule } from './rules';
import { Sheet } from './Sheet';
import styles from './Sort.module.css';

const BATCH = 25;
const SIZES: [label: string, size: number][] = [['250', 250], ['500', 500], ['1,000', 1000], ['Everything', 0]];

type Open = { kind: 'cat'; key: string };

export function Sort({ rev, onSearch, onSignedOut, onKept, onGoLabel, onOpenMail }: { rev: number; onSearch: (q: string) => void; onOpenMail: (m: MessageSummary) => void; onSignedOut: () => void; onKept: (n: number) => void; onGoLabel: () => void }) {
  const [size, setSize] = useState(500);
  const [phase, setPhase] = useState<'idle' | 'scanning' | 'done'>('idle');
  const [progress, setProgress] = useState({ done: 0, of: 0 });
  const [status, setStatus] = useState('');
  const [sample, setSample] = useState<MessageSummary[]>([]);
  const [total, setTotal] = useState(0);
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
  const stop = useRef(false);
  const byId = useMemo(() => new Map(sample.map((m) => [m.id, m])), [sample]);

  useEffect(() => {
    setRules(loadRules());
    setNames(loadNames());
    setCustoms(loadCustom());
  }, []);

  // Applying labels clears the picks, so look again when told something changed elsewhere.
  useEffect(() => { if (rev) setRules(loadRules()); }, [rev]);

  // The tab bar shows how many are kept, so the way to the Label tab is always in view.
  useEffect(() => onKept(rules.length), [rules, onKept]);

  // Your own name for a category wins over the suggested one, and it becomes the Gmail label's name.
  const nameOf = (c: Category) => names[c.key] ?? c.name;
  const keptKey = (key: string) => rules.some((r) => r.key === key);
  const close = () => { setOpen(null); setDraft(null); };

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
  const flip = (key: string) => setExpanded((e) => (e.includes(key) ? e.filter((k) => k !== key) : [...e, key]));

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
      } else {
        const planRes = await fetch(`/api/scan/plan?size=${size}`);
        if (planRes.status === 401) return onSignedOut();
        if (!planRes.ok) throw new Error((await planRes.json()).error ?? 'Could not start the scan');
        const plan: { ids: string[]; total: number } = await planRes.json();
        ids = plan.ids;
        setTotal(plan.total);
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
  const minutes = Math.max(1, Math.round((progress.of - progress.done) / 2700));

  return (
    <section>
      {phase !== 'done' && (
        <div className={`card ${styles.hero}`}>
          {phase === 'scanning' ? (
            <>
              <h2 className="serif">Reading Your Mail</h2>
              <div className="progress"><div style={{ width: `${progress.of ? (progress.done / progress.of) * 100 : 5}%` }} /></div>
              <p className="muted">
                {progress.of ? `${progress.done.toLocaleString()} of ${progress.of.toLocaleString()}${progress.of > 1500 ? ` · about ${minutes} min left` : ''}` : `${status || 'Picking a sample'} · ${progress.done.toLocaleString()}`}
              </p>
              {size === 0 && progress.of > 0 && <button className="btn btnSmall" onClick={() => { stop.current = true; }}>Stop Here</button>}
            </>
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
              <button className="btn btnPrimary btnWide" onClick={scan}>Scan Sample</button>
            </>
          )}
        </div>
      )}
      {error && <p className="error">{error}</p>}

      <div className={styles.head}>
        <h3 className="eyebrow">Custom Labels</h3>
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
                <button className={styles.keep} aria-pressed={keptKey(`custom:${d.id}`)} aria-label={`Keep ${d.name}`} onClick={() => toggleCustom(d)}><span><CheckIcon size={16} /></span></button>
                {isOpen && (
                  <div className={styles.panel}>
                    <div className={styles.actions}>
                      <button className="btn btnSmall" onClick={() => setForm(d)}><PencilIcon /> Edit</button>
                      <button className="btn btnSmall" onClick={() => onSearch(buildQuery(d))}>Search All</button>
                      <button className={`btn btnSmall ${styles.remove}`} onClick={() => removeCustom(d)}>Remove</button>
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

      {result && (
        <>
          <div className={styles.head}>
            <h3 className="eyebrow">Suggested <span className={styles.read}>· {result.sampleSize.toLocaleString()} of ~{total.toLocaleString()}</span></h3>
            <span className={styles.bulk}>
              <FoldButton allOpen={cats.every((c) => expanded.includes(c.key))} onClick={() => foldAll(cats.map((c) => c.key))} />
              <button className="btn btnGhost btnSmall" onClick={() => setAll(!allKept)}>{allKept ? 'Deselect All' : 'Select All'}</button>
              <button className="btn btnGhost btnSmall" onClick={scan}>Rescan</button>
            </span>
          </div>
          <ul className={`card ${styles.list}`}>
            {cats.map((c) => {
              const on = keptKey(c.key);
              const isOpen = expanded.includes(c.key);
              return (
                <li key={c.key} className={on ? styles.on : ''}>
                  <button className={styles.main} aria-expanded={isOpen} onClick={() => flip(c.key)}>
                    <Blaze name={nameOf(c)} />
                    <span className={styles.text}><b>{nameOf(c)}</b><small>~{estimate(c).toLocaleString()} emails</small></span>
                    <span className={`${styles.chev} ${isOpen ? styles.chevOpen : ''}`}><ChevronIcon /></span>
                  </button>
                  <button className={styles.keep} aria-pressed={on} aria-label={`Keep ${nameOf(c)}`} onClick={() => toggle(c)}><span><CheckIcon size={16} /></span></button>
                  {isOpen && (
                    <div className={styles.panel}>
                      <p className="muted">{c.topSenders.join(' · ')}</p>
                      {draft?.key === c.key ? (
                        <form className={styles.rename} onSubmit={(e) => { e.preventDefault(); rename(c, draft.value); }}>
                          <input className="field" autoFocus value={draft.value} maxLength={40} aria-label="Name" onChange={(e) => setDraft({ key: c.key, value: e.target.value })} />
                          <button className="btn btnPrimary">Save</button>
                        </form>
                      ) : (
                        <div className={styles.actions}>
                          <button className="btn btnSmall" onClick={() => setDraft({ key: c.key, value: nameOf(c) })}><PencilIcon /> Rename</button>
                          <button className="btn btnSmall" onClick={() => setOpen({ kind: 'cat', key: c.key })}>{c.count} Emails</button>
                          <button className="btn btnSmall" onClick={() => onSearch(c.q)}>Search All</button>
                        </div>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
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
        <Sheet title={`${nameOf(cat)} · ${cat.count}`} onClose={close}>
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

      {packs && <Packs onClose={() => setPacks(false)} onPick={(d) => { setPacks(false); setForm(d); }} />}
      {form && <CustomRule initial={form === 'new' ? null : form} onSave={saveCustomRule} onClose={() => setForm(null)} onSignedOut={onSignedOut} />}
    </section>
  );
}
