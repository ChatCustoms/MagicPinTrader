// Collecting from a set: what each viewer sees of their own collection and
// wishlist, and the bulk add the set pages use
import { describe, expect, it } from 'vitest';
import { POST as bulkAdd } from '@/app/api/collection/bulk/route';
import { GET as listSets } from '@/app/api/lookup/sets/route';
import { myPinKinds } from '@/lib/community-sets';
import { prisma } from '@/lib/prisma';
import { give, makePin, makeSet, makeUser, request, signInAs } from './helpers';

const bulk = (kind: string, pinIds: string[]) => bulkAdd(request('/api/collection/bulk', { method: 'POST', body: { kind, pinIds } }));
const kindsOf = async (userId: string, pinId: string) =>
  (await prisma.collectionItem.findMany({ where: { userId, pinId }, orderBy: { kind: 'asc' } })).map((i) => i.kind);

describe('collecting from a set', async () => {
  const curator = await makeUser();
  const alice = await makeUser();
  const bob = await makeUser();
  const [a, b, c, d] = await Promise.all(Array.from({ length: 4 }, () => makePin(curator.id)));
  const set = await makeSet({ pinIds: [a.id, b.id, c.id, d.id] });

  it('shows each viewer only their own collection and wishlist', async () => {
    await give(alice.id, a.id);
    await give(alice.id, b.id, 'WISHLIST');
    await give(bob.id, c.id);
    expect(await myPinKinds(alice.id, [a.id, b.id, c.id, d.id])).toEqual({ [a.id]: ['OWNED'], [b.id]: ['WISHLIST'] });
    expect(await myPinKinds(bob.id, [a.id, b.id, c.id, d.id])).toEqual({ [c.id]: ['OWNED'] });
  });

  it('counts owned and still-wanted pins per set for the viewer', async () => {
    signInAs(alice);
    const mine = ((await (await listSets(request('/api/lookup/sets'))).json()) as { id: string; ownedCount: number; wishlistCount: number }[]).find((s) => s.id === set.id)!;
    expect(mine).toMatchObject({ ownedCount: 1, wishlistCount: 1 });
    signInAs(bob);
    const his = ((await (await listSets(request('/api/lookup/sets'))).json()) as { id: string; ownedCount: number; wishlistCount: number }[]).find((s) => s.id === set.id)!;
    expect(his).toMatchObject({ ownedCount: 1, wishlistCount: 0 });
  });

  it('"I have it" adds the pin and takes it off the wishlist', async () => {
    signInAs(alice);
    const res = await bulk('OWNED', [b.id]);
    expect(res.status).toBe(200);
    expect(await kindsOf(alice.id, b.id)).toEqual(['OWNED']);
    expect(await kindsOf(bob.id, b.id)).toEqual([]);
  });

  it('wishlisting the missing pins skips the ones already owned and leaves existing items alone', async () => {
    signInAs(bob);
    await give(bob.id, d.id, 'WISHLIST');
    const before = await prisma.collectionItem.findMany({ where: { userId: bob.id } });
    const r = await (await bulk('WISHLIST', [a.id, b.id, c.id, d.id])).json();
    expect(r).toEqual({ added: 2, already: 1, owned: 1, unavailable: 0, merged: 0, redirects: [] });
    expect(await kindsOf(bob.id, c.id)).toEqual(['OWNED']);
    const after = await prisma.collectionItem.findMany({ where: { userId: bob.id } });
    for (const item of before) expect(after).toContainEqual(item); // untouched
  });

  it('won\'t add pins the user can\'t see', async () => {
    const hidden = await makePin(curator.id, 'PENDING');
    signInAs(alice);
    const r = await (await bulk('OWNED', [hidden.id])).json();
    expect(r.unavailable).toBe(1);
    expect(await kindsOf(alice.id, hidden.id)).toEqual([]);
  });
});
