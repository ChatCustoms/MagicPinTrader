// The research queue, runner lease and gap scan (src/lib/research/).
//
// Fencing: every claim gives a task (or the runner) a new token and
// generation; every write checks them with the row locked. A worker whose
// lease expired or was taken over can't save anything, and what it tried
// to write rolls back with it. Leases are expired by setting "leaseUntil"
// in the past; no test waits for time to pass.
import { beforeEach, describe, expect, it } from 'vitest';
import { prisma } from '@/lib/prisma';
import { GAP_SCAN_BATCH, GAP_SCAN_KEY, RESCAN_AFTER_HOURS, ensureRecurringTasks, gapScanStep } from '@/lib/research/gap-scan';
import { runResearch } from '@/lib/research/runner';
import { LeaseLost, MAX_ATTEMPTS, claimRunner, claimTask, completeStep, failTask, releaseRunner, requeueParkedTask } from '@/lib/research/tasks';
import { lockedTransaction } from '@/lib/pin-lock';
import { RULES } from '@/lib/research/rules';
import { makeUser } from './helpers';
import { holdLock } from './helpers/locks';
import { expireRunner, expireTask, makeCatalogPin, makeProposal, proposalsOf, resetResearchQueue, scanFromHere, scanTask } from './helpers/research';

const submitter = await makeUser();
const dated = { releaseDate: new Date('2019-06-01T00:00:00Z') }; // rule A gives a release year
const inAMinute = () => Date.now() + 60_000;

beforeEach(resetResearchQueue);

// A second task besides the scan (the queue itself doesn't care what kind)
const extraTask = (dedupeKey: string) =>
  prisma.researchTask.create({ data: { kind: 'GAP_SCAN', dedupeKey, cursor: { pass: 1, afterId: 'zzzz' } } });

describe('the recurring scan task', () => {
  it('is created once, however many times (and at once) it is ensured', async () => {
    await Promise.all([ensureRecurringTasks(), ensureRecurringTasks(), ensureRecurringTasks()]);
    await ensureRecurringTasks();
    expect(await prisma.researchTask.count({ where: { dedupeKey: GAP_SCAN_KEY } })).toBe(1);
    expect((await scanTask()).cursor).toEqual({ pass: 1, afterId: null });
  });

  it('can never be duplicated', async () => {
    await ensureRecurringTasks();
    await expect(prisma.researchTask.create({ data: { kind: 'GAP_SCAN', dedupeKey: GAP_SCAN_KEY } })).rejects.toThrow();
  });
});

describe('claiming', () => {
  it('gives concurrent claimers different tasks', async () => {
    await extraTask('test:a');
    await extraTask('test:b');
    const runner = (await claimRunner())!;
    const [a, b, c] = await Promise.all([claimTask(runner), claimTask(runner), claimTask(runner)]);
    const ids = [a, b, c].filter(Boolean).map((t) => t!.id);
    expect(ids).toHaveLength(2);
    expect(new Set(ids).size).toBe(2);
  });

  it('takes over a task whose lease expired, with a new generation and token', async () => {
    await extraTask('test:a');
    const runner = (await claimRunner())!;
    const first = (await claimTask(runner))!;
    expect(await claimTask(runner)).toBeNull(); // still leased
    await expireTask(first.id);
    const second = (await claimTask(runner))!;
    expect(second.id).toBe(first.id);
    expect(second.generation).toBe(first.generation + 1);
    expect(second.token).not.toBe(first.token);
    expect(second.attempts).toBe(first.attempts + 1);
  });

  it('skips a task whose step is being saved right now instead of taking it over', async () => {
    const task = await extraTask('test:a');
    const runner = (await claimRunner())!;
    const claimed = (await claimTask(runner))!;
    await expireTask(claimed.id);
    // The worker's save holds the task row; a claim doesn't wait for it or take it
    const release = await holdLock((tx) => tx.$queryRaw`SELECT id FROM "ResearchTask" WHERE id = ${task.id} FOR UPDATE`);
    try {
      expect(await claimTask(runner)).toBeNull();
    } finally {
      await release();
    }
    expect((await claimTask(runner))?.id).toBe(task.id); // free again, and expired
  });

  it("doesn't claim a task that isn't due yet or is parked", async () => {
    await prisma.researchTask.create({ data: { kind: 'GAP_SCAN', dedupeKey: 'test:later', nextRunAt: new Date(Date.now() + 3600_000) } });
    await prisma.researchTask.create({ data: { kind: 'GAP_SCAN', dedupeKey: 'test:parked', status: 'PARKED' } });
    const runner = (await claimRunner())!;
    expect(await claimTask(runner)).toBeNull();
  });
});

