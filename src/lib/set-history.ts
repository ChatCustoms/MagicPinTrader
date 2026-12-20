// A set's history (SetChange) and the snapshots used to describe changes
// and to apply suggested fixes.
//
// History is shown publicly for published sets, so the descriptions never
// name a pin that isn't approved (those are only counted).

import type { Prisma, SetCategory, SetChangeKind } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { SET_CATEGORIES } from '@/lib/set-categories';

type Db = Prisma.TransactionClient | typeof prisma;

export interface SetSnapshot {
  name: string;
  year: number | null;
  category: SetCategory | null;
  notes: string | null;
  coverPinId: string | null;
  pinIds: string[]; // in order
}

export const SNAPSHOT_FIELDS = ['name', 'year', 'category', 'notes', 'coverPinId', 'pinIds'] as const;
export type SnapshotField = (typeof SNAPSHOT_FIELDS)[number];

// The set's fields and pins. publicOnly: only its approved, unmerged pins
// (what suggested fixes work on)
export async function snapshotOf(setId: string, db: Db = prisma, { publicOnly = false } = {}): Promise<SetSnapshot | null> {
  const set = await db.set.findUnique({
    where: { id: setId },
    select: {
      name: true, year: true, category: true, notes: true, coverPinId: true,
      pins: {
        ...(publicOnly && { where: { pin: { status: 'APPROVED' as const, duplicateOfId: null } } }),
        orderBy: [{ position: 'asc' }, { pinId: 'asc' }],
        select: { pinId: true },
      },
    },
  });
  if (!set) return null;
  const { pins, ...rest } = set;
  return { ...rest, pinIds: pins.map((p) => p.pinId) };
}

export function sameField(field: SnapshotField, a: SetSnapshot, b: SetSnapshot) {
  return field === 'pinIds' ? a.pinIds.join(',') === b.pinIds.join(',') : (a[field] ?? null) === (b[field] ?? null);
}

// The fields that differ between two snapshots
export function changedFields(a: SetSnapshot, b: SetSnapshot): SnapshotField[] {
  return SNAPSHOT_FIELDS.filter((f) => !sameField(f, a, b));
}

const quote = (s: string) => `“${s}”`;

function pinList(ids: string[], titles: Map<string, string>) {
  const named = ids.filter((id) => titles.has(id)).map((id) => titles.get(id)!);
  const unnamed = ids.length - named.length;
  const shown = named.slice(0, 5);
  const parts = [...shown];
  if (named.length > shown.length) parts.push(`${named.length - shown.length} more`);
  if (unnamed > 0) parts.push(`${unnamed} awaiting review`);
  return parts.join(', ');
}

// Short, human descriptions of what changed from `before` to `after`.
// `titles`: approved pins' titles (other pins are only counted).
export function describeChanges(before: SetSnapshot, after: SetSnapshot, titles: Map<string, string>): string[] {
  const out: string[] = [];
  if (before.name !== after.name) out.push(`Renamed from ${quote(before.name)} to ${quote(after.name)}`);
  if (before.year !== after.year) out.push(`Release year ${before.year ?? 'not set'} → ${after.year ?? 'not set'}`);
  if (before.category !== after.category) {
    const label = (c: SetCategory | null) => (c ? SET_CATEGORIES[c] : 'none');
    out.push(`Category ${label(before.category)} → ${label(after.category)}`);
  }
  if ((before.notes ?? '') !== (after.notes ?? '')) out.push('Description updated');
  const was = new Set(before.pinIds);
  const now = new Set(after.pinIds);
  const added = after.pinIds.filter((id) => !was.has(id));
  const removed = before.pinIds.filter((id) => !now.has(id));
  const n = (k: number) => `${k} pin${k !== 1 ? 's' : ''}`;
  if (added.length) out.push(`Added ${n(added.length)}: ${pinList(added, titles)}`);
  if (removed.length) out.push(`Removed ${n(removed.length)}: ${pinList(removed, titles)}`);
  const kept = after.pinIds.filter((id) => was.has(id));
  const keptBefore = before.pinIds.filter((id) => now.has(id));
  if (kept.join(',') !== keptBefore.join(',')) out.push('Pin order changed');
  if (before.coverPinId !== after.coverPinId) out.push('Cover picture changed');
  return out;
}

// Titles of the approved pins among these ids, for describeChanges
export async function approvedTitles(ids: string[], db: Db = prisma) {
  if (ids.length === 0) return new Map<string, string>();
  const pins = await db.pin.findMany({
    where: { id: { in: [...new Set(ids)] }, status: 'APPROVED', duplicateOfId: null },
    select: { id: true, title: true },
  });
  return new Map(pins.map((p) => [p.id, p.title]));
}

// Describes the change between two snapshots, with approved pins named
export async function describe(before: SetSnapshot, after: SetSnapshot, db: Db = prisma) {
  return describeChanges(before, after, await approvedTitles([...before.pinIds, ...after.pinIds], db));
}

export function recordChange(
  db: Db,
  change: { setId: string; actorId: string | null; kind: SetChangeKind; details?: string[]; correctionId?: string }
) {
  return db.setChange.create({
    data: {
      setId: change.setId,
      actorId: change.actorId,
      kind: change.kind,
      details: change.details ?? [],
      correctionId: change.correctionId,
    },
  });
}

export interface HistoryEntry {
  id: string;
  kind: SetChangeKind;
  details: string[];
  at: Date;
  creditTo: string | null; // for an accepted fix: who suggested it (display name)
  actor?: string | null; // staff only: who did it
}

// A set's history, newest first. Public view (withActors false): only what
// happened since the set was first published, and no names but the
// suggesters credited for fixes.
export async function setHistory(setId: string, { withActors }: { withActors: boolean }): Promise<HistoryEntry[]> {
  let since: Date | undefined;
  if (!withActors) {
    const first = await prisma.setChange.findFirst({ where: { setId, kind: 'APPROVED' }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
    since = first?.createdAt;
  }
  const rows = await prisma.setChange.findMany({
    where: {
      setId,
      ...(!withActors && {
        kind: { in: ['APPROVED', 'EDITED', 'CORRECTION_ACCEPTED', 'RESTORED'] },
        ...(since && { createdAt: { gte: since } }),
      }),
    },
    orderBy: { createdAt: 'desc' },
    take: 30,
    select: {
      id: true, kind: true, details: true, createdAt: true,
      actor: { select: { name: true } },
      correction: { select: { createdBy: { select: { name: true } } } },
    },
  });
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    details: Array.isArray(r.details) ? (r.details as string[]) : [],
    at: r.createdAt,
    creditTo: r.correction?.createdBy?.name ?? null,
    ...(withActors && { actor: r.actor?.name ?? null }),
  }));
}
