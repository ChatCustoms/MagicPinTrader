// The enrichment rules (src/lib/research/rules.ts): pure functions, no
// database. Each rule proposes a value only when the pin's own data states
// it, never invents one, and never uses the set's year for the release year.
import { describe, expect, it } from 'vitest';
import type { Prisma } from '@prisma/client';
import { RULES, editionSizesIn, proposalsFor, ruleDedupeKey, type ScannedPin } from '@/lib/research/rules';
import { fieldJson, fieldWrite, sameValue } from '@/lib/research/fields';
import { unwrap, wrap } from '@/lib/research/values';
import { parseCursor } from '@/lib/research/gap-scan';

const pin = (over: Partial<ScannedPin> = {}): ScannedPin => ({
  id: 'pin-1',
  title: 'Mickey Mouse',
  description: null,
  releaseDate: null,
  releaseYear: null,
  isLimitedEdition: false,
  editionSize: null,
  ...over,
});

describe('rule A: release year from release date', () => {
  it('proposes the UTC year of the date when the year is empty', () => {
    const [p, ...rest] = proposalsFor(pin({ releaseDate: new Date('2019-06-01T00:00:00Z') }));
    expect(rest).toEqual([]);
    expect(p).toMatchObject({
      field: 'releaseYear',
      rule: RULES.yearFromDate,
      baseValue: null,
      proposedValue: 2019,
      conflict: false,
      confidence: 'HIGH',
    });
    expect(p.inputs).toEqual({ releaseDate: '2019-06-01T00:00:00.000Z', releaseYear: null });
  });

  it('flags a year that disagrees with the date, without choosing', () => {
    const [p] = proposalsFor(pin({ releaseDate: new Date('2019-06-01T00:00:00Z'), releaseYear: 2018 }));
    expect(p).toMatchObject({ rule: RULES.yearDateConflict, baseValue: 2018, proposedValue: 2019, conflict: true, confidence: 'MEDIUM' });
  });

  it('proposes nothing when the year already matches the date', () => {
    expect(proposalsFor(pin({ releaseDate: new Date('2019-06-01T00:00:00Z'), releaseYear: 2019 }))).toEqual([]);
  });

  it('ignores a date outside the allowed years', () => {
    expect(proposalsFor(pin({ releaseDate: new Date('1850-01-01T00:00:00Z') }))).toEqual([]);
  });
});

describe('rule B: edition size stated in the text', () => {
  it.each([
    ['LE 500', 500],
    ['LE500', 500],
    ['LE-750', 750],
    ['LE: 1,000', 1000],
    ['L.E. 250', 250],
    ['Limited Edition of 5000', 5000],
    ['Limited Edition of 2,000', 2000],
    ['limited edition size 300', 300],
    ['Limited edition: 1500', 1500],
    ['Edition size: 400', 400],
    ['Haunted Mansion (LE 3000)', 3000],
  ])('finds %j', (text, size) => {
    expect(editionSizesIn(text)).toEqual([size]);
  });

  it.each([
    'non-LE 500',
    'Not LE 500',
    'LE 2005', // a year, not a size
    'LE 3 pin set',
    'LE 4 pins',
    'LE 500?',
    'LE 50%',
    'LE 500+',
    'LE 500th anniversary',
    'TABLE 5',
    'le 500', // lowercase "le" is a word in other languages
    'LE 1,00',
    'LE 0',
    'LE 2000000',
    'Limited edition',
    '',
  ])('finds nothing in %j', (text) => {
    expect(editionSizesIn(text)).toEqual([]);
  });

  it('proposes the size (and limited edition) from the title with HIGH confidence', () => {
    const out = proposalsFor(pin({ title: 'Figment LE 500' }));
    expect(out.map((p) => [p.field, p.rule, p.proposedValue, p.confidence])).toEqual([
      ['editionSize', RULES.sizeFromText, 500, 'HIGH'],
      ['isLimitedEdition', RULES.limitedFromText, true, 'HIGH'],
    ]);
  });

  it('gives MEDIUM confidence when the size is only in the description', () => {
    const out = proposalsFor(pin({ description: 'Released as a Limited Edition of 750.' }));
    expect(out[0]).toMatchObject({ field: 'editionSize', proposedValue: 750, confidence: 'MEDIUM' });
  });

  it('proposes only the size when the pin is already marked limited', () => {
    const out = proposalsFor(pin({ title: 'Figment LE 500', isLimitedEdition: true }));
    expect(out.map((p) => p.field)).toEqual(['editionSize']);
  });

  it('proposes nothing when the text states two different sizes', () => {
    expect(proposalsFor(pin({ title: 'Figment LE 500', description: 'LE 750' }))).toEqual([]);
  });

  it('agrees when title and description state the same size', () => {
    const out = proposalsFor(pin({ title: 'Figment LE 500', description: 'Limited edition of 500' }));
    expect(out[0]).toMatchObject({ field: 'editionSize', proposedValue: 500, confidence: 'HIGH' });
  });

  it('never replaces an edition size the pin already has', () => {
    const out = proposalsFor(pin({ title: 'Figment LE 500', editionSize: 750, isLimitedEdition: true }));
    expect(out).toEqual([]);
  });
});

