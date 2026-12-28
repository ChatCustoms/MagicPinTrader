// Research test helpers (test database only).
import { randomUUID } from 'crypto';
import type { Prisma, ResearchConfidence, ResearchProposalStatus } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { GAP_SCAN_KEY, ensureRecurringTasks } from '@/lib/research/gap-scan';
import { RUNNER_ID } from '@/lib/research/tasks';
import type { EnrichableField, FieldValue } from '@/lib/research/fields';
import { wrap } from '@/lib/research/values';

// Empties the task queue and frees the runner (proposals are kept: each
// test looks only at its own pins)
export async function resetResearchQueue() {
  await prisma.researchTask.deleteMany({});
  await prisma.researchRunner.deleteMany({});
}

// The recurring scan task, due now and positioned just after `afterId`
// (default: after every pin that exists now, so its next step scans only
// pins created after this call). Returns the position.
export async function scanFromHere(afterId?: string | null) {
  await ensureRecurringTasks();
  if (afterId === undefined) {
    const [last] = await prisma.$queryRaw<{ id: string | null }[]>`SELECT max(id) AS id FROM "Pin"`;
    afterId = last.id;
  }
  await prisma.researchTask.update({
    where: { dedupeKey: GAP_SCAN_KEY },
    data: { cursor: { pass: 1, afterId }, nextRunAt: new Date(Date.now() - 1000), status: 'QUEUED', attempts: 0 },
  });
  return afterId;
}

export const scanTask = () => prisma.researchTask.findUniqueOrThrow({ where: { dedupeKey: GAP_SCAN_KEY } });

// Makes a lease look expired (as if its holder stopped long ago)
export async function expireTask(id: string) {
  await prisma.$executeRaw`
    UPDATE "ResearchTask" SET "leaseUntil" = (clock_timestamp() AT TIME ZONE 'UTC') - interval '1 second' WHERE id = ${id}`;
}

export async function expireRunner() {
  await prisma.$executeRaw`
    UPDATE "ResearchRunner" SET "leaseUntil" = (clock_timestamp() AT TIME ZONE 'UTC') - interval '1 second' WHERE id = ${RUNNER_ID}`;
}

// An approved pin with the given fields
export async function makeCatalogPin(createdById: string, data: Partial<Prisma.PinUncheckedCreateInput> = {}) {
  return prisma.pin.create({
    data: { title: `Research pin ${randomUUID().slice(0, 8)}`, status: 'APPROVED', createdById, ...data },
  });
}

// A field proposal with one CATALOG evidence, written directly
export async function makeProposal(opts: {
  pinId: string;
  field: EnrichableField;
  base: FieldValue;
  proposed: FieldValue;
  status?: ResearchProposalStatus;
  confidence?: ResearchConfidence;
  rule?: string | null;
  deferUntil?: Date | null;
}) {
  const confidence = opts.confidence ?? 'HIGH';
  return prisma.researchProposal.create({
    data: {
      kind: 'PIN_FIELD',
      pinId: opts.pinId,
      field: opts.field,
      baseValue: wrap(opts.base),
      proposedValue: wrap(opts.proposed),
      rule: opts.rule === undefined ? 'test-rule' : opts.rule,
      reason: 'Test proposal',
      confidence,
      dedupeKey: `test:${randomUUID()}`,
      status: opts.status ?? 'PENDING',
      deferUntil: opts.deferUntil ?? null,
      evidence: {
        create: {
          role: 'SUPPORTS',
          evidence: { create: { type: 'CATALOG', pinId: opts.pinId, catalogRef: { test: true }, confidence } },
        },
      },
    },
  });
}

export const proposalsOf = (pinId: string) =>
  prisma.researchProposal.findMany({ where: { pinId }, orderBy: { createdAt: 'asc' } });
