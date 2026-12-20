// Submitting a set and editing a submission (POST /api/sets, GET/PATCH /api/sets/[id])
import { describe, expect, it } from 'vitest';
import { POST as submitSet } from '@/app/api/sets/route';
import { GET as getSet, PATCH as editSet } from '@/app/api/sets/[id]/route';
import { prisma } from '@/lib/prisma';
import { deleteUserAccount } from '@/lib/delete-user';
import { makePin, makeSet, makeUser, params, request, signInAs } from './helpers';

const submit = (body: unknown) => submitSet(request('/api/sets', { method: 'POST', body }));
const edit = (id: string, body: unknown) => editSet(request(`/api/sets/${id}`, { method: 'PATCH', body }), params(id));
const read = (id: string) => getSet(request(`/api/sets/${id}`), params(id));

const unique = () => `Sub set ${Math.random().toString(36).slice(2, 10)}`;
const body = (pinIds: string[], extra: Record<string, unknown> = {}) => ({ name: unique(), year: 2026, pinIds, ...extra });

async function pinOrder(setId: string) {
  const links = await prisma.pinOnSet.findMany({ where: { setId }, orderBy: { position: 'asc' } });
  return links.map((l) => [l.pinId, l.position]);
}

describe('submitting a set', async () => {
  const curator = await makeUser();
  const user = await makeUser();
  const other = await makeUser();
  const staff = await makeUser('MODERATOR');
  const [a, b, c] = await Promise.all([makePin(curator.id), makePin(curator.id), makePin(curator.id)]);

  it('refuses signed-out requests', async () => {
    signInAs(null);
    expect((await submit(body([a.id]))).status).toBe(401);
  });

  it('creates a pending set owned by the submitter, pins in the order given', async () => {
    signInAs(user);
    const res = await submit(body([c.id, a.id, b.id], { category: 'HOLIDAY', coverPinId: a.id, notes: 'Set 3 of 4' }));
    expect(res.status).toBe(201);
    const { id, status } = await res.json();
    expect(status).toBe('PENDING');
    const set = await prisma.set.findUniqueOrThrow({ where: { id } });
    expect(set).toMatchObject({ createdById: user.id, status: 'PENDING', category: 'HOLIDAY', coverPinId: a.id, year: 2026, moderatedById: null });
    expect(await pinOrder(id)).toEqual([[c.id, 1], [a.id, 2], [b.id, 3]]);
  });

  it('ignores status, contributor and moderation fields sent by the client', async () => {
    signInAs(user);
    const res = await submit(body([a.id], { status: 'APPROVED', createdById: other.id, moderatedById: staff.id }));
    const set = await prisma.set.findUniqueOrThrow({ where: { id: (await res.json()).id } });
    expect(set).toMatchObject({ status: 'PENDING', createdById: user.id, moderatedById: null });
  });

  it('publishes straight away for staff', async () => {
    signInAs(staff);
    const res = await submit(body([a.id]));
    const set = await prisma.set.findUniqueOrThrow({ where: { id: (await res.json()).id } });
    expect(set).toMatchObject({ status: 'APPROVED', createdById: staff.id, moderatedById: staff.id });
  });

  it('rejects incomplete or invalid submissions', async () => {
    signInAs(user);
    const bad = [
      { year: 2026, pinIds: [a.id] }, // no name
      { name: unique(), pinIds: [a.id] }, // no year
      { name: unique(), year: 1900, pinIds: [a.id] },
      body([]), // no pins
      body([a.id, a.id]), // duplicate pin
      body([a.id], { coverPinId: b.id }), // cover not in the set
      body([a.id], { category: 'NOT_A_CATEGORY' }),
    ];
    for (const b of bad) expect((await submit(b)).status).toBe(400);
  });

  it('only accepts pins the submitter can see and that are not merged duplicates', async () => {
    const theirs = await makePin(other.id, 'PENDING');
    const mine = await makePin(user.id, 'PENDING');
    const rejected = await makePin(curator.id, 'REJECTED');
    const merged = await prisma.pin.create({ data: { title: 'Merged copy', status: 'APPROVED', createdById: curator.id, duplicateOfId: a.id } });
    signInAs(user);
    for (const pin of [theirs, rejected, merged]) expect((await submit(body([a.id, pin.id]))).status).toBe(400);
    expect((await submit(body(['no-such-pin']))).status).toBe(400);
    expect((await submit(body([a.id, mine.id]))).status).toBe(201); // own pending pin is fine
  });

  it('points to an approved set that already has the name (any case)', async () => {
    const existing = await makeSet({ name: `Published ${Math.random()}` });
    signInAs(user);
    const res = await submit({ name: existing.name.toUpperCase(), year: 2026, pinIds: [a.id] });
    expect(res.status).toBe(409);
    expect((await res.json()).existingSetId).toBe(existing.id);
  });

  it('refuses the same name twice from one user, allows it from another', async () => {
    const name = unique();
    signInAs(user);
    expect((await submit({ name, year: 2026, pinIds: [a.id] })).status).toBe(201);
    expect((await submit({ name, year: 2026, pinIds: [b.id] })).status).toBe(409);
    signInAs(other);
    expect((await submit({ name, year: 2026, pinIds: [a.id] })).status).toBe(201);
  });
});