describe('fencing', () => {
  it("a worker whose task was taken over can't save, and its results roll back", async () => {
    await scanFromHere();
    const p = await makeCatalogPin(submitter.id, dated);
    const runner = (await claimRunner())!;
    const stale = (await claimTask(runner))!;
    await expireTask(stale.id);
    const newer = (await claimTask(runner))!;

    await expect(gapScanStep(runner, stale, inAMinute())).rejects.toBeInstanceOf(LeaseLost);
    expect(await proposalsOf(p.id)).toEqual([]); // nothing from the stale worker
    expect((await scanTask()).cursor).toEqual(stale.cursor);

    // The newer worker's step goes through, and the stale one still can't touch it after
    await gapScanStep(runner, newer, inAMinute());
    const after = await scanTask();
    expect(after.status).toBe('QUEUED');
    expect(await proposalsOf(p.id)).toHaveLength(1);
    await expect(failTask(runner, stale, 'late failure')).rejects.toBeInstanceOf(LeaseLost);
    await expect(lockedTransaction((tx) => completeStep(tx, stale, { pass: 99, afterId: null }, null))).rejects.toBeInstanceOf(LeaseLost);
    const untouched = await scanTask();
    expect(untouched.cursor).toEqual(after.cursor);
    expect(untouched.lastError).toBeNull();
    expect(await proposalsOf(p.id)).toHaveLength(1);
  });

  it("a worker whose lease expired can't save, even if nobody claimed the task since", async () => {
    await scanFromHere();
    const p = await makeCatalogPin(submitter.id, dated);
    const runner = (await claimRunner())!;
    const task = (await claimTask(runner))!;
    await expireTask(task.id);
    await expect(gapScanStep(runner, task, inAMinute())).rejects.toBeInstanceOf(LeaseLost);
    expect(await proposalsOf(p.id)).toEqual([]);
    expect((await scanTask()).cursor).toEqual(task.cursor);
  });

  it('only one runner at a time: a second run is BUSY', async () => {
    const held = (await claimRunner())!;
    expect(await claimRunner()).toBeNull();
    const run = await runResearch({ trigger: 'MANUAL', maxSteps: 1 });
    expect(run.stoppedBecause).toBe('BUSY');
    expect(run.stepsDone).toBe(0);
    expect((await prisma.researchRun.findUniqueOrThrow({ where: { id: run.runId } })).stoppedBecause).toBe('BUSY');
    await releaseRunner(held);
    expect(await claimRunner()).not.toBeNull();
  });

  it('a runner whose lease was taken over loses it: it can neither claim nor save', async () => {
    await scanFromHere();
    const p = await makeCatalogPin(submitter.id, dated);
    const old = (await claimRunner())!;
    const task = (await claimTask(old))!;
    await expireRunner();
    const newer = (await claimRunner())!;
    expect(newer.generation).toBe(old.generation + 1);

    await expect(claimTask(old)).rejects.toBeInstanceOf(LeaseLost);
    await expect(gapScanStep(old, task, inAMinute())).rejects.toBeInstanceOf(LeaseLost);
    expect(await proposalsOf(p.id)).toEqual([]);
    // Releasing the old lease doesn't free the newer one
    await releaseRunner(old);
    expect(await claimRunner()).toBeNull();
  });
});

