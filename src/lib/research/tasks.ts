// Research task queue and runner lease, with fencing.
//
// A runner (one research run) and each task it works on are leased with an
// ownership token and a generation number; every claim gives a new token
// and generation + 1. Every transaction that writes research results first
// checks, with the row locked, that it still holds both leases (same
// generation, same token, lease not expired) and renews them. A runner or
// worker whose lease expired, or was taken over, fails that check and its
// whole transaction rolls back, so it can never overwrite the progress or
// results of a newer one. Timing (lease lengths) only decides when a lease
// may be taken over; correctness comes from the check.
//
// Lock order (src/lib/pin-lock.ts): these rows are level 5. A transaction
// that also locks pins locks them first, then the runner row, then the task
// row, then writes results.
//
// Times are compared in the database (clock_timestamp() in UTC, matching
// Prisma's timestamp columns), so app-server clocks don't matter.

import { randomUUID } from 'crypto';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { lockedTransaction, type Tx } from '@/lib/pin-lock';

export const RUNNER_ID = 'research';
export const RUNNER_LEASE_SECONDS = 90;
export const TASK_LEASE_SECONDS = 90;
export const STEP_LIMIT_MS = 60_000; // well inside the task lease
export const MAX_ATTEMPTS = 5; // failed or interrupted tries in a row before a task is parked
const MAX_BACKOFF_MINUTES = 6 * 60;

// The database's current time, as Prisma stores timestamps (UTC, no zone)
export const DB_NOW = Prisma.sql`(clock_timestamp() AT TIME ZONE 'UTC')`;
const seconds = (n: number) => Prisma.raw(`interval '${Math.trunc(n)} seconds'`);

export class LeaseLost extends Error {
  constructor(what: 'runner' | 'task') {
    super(`The research ${what} lease was lost`);
  }
}

export interface RunnerLease {
  generation: number;
  token: string;
}

export interface TaskLease {
  id: string;
  kind: string;
  generation: number;
  token: string;
  cursor: Prisma.JsonValue;
  attempts: number;
}

// Takes the runner lease if no other run holds it (or its lease expired).
// Null when another run is active.
export async function claimRunner(): Promise<RunnerLease | null> {
  const token = randomUUID();
  return lockedTransaction(async (tx) => {
    await tx.$executeRaw`
      INSERT INTO "ResearchRunner" (id, generation, "updatedAt") VALUES (${RUNNER_ID}, 0, ${DB_NOW})
      ON CONFLICT (id) DO NOTHING`;
    const rows = await tx.$queryRaw<{ generation: number }[]>`
      UPDATE "ResearchRunner"
      SET generation = generation + 1, "leaseToken" = ${token},
          "leaseUntil" = ${DB_NOW} + ${seconds(RUNNER_LEASE_SECONDS)}, "updatedAt" = ${DB_NOW}
      WHERE id = ${RUNNER_ID} AND ("leaseUntil" IS NULL OR "leaseUntil" < ${DB_NOW})
      RETURNING generation`;
    return rows[0] ? { generation: rows[0].generation, token } : null;
  });
}

