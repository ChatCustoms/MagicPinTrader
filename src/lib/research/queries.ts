// What the admin Research tab reads: proposals with their evidence and the
// pin's current value, the catalog's gaps, and recent runs.

import { z } from 'zod';
import type { Prisma, ResearchProposalStatus } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ENRICHABLE_FIELDS, fieldJson, isEnrichableField, sameValue } from '@/lib/research/fields';
import { unwrap } from '@/lib/research/values';
import { GAP_SCAN_KEY, parseCursor } from '@/lib/research/gap-scan';

const STATUSES = ['PENDING', 'ACCEPTED', 'REJECTED', 'DEFERRED', 'NEEDS_RESEARCH', 'STALE', 'SUPERSEDED'] as const;

export const proposalListSchema = z.object({
  status: z.enum(STATUSES).default('PENDING'),
  field: z.enum(ENRICHABLE_FIELDS).optional(),
  confidence: z.enum(['LOW', 'MEDIUM', 'HIGH']).optional(),
  pinId: z.string().min(1).max(100).optional(),
  cursor: z.string().min(1).max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ProposalListQuery = z.infer<typeof proposalListSchema>;

const pinSelect = {
  id: true,
  title: true,
  status: true,
  duplicateOfId: true,
  releaseDate: true,
  releaseYear: true,
  manufacturer: true,
  backstampText: true,
  description: true,
  isLimitedEdition: true,
  editionSize: true,
  photos: { take: 1, orderBy: { createdAt: 'asc' as const }, select: { url: true } },
} satisfies Prisma.PinSelect;

export async function listProposals(q: ProposalListQuery) {
  const where: Prisma.ResearchProposalWhereInput = {
    kind: 'PIN_FIELD',
    status: q.status,
    ...(q.field && { field: q.field }),
    ...(q.confidence && { confidence: q.confidence }),
    ...(q.pinId && { pinId: q.pinId }),
  };
  const rows = await prisma.researchProposal.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: q.limit + 1,
    ...(q.cursor && { cursor: { id: q.cursor }, skip: 1 }),
    include: {
      pin: { select: pinSelect },
      createdBy: { select: { name: true } },
      reviewedBy: { select: { name: true } },
      evidence: { include: { evidence: { include: { enteredBy: { select: { name: true } } } } } },
    },
  });
  const page = rows.slice(0, q.limit);
  const grouped = await prisma.researchProposal.groupBy({ by: ['status'], where: { kind: 'PIN_FIELD' }, _count: true });
  const counts = Object.fromEntries(STATUSES.map((s) => [s, 0])) as Record<ResearchProposalStatus, number>;
  for (const g of grouped) counts[g.status] = g._count;

  return {
    counts,
    nextCursor: rows.length > q.limit ? page[page.length - 1].id : null,
    proposals: page.map((p) => {
      const field = isEnrichableField(p.field) ? p.field : null;
      const current = p.pin && field ? fieldJson(field, p.pin[field]) : null;
      const base = unwrap(p.baseValue);
      return {
        id: p.id,
        status: p.status,
        field,
        rule: p.rule,
        reason: p.reason,
        confidence: p.confidence,
        conflict: p.conflict,
        baseValue: base,
        proposedValue: unwrap(p.proposedValue),
        currentValue: current,
        changedSinceProposed: p.pin ? !sameValue(current, base) : false,
        deferUntil: p.deferUntil,
        createdAt: p.createdAt,
        reviewedAt: p.reviewedAt,
        reviewNotes: p.reviewNotes,
        appliedBefore: p.appliedBefore === null ? null : unwrap(p.appliedBefore),
        appliedAfter: p.appliedAfter === null ? null : unwrap(p.appliedAfter),
        enteredBy: p.createdBy?.name ?? null,
        reviewedBy: p.reviewedBy?.name ?? null,
        pin: p.pin && {
          id: p.pin.id,
          title: p.pin.title,
          status: p.pin.status,
          merged: p.pin.duplicateOfId !== null,
          photoUrl: p.pin.photos[0]?.url ?? null,
        },
        evidence: p.evidence.map(({ role, evidence: e }) => ({
          id: e.id,
          role,
          type: e.type,
          title: e.title,
          url: e.url,
          excerpt: e.excerpt,
          catalogRef: e.catalogRef,
          publishedAt: e.publishedAt,
          accessedAt: e.accessedAt,
          confidence: e.confidence,
          enteredBy: e.enteredBy?.name ?? null,
        })),
      };
    }),
  };
}

// Approved, unmerged pins and how many of them are missing each field
export async function catalogGaps() {
  const [row] = await prisma.$queryRaw<Record<string, number>[]>`
    SELECT
      count(*)::int AS pins,
      count(*) FILTER (WHERE "releaseYear" IS NULL)::int AS "missingReleaseYear",
      count(*) FILTER (WHERE "releaseDate" IS NULL)::int AS "missingReleaseDate",
      count(*) FILTER (WHERE "manufacturer" IS NULL OR btrim("manufacturer") = '')::int AS "missingManufacturer",
      count(*) FILTER (WHERE "backstampText" IS NULL OR btrim("backstampText") = '')::int AS "missingBackstamp",
      count(*) FILTER (WHERE "description" IS NULL OR btrim("description") = '')::int AS "missingDescription",
      count(*) FILTER (WHERE "isLimitedEdition" AND "editionSize" IS NULL)::int AS "limitedWithoutSize",
      count(*) FILTER (WHERE NOT "isLimitedEdition" AND "editionSize" IS NOT NULL)::int AS "sizeWithoutLimited",
      count(*) FILTER (WHERE "releaseDate" IS NOT NULL AND "releaseYear" IS NOT NULL
        AND "releaseYear" <> EXTRACT(YEAR FROM "releaseDate")::int)::int AS "yearDateConflicts"
    FROM "Pin" WHERE status = 'APPROVED' AND "duplicateOfId" IS NULL`;
  return row;
}

export async function researchSummary() {
  const [gaps, tasks, runs] = await Promise.all([
    catalogGaps(),
    prisma.researchTask.findMany({
      orderBy: { createdAt: 'asc' },
      select: { id: true, kind: true, dedupeKey: true, status: true, cursor: true, attempts: true, nextRunAt: true, lastError: true, updatedAt: true },
    }),
    prisma.researchRun.findMany({ orderBy: { startedAt: 'desc' }, take: 5 }),
  ]);
  return {
    gaps,
    tasks: tasks.map((t) => {
      const cursor = t.kind === 'GAP_SCAN' ? parseCursor(t.cursor) : null;
      return {
        id: t.id,
        kind: t.kind,
        label: t.dedupeKey === GAP_SCAN_KEY ? 'Catalog gap scan' : t.dedupeKey,
        status: t.status,
        pass: cursor?.pass ?? null,
        midPass: cursor ? cursor.afterId !== null : false,
        attempts: t.attempts,
        nextRunAt: t.nextRunAt,
        lastError: t.lastError,
        updatedAt: t.updatedAt,
      };
    }),
    runs,
  };
}
