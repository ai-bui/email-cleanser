// A category you write yourself: a name plus a few conditions, turned into one Gmail search. Gmail runs the search on
// its own servers, so even a rule on the text of an email never sends that text to this app.

export type Field = 'from' | 'subject' | 'text';
export type Cond = { field: Field; value: string };
export type CustomDef = { id: string; name: string; mode: 'any' | 'all'; conds: Cond[] };

export const MAX_CONDS = 10;
export const FIELD_NAMES: Record<Field, string> = { from: 'Sender', subject: 'Subject', text: 'Text' };

// Quotes, brackets, and a leading minus would change what the search means, so they never get through.
const clean = (v: string) => v.replace(/["(){}\\]/g, ' ').replace(/\s+/g, ' ').trim().replace(/^-+/, '').trim();

function term(c: Cond): string {
  const v = clean(c.value);
  if (!v) return '';
  const q = /\s/.test(v) || /^(OR|AND)$/.test(v) ? `"${v}"` : v;
  return c.field === 'text' ? q : `${c.field}:${q}`;
}

/** The Gmail search for a rule, or an empty string while it has nothing to match yet. */
export function buildQuery(def: Pick<CustomDef, 'mode' | 'conds'>): string {
  const terms = def.conds.slice(0, MAX_CONDS).map(term).filter(Boolean);
  if (!terms.length) return '';
  if (terms.length === 1) return terms[0];
  return def.mode === 'any' ? `(${terms.join(' OR ')})` : `(${terms.join(' ')})`;
}

/** The rule in words for a card, like "Sender chase.com · Subject statement". */
export function describe(def: Pick<CustomDef, 'conds'>): string {
  return def.conds.filter((c) => clean(c.value)).map((c) => `${FIELD_NAMES[c.field]} ${clean(c.value)}`).join(' · ');
}

export const cleanName = (raw: string) => raw.replace(/\//g, '-').trim().slice(0, 40);
