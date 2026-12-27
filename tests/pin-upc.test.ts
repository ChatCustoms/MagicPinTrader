// A taken UPC/SKU gets the same 409 whoever holds it (F15): the holder is
// named only when the caller may see it, and nothing says whether it is
// pending, rejected, merged or someone else's submission.
import { describe, expect, it } from 'vitest';
import type { Prisma } from '@prisma/client';
import { POST as createPin } from '@/app/api/pins/route';
import { PATCH as editPin } from '@/app/api/pins/[id]/route';
import { prisma } from '@/lib/prisma';
import { UPC_TAKEN, isUpcUniqueViolation } from '@/lib/pin-upc';
import { makePin, makeUser, params, request, signInAs } from './helpers';

// Holds a lock in its own transaction until released (as in trade-offers.test.ts)
async function holdLock(lock: (tx: Prisma.TransactionClient) => Promise<unknown>) {
  let release!: () => void;
  let ready!: () => void;
  const released = new Promise<void>((r) => (release = r));
  const isReady = new Promise<void>((r) => (ready = r));
  const done = prisma.$transaction(
    async (tx) => {
      await lock(tx);
      ready();
      await released;
    },
    { timeout: 15_000 }
  );
  await isReady;
  return async () => {
    release();
    await done;
  };
}

