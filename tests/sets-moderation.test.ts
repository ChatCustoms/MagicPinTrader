// Moderating sets: who may, which moves are allowed, what each one changes,
// and the queue's duplicate flags
import { describe, expect, it } from 'vitest';
import { POST as moderate } from '@/app/api/sets/[id]/moderate/route';
import { GET as queue } from '@/app/api/sets/moderate/route';
import { GET as listSets } from '@/app/api/lookup/sets/route';
import { GET as getSet, PATCH as editSet } from '@/app/api/sets/[id]/route';
import { normalizeSetName } from '@/lib/set-duplicates';
import { prisma } from '@/lib/prisma';
import { give, makePin, makeSet, makeUser, params, request, signInAs } from './helpers';

const act = (id: string, action: string, notes?: string) =>
  moderate(request(`/api/sets/${id}/moderate`, { method: 'POST', body: { action, notes } }), params(id));
const statusOf = async (id: string) => (await prisma.set.findUniqueOrThrow({ where: { id } })).status;
const listed = async () => ((await (await listSets(request('/api/lookup/sets'))).json()) as { id: string }[]).map((s) => s.id);
const name = (base = 'Mod set') => `${base} ${Math.random().toString(36).slice(2, 10)}`;

type Queued = { id: string; matches: { id: string; likely: boolean; sameName: boolean; sharedPins: number }[]; notApprovedPins: number; contributor: string | null };
async function queued(status = 'PENDING') {
  const res = await queue(request(`/api/sets/moderate?status=${status}`));
  expect(res.status).toBe(200);
  return (await res.json()) as { sets: Queued[]; counts: Record<string, number> };
}

describe('who may moderate sets', async () => {
  const contributor = await makeUser();
  const pin = await makePin(contributor.id);
  const set = await makeSet({ status: 'PENDING', createdById: contributor.id, pinIds: [pin.id] });

  it('refuses signed-out users and non-staff, including the contributor', async () => {
    signInAs(null);
    expect((await act(set.id, 'APPROVE')).status).toBe(401);
    expect((await queue(request('/api/sets/moderate'))).status).toBe(401);
    signInAs(contributor);
    expect((await act(set.id, 'APPROVE')).status).toBe(403);
    expect((await queue(request('/api/sets/moderate'))).status).toBe(403);
    expect(await statusOf(set.id)).toBe('PENDING');
  });
});

describe('moderation decisions', async () => {
  const curator = await makeUser();
  const contributor = await makeUser();
  const other = await makeUser();
  const staff = await makeUser('MODERATOR');
  const [a, b] = await Promise.all([makePin(curator.id), makePin(curator.id)]);
  const pending = (n = name()) => makeSet({ status: 'PENDING', createdById: contributor.id, pinIds: [a.id, b.id], name: n });

  it('approving publishes the set to everyone and records who did it', async () => {
    const set = await pending();
    signInAs(other);
    expect(await listed()).not.toContain(set.id);
    signInAs(staff);
    const res = await act(set.id, 'APPROVE', 'Looks good');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: set.id, status: 'APPROVED' });
    expect(await prisma.set.findUniqueOrThrow({ where: { id: set.id } })).toMatchObject({
      status: 'APPROVED', moderatedById: staff.id, moderationNotes: 'Looks good', createdById: contributor.id,
    });
    signInAs(other);
    expect(await listed()).toContain(set.id);
  });

  it('asking for changes needs a note, which the contributor sees; their edit sends it back', async () => {
    const set = await pending();
    signInAs(staff);
    expect((await act(set.id, 'NEEDS_REVISION')).status).toBe(400);
    expect((await act(set.id, 'NEEDS_REVISION', '   ')).status).toBe(400);
    expect(await statusOf(set.id)).toBe('PENDING');
    expect((await act(set.id, 'NEEDS_REVISION', 'Add the chaser')).status).toBe(200);

    signInAs(contributor);
    const seen = await (await getSet(request('/x'), params(set.id))).json();
    expect(seen).toMatchObject({ status: 'NEEDS_REVISION', moderationNotes: 'Add the chaser', canEdit: true });
    const edited = await editSet(request('/x', { method: 'PATCH', body: { name: set.name, year: 2026, pinIds: [a.id, b.id] } }), params(set.id));
    expect(edited.status).toBe(200);
    expect(await statusOf(set.id)).toBe('PENDING');
  });

  it('rejecting keeps the set from others and stops the contributor editing', async () => {
    const set = await pending();
    signInAs(staff);
    expect((await act(set.id, 'REJECT', 'Not a real set')).status).toBe(200);
    signInAs(other);
    expect(await listed()).not.toContain(set.id);
    signInAs(contributor);
    expect(await listed()).toContain(set.id);
    const edited = await editSet(request('/x', { method: 'PATCH', body: { name: set.name, year: 2026, pinIds: [a.id] } }), params(set.id));
    expect(edited.status).toBe(403);
  });

  it('refuses moves that don\'t fit the set\'s state, changing nothing', async () => {
    const set = await pending();
    signInAs(staff);
    expect((await act(set.id, 'RESTORE')).status).toBe(409);
    expect((await act(set.id, 'BOGUS')).status).toBe(400);
    expect((await act(set.id, 'APPROVE')).status).toBe(200);
    expect((await act(set.id, 'REJECT')).status).toBe(409);
    expect((await act(set.id, 'NEEDS_REVISION', 'x')).status).toBe(409);
    expect((await act(set.id, 'APPROVE')).status).toBe(409);
    expect(await statusOf(set.id)).toBe('APPROVED');
    expect((await act('no-such-set', 'APPROVE')).status).toBe(404);
  });

  it('won\'t approve a set whose name a published set has (any case), or with no pins', async () => {
    const taken = await makeSet({ name: name('Taken') });
    const clash = await pending(taken.name.toUpperCase());
    const empty = await makeSet({ status: 'PENDING', createdById: contributor.id });
    signInAs(staff);
    expect((await act(clash.id, 'APPROVE')).status).toBe(409);
    expect((await act(empty.id, 'APPROVE')).status).toBe(400);
    expect(await statusOf(clash.id)).toBe('PENDING');
    expect(await statusOf(empty.id)).toBe('PENDING');
  });

  it('archiving hides a set from everyone without touching pins, collections or followers; restoring brings it back', async () => {
    const set = await makeSet({ name: name('Archive me'), pinIds: [a.id, b.id] });
    await give(other.id, a.id);
    await prisma.userSet.create({ data: { userId: other.id, setId: set.id } });
    signInAs(staff);
    expect((await act(set.id, 'ARCHIVE')).status).toBe(200);
    expect(await listed()).not.toContain(set.id);
    signInAs(other);
    expect(await listed()).not.toContain(set.id);
    expect((await getSet(request('/x'), params(set.id))).status).toBe(404);
    expect(await prisma.pinOnSet.count({ where: { setId: set.id } })).toBe(2);
    expect(await prisma.userSet.count({ where: { setId: set.id, userId: other.id } })).toBe(1);
    expect(await prisma.collectionItem.count({ where: { userId: other.id, pinId: a.id } })).toBe(1);

    signInAs(staff);
    expect((await getSet(request('/x'), params(set.id))).status).toBe(200); // staff can still open it
    expect((await act(set.id, 'RESTORE')).status).toBe(200);
    signInAs(other);
    expect(await listed()).toContain(set.id);
  });

  it('won\'t restore a set whose name has since been taken', async () => {
    const set = await makeSet({ name: name('Gone'), pinIds: [a.id] });
    signInAs(staff);
    await act(set.id, 'ARCHIVE');
    await makeSet({ name: set.name.toLowerCase() });
    expect((await act(set.id, 'RESTORE')).status).toBe(409);
    expect(await statusOf(set.id)).toBe('ARCHIVED');
  });
});

