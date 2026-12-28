// The enrichment rules: what the catalog itself says about a pin's missing
// or inconsistent fields. Pure functions, no database.
//
// Every rule is deterministic and explainable, proposes a value only when
// the pin's own data states it, and never touches a field that already has
// a value (except to flag a conflict, which proposes nothing on its own: an
// admin decides). A pin's set year is deliberately NOT used for its release
// year: the two are not necessarily the same.

import { createHash } from 'crypto';
import type { ResearchConfidence } from '@prisma/client';
import type { EnrichableField, FieldValue } from '@/lib/research/fields';

export interface ScannedPin {
  id: string;
  title: string;
  description: string | null;
  releaseDate: Date | null;
  releaseYear: number | null;
  isLimitedEdition: boolean;
  editionSize: number | null;
}

export interface RuleProposal {
  field: EnrichableField;
  rule: string;
  baseValue: FieldValue;
  proposedValue: FieldValue;
  conflict: boolean;
  confidence: ResearchConfidence;
  reason: string;
  // The catalog data the rule read (stored as CATALOG evidence)
  inputs: Record<string, FieldValue>;
}

export const RULES = {
  yearFromDate: 'release-year-from-date',
  yearDateConflict: 'release-year-date-conflict',
  sizeFromText: 'edition-size-from-text',
  limitedFromText: 'limited-edition-from-text',
  limitedFromSize: 'limited-edition-from-size',
} as const;

const MIN_YEAR = 1900; // as updatePinSchema
const maxYear = () => new Date().getUTCFullYear() + 1;
const EARLIEST_PIN_YEAR = 1955; // a 4-digit number from here on reads as a year, not an edition size
const MAX_EDITION = 1_000_000; // as updatePinSchema

// Explicit limited-edition statements. "LE" must be capitals (so words and
// other languages don't match); the number must follow directly.
const EDITION_PATTERNS = [
  /\bLE\s*[-:]?\s*(\d[\d,]*)/g,
  /\bL\.E\.\s*[-:]?\s*(\d[\d,]*)/g,
  /\blimited\s+edition\s+(?:of|size)\s*:?\s*(\d[\d,]*)/gi,
  /\blimited\s+edition\s*:\s*(\d[\d,]*)/gi,
  /\bedition\s+size\s*(?:of|:)?\s*(\d[\d,]*)/gi,
];

// The edition sizes a text states explicitly (each once). Anything unclear
// is left out: "non-LE"/"not LE", "LE 500?", "LE 3 pin set", "LE 2005"
// (a year), malformed numbers, or a number running into more text.
export function editionSizesIn(text: string | null): number[] {
  if (!text) return [];
  const found = new Set<number>();
  for (const pattern of EDITION_PATTERNS) {
    for (const m of text.matchAll(pattern)) {
      const raw = m[1].replace(/,+$/, '');
      const before = text.slice(Math.max(0, m.index - 8), m.index);
      const after = text.slice(m.index + m[0].length - (m[1].length - raw.length));
      if (/\b(?:non|not)[\s-]*(?:an?\s+)?$/i.test(before)) continue;
      if (!/^\d{1,3}(?:,\d{3})+$|^\d+$/.test(raw)) continue;
      if (/^[\p{L}\p{N}]/u.test(after)) continue; // "500th", "500x"
      if (/^\s*[?%+]/.test(after)) continue;
      if (/^\s*-?\s*(?:pins?|pcs?|pieces?)\b/i.test(after)) continue;
      const n = Number(raw.replace(/,/g, ''));
      if (!Number.isInteger(n) || n < 1 || n > MAX_EDITION) continue;
      if (/^\d{4}$/.test(raw) && n >= EARLIEST_PIN_YEAR && n <= maxYear()) continue;
      found.add(n);
    }
  }
  return [...found];
}

export function proposalsFor(pin: ScannedPin): RuleProposal[] {
  const out: RuleProposal[] = [];

  // Rule A: release year from release date
  if (pin.releaseDate) {
    const iso = pin.releaseDate.toISOString();
    const year = pin.releaseDate.getUTCFullYear();
    if (year >= MIN_YEAR && year <= maxYear()) {
      if (pin.releaseYear === null) {
        out.push({
          field: 'releaseYear',
          rule: RULES.yearFromDate,
          baseValue: null,
          proposedValue: year,
          conflict: false,
          confidence: 'HIGH',
          reason: `The pin's release date is ${iso.slice(0, 10)}, but its release year is empty.`,
          inputs: { releaseDate: iso, releaseYear: null },
        });
      } else if (pin.releaseYear !== year) {
        out.push({
          field: 'releaseYear',
          rule: RULES.yearDateConflict,
          baseValue: pin.releaseYear,
          proposedValue: year,
          conflict: true,
          confidence: 'MEDIUM',
          reason:
            `The release date (${iso.slice(0, 10)}) and the release year (${pin.releaseYear}) disagree. ` +
            `Nothing is chosen: accepting sets the release year to ${year}; if the date is the wrong one, ` +
            `reject this and correct the date on the pin.`,
          inputs: { releaseDate: iso, releaseYear: pin.releaseYear },
        });
      }
    }
  }

  // Rule B: edition size stated in the title or description
  if (pin.editionSize === null) {
    const inTitle = editionSizesIn(pin.title);
    const inDescription = editionSizesIn(pin.description);
    const sizes = [...new Set([...inTitle, ...inDescription])];
    if (sizes.length === 1) {
      const size = sizes[0];
      const where = inTitle.includes(size) ? 'title' : 'description';
      const inputs = { [where]: where === 'title' ? pin.title : pin.description, editionSize: null };
      out.push({
        field: 'editionSize',
        rule: RULES.sizeFromText,
        baseValue: null,
        proposedValue: size,
        conflict: false,
        confidence: where === 'title' ? 'HIGH' : 'MEDIUM',
        reason: `The pin's ${where} states a limited edition of ${size.toLocaleString('en-US')}, but its edition size is empty.`,
        inputs,
      });
      if (!pin.isLimitedEdition) {
        out.push({
          field: 'isLimitedEdition',
          rule: RULES.limitedFromText,
          baseValue: false,
          proposedValue: true,
          conflict: false,
          confidence: where === 'title' ? 'HIGH' : 'MEDIUM',
          reason: `The pin's ${where} states a limited edition of ${size.toLocaleString('en-US')}, but it isn't marked as a limited edition.`,
          inputs: { ...inputs, isLimitedEdition: false },
        });
      }
    }
  }

  // Rule C: an edition size means a limited edition
  if (pin.editionSize !== null && !pin.isLimitedEdition) {
    out.push({
      field: 'isLimitedEdition',
      rule: RULES.limitedFromSize,
      baseValue: false,
      proposedValue: true,
      conflict: false,
      confidence: 'HIGH',
      reason: `The pin has an edition size of ${pin.editionSize.toLocaleString('en-US')}, but it isn't marked as a limited edition.`,
      inputs: { editionSize: pin.editionSize, isLimitedEdition: false },
    });
  }

  return out;
}

// Same pin, field, rule, inputs and values: the same proposal. A rejected
// one is therefore never made again, unless the pin's data changes (which
// changes the inputs or the current value, and so the key).
export function ruleDedupeKey(pinId: string, p: RuleProposal): string {
  const inputs = Object.keys(p.inputs)
    .sort()
    .map((k) => [k, p.inputs[k]]);
  const raw = JSON.stringify(['v1', pinId, p.field, p.rule, p.baseValue, p.proposedValue, inputs]);
  return `rule:${createHash('sha256').update(raw).digest('hex')}`;
}
