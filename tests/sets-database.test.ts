// Database rules added by the community sets migration
import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { give, makePin, makeSet, makeUser } from './helpers';

const isUniqueError = (e: unknown) =>
  (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') ||
  (e instanceof Error && /unique constraint/i.test(e.message));

describe('existing data after the migration', () => {
  it('left every set that has no contributor approved', async () => {
    // sets from before the migration (other test files add their own later)
    const migrated = await prisma.$queryRaw<{ at: Date }[]>`
      SELECT "finished_at" AS at FROM "_prisma_migrations" WHERE "migration_name" = '20261219120000_community_sets'`;
    const legacy = await prisma.set.groupBy({
      by: ['status'],
      where: { createdById: null, createdAt: { lt: migrated[0].at } },
      _count: { _all: true },
    });
    expect(legacy.length).toBeGreaterThan(0);
    expect(legacy.every((g) => g.status === 'APPROVED')).toBe(true);
  });

  it('pre-filled My Sets with exactly the sets where a user owns a pin', async () => {
    // Only what the migration made: other test files add their own rows later
    const done = (await prisma.$queryRaw<{ at: Date }[]>`
      SELECT "finished_at" AS at FROM "_prisma_migrations" WHERE "migration_name" = '20261219120000_community_sets'`)[0].at;
    const missing = await prisma.$queryRaw<unknown[]>`
      SELECT ci."userId", ps."setId" FROM "CollectionItem" ci
      JOIN "PinOnSet" ps ON ps."pinId" = ci."pinId" JOIN "Pin" p ON p."id" = ci."pinId"
      WHERE ci."kind" = 'OWNED' AND p."duplicateOfId" IS NULL AND ci."createdAt" < ${done}
      EXCEPT SELECT "userId", "setId" FROM "UserSet"`;
    const extra = await prisma.$queryRaw<unknown[]>`
      SELECT "userId", "setId" FROM "UserSet" WHERE "createdAt" <= ${done}
      EXCEPT SELECT ci."userId", ps."setId" FROM "CollectionItem" ci
      JOIN "PinOnSet" ps ON ps."pinId" = ci."pinId" WHERE ci."kind" = 'OWNED'`;
    expect(missing).toEqual([]);
    expect(extra).toEqual([]);
  });

  it('gave existing set pins positions 1, 2, 3... in each set', async () => {
    const bad = await prisma.$queryRaw<unknown[]>`
      SELECT ps."setId" FROM "PinOnSet" ps JOIN "Set" s ON s."id" = ps."setId"
      WHERE s."createdAt" < (SELECT "finished_at" FROM "_prisma_migrations" WHERE "migration_name" = '20261219120000_community_sets')
      GROUP BY ps."setId"
      HAVING min("position") <> 1 OR max("position") <> count(*) OR count(DISTINCT "position") <> count(*)`;
    expect(bad).toEqual([]);
  });
});

describe('set rules', () => {
  it('starts new sets as pending', async () => {
    const set = await prisma.set.create({ data: { name: `Fresh ${Date.now()}` } });
    expect(set.status).toBe('PENDING');
  });

  it('keeps approved set names unique, ignoring case', async () => {
    const set = await makeSet({ name: 'Unique Name Check' });
    await expect(makeSet({ name: 'unique name CHECK' })).rejects.toSatisfy(isUniqueError);
    expect(set.status).toBe('APPROVED');
  });

  it('lets two people submit pending sets with the same name, but not one person twice', async () => {
    const [a, b] = [await makeUser(), await makeUser()];
    await makeSet({ name: 'Shared Pending Name', status: 'PENDING', createdById: a.id });
    await makeSet({ name: 'Shared Pending Name', status: 'PENDING', createdById: b.id });
    await expect(makeSet({ name: 'Shared Pending Name', status: 'PENDING', createdById: a.id })).rejects.toSatisfy(isUniqueError);
  });

  it('allows a user to follow a set only once', async () => {
    const user = await makeUser();
    const set = await makeSet();
    await prisma.userSet.create({ data: { userId: user.id, setId: set.id } });
    await expect(prisma.userSet.create({ data: { userId: user.id, setId: set.id } })).rejects.toSatisfy(isUniqueError);
  });
});

describe('deleting', () => {
  it('a set removes its links and followers, never pins or collection items', async () => {
    const user = await makeUser();
    const pin = await makePin(user.id);
    const set = await makeSet({ pinIds: [pin.id] });
    await give(user.id, pin.id);
    await prisma.userSet.create({ data: { userId: user.id, setId: set.id } });

    await prisma.set.delete({ where: { id: set.id } });

    expect(await prisma.pin.count({ where: { id: pin.id } })).toBe(1);
    expect(await prisma.collectionItem.count({ where: { userId: user.id, pinId: pin.id } })).toBe(1);
    expect(await prisma.userSet.count({ where: { setId: set.id } })).toBe(0);
    expect(await prisma.pinOnSet.count({ where: { setId: set.id } })).toBe(0);
  });

  it('a user removes their My Sets links but keeps the sets they contributed', async () => {
    const user = await makeUser();
    const set = await makeSet({ createdById: user.id, status: 'PENDING' });
    await prisma.userSet.create({ data: { userId: user.id, setId: set.id } });

    await prisma.user.delete({ where: { id: user.id } });

    const kept = await prisma.set.findUnique({ where: { id: set.id } });
    expect(kept?.createdById).toBeNull();
    expect(await prisma.userSet.count({ where: { userId: user.id } })).toBe(0);
  });

  it('the cover pin clears the cover, keeping the set', async () => {
    const user = await makeUser();
    const pin = await makePin(user.id);
    const set = await prisma.set.create({ data: { name: `Cover ${Date.now()}`, coverPinId: pin.id } });

    await prisma.pin.delete({ where: { id: pin.id } });

    expect((await prisma.set.findUnique({ where: { id: set.id } }))?.coverPinId).toBeNull();
  });
});
