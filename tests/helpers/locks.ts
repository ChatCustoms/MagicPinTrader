// Deterministic concurrency helpers: no sleeps decide an outcome.
//
// holdLock() takes a lock in its own transaction and keeps it until
// released; waitForWaiters() polls pg_stat_activity until the expected
// number of sessions are queued on a lock; nowait() asks whether a row is
// locked by someone else right now. Together they let a test freeze one
// operation at a known point, start another, and check what each holds.
import { randomUUID } from 'crypto';
import type { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { isLockConflict } from '@/lib/pin-lock';

// Holds whatever `lock` takes, in its own transaction, until release() is called
export async function holdLock(lock: (tx: Prisma.TransactionClient) => Promise<unknown>) {
  let release!: () => void;
  let ready!: () => void;
  let failed!: (e: unknown) => void;
  const released = new Promise<void>((r) => (release = r));
  const isReady = new Promise<void>((r, j) => {
    ready = r;
    failed = j;
  });
  const done = prisma.$transaction(
    async (tx) => {
      await lock(tx);
      ready();
      await released;
    },
    { timeout: 15_000 }
  );
  done.catch(failed);
  await isReady;
  return async () => {
    release();
    await done;
  };
}

export const lockPinRows = (ids: string[]) =>
  holdLock((tx) => tx.$queryRaw`SELECT id FROM "Pin" WHERE id = ANY(${ids}::text[]) ORDER BY id FOR UPDATE`);

// Waits until at least `n` database sessions are queued on a lock (row or
// advisory). Polls; the outcome never depends on how long it takes.
export async function waitForWaiters(n: number) {
  for (let i = 0; i < 400; i++) {
    const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    if (waiting >= n) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Expected ${n} sessions waiting on a lock`);
}

// 'locked' if another transaction holds a conflicting lock on the rows the
// query (which must end in NOWAIT) selects, else 'free'
export async function nowait(query: Prisma.Sql): Promise<'locked' | 'free'> {
  try {
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw(query);
    });
    return 'free';
  } catch (error) {
    if (isLockConflict(error)) return 'locked';
    throw error;
  }
}

export type Settled<T> = { ok: true; value: T } | { ok: false; status: number; message: string };

// Records how a started operation ended (never rejects); errors keep their
// HTTP-style status (500 when they have none, e.g. a deadlock)
export function settle<T>(p: Promise<T>): Promise<Settled<T>> {
  return p.then(
    (value) => ({ ok: true as const, value }),
    (e: { status?: number; message?: string }) => ({ ok: false as const, status: e?.status ?? 500, message: e?.message ?? String(e) })
  );
}

// The ids in ascending database order (the order locks are taken in)
export async function ascending(table: 'Pin' | 'User', ids: string[]) {
  const rows = table === 'Pin'
    ? await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM "Pin" WHERE id = ANY(${ids}::text[]) ORDER BY id`
    : await prisma.$queryRaw<{ id: string }[]>`SELECT id FROM "User" WHERE id = ANY(${ids}::text[]) ORDER BY id`;
  return rows.map((r) => r.id);
}

// Test database only: makes the next matching write on `table` fail, to
// prove a transaction leaves nothing behind. `condition` is trusted SQL from
// the test itself (OLD/NEW refer to the row). Returns a cleanup function.
export async function failWritesWhere(table: 'Pin' | 'User', when: 'UPDATE' | 'DELETE', condition: string) {
  const name = `test_fail_${randomUUID().replace(/-/g, '').slice(0, 12)}`;
  const result = when === 'DELETE' ? 'OLD' : 'NEW';
  await prisma.$executeRawUnsafe(`
    CREATE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF ${condition} THEN RAISE EXCEPTION 'forced failure (test)'; END IF;
      RETURN ${result};
    END $$`);
  await prisma.$executeRawUnsafe(`CREATE TRIGGER ${name} BEFORE ${when} ON "${table}" FOR EACH ROW EXECUTE FUNCTION ${name}()`);
  return async () => {
    await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${name} ON "${table}"`);
    await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${name}()`);
  };
}
