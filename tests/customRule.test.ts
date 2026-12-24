import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildQuery, cleanName, describe } from '../src/lib/customRule.ts';

test('one condition is a plain Gmail search', () => {
  assert.equal(buildQuery({ mode: 'any', conds: [{ field: 'from', value: 'chase.com' }] }), 'from:chase.com');
  assert.equal(buildQuery({ mode: 'any', conds: [{ field: 'text', value: 'invoice' }] }), 'invoice');
});

test('several conditions join with OR for any and with spaces for all', () => {
  const conds = [{ field: 'from' as const, value: 'chase.com' }, { field: 'subject' as const, value: 'statement' }];
  assert.equal(buildQuery({ mode: 'any', conds }), '(from:chase.com OR subject:statement)');
  assert.equal(buildQuery({ mode: 'all', conds }), '(from:chase.com subject:statement)');
});

test('phrases are quoted, and blank conditions are ignored', () => {
  assert.equal(buildQuery({ mode: 'any', conds: [{ field: 'subject', value: ' your   order ' }, { field: 'text', value: '  ' }] }), 'subject:"your order"');
  assert.equal(buildQuery({ mode: 'any', conds: [] }), '');
  assert.equal(buildQuery({ mode: 'any', conds: [{ field: 'text', value: '   ' }] }), '');
});

test('characters that would change the search are stripped', () => {
  assert.equal(buildQuery({ mode: 'any', conds: [{ field: 'text', value: 'a") OR (b' }] }), '"a OR b"');
  assert.equal(buildQuery({ mode: 'any', conds: [{ field: 'from', value: '-boss@x.com' }] }), 'from:boss@x.com');
  assert.equal(buildQuery({ mode: 'any', conds: [{ field: 'text', value: 'OR' }] }), '"OR"');
});

test('a rule is described in words, and names are tidied', () => {
  assert.equal(describe({ conds: [{ field: 'from', value: 'chase.com' }, { field: 'text', value: 'tracking number' }] }), 'Sender chase.com · Text tracking number');
  assert.equal(cleanName('  Money/Bills  '), 'Money-Bills');
  assert.equal(cleanName('x'.repeat(60)).length, 40);
});

test('every starter pack makes a working search and fits the limits', async () => {
  const { PACKS } = await import('../src/lib/packs.ts');
  const { MAX_CONDS } = await import('../src/lib/customRule.ts');
  assert.ok(PACKS.length >= 5);
  for (const p of PACKS) {
    assert.ok(buildQuery(p).length > 0, p.name);
    assert.ok(p.name === cleanName(p.name), p.name);
    assert.ok(p.conds.length <= MAX_CONDS, p.name);
  }
});