describe('the gap scan', () => {
  async function step() {
    const runner = (await claimRunner())!;
    const task = (await claimTask(runner))!;
    try {
      return await gapScanStep(runner, task, inAMinute());
    } finally {
      await releaseRunner(runner);
    }
  }

  it('proposes from the catalog with CATALOG evidence, then waits for the next pass', async () => {
    const from = await scanFromHere();
    const p = await makeCatalogPin(submitter.id, dated);
    expect(from && p.id > from).toBe(true); // precondition: new pins sort after existing ones

    const before = Date.now();
    const result = await step();
    expect(result).toEqual({ proposalsCreated: 1, passComplete: true });

    const [proposal] = await prisma.researchProposal.findMany({ where: { pinId: p.id }, include: { evidence: { include: { evidence: true } } } });
    expect(proposal).toMatchObject({ field: 'releaseYear', rule: RULES.yearFromDate, status: 'PENDING', proposedValue: { v: 2019 }, baseValue: { v: null } });
    expect(proposal.evidence).toHaveLength(1);
    expect(proposal.evidence[0]).toMatchObject({ role: 'SUPPORTS', evidence: { type: 'CATALOG', pinId: p.id } });

    const task = await scanTask();
    expect(task).toMatchObject({ status: 'QUEUED', attempts: 0, leaseToken: null, cursor: { pass: 2, afterId: null } });
    const hours = (task.nextRunAt.getTime() - before) / 3600_000;
    expect(hours).toBeGreaterThan(RESCAN_AFTER_HOURS - 0.1);
    expect(hours).toBeLessThan(RESCAN_AFTER_HOURS + 0.1);

    // Not due again yet
    const runner = (await claimRunner())!;
    expect(await claimTask(runner)).toBeNull();
    await releaseRunner(runner);
  });

  it('saves its place after each batch and resumes from it', async () => {
    await scanFromHere();
    await prisma.pin.createMany({
      data: Array.from({ length: GAP_SCAN_BATCH + 1 }, (_, i) => ({
        title: `Batch pin ${i}`,
        status: 'APPROVED' as const,
        createdById: submitter.id,
        editionSize: 100 + i, // rule C
      })),
    });
    const mine = await prisma.pin.findMany({ where: { title: { startsWith: 'Batch pin ' }, createdById: submitter.id }, orderBy: { id: 'asc' }, select: { id: true } });

    expect(await step()).toEqual({ proposalsCreated: GAP_SCAN_BATCH, passComplete: false });
    expect((await scanTask()).cursor).toEqual({ pass: 1, afterId: mine[GAP_SCAN_BATCH - 1].id });
    expect(await prisma.researchProposal.count({ where: { pinId: mine[GAP_SCAN_BATCH].id } })).toBe(0);

    expect(await step()).toEqual({ proposalsCreated: 1, passComplete: true });
    expect(await prisma.researchProposal.count({ where: { pinId: { in: mine.map((p) => p.id) } } })).toBe(GAP_SCAN_BATCH + 1);
  });

  it('skips rejected, pending and merged pins', async () => {
    await scanFromHere();
    const kept = await makeCatalogPin(submitter.id);
    const rejected = await makeCatalogPin(submitter.id, { ...dated, status: 'REJECTED' });
    const pending = await makeCatalogPin(submitter.id, { ...dated, status: 'PENDING' });
    const merged = await makeCatalogPin(submitter.id, { ...dated, duplicateOfId: kept.id });
    await step();
    for (const p of [rejected, pending, merged]) expect(await proposalsOf(p.id)).toEqual([]);
  });

  it('never makes a rejected proposal again, unless the pin changes', async () => {
    const from = await scanFromHere();
    const p = await makeCatalogPin(submitter.id, dated);
    await step();
    const [first] = await proposalsOf(p.id);
    await prisma.researchProposal.update({ where: { id: first.id }, data: { status: 'REJECTED' } });

    // The same data, scanned again
    await scanFromHere(from);
    await step();
    expect((await proposalsOf(p.id)).map((x) => x.status)).toEqual(['REJECTED']);

    // The pin's date is corrected: a new proposal for the new data
    await prisma.pin.update({ where: { id: p.id }, data: { releaseDate: new Date('2020-03-01T00:00:00Z') } });
    await scanFromHere(from);
    await step();
    const all = await proposalsOf(p.id);
    expect(all.map((x) => [x.status, x.proposedValue])).toEqual([
      ['REJECTED', { v: 2019 }],
      ['PENDING', { v: 2020 }],
    ]);
  });

  it('marks an open proposal stale when the pin no longer gives it', async () => {
    const from = await scanFromHere();
    const p = await makeCatalogPin(submitter.id, dated);
    await step();
    // Someone fills in the year by hand
    await prisma.pin.update({ where: { id: p.id }, data: { releaseYear: 2019 } });
    await scanFromHere(from);
    await step();
    expect((await proposalsOf(p.id)).map((x) => x.status)).toEqual(['STALE']);
  });

  it('at the start of a pass: wakes deferred proposals that are due, and marks proposals on merged pins stale', async () => {
    const p = await makeCatalogPin(submitter.id);
    const k = await makeCatalogPin(submitter.id);
    const due = await makeProposal({ pinId: p.id, field: 'manufacturer', base: null, proposed: 'X', status: 'DEFERRED', deferUntil: new Date(Date.now() - 1000) });
    const later = await makeProposal({ pinId: p.id, field: 'backstampText', base: null, proposed: 'Y', status: 'DEFERRED', deferUntil: new Date(Date.now() + 86_400_000) });
    const m = await makeCatalogPin(submitter.id);
    const onMerged = await makeProposal({ pinId: m.id, field: 'manufacturer', base: null, proposed: 'X' });
    const manual = await makeProposal({ pinId: m.id, field: 'backstampText', base: null, proposed: 'Y', rule: null });
    await prisma.pin.update({ where: { id: m.id }, data: { duplicateOfId: k.id } });

    await ensureRecurringTasks(); // a fresh pass (afterId null)
    await step();

    const status = async (id: string) => (await prisma.researchProposal.findUniqueOrThrow({ where: { id } })).status;
    expect(await status(due.id)).toBe('PENDING');
    expect(await status(later.id)).toBe('DEFERRED');
    expect(await status(onMerged.id)).toBe('STALE');
    expect(await status(manual.id)).toBe('PENDING'); // admin-entered: left for an admin to decide
  });

  it('inspects pins added since in its next pass', async () => {
    await scanFromHere();
    await step(); // finishes the pass: due again in 20 hours
    const added = await makeCatalogPin(submitter.id, dated);
    expect(await proposalsOf(added.id)).toEqual([]);

    // 20 hours later: a full pass over the whole catalog
    await prisma.researchTask.update({ where: { dedupeKey: GAP_SCAN_KEY }, data: { nextRunAt: new Date(Date.now() - 1000) } });
    for (let i = 0; i < 50; i++) {
      if ((await step()).passComplete) break;
    }
    expect(await proposalsOf(added.id)).toHaveLength(1);
    expect((await scanTask()).cursor).toEqual({ pass: 3, afterId: null });
  });
});