describe('rule C: an edition size means a limited edition', () => {
  it('proposes limited edition when there is a size', () => {
    expect(proposalsFor(pin({ editionSize: 300 }))).toEqual([
      expect.objectContaining({ field: 'isLimitedEdition', rule: RULES.limitedFromSize, baseValue: false, proposedValue: true, confidence: 'HIGH' }),
    ]);
  });

  it('proposes nothing when already limited', () => {
    expect(proposalsFor(pin({ editionSize: 300, isLimitedEdition: true }))).toEqual([]);
  });
});

describe('no fabricated values', () => {
  it('proposes nothing for a pin with empty fields', () => {
    expect(proposalsFor(pin())).toEqual([]);
    expect(proposalsFor(pin({ title: '', description: '' }))).toEqual([]);
  });

  it('never uses a year from a set name or a title for the release year', () => {
    // Scanned pins carry no set data at all; a year in the title isn't used either
    expect(proposalsFor(pin({ title: '2019 Disneyland Resort Mystery Set' }))).toEqual([]);
    expect(Object.keys(pin())).not.toContain('setYear');
  });

  it('only ever proposes the enrichable fields', () => {
    const out = proposalsFor(pin({ title: 'LE 500', releaseDate: new Date('2001-01-01T00:00:00Z'), releaseYear: 2000 }));
    for (const p of out) expect(['releaseYear', 'editionSize', 'isLimitedEdition']).toContain(p.field);
  });
});

describe('dedupe keys', () => {
  const base = pin({ releaseDate: new Date('2019-06-01T00:00:00Z') });

  it('are stable for the same pin data', () => {
    const [a] = proposalsFor(base);
    const [b] = proposalsFor({ ...base });
    expect(ruleDedupeKey(base.id, a)).toBe(ruleDedupeKey(base.id, b));
    expect(ruleDedupeKey(base.id, a)).toMatch(/^rule:[0-9a-f]{64}$/);
  });

  it('change when the pin, its data or the inputs change', () => {
    const [a] = proposalsFor(base);
    const [other] = proposalsFor({ ...base, releaseDate: new Date('2020-06-01T00:00:00Z') });
    expect(ruleDedupeKey('pin-2', a)).not.toBe(ruleDedupeKey(base.id, a));
    expect(ruleDedupeKey(base.id, other)).not.toBe(ruleDedupeKey(base.id, a));
  });

  it("don't depend on the order of the inputs", () => {
    const [a] = proposalsFor(base);
    const reordered = { ...a, inputs: { releaseYear: null, releaseDate: a.inputs.releaseDate } };
    expect(ruleDedupeKey(base.id, reordered)).toBe(ruleDedupeKey(base.id, a));
  });
});

describe('field values', () => {
  it('store dates as ISO strings and empty text as null', () => {
    expect(fieldJson('releaseDate', new Date('2019-06-01T00:00:00Z'))).toBe('2019-06-01T00:00:00.000Z');
    expect(fieldJson('description', '   ')).toBeNull();
    expect(fieldJson('editionSize', null)).toBeNull();
    expect(sameValue(null, null)).toBe(true);
    expect(sameValue(2019, 2018)).toBe(false);
  });

  it('round-trip through the stored wrapper', () => {
    for (const v of [null, 0, 2019, true, false, 'text']) expect(unwrap(wrap(v) as Prisma.JsonValue)).toBe(v);
    expect(unwrap({})).toBeNull();
    expect(unwrap([1])).toBeNull();
  });

  it('are checked like a pin edit before being written', () => {
    expect(fieldWrite('releaseYear', 2019)).toMatchObject({ ok: true });
    expect(fieldWrite('releaseYear', 1800).ok).toBe(false);
    expect(fieldWrite('editionSize', 0).ok).toBe(false);
    expect(fieldWrite('editionSize', null).ok).toBe(false);
    expect(fieldWrite('description', '').ok).toBe(false);
    expect(fieldWrite('isLimitedEdition', 'yes').ok).toBe(false);
  });
});

describe('scan cursor', () => {
  it('falls back to the start of pass 1 for anything malformed', () => {
    expect(parseCursor(null)).toEqual({ pass: 1, afterId: null });
    expect(parseCursor({ pass: -2, afterId: 7 })).toEqual({ pass: 1, afterId: null });
    expect(parseCursor({ pass: 3, afterId: 'abc' })).toEqual({ pass: 3, afterId: 'abc' });
  });
});