// Waits until n database sessions are blocked on a lock. It polls an
// observable state (pg_stat_activity), so nothing depends on how long a
// step takes; it gives up after about 5 seconds.
async function waitForWaiters(n: number) {
  for (let i = 0; i < 200; i++) {
    const [{ waiting }] = await prisma.$queryRaw<{ waiting: number }[]>`
      SELECT count(*)::int AS waiting FROM pg_stat_activity
      WHERE datname = current_database() AND wait_event_type = 'Lock'`;
    if (waiting >= n) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error(`Expected ${n} sessions waiting on a lock`);
}

const code = () => `UPC-${Math.random().toString(36).slice(2)}`;
const create = (upcSku: string) =>
  createPin(request('/api/pins', { method: 'POST', body: { title: 'UPC test', upcSku, catalogOnly: true, confirmNotDuplicate: true } }));
const edit = (pinId: string, upcSku: string) =>
  editPin(request('/x', { method: 'PATCH', body: { upcSku } }), params(pinId));

async function pinWithCode(createdById: string, status: 'APPROVED' | 'PENDING' | 'REJECTED', extra: { duplicateOfId?: string } = {}) {
  const pin = await makePin(createdById, status);
  return prisma.pin.update({ where: { id: pin.id }, data: { upcSku: code(), ...extra } });
}

describe('a taken UPC/SKU', async () => {
  const user = await makeUser();
  const other = await makeUser();
  const staff = await makeUser('MODERATOR');
  const published = await pinWithCode(other.id, 'APPROVED');
  const keptPin = await makePin(other.id);
  const hidden = [
    await pinWithCode(other.id, 'PENDING'),
    await pinWithCode(other.id, 'REJECTED'),
    await pinWithCode(other.id, 'APPROVED', { duplicateOfId: keptPin.id }), // merged
  ];

  it('names a published holder, with only its public details', async () => {
    signInAs(user);
    const res = await create(published.upcSku!);
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({
      error: UPC_TAKEN,
      existingPin: { id: published.id, title: published.title, manufacturer: null },
    });
  });

  it('answers the same for pending, rejected and merged holders, naming none', async () => {
    signInAs(user);
    for (const pin of hidden) {
      const res = await create(pin.upcSku!);
      expect(res.status).toBe(409);
      expect(await res.json()).toEqual({ error: UPC_TAKEN });
    }
  });

  it('names a holder the caller may see: their own pending pin, or anything for staff', async () => {
    const mine = await pinWithCode(user.id, 'PENDING');
    signInAs(user);
    expect((await (await create(mine.upcSku!)).json()).existingPin?.id).toBe(mine.id);
    signInAs(staff);
    expect((await (await create(hidden[0].upcSku!)).json()).existingPin?.id).toBe(hidden[0].id);
  });

  it('creates the pin when the code is free', async () => {
    signInAs(user);
    expect((await create(code())).status).toBe(201);
  });

  it('refuses an edit to another pin\'s code the same way, changing nothing', async () => {
    const mine = await makePin(user.id, 'PENDING');
    signInAs(user);
    for (const holder of [published, ...hidden]) {
      const res = await edit(mine.id, holder.upcSku!);
      expect(res.status).toBe(409);
      const body = await res.json();
      expect(body.error).toBe(UPC_TAKEN);
      expect(body.existingPin?.id).toBe(holder === published ? published.id : undefined);
    }
    expect((await prisma.pin.findUniqueOrThrow({ where: { id: mine.id } })).upcSku).toBeNull();
  });

  it('lets an edit keep the pin\'s own code, or take a free one', async () => {
    const mine = await pinWithCode(user.id, 'PENDING');
    signInAs(user);
    expect((await edit(mine.id, mine.upcSku!)).status).toBe(200);
    const fresh = code();
    expect((await edit(mine.id, fresh)).status).toBe(200);
    expect((await prisma.pin.findUniqueOrThrow({ where: { id: mine.id } })).upcSku).toBe(fresh);
  });

  it('recognises the database\'s own UPC/SKU check (used when two requests race)', async () => {
    const error = await prisma.pin
      .create({ data: { title: 'Race', createdById: user.id, upcSku: published.upcSku } })
      .catch((e: unknown) => e);
    expect(isUpcUniqueViolation(error)).toBe(true);
    expect(isUpcUniqueViolation(new Error('something else'))).toBe(false);
  });
});

describe('two requests claiming the same UPC/SKU at once', () => {
  it('saves one pin; the other gets the generic 409 and creates nothing', async () => {
    const first = await makeUser();
    const second = await makeUser();
    const upcSku = code();
    const pinsOf = (userId: string) => prisma.pin.count({ where: { createdById: userId } });
    const before = { first: await pinsOf(first.id), second: await pinsOf(second.id) };

    // 1. Lock the first user's row. The first request's pin insert needs a
    //    key-share lock on it (Pin.createdById's foreign key), so that
    //    request stops after inserting its pin row, with the code claimed
    //    but not yet committed.
    const release = await holdLock((tx) => tx.$queryRaw`SELECT id FROM "User" WHERE id = ${first.id} FOR UPDATE`);
    signInAs(first);
    const firstReq = createPin(request('/api/pins', {
      method: 'POST',
      body: { title: 'Race A', upcSku, catalogOnly: true, confirmNotDuplicate: true },
    }));
    await waitForWaiters(1);

    // 2. The second request can't see the uncommitted pin, so it passes the
    //    UPC/SKU check in the route; its own insert then waits on the first
    //    request's transaction inside the database's unique check.
    expect(await prisma.pin.count({ where: { upcSku } })).toBe(0); // nothing committed yet
    signInAs(second);
    const secondReq = createPin(request('/api/pins', {
      method: 'POST',
      body: { title: 'Race B', upcSku, catalogOnly: true, confirmNotDuplicate: true },
    }));
    await waitForWaiters(2);

    // 3. Release: the first request commits, and the second one's insert
    //    fails the unique check (P2002), which the route turns into a 409.
    await release();
    const [a, b] = await Promise.all([firstReq, secondReq]);

    expect(a.status).toBe(201);
    expect(b.status).toBe(409);
    expect(await b.json()).toEqual({ error: UPC_TAKEN }); // generic: names nothing

    // Exactly one pin has the code, the first request's, unchanged
    const holders = await prisma.pin.findMany({ where: { upcSku } });
    expect(holders).toHaveLength(1);
    expect(holders[0]).toMatchObject({ title: 'Race A', createdById: first.id, status: 'PENDING' });
    expect(await pinsOf(first.id)).toBe(before.first + 1);
    expect(await pinsOf(second.id)).toBe(before.second); // nothing half-created
    expect(await prisma.pin.count({ where: { title: 'Race B', createdById: second.id } })).toBe(0);
  });
});