describe('the set queue', async () => {
  const curator = await makeUser();
  const contributor = await makeUser();
  const staff = await makeUser('MODERATOR');
  const pins = await Promise.all(Array.from({ length: 6 }, () => makePin(curator.id)));
  const ids = pins.map((p) => p.id);
  const base = name('Queue Sleighs');
  const published = await makeSet({ name: base, pinIds: ids.slice(0, 4) });
  const sameName = await makeSet({ status: 'PENDING', createdById: contributor.id, name: `${base.toUpperCase()}!`, pinIds: [ids[5]] });
  const overlap = await makeSet({ status: 'PENDING', createdById: contributor.id, name: name('Other name'), pinIds: ids.slice(0, 3) });
  const small = await makeSet({ status: 'PENDING', createdById: contributor.id, name: name('Unrelated'), pinIds: [ids[0], ids[4], ids[5], (await makePin(curator.id)).id, (await makePin(curator.id)).id] });
  const archived = await makeSet({ status: 'ARCHIVED', name: base + ' old', pinIds: ids });
  const withPending = await makeSet({ status: 'PENDING', createdById: contributor.id, name: name('Has pending'), pinIds: [ids[4], (await makePin(contributor.id, 'PENDING')).id] });

  it('lists sets in the asked state, oldest pending first, with counts', async () => {
    signInAs(staff);
    const { sets, counts } = await queued();
    const order = sets.map((s) => s.id);
    expect(order.indexOf(sameName.id)).toBeLessThan(order.indexOf(withPending.id));
    expect(order).not.toContain(published.id);
    expect(counts.PENDING).toBe(sets.length);
    expect((await queued('ARCHIVED')).sets.map((s) => s.id)).toContain(archived.id);
    expect((await queue(request('/api/sets/moderate?status=NOPE'))).status).toBe(400);
  });

  it('flags the same name ignoring case and punctuation as a likely duplicate', async () => {
    signInAs(staff);
    const entry = (await queued()).sets.find((s) => s.id === sameName.id)!;
    expect(entry.matches[0]).toMatchObject({ id: published.id, sameName: true, likely: true });
    expect(entry.contributor).toBe(contributor.name);
  });

  it('flags sets sharing most pins as likely, a few shared pins as related, and ignores archived sets', async () => {
    signInAs(staff);
    const { sets } = await queued();
    const o = sets.find((s) => s.id === overlap.id)!;
    expect(o.matches.find((m) => m.id === published.id)).toMatchObject({ sharedPins: 3, likely: true });
    const s = sets.find((x) => x.id === small.id)!;
    expect(s.matches.find((m) => m.id === published.id)).toMatchObject({ sharedPins: 1, likely: false });
    for (const entry of sets) expect(entry.matches.map((m) => m.id)).not.toContain(archived.id);
  });

  it('counts the pins in a set that aren\'t approved yet', async () => {
    signInAs(staff);
    expect((await queued()).sets.find((s) => s.id === withPending.id)!.notApprovedPins).toBe(1);
  });

  it('normalizes names for comparison', () => {
    expect(normalizeSetName('  Resort Christmas-Sleighs (2026)! ')).toBe('resort christmas sleighs 2026');
  });
});