describe('editing a submission', async () => {
  const curator = await makeUser();
  const owner = await makeUser();
  const other = await makeUser();
  const staff = await makeUser('MODERATOR');
  const [a, b, c] = await Promise.all([makePin(curator.id), makePin(curator.id), makePin(curator.id)]);

  async function submitted(status: 'PENDING' | 'NEEDS_REVISION' | 'APPROVED' | 'REJECTED' = 'PENDING') {
    const set = await makeSet({ status, createdById: owner.id, pinIds: [a.id, b.id] });
    return set.id;
  }

  it('lets the contributor replace details and pins while pending', async () => {
    const id = await submitted();
    signInAs(owner);
    const res = await edit(id, { name: 'Renamed set ' + id, year: 2025, notes: 'New notes', pinIds: [c.id, a.id], coverPinId: c.id });
    expect(res.status).toBe(200);
    const set = await prisma.set.findUniqueOrThrow({ where: { id } });
    expect(set).toMatchObject({ name: 'Renamed set ' + id, year: 2025, notes: 'New notes', coverPinId: c.id, status: 'PENDING', createdById: owner.id });
    expect(await pinOrder(id)).toEqual([[c.id, 1], [a.id, 2]]);
  });

  it('sends a set that needed changes back for review', async () => {
    const id = await submitted('NEEDS_REVISION');
    signInAs(owner);
    expect((await edit(id, body([a.id]))).status).toBe(200);
    expect((await prisma.set.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING');
  });

  it('stops the contributor once the set is approved or rejected', async () => {
    for (const status of ['APPROVED', 'REJECTED'] as const) {
      const id = await submitted(status);
      signInAs(owner);
      expect((await edit(id, body([c.id]))).status).toBe(403);
      expect(await pinOrder(id)).toEqual([[a.id, 1], [b.id, 2]]);
    }
  });

  it('gives other users a 404, as if the set did not exist', async () => {
    const id = await submitted();
    signInAs(other);
    expect((await edit(id, body([c.id]))).status).toBe(404);
    expect((await read(id)).status).toBe(404);
    expect(await pinOrder(id)).toEqual([[a.id, 1], [b.id, 2]]);
  });

  it('lets staff edit any set, keeping the contributor\'s own pending pins', async () => {
    const theirPending = await makePin(owner.id, 'PENDING');
    const set = await makeSet({ status: 'PENDING', createdById: owner.id, pinIds: [a.id, theirPending.id] });
    signInAs(staff);
    const res = await edit(set.id, body([theirPending.id, a.id, b.id]));
    expect(res.status).toBe(200);
    const after = await prisma.set.findUniqueOrThrow({ where: { id: set.id } });
    expect(after.createdById).toBe(owner.id); // staff edits don't take over the set
    expect(await pinOrder(set.id)).toEqual([[theirPending.id, 1], [a.id, 2], [b.id, 3]]);

    const approved = await submitted('APPROVED');
    expect((await edit(approved, body([c.id]))).status).toBe(200);
  });

  it('can keep its own name but not take an approved set\'s name', async () => {
    const id = await submitted();
    const current = await prisma.set.findUniqueOrThrow({ where: { id } });
    const published = await makeSet({ name: `Published ${Math.random()}` });
    signInAs(owner);
    expect((await edit(id, { name: current.name, year: 2026, pinIds: [a.id] })).status).toBe(200);
    expect((await edit(id, { name: published.name, year: 2026, pinIds: [a.id] })).status).toBe(409);
  });

  it('shows moderation notes only to the contributor and staff', async () => {
    const set = await makeSet({ status: 'APPROVED', createdById: owner.id, pinIds: [a.id] });
    await prisma.set.update({ where: { id: set.id }, data: { moderationNotes: 'Private note', moderatedById: staff.id } });
    signInAs(owner);
    expect(await (await read(set.id)).json()).toMatchObject({ moderationNotes: 'Private note', isMine: true, canEdit: false });
    signInAs(staff);
    expect(await (await read(set.id)).json()).toMatchObject({ moderationNotes: 'Private note', canEdit: true });
    signInAs(other);
    const seen = await (await read(set.id)).json();
    expect(seen).not.toHaveProperty('moderationNotes');
    expect(seen).not.toHaveProperty('moderatedById');
    expect(seen).toMatchObject({ canEdit: false, isMine: false, contributor: owner.name });
    expect(seen.pins.map((p: { id: string }) => p.id)).toEqual([a.id]);
  });
});

describe('deleting an account', async () => {
  it('removes the user\'s unpublished sets and keeps their published ones', async () => {
    const curator = await makeUser();
    const admin = await makeUser('ADMIN');
    const leaving = await makeUser();
    const pin = await makePin(curator.id);
    const sets = await Promise.all(
      (['PENDING', 'NEEDS_REVISION', 'REJECTED', 'APPROVED'] as const).map((status) =>
        makeSet({ status, createdById: leaving.id, pinIds: [pin.id] })
      )
    );
    await deleteUserAccount(leaving.id, admin.id);
    const left = await prisma.set.findMany({ where: { id: { in: sets.map((s) => s.id) } } });
    expect(left.map((s) => [s.id, s.status, s.createdById])).toEqual([[sets[3].id, 'APPROVED', null]]);
    expect(await prisma.pin.findUnique({ where: { id: pin.id } })).not.toBeNull();
  });
});
