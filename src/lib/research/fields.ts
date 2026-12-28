// The pin fields research may propose values for, how their values are
// stored in a proposal (JSON), and how a proposed value is checked before it
// is written. Writes go through the same validation as editing a pin
// (updatePinSchema), so a proposal can never store what an edit couldn't.

import { updatePinSchema } from '@/lib/validations';

export const ENRICHABLE_FIELDS = [
  'releaseDate',
  'releaseYear',
  'manufacturer',
  'backstampText',
  'description',
  'isLimitedEdition',
  'editionSize',
] as const;
export type EnrichableField = (typeof ENRICHABLE_FIELDS)[number];

export const FIELD_LABELS: Record<EnrichableField, string> = {
  releaseDate: 'Release date',
  releaseYear: 'Release year',
  manufacturer: 'Manufacturer',
  backstampText: 'Backstamp',
  description: 'Description',
  isLimitedEdition: 'Limited edition',
  editionSize: 'Edition size',
};

export type FieldValue = string | number | boolean | null;

export function isEnrichableField(field: unknown): field is EnrichableField {
  return typeof field === 'string' && (ENRICHABLE_FIELDS as readonly string[]).includes(field);
}

// The pin's value of the field, as stored in a proposal: dates as ISO
// strings, empty text as null
export function fieldJson(field: EnrichableField, value: unknown): FieldValue {
  if (value === null || value === undefined) return null;
  if (field === 'releaseDate') return value instanceof Date ? value.toISOString() : String(value);
  if (typeof value === 'string') return value.trim() === '' ? null : value;
  return value as FieldValue;
}

export function sameValue(a: unknown, b: unknown): boolean {
  return (a ?? null) === (b ?? null);
}

// Checks a proposed value as a pin edit would and returns the Prisma data
// that writes it, or why it can't be written. Proposals never clear a field.
export function fieldWrite(
  field: EnrichableField,
  value: unknown
): { ok: true; data: Record<string, unknown> } | { ok: false; error: string } {
  if (value === null || value === undefined || value === '') return { ok: false, error: 'A proposal must give a value' };
  const parsed = updatePinSchema.pick({ [field]: true } as Record<EnrichableField, true>).safeParse({ [field]: value });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? 'Invalid value' };
  const checked = (parsed.data as Record<string, unknown>)[field];
  if (checked === undefined || checked === null || checked === '') return { ok: false, error: 'A proposal must give a value' };
  return { ok: true, data: { [field]: field === 'releaseDate' ? new Date(checked as string) : checked } };
}

// The JSON form of a value that passed fieldWrite
export function writtenJson(field: EnrichableField, data: Record<string, unknown>): FieldValue {
  return fieldJson(field, data[field]);
}
