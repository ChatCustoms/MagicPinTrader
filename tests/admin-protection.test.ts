// The site never loses its last admin (src/lib/admin-guard.ts): account
// deletions and role changes take one transaction-scoped advisory lock and
// check, under it, who is still an admin. Each race test holds that lock
// while both operations start, so both are queued on it; releasing it lets
// them run one after the other, in an order Postgres chooses. The checks
// hold either way, and look at the users left in the database.
import { afterEach, describe, expect, it } from 'vitest';
import type { UserRole } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { deleteUserAccount } from '@/lib/delete-user';
import { lockAdminMembership } from '@/lib/admin-guard';
import { PATCH as changeRole } from '@/app/api/users/[id]/role/route';
import { makePin, makeUser, params, request, signInAs } from './helpers';
import { holdLock, settle, waitForWaiters } from './helpers/locks';

// Exactly two admins for the test, a (longer-standing) and b. Other admins in
// the test database become moderators until the test ends.
let demoted: string[] = [];
async function onlyTwoAdmins() {
  const a = await makeUser('ADMIN');
  const b = await makeUser('ADMIN');
  await prisma.user.update({ where: { id: a.id }, data: { createdAt: new Date('2000-01-01T00:00:00Z') } });
  await prisma.user.update({ where: { id: b.id }, data: { createdAt: new Date('2001-01-01T00:00:00Z') } });
  demoted = (await prisma.user.findMany({ where: { role: 'ADMIN', id: { notIn: [a.id, b.id] } }, select: { id: true } })).map((u) => u.id);
  await prisma.user.updateMany({ where: { id: { in: demoted } }, data: { role: 'MODERATOR' } });
  return { a, b };
}

afterEach(async () => {
  if (demoted.length) await prisma.user.updateMany({ where: { id: { in: demoted } }, data: { role: 'ADMIN' } });
  demoted = [];
});

const admins = () => prisma.user.count({ where: { role: 'ADMIN' } });
const holdAdminLock = () => holdLock((tx) => lockAdminMembership(tx));
const roleChange = (actor: { id: string; role: UserRole; name: string }, targetId: string, role: string) => {
  signInAs(actor); // auth() is read as the route starts, before the next signInAs
  return changeRole(request(`/api/users/${targetId}/role`, { method: 'PATCH', body: { role } }), params(targetId));
};

describe('two admins acting on each other at the same moment', () => {
  it('deleting each other: one succeeds, one admin remains', async () => {
    const { a, b } = await onlyTwoAdmins();
    const release = await holdAdminLock();
    const results = [settle(deleteUserAccount(b.id, a.id)), settle(deleteUserAccount(a.id, b.id))];
    await waitForWaiters(2);
    await release();
    const settled = await Promise.all(results);

    expect(settled.filter((r) => r.ok)).toHaveLength(1);
    expect(settled.find((r) => !r.ok)).toMatchObject({ status: 400, message: 'The last admin cannot be deleted' });
    expect(await admins()).toBe(1);
    expect(await prisma.user.count({ where: { id: { in: [a.id, b.id] } } })).toBe(1);
  });

  it('demoting each other: one succeeds, one admin remains', async () => {
    const { a, b } = await onlyTwoAdmins();
    const release = await holdAdminLock();
    const results = [roleChange(a, b.id, 'USER'), roleChange(b, a.id, 'USER')];
    await waitForWaiters(2);
    await release();
    const statuses = (await Promise.all(results)).map((r) => r.status).sort();

    expect(statuses).toEqual([200, 403]); // the second caller is no longer an admin
    expect(await admins()).toBe(1);
  });

  it('one deletes the other while being demoted by them: one succeeds, one admin remains', async () => {
    const { a, b } = await onlyTwoAdmins();
    const release = await holdAdminLock();
    const deleting = settle(deleteUserAccount(b.id, a.id));
    const demoting = roleChange(b, a.id, 'USER');
    await waitForWaiters(2);
    await release();
    const [deleted, demoted] = await Promise.all([deleting, demoting]);

    expect([deleted.ok, demoted.status === 200].filter(Boolean)).toHaveLength(1);
    if (!deleted.ok) expect(deleted.status).toBe(403);
    else expect(demoted.status).toBe(403);
    expect(await admins()).toBe(1);
  });
});

describe('who takes over a self-deleting user\'s pins', () => {
  it('is chosen under the lock, so it is never an admin deleted at the same moment', async () => {
    const { a, b } = await onlyTwoAdmins();
    const leaving = await makeUser();
    const pin = await makePin(leaving.id, 'APPROVED');
    const release = await holdAdminLock();
    const results = [settle(deleteUserAccount(leaving.id, null)), settle(deleteUserAccount(a.id, b.id))];
    await waitForWaiters(2);
    await release();
    const settled = await Promise.all(results);

    expect(settled.every((r) => r.ok)).toBe(true);
    // To a then on to b, or straight to b: b either way
    expect((await prisma.pin.findUniqueOrThrow({ where: { id: pin.id } })).createdById).toBe(b.id);
    expect(await admins()).toBe(1);
  });
});

describe('the rules, one at a time', () => {
  it('the last admin cannot delete their own account', async () => {
    const { a, b } = await onlyTwoAdmins();
    await prisma.user.update({ where: { id: b.id }, data: { role: 'USER' } });
    expect(await settle(deleteUserAccount(a.id, null))).toMatchObject({ ok: false, status: 400 });
    expect(await prisma.user.count({ where: { id: a.id, role: 'ADMIN' } })).toBe(1);
  });

  it('only a current admin hands pins over, and role changes still work', async () => {
    const { a } = await onlyTwoAdmins();
    const moderator = await makeUser('MODERATOR');
    const leaving = await makeUser();
    expect(await settle(deleteUserAccount(leaving.id, moderator.id))).toMatchObject({ ok: false, status: 403 });
    expect(await prisma.user.count({ where: { id: leaving.id } })).toBe(1);

    const res = await roleChange(a, leaving.id, 'MODERATOR');
    expect(res.status).toBe(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: leaving.id } })).role).toBe('MODERATOR');
  });
});
