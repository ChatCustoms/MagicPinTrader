// Who sees which sets, and independent progress per user
import { describe, expect, it } from 'vitest';
import { GET as listSets, POST as createSet } from '@/app/api/lookup/sets/route';
import { DELETE as removeSetPins, GET as setPins, POST as addSetPins } from '@/app/api/lookup/sets/[id]/pins/route';
import { prisma } from '@/lib/prisma';
import { give, makePin, makeSet, makeUser, params, request, signInAs } from './helpers';

type ListedSet = { id: string; name: string; status: string; ownedCount: number; _count: { pins: number } };

async function visibleSetIds(): Promise<string[]> {
  const res = await listSets(request('/api/lookup/sets'));
  expect(res.status).toBe(200);
  return ((await res.json()) as ListedSet[]).map((s) => s.id);
}

describe('set visibility', async () => {
  const owner = await makeUser();
  const other = await makeUser();
  const staff = await makeUser('MODERATOR');
  const approved = await makeSet();
  const pending = await makeSet({ status: 'PENDING', createdById: owner.id });
  const revision = await makeSet({ status: 'NEEDS_REVISION', createdById: owner.id });
  const archived = await makeSet({ status: 'ARCHIVED', createdById: owner.id });

  it('refuses signed-out requests', async () => {
    signInAs(null);
    expect((await listSets(request('/api/lookup/sets'))).status).toBe(401);
  });

  it('shows a contributor their own pending sets', async () => {
    signInAs(owner);
    const ids = await visibleSetIds();
    expect(ids).toEqual(expect.arrayContaining([approved.id, pending.id, revision.id]));
    expect(ids).not.toContain(archived.id);
  });

  it('hides other people\'s pending sets', async () => {
    signInAs(other);
    const ids = await visibleSetIds();
    expect(ids).toContain(approved.id);
    expect(ids).not.toContain(pending.id);
    expect(ids).not.toContain(revision.id);
    expect((await setPins(request('/x'), params(pending.id))).status).toBe(404);
  });

  it('lists every set but archived ones for staff, who can still open an archived set', async () => {
    signInAs(staff);
    const ids = await visibleSetIds();
    expect(ids).toEqual(expect.arrayContaining([approved.id, pending.id, revision.id]));
    expect(ids).not.toContain(archived.id);
    expect((await setPins(request('/x'), params(archived.id))).status).toBe(200);
    signInAs(owner);
    expect((await setPins(request('/x'), params(archived.id))).status).toBe(404);
  });

  it('won\'t let a user add or remove pins on a set they can\'t see', async () => {
    const pin = await makePin(other.id, 'PENDING');
    signInAs(other);
    expect((await addSetPins(request('/x', { method: 'POST', body: { pinIds: [pin.id] } }), params(pending.id))).status).toBe(404);
    expect((await removeSetPins(request('/x', { method: 'DELETE', body: { pinIds: [pin.id] } }), params(pending.id))).status).toBe(404);
  });
});

describe('creating sets', async () => {
  const user = await makeUser();
  const staff = await makeUser('ADMIN');

  it('submits a user\'s set as pending, ignoring any status or contributor they send', async () => {
    signInAs(user);
    const res = await createSet(request('/api/lookup/sets', {
      method: 'POST',
      body: { name: `Mine ${Date.now()}`, status: 'APPROVED', createdById: staff.id },
    }));
    expect(res.status).toBe(201);
    const set = await res.json();
    expect(set.status).toBe('PENDING');
    expect(set.createdById).toBe(user.id);
  });

  it('approves sets created by staff', async () => {
    signInAs(staff);
    const res = await createSet(request('/api/lookup/sets', { method: 'POST', body: { name: `Staff ${Date.now()}` } }));
    expect((await res.json()).status).toBe('APPROVED');
  });

  it('returns the approved set when the name is taken, ignoring case', async () => {
    const existing = await makeSet({ name: 'Already Approved Set' });
    signInAs(user);
    const res = await createSet(request('/api/lookup/sets', { method: 'POST', body: { name: 'already approved SET' } }));
    expect((await res.json()).id).toBe(existing.id);
  });

  it('refuses a second pending set with the same name from the same person', async () => {
    signInAs(user);
    const body = { name: `Twice ${Date.now()}` };
    expect((await createSet(request('/api/lookup/sets', { method: 'POST', body }))).status).toBe(201);
    expect((await createSet(request('/api/lookup/sets', { method: 'POST', body }))).status).toBe(409);
  });
});

describe('progress is independent for each user', async () => {
  const [a, b, c] = [await makeUser(), await makeUser(), await makeUser()];
  const curator = await makeUser(); // added the pins to the catalog (that's public catalog data)
  const pins = [await makePin(curator.id), await makePin(curator.id), await makePin(curator.id), await makePin(curator.id)];
  const set = await makeSet({ pinIds: pins.map((p) => p.id) });
  for (const p of pins) await give(a.id, p.id); // A owns 4
  await give(b.id, pins[0].id); // B owns 1
  await give(c.id, pins[1].id, 'WISHLIST'); // C owns none, wishes for 2
  await give(c.id, pins[2].id, 'WISHLIST');

  async function progressOf(user: typeof a) {
    signInAs(user);
    const sets: ListedSet[] = await (await listSets(request('/api/lookup/sets'))).json();
    const listed = sets.find((s) => s.id === set.id)!;
    const detail: { id: string; myKinds: string[] }[] = await (await setPins(request('/x'), params(set.id))).json();
    return { owned: listed.ownedCount, total: listed._count.pins, detail };
  }

  it('counts only each user\'s own owned pins (wishlist doesn\'t count)', async () => {
    expect(await progressOf(a)).toMatchObject({ owned: 4, total: 4 });
    expect(await progressOf(b)).toMatchObject({ owned: 1, total: 4 });
    expect(await progressOf(c)).toMatchObject({ owned: 0, total: 4 });
  });

  it('shows each user only their own owned and wishlist marks', async () => {
    const { detail } = await progressOf(c);
    expect(detail.filter((p) => p.myKinds.includes('OWNED'))).toHaveLength(0);
    expect(detail.filter((p) => p.myKinds.includes('WISHLIST'))).toHaveLength(2);
    expect(JSON.stringify(detail)).not.toContain(a.id);
    expect(JSON.stringify(detail)).not.toContain(b.id);
  });

  it('leaves everyone else unchanged when one user\'s collection changes', async () => {
    await give(b.id, pins[3].id);
    expect(await progressOf(a)).toMatchObject({ owned: 4 });
    expect(await progressOf(b)).toMatchObject({ owned: 2 });
    expect(await progressOf(c)).toMatchObject({ owned: 0 });
  });

  it('lists the set\'s pins in their saved order', async () => {
    const { detail } = await progressOf(a);
    expect(detail.map((p) => p.id)).toEqual(pins.map((p) => p.id));
  });

  it('adds new pins to the end of a set', async () => {
    const staff = await makeUser('ADMIN');
    const extra = await makePin(staff.id);
    signInAs(staff);
    expect((await addSetPins(request('/x', { method: 'POST', body: { pinIds: [extra.id] } }), params(set.id))).status).toBe(200);
    const link = await prisma.pinOnSet.findUnique({ where: { pinId_setId: { pinId: extra.id, setId: set.id } } });
    expect(link?.position).toBe(5);
  });
});