// In a transaction: this runner still holds its lease (locks the row and
// renews the lease), or LeaseLost
export async function assertRunner(tx: Tx, runner: RunnerLease) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    UPDATE "ResearchRunner"
    SET "leaseUntil" = ${DB_NOW} + ${seconds(RUNNER_LEASE_SECONDS)}, "updatedAt" = ${DB_NOW}
    WHERE id = ${RUNNER_ID} AND generation = ${runner.generation} AND "leaseToken" = ${runner.token}
      AND "leaseUntil" > ${DB_NOW}
    RETURNING id`;
  if (rows.length !== 1) throw new LeaseLost('runner');
}

// Gives the runner lease up (only if it is still this runner's)
export async function releaseRunner(runner: RunnerLease) {
  await prisma.$executeRaw`
    UPDATE "ResearchRunner" SET "leaseToken" = NULL, "leaseUntil" = NULL, "updatedAt" = ${DB_NOW}
    WHERE id = ${RUNNER_ID} AND generation = ${runner.generation} AND "leaseToken" = ${runner.token}`;
}

// Claims the next due task: a queued one whose time has come, or one whose
// lease expired (its worker stopped). Locked rows are skipped, so two
// claimers never get the same task, and a task whose step is being saved
// right now is never taken over in the middle of it.
export async function claimTask(runner: RunnerLease): Promise<TaskLease | null> {
  const token = randomUUID();
  return lockedTransaction(async (tx) => {
    await assertRunner(tx, runner);
    const rows = await tx.$queryRaw<TaskLease[]>`
      UPDATE "ResearchTask" t
      SET status = 'LEASED', generation = t.generation + 1, "leaseToken" = ${token},
          "leaseUntil" = ${DB_NOW} + ${seconds(TASK_LEASE_SECONDS)}, attempts = t.attempts + 1,
          "updatedAt" = ${DB_NOW}
      WHERE t.id = (
        SELECT id FROM "ResearchTask"
        WHERE (status = 'QUEUED' AND "nextRunAt" <= ${DB_NOW})
           OR (status = 'LEASED' AND "leaseUntil" < ${DB_NOW})
        ORDER BY priority DESC, "nextRunAt" ASC, id ASC
        LIMIT 1
        FOR UPDATE SKIP LOCKED)
      RETURNING t.id, t.kind::text AS kind, t.generation, t."leaseToken" AS token, t.cursor, t.attempts`;
    return rows[0] ?? null;
  });
}

// In a transaction: this worker still holds the task's lease (locks the
// row), or LeaseLost
export async function assertTask(tx: Tx, task: TaskLease) {
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT id FROM "ResearchTask"
    WHERE id = ${task.id} AND generation = ${task.generation} AND "leaseToken" = ${task.token}
      AND status = 'LEASED' AND "leaseUntil" > ${DB_NOW}
    FOR UPDATE`;
  if (rows.length !== 1) throw new LeaseLost('task');
}

// Both leases, in lock order (runner row, then task row)
export async function assertLeases(tx: Tx, runner: RunnerLease, task: TaskLease) {
  await assertRunner(tx, runner);
  await assertTask(tx, task);
}

// In the step's transaction, after assertLeases: saves the step's progress
// and gives the task back to the queue (due again at `nextRunAt`, or now)
export async function completeStep(tx: Tx, task: TaskLease, cursor: Prisma.InputJsonValue, nextRunAt: Date | null) {
  const due = nextRunAt ? Prisma.sql`${nextRunAt}::timestamptz AT TIME ZONE 'UTC'` : DB_NOW;
  const saved = await tx.$executeRaw`
    UPDATE "ResearchTask"
    SET cursor = ${JSON.stringify(cursor)}::jsonb, status = 'QUEUED', "nextRunAt" = ${due}, attempts = 0,
        "leaseToken" = NULL, "leaseUntil" = NULL, "lastError" = NULL, "updatedAt" = ${DB_NOW}
    WHERE id = ${task.id} AND generation = ${task.generation} AND "leaseToken" = ${task.token}`;
  if (saved !== 1) throw new LeaseLost('task');
}

// A step failed: back to the queue after a growing wait, or parked once it
// has failed MAX_ATTEMPTS times in a row. Only while still holding both
// leases; otherwise the newer owner decides.
export async function failTask(runner: RunnerLease, task: TaskLease, message: string) {
  const parked = task.attempts >= MAX_ATTEMPTS;
  const backoff = Math.min(2 ** task.attempts, MAX_BACKOFF_MINUTES) * 60;
  await lockedTransaction(async (tx) => {
    await assertLeases(tx, runner, task);
    await tx.$executeRaw`
      UPDATE "ResearchTask"
      SET status = ${parked ? 'PARKED' : 'QUEUED'}::"ResearchTaskStatus",
          "nextRunAt" = ${DB_NOW} + ${seconds(backoff)}, "lastError" = ${message.slice(0, 500)},
          "leaseToken" = NULL, "leaseUntil" = NULL, "updatedAt" = ${DB_NOW}
      WHERE id = ${task.id} AND generation = ${task.generation} AND "leaseToken" = ${task.token}`;
  });
  return parked;
}

// An admin puts a parked task back in the queue, due now
export async function requeueParkedTask(taskId: string) {
  const { count } = await prisma.researchTask.updateMany({
    where: { id: taskId, status: 'PARKED' },
    data: { status: 'QUEUED', attempts: 0, nextRunAt: new Date(), lastError: null },
  });
  return count === 1;
}
