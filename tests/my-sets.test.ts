// My Sets: adding and removing sets from a user's own list
import { describe, expect, it } from 'vitest';
import { DELETE as removeMine, PUT as addMine } from '@/app/api/sets/[id]/mine/route';
import { GET as getSet } from '@/app/api/sets/[id]/route';
import { POST as submitSet } from '@/app/api/sets/route';
import { GET as listSets } from '@/app/api/lookup/sets/route';
import { prisma } from '@/lib/prisma';
import { give, makePin, makeSet, makeUser, params, request, signInAs } from './helpers';

const add = (id: string) => addMine(request('/x', { method: 'PUT' }), params(id));
const remove = (id: string) => removeMine(request('/x', { method: 'DELETE' }), params(id));
const has = async (userId: string, setId: string) => (await prisma.userSet.count({ where: { userId, setId } })) === 1;
const listed = async () =>
  new Map(((await (await listSets(request('/api/lookup/sets'))).json()) as { id: string; inMySets: boolean }[]).map((s) => [s.id, s.inMySets]));

describe('My Sets', async () => {
  const curator = await makeUser();
  const alice = await makeUser();
  const bob = await makeUser();
  const staff = await makeUser('MODERATOR');
  const pin = await makePin(curator.id);
  const published = await makeSet({ pinIds: [pin.id] });
  const bobsPending = await makeSet({ status: 'PENDING', createdById: bob.id, pinIds: [pin.id] });
  const archived = await makeSet({ status: 'ARCHIVED', pinIds: [pin.id] });

  it('needs sign-in', async () => {
    signInAs(null);
    expect((await add(published.id)).status).toBe(401);
    expect((await remove(published.id)).status).toBe(401);
  });

  it('adds and removes a set, and doing either twice is harmless', async () => {
    signInAs(alice);
    expect((await add(published.id)).status).toBe(200);
    expect((await add(published.id)).status).toBe(200);
    expect(await has(alice.id, published.id)).toBe(true);
    expect((await listed()).get(published.id)).toBe(true);
    expect((await (await getSet(request('/x'), params(published.id))).json()).inMySets).toBe(true);
    expect((await remove(published.id)).status).toBe(200);
    expect((await remove(published.id)).status).toBe(200);
    expect(await has(alice.id, published.id)).toBe(false);
  });

  it('keeps each user\'s list separate', async () => {
    signInAs(alice);
    await add(published.id);
    signInAs(bob);
    expect((await listed()).get(published.id)).toBe(false);
    await remove(published.id); // Bob removing it doesn't touch Alice's
    expect(await has(alice.id, published.id)).toBe(true);
  });

  it('only adds sets the user can see, and never archived ones', async () => {
    signInAs(alice);
    expect((await add(bobsPending.id)).status).toBe(404);
    expect((await add(archived.id)).status).toBe(404);
    expect((await add('no-such-set')).status).toBe(404);
    signInAs(bob);
    expect((await add(bobsPending.id)).status).toBe(200);
    signInAs(staff);
    expect((await add(archived.id)).status).toBe(404);
    expect(await prisma.userSet.count({ where: { setId: archived.id } })).toBe(0);
  });

  it('doesn\'t change the collection or wishlist', async () => {
    const owned = await makePin(curator.id);
    const set = await makeSet({ pinIds: [owned.id, pin.id] });
    await give(alice.id, owned.id);
    const before = await prisma.collectionItem.findMany({ where: { userId: alice.id }, orderBy: { id: 'asc' } });
    signInAs(alice);
    await add(set.id);
    await remove(set.id);
    await add(set.id);
    expect(await prisma.collectionItem.findMany({ where: { userId: alice.id }, orderBy: { id: 'asc' } })).toEqual(before);
  });

  it('puts a newly submitted set into its contributor\'s sets', async () => {
    signInAs(alice);
    const res = await submitSet(request('/api/sets', { method: 'POST', body: { name: `Mine ${Math.random()}`, year: 2026, pinIds: [pin.id] } }));
    const { id } = await res.json();
    expect(await has(alice.id, id)).toBe(true);
    expect(await prisma.userSet.count({ where: { setId: id } })).toBe(1);
  });
});
