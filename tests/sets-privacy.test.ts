// Pins list only the sets the viewer may see, with public fields only, and
// pin create/edit can't put a pin into a set the user can't see
import { describe, expect, it } from 'vitest';
import { GET as publicPins } from '@/app/api/pins/public/route';
import { GET as listPins, POST as createPin } from '@/app/api/pins/route';
import { GET as getPin, PATCH as editPin } from '@/app/api/pins/[id]/route';
import { prisma } from '@/lib/prisma';
import { makePin, makeSet, makeUser, params, request, signInAs } from './helpers';

type WithSets = { id: string; sets: { set: Record<string, unknown> }[] };
const setIdsOf = (pin: WithSets) => pin.sets.map((s) => s.set.id);

describe('sets shown with a pin', async () => {
  const curator = await makeUser();
  const contributor = await makeUser();
  const other = await makeUser();
  const staff = await makeUser('MODERATOR');
  const pin = await makePin(curator.id);
  const published = await makeSet({ pinIds: [pin.id] });
  const pending = await makeSet({ status: 'PENDING', createdById: contributor.id, pinIds: [pin.id] });
  const archived = await makeSet({ status: 'ARCHIVED', pinIds: [pin.id] });
  await prisma.set.update({ where: { id: published.id }, data: { createdById: contributor.id, moderationNotes: 'private note', moderatedById: staff.id } });

  it('signed-out visitors see only published sets', async () => {
    signInAs(null);
    const res = await publicPins(request(`/api/pins/public?search=${encodeURIComponent(pin.title)}`));
    const found = ((await res.json()).pins as WithSets[]).find((p) => p.id === pin.id)!;
    expect(setIdsOf(found)).toEqual([published.id]);
  });

  it('other users see published sets only, without contributor or moderation details', async () => {
    signInAs(other);
    const seen = (await (await getPin(request('/x'), params(pin.id))).json()) as WithSets;
    expect(setIdsOf(seen)).toEqual([published.id]);
    expect(Object.keys(seen.sets[0].set).sort()).toEqual(['id', 'name', 'year']);

    const list = await (await listPins(request(`/api/pins?search=${encodeURIComponent(pin.title)}`))).json();
    expect(setIdsOf((list.pins as WithSets[]).find((p) => p.id === pin.id)!)).toEqual([published.id]);
    expect(JSON.stringify(list)).not.toContain('private note');
  });

  it('the contributor also sees their own pending set; staff see all but archived', async () => {
    signInAs(contributor);
    expect(setIdsOf(await (await getPin(request('/x'), params(pin.id))).json()).sort()).toEqual([published.id, pending.id].sort());
    signInAs(staff);
    const ids = setIdsOf(await (await getPin(request('/x'), params(pin.id))).json());
    expect(ids).toEqual(expect.arrayContaining([published.id, pending.id]));
    expect(ids).not.toContain(archived.id);
  });
});

describe('putting a pin into sets by id', async () => {
  const curator = await makeUser();
  const user = await makeUser();
  const other = await makeUser();
  const existing = await makePin(curator.id);
  const theirs = await makeSet({ status: 'PENDING', createdById: other.id, pinIds: [existing.id] });
  const mine = await makeSet({ status: 'PENDING', createdById: user.id, pinIds: [existing.id] });
  const published = await makeSet({ pinIds: [existing.id] });

  const create = (setIds: string[]) =>
    createPin(request('/api/pins', { method: 'POST', body: { title: `New pin ${Math.random()}`, catalogOnly: true, confirmNotDuplicate: true, setIds } }));

  it('refuses a set the user can\'t see, creating nothing', async () => {
    signInAs(user);
    const before = await prisma.pin.count({ where: { createdById: user.id } });
    expect((await create([published.id, theirs.id])).status).toBe(400);
    expect(await prisma.pin.count({ where: { createdById: user.id } })).toBe(before);
  });

  it('adds the new pin at the end of the user\'s own pending set', async () => {
    signInAs(user);
    const res = await create([mine.id]);
    expect(res.status).toBe(201);
    const { id } = (await res.json()).pin;
    expect(id).toBeTruthy();
    const links = await prisma.pinOnSet.findMany({ where: { pinId: id } });
    expect(links.map((l) => [l.setId, l.position])).toEqual([[mine.id, 2]]);
  });

  it('refuses a published set for a user, creating nothing', async () => {
    signInAs(user);
    const before = await prisma.pin.count({ where: { createdById: user.id } });
    const res = await create([mine.id, published.id]);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/published/);
    expect(await prisma.pin.count({ where: { createdById: user.id } })).toBe(before);
  });

  it('lets staff put a new pin into a published set', async () => {
    const staff = await makeUser('MODERATOR');
    signInAs(staff);
    const res = await create([published.id]);
    expect(res.status).toBe(201);
    const { id } = (await res.json()).pin;
    expect(await prisma.pinOnSet.count({ where: { pinId: id, setId: published.id } })).toBe(1);
  });

  it('editing a pin can\'t add it to a published set, but keeps a link it already has', async () => {
    const pin = await makePin(user.id, 'PENDING');
    signInAs(user);
    const res = await editPin(request('/x', { method: 'PATCH', body: { setIds: [mine.id, published.id] } }), params(pin.id));
    expect(res.status).toBe(403);
    expect(await prisma.pinOnSet.count({ where: { pinId: pin.id } })).toBe(0);

    // A link made before the rule stays, wherever it was
    await prisma.pinOnSet.create({ data: { pinId: pin.id, setId: published.id, position: 9 } });
    expect((await editPin(request('/x', { method: 'PATCH', body: { setIds: [published.id, mine.id] } }), params(pin.id))).status).toBe(200);
    const links = await prisma.pinOnSet.findMany({ where: { pinId: pin.id } });
    expect(links.map((l) => l.setId).sort()).toEqual([published.id, mine.id].sort());
    expect(links.find((l) => l.setId === published.id)?.position).toBe(9);
  });

  it('editing a pin\'s sets leaves sets the editor can\'t see alone', async () => {
    const pin = await makePin(user.id, 'PENDING');
    await prisma.pinOnSet.createMany({ data: [{ pinId: pin.id, setId: theirs.id, position: 9 }, { pinId: pin.id, setId: published.id, position: 9 }] });
    signInAs(user);
    expect((await editPin(request('/x', { method: 'PATCH', body: { setIds: [mine.id] } }), params(pin.id))).status).toBe(200);
    const links = await prisma.pinOnSet.findMany({ where: { pinId: pin.id } });
    expect(links.map((l) => l.setId).sort()).toEqual([theirs.id, mine.id].sort());
    expect((await editPin(request('/x', { method: 'PATCH', body: { setIds: [mine.id, 'nope'] } }), params(pin.id))).status).toBe(400);
  });
});
