// A research run: takes the runner lease, then claims and runs tasks one
// step at a time until the time budget, the step limit or the queue runs
// out. Progress is saved by every completed step (in the step's own
// transaction), so a run that is killed loses at most the step it was in;
// that task's lease expires and the next run takes it over.
//
// Portable: no Next.js or Vercel. The cron and the admin "run one step"
// route call runResearch().

import type { ResearchRunStop, ResearchRunTrigger } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';
import { ensureRecurringTasks, gapScanStep } from '@/lib/research/gap-scan';
import {
  LeaseLost,
  MAX_ATTEMPTS,
  STEP_LIMIT_MS,
  claimRunner,
  claimTask,
  failTask,
  releaseRunner,
  type RunnerLease,
  type TaskLease,
} from '@/lib/research/tasks';

export const CRON_BUDGET_MS = 240_000;
export const CRON_RESERVE_MS = 60_000; // no new step with less than this left

export interface RunOptions {
  trigger: ResearchRunTrigger;
  budgetMs?: number;
  reserveMs?: number;
  maxSteps?: number;
  now?: () => number; // tests pass a fake clock
}

export interface RunSummary {
  runId: string;
  stoppedBecause: ResearchRunStop;
  stepsDone: number;
  failedSteps: number;
  proposalsCreated: number;
}

// The error's type (and Prisma code), never its message: Prisma messages
// can quote query arguments (as in src/lib/log.ts)
export function describeError(error: unknown): string {
  if (error instanceof Error) {
    const code = (error as { code?: unknown }).code;
    if (error.name.startsWith('PrismaClient')) return `${error.name}${typeof code === 'string' ? ` [${code}]` : ''}`;
    return `${error.name}: ${error.message.slice(0, 200)}`;
  }
  return 'Unknown error';
}

async function runStep(runner: RunnerLease, task: TaskLease, deadline: number, now: () => number) {
  switch (task.kind) {
    case 'GAP_SCAN':
      return (await gapScanStep(runner, task, deadline, now)).proposalsCreated;
    default:
      throw new Error(`Unknown research task kind ${task.kind}`);
  }
}

export async function runResearch(options: RunOptions): Promise<RunSummary> {
  const now = options.now ?? Date.now;
  const started = now();
  const budget = options.budgetMs ?? CRON_BUDGET_MS;
  const reserve = options.reserveMs ?? CRON_RESERVE_MS;

  await ensureRecurringTasks();
  const run = await prisma.researchRun.create({ data: { trigger: options.trigger }, select: { id: true } });
  const runner = await claimRunner();
  let stoppedBecause: ResearchRunStop = 'BUSY';
  let stepsDone = 0;
  let failedSteps = 0;
  let proposalsCreated = 0;
  let error: string | null = null;

  if (runner) {
    try {
      for (;;) {
        if (options.maxSteps !== undefined && stepsDone + failedSteps >= options.maxSteps) {
          stoppedBecause = 'STEP_LIMIT';
          break;
        }
        const left = budget - (now() - started);
        if (left < reserve) {
          stoppedBecause = 'BUDGET';
          break;
        }
        const task = await claimTask(runner);
        if (!task) {
          stoppedBecause = 'EMPTY';
          break;
        }
        // Claimed again and again without finishing (each worker stopped
        // mid-step): park it instead of trying for ever
        if (task.attempts > MAX_ATTEMPTS) {
          await failTask(runner, task, 'Interrupted too many times');
          failedSteps++;
          continue;
        }
        try {
          proposalsCreated += await runStep(runner, task, now() + Math.min(STEP_LIMIT_MS, left), now);
          stepsDone++;
        } catch (stepError) {
          if (stepError instanceof LeaseLost) throw stepError;
          failedSteps++;
          logError('Research step failed', stepError);
          await failTask(runner, task, describeError(stepError));
        }
      }
    } catch (runError) {
      if (runError instanceof LeaseLost) {
        stoppedBecause = 'LEASE_LOST';
      } else {
        stoppedBecause = 'ERROR';
        error = describeError(runError);
        logError('Research run failed', runError);
      }
    } finally {
      await releaseRunner(runner).catch((e) => logError('Releasing the research runner failed', e));
    }
  }

  await prisma.researchRun.update({
    where: { id: run.id },
    data: { finishedAt: new Date(), stepsDone, proposalsCreated, stoppedBecause, error },
  });
  return { runId: run.id, stoppedBecause, stepsDone, failedSteps, proposalsCreated };
}
