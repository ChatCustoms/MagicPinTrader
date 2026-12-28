// The recurring catalog gap scan (task kind GAP_SCAN).
//
// One task, "gap-scan:catalog", exists for ever (its unique key makes a
// second active scan impossible). Each pass walks the approved, unmerged
// catalog in id order, 100 pins per step, with the last id done as its
// cursor, so an interrupted pass resumes where it stopped. When a pass
// reaches the end, the same task is queued again for RESCAN_AFTER_HOURS
// later with a fresh cursor: the next daily run starts the next pass, so
// pins added since (whatever their id) are inspected then.
//
// Each step, in one transaction: lock the batch's pins (FOR SHARE, so none
// changes while it is read and proposals record its values), check the
// runner and task leases, then write. Proposals for a pin whose data no
// longer gives them are marked STALE; proposals already made (same key,
// whatever their status, including rejected) are never made again.

import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { lockPins, lockedTransaction } from '@/lib/pin-lock';
import { proposalsFor, ruleDedupeKey, type ScannedPin } from '@/lib/research/rules';
import { assertLeases, completeStep, type RunnerLease, type TaskLease } from '@/lib/research/tasks';
import { OPEN_STATUSES, wrap } from '@/lib/research/values';

export const GAP_SCAN_KEY = 'gap-scan:catalog';
export const GAP_SCAN_BATCH = 100;
export const RESCAN_AFTER_HOURS = 20; // a pass that ends today is due again by the next daily run

export class StepTimeout extends Error {
  constructor() {
    super('The research step ran out of time');
  }
}

interface ScanCursor {
  pass: number;
  afterId: string | null;
}

export function parseCursor(value: Prisma.JsonValue): ScanCursor {
  const o = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>;
  const pass = typeof o.pass === 'number' && Number.isInteger(o.pass) && o.pass >= 1 ? o.pass : 1;
  const afterId = typeof o.afterId === 'string' && o.afterId.length > 0 ? o.afterId : null;
  return { pass, afterId };
}

// Creates the recurring scan task if it doesn't exist yet (idempotent)
export async function ensureRecurringTasks() {
  await prisma.researchTask.createMany({
    data: [{ kind: 'GAP_SCAN', dedupeKey: GAP_SCAN_KEY, cursor: { pass: 1, afterId: null } }],
    skipDuplicates: true,
  });
}

const scanFields = {
  id: true,
  title: true,
  description: true,
  releaseDate: true,
  releaseYear: true,
  isLimitedEdition: true,
  editionSize: true,
  status: true,
  duplicateOfId: true,
} as const;

// One step of the scan. `deadline` (ms, same clock as `now`) is the step
// limit: past it, nothing is saved and the task's lease simply expires.
export async function gapScanStep(
  runner: RunnerLease,
  task: TaskLease,
  deadline: number,
  now: () => number = Date.now
): Promise<{ proposalsCreated: number; passComplete: boolean }> {
  const cursor = parseCursor(task.cursor);
  const batch = await prisma.pin.findMany({
    where: { status: 'APPROVED', duplicateOfId: null, ...(cursor.afterId && { id: { gt: cursor.afterId } }) },
    orderBy: { id: 'asc' },
    take: GAP_SCAN_BATCH,
    select: { id: true },
  });
  const ids = batch.map((p) => p.id);
  if (now() > deadline) throw new StepTimeout();

  return lockedTransaction(async (tx) => {
    await lockPins(tx, ids, 'share'); // level 1, before the research rows
    await assertLeases(tx, runner, task);
    if (now() > deadline) throw new StepTimeout();

    // At the start of a pass: deferred proposals whose date has come are
    // waiting again, and rule proposals for pins taken out of the catalog
    // (rejected or merged: no longer scanned) are stale
    if (cursor.afterId === null) {
      await tx.researchProposal.updateMany({
        where: { status: 'DEFERRED', deferUntil: { lte: new Date() } },
        data: { status: 'PENDING' },
      });
      await tx.researchProposal.updateMany({
        where: {
          rule: { not: null },
          status: { in: OPEN_STATUSES },
          pin: { OR: [{ status: { not: 'APPROVED' } }, { duplicateOfId: { not: null } }] },
        },
        data: { status: 'STALE' },
      });
    }

    // Read under the locks; a pin rejected or merged since the batch was
    // chosen is skipped (and its open proposals go stale below)
    const pins = await tx.pin.findMany({ where: { id: { in: ids } }, select: scanFields, orderBy: { id: 'asc' } });
    const wanted = new Map<string, { pin: ScannedPin; proposal: ReturnType<typeof proposalsFor>[number] }>();
    for (const pin of pins) {
      if (pin.status !== 'APPROVED' || pin.duplicateOfId) continue;
      for (const proposal of proposalsFor(pin)) wanted.set(ruleDedupeKey(pin.id, proposal), { pin, proposal });
    }

    const open = await tx.researchProposal.findMany({
      where: { pinId: { in: ids }, rule: { not: null }, status: { in: OPEN_STATUSES } },
      select: { id: true, dedupeKey: true },
    });
    const stale = open.filter((p) => !wanted.has(p.dedupeKey)).map((p) => p.id);
    if (stale.length > 0) {
      await tx.researchProposal.updateMany({ where: { id: { in: stale } }, data: { status: 'STALE' } });
    }

    const made = new Set(
      (await tx.researchProposal.findMany({ where: { dedupeKey: { in: [...wanted.keys()] } }, select: { dedupeKey: true } })).map(
        (p) => p.dedupeKey
      )
    );
    let proposalsCreated = 0;
    for (const [dedupeKey, { pin, proposal }] of wanted) {
      if (made.has(dedupeKey)) continue;
      await tx.researchProposal.create({
        data: {
          kind: 'PIN_FIELD',
          pinId: pin.id,
          field: proposal.field,
          baseValue: wrap(proposal.baseValue),
          proposedValue: wrap(proposal.proposedValue),
          conflict: proposal.conflict,
          rule: proposal.rule,
          reason: proposal.reason,
          confidence: proposal.confidence,
          dedupeKey,
          createdByTaskId: task.id,
          evidence: {
            create: {
              role: 'SUPPORTS',
              evidence: {
                create: {
                  type: 'CATALOG',
                  pinId: pin.id,
                  catalogRef: { rule: proposal.rule, pinId: pin.id, fields: proposal.inputs },
                  confidence: proposal.confidence,
                  accessedAt: new Date(),
                },
              },
            },
          },
        },
      });
      proposalsCreated++;
    }

    const passComplete = ids.length < GAP_SCAN_BATCH;
    if (passComplete) {
      await completeStep(tx, task, { pass: cursor.pass + 1, afterId: null }, new Date(Date.now() + RESCAN_AFTER_HOURS * 3600_000));
    } else {
      await completeStep(tx, task, { pass: cursor.pass, afterId: ids[ids.length - 1] }, null);
    }
    return { proposalsCreated, passComplete };
  });
}