describe('failures', () => {
  it('back off for longer each time, then park the task; an admin can requeue it', async () => {
    const task = await extraTask('test:a');
    const runner = (await claimRunner())!;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      const claimed = (await claimTask(runner))!;
      expect(claimed.attempts).toBe(attempt);
      const before = Date.now();
      const parked = await failTask(runner, claimed, 'Error: boom');
      const row = await prisma.researchTask.findUniqueOrThrow({ where: { id: task.id } });
      expect(row.lastError).toBe('Error: boom');
      expect(row.leaseToken).toBeNull();
      if (attempt < MAX_ATTEMPTS) {
        expect(parked).toBe(false);
        expect(row.status).toBe('QUEUED');
        const minutes = (row.nextRunAt.getTime() - before) / 60_000;
        expect(minutes).toBeGreaterThan(2 ** attempt - 0.5);
        expect(minutes).toBeLessThan(2 ** attempt + 0.5);
        await prisma.researchTask.update({ where: { id: task.id }, data: { nextRunAt: new Date(Date.now() - 1000) } }); // time passes
      } else {
        expect(parked).toBe(true);
        expect(row.status).toBe('PARKED');
      }
    }
    expect(await claimTask(runner)).toBeNull();

    expect(await requeueParkedTask(task.id)).toBe(true);
    expect(await prisma.researchTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({ status: 'QUEUED', attempts: 0, lastError: null });
    expect(await requeueParkedTask(task.id)).toBe(false); // not parked any more
    expect((await claimTask(runner))?.id).toBe(task.id);
  });

  it('parks a task that keeps being interrupted mid-step', async () => {
    await ensureRecurringTasks();
    await prisma.researchTask.update({ where: { dedupeKey: GAP_SCAN_KEY }, data: { attempts: MAX_ATTEMPTS } });
    const run = await runResearch({ trigger: 'MANUAL', maxSteps: 1 });
    expect(run).toMatchObject({ stoppedBecause: 'STEP_LIMIT', stepsDone: 0, failedSteps: 1 });
    expect(await scanTask()).toMatchObject({ status: 'PARKED', lastError: 'Interrupted too many times' });
  });
});

