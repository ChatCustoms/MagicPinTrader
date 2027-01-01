// Database rules added by the community sets migration
import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { give, makePin, makeSet, makeUser } from './helpers';

const isUniqueError = (e: unknown) =>
  (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') ||
  (e instanceof Error && /unique constraint/i.test(e.message));

// How the migration treated data that was already there: see
// sets-migration-history.test.ts, which runs it on a made-up collection.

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