describe('runs', () => {
  it('stop at the step limit and record the run', async () => {
    await scanFromHere();
    const p = await makeCatalogPin(submitter.id, dated);
    const run = await runResearch({ trigger: 'MANUAL', maxSteps: 1, reserveMs: 0 });
    expect(run).toMatchObject({ stoppedBecause: 'STEP_LIMIT', stepsDone: 1, failedSteps: 0 });
    expect(run.proposalsCreated).toBeGreaterThanOrEqual(1);
    expect(await proposalsOf(p.id)).toHaveLength(1);
    const row = await prisma.researchRun.findUniqueOrThrow({ where: { id: run.runId } });
    expect(row).toMatchObject({ trigger: 'MANUAL', stoppedBecause: 'STEP_LIMIT', stepsDone: 1 });
    expect(row.finishedAt).not.toBeNull();
    expect(await claimRunner()).not.toBeNull(); // the lease was given back
  });

  it('stop when the queue is empty', async () => {
    await scanFromHere();
    await prisma.researchTask.update({ where: { dedupeKey: GAP_SCAN_KEY }, data: { nextRunAt: new Date(Date.now() + 3600_000) } });
    expect((await runResearch({ trigger: 'CRON' })).stoppedBecause).toBe('EMPTY');
  });

  it("don't start a step with less than the reserve left (fake clock)", async () => {
    await scanFromHere();
    let calls = 0;
    const now = () => (calls++ === 0 ? 0 : 200_000); // 200 s gone at once
    const run = await runResearch({ trigger: 'CRON', budgetMs: 240_000, reserveMs: 60_000, now });
    expect(run).toMatchObject({ stoppedBecause: 'BUDGET', stepsDone: 0, failedSteps: 0 });
    expect((await scanTask()).status).toBe('QUEUED');
  });

  it("save nothing from a step that runs past its time (fake clock)", async () => {
    const from = await scanFromHere();
    const p = await makeCatalogPin(submitter.id, dated);
    let calls = 0;
    // start, budget check and deadline at 0 s; the step itself finds the time gone
    const now = () => (calls++ < 3 ? 0 : 10_000_000);
    const run = await runResearch({ trigger: 'CRON', now });
    expect(run).toMatchObject({ stoppedBecause: 'BUDGET', stepsDone: 0, failedSteps: 1 });
    expect(await proposalsOf(p.id)).toEqual([]);
    const task = await scanTask();
    expect(task.cursor).toEqual({ pass: 1, afterId: from });
    expect(task.status).toBe('QUEUED');
    expect(task.lastError).toMatch(/ran out of time/);
  });
});
