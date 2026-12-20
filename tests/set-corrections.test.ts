// Suggested fixes to published sets, and each set's change history:
// who may suggest and review, what accepting applies, and what the public
// history shows
import { describe, expect, it } from 'vitest';
import { POST as suggest } from '@/app/api/sets/[id]/corrections/route';
import { DELETE as withdraw } from '@/app/api/corrections/[id]/route';
import { GET as fixesQueue } from '@/app/api/corrections/route';
import { POST as review } from '@/app/api/corrections/[id]/review/route';
import { POST as submitSet } from '@/app/api/sets/route';
import { GET as getSet, PATCH as editSet } from '@/app/api/sets/[id]/route';
import { POST as moderate } from '@/app/api/sets/[id]/moderate/route';
import { deleteUserAccount } from '@/lib/delete-user';
import { mergeCorrection } from '@/lib/set-corrections';
import { describe as describeChange, setHistory, type SetSnapshot } from '@/lib/set-history';
import { prisma } from '@/lib/prisma';
import { makePin, makeSet, makeUser, params, request, signInAs } from './helpers';

const uid = () => Math.random().toString(36).slice(2, 10);
const send = (setId: string, body: unknown) => suggest(request(`/api/sets/${setId}/corrections`, { method: 'POST', body }), params(setId));
const decide = (id: string, action: string, notes?: string) =>
  review(request(`/api/corrections/${id}/review`, { method: 'POST', body: { action, notes } }), params(id));
const unsend = (id: string) => withdraw(request(`/api/corrections/${id}`, { method: 'DELETE' }), params(id));
const why = 'The back of the card lists a different year.';

// A published set with a year (the form requires one) and these pins
async function published(pinIds: string[], extra: { name?: string; status?: 'APPROVED' | 'PENDING' | 'ARCHIVED' } = {}) {
  const set = await makeSet({ pinIds, name: extra.name ?? `Fix set ${uid()}`, status: extra.status ?? 'APPROVED' });
  return prisma.set.update({ where: { id: set.id }, data: { year: 2020 } });
}
const setNow = (id: string) =>
  prisma.set.findUniqueOrThrow({ where: { id }, include: { pins: { orderBy: { position: 'asc' }, select: { pinId: true } } } });

describe('suggesting a fix', async () => {
  const curator = await makeUser();
  const [a, b, c] = await Promise.all([makePin(curator.id), makePin(curator.id), makePin(curator.id)]);
  const waiting = await makePin(curator.id, 'PENDING');

  it('needs a signed-in user and a published set', async () => {
    const set = await published([a.id]);
    signInAs(null);
    expect((await send(set.id, { message: why, name: set.name, year: 2021, pinIds: [a.id] })).status).toBe(401);
    const user = await makeUser();
    signInAs(user);
    for (const status of ['PENDING', 'ARCHIVED'] as const) {
      const hidden = await published([a.id], { status });
      expect((await send(hidden.id, { message: why, name: hidden.name, year: 2021, pinIds: [a.id] })).status).toBe(404);
    }
    expect((await send('no-such-set', { message: why, name: 'x y', year: 2021, pinIds: [a.id] })).status).toBe(404);
    expect(await prisma.setCorrection.count({ where: { createdById: user.id } })).toBe(0);
  });

  it('needs a reason, a real change, a free name and approved pins only', async () => {
    const set = await published([a.id, b.id]);
    const taken = await published([c.id]);
    const user = await makeUser();
    signInAs(user);
    const same = { name: set.name, year: 2020, pinIds: [a.id, b.id] };
    expect((await send(set.id, { ...same, year: 2021, message: 'short' })).status).toBe(400);
    expect((await send(set.id, { ...same, year: 2021 })).status).toBe(400);
    expect((await send(set.id, { ...same, message: why })).status).toBe(400); // nothing changed
    expect((await send(set.id, { ...same, name: taken.name.toUpperCase(), message: why })).status).toBe(409);
    expect((await send(set.id, { ...same, pinIds: [a.id, b.id, waiting.id], message: why })).status).toBe(400);
    expect(await prisma.setCorrection.count({ where: { createdById: user.id } })).toBe(0);
  });

  it('stores the set as the suggester saw it (public pins only), one waiting per person', async () => {
    const set = await published([a.id, waiting.id, b.id]);
    const user = await makeUser();
    signInAs(user);
    const res = await send(set.id, { message: why, name: set.name, year: 2021, pinIds: [a.id, b.id] });
    expect(res.status).toBe(201);
    const { id } = await res.json();
    const saved = await prisma.setCorrection.findUniqueOrThrow({ where: { id } });
    expect(saved).toMatchObject({ status: 'PENDING', message: why, createdById: user.id });
    expect((saved.base as unknown as SetSnapshot).pinIds).toEqual([a.id, b.id]);
    // the set itself is unchanged until a moderator accepts
    expect((await setNow(set.id)).year).toBe(2020);

    expect((await send(set.id, { message: why, name: set.name, year: 2022, pinIds: [a.id, b.id] })).status).toBe(409);
    // another person may still suggest
    signInAs(await makeUser());
    expect((await send(set.id, { message: why, name: set.name, year: 2022, pinIds: [a.id, b.id] })).status).toBe(201);
  });

  it('the suggester sees their suggestion on the set and can withdraw it; nobody else can', async () => {
    const set = await published([a.id]);
    const user = await makeUser();
    signInAs(user);
    const { id } = await (await send(set.id, { message: why, name: set.name, year: 2021, pinIds: [a.id] })).json();
    expect((await (await getSet(request('/x'), params(set.id))).json()).myCorrection).toMatchObject({ id, status: 'PENDING' });

    signInAs(await makeUser());
    expect((await unsend(id)).status).toBe(404);
    signInAs(await makeUser('MODERATOR'));
    expect((await unsend(id)).status).toBe(404); // staff decline, they don't delete
    signInAs(user);
    expect((await unsend(id)).status).toBe(200);
    expect(await prisma.setCorrection.count({ where: { id } })).toBe(0);
    expect((await send(set.id, { message: why, name: set.name, year: 2021, pinIds: [a.id] })).status).toBe(201);
  });
});

describe('reviewing suggested fixes', async () => {
  const curator = await makeUser();
  const staff = await makeUser('MODERATOR');
  const [a, b, c] = await Promise.all([makePin(curator.id), makePin(curator.id), makePin(curator.id)]);
  const waiting = await makePin(curator.id, 'PENDING');

  async function suggested(setId: string, body: Record<string, unknown>) {
    const user = await makeUser();
    signInAs(user);
    const res = await send(setId, { message: why, ...body });
    expect(res.status).toBe(201);
    return { user, id: (await res.json()).id as string };
  }

  it('only staff see the queue or decide', async () => {
    const set = await published([a.id]);
    const { user, id } = await suggested(set.id, { name: set.name, year: 2021, pinIds: [a.id] });
    signInAs(null);
    expect((await fixesQueue(request('/api/corrections'))).status).toBe(401);
    expect((await decide(id, 'ACCEPT')).status).toBe(401);
    signInAs(user);
    expect((await fixesQueue(request('/api/corrections'))).status).toBe(403);
    expect((await decide(id, 'ACCEPT')).status).toBe(403);
    expect((await prisma.setCorrection.findUniqueOrThrow({ where: { id } })).status).toBe('PENDING');

    signInAs(staff);
    const res = await fixesQueue(request('/api/corrections?status=PENDING'));
    expect(res.status).toBe(200);
    const body = await res.json();
    const mine = body.corrections.find((x: { id: string }) => x.id === id);
    expect(mine).toMatchObject({ message: why, suggester: user.name, changes: ['Release year 2020 → 2021'] });
    expect(body.counts.PENDING).toBeGreaterThan(0);
    expect((await fixesQueue(request('/api/corrections?status=NOPE'))).status).toBe(400);
  });

  it('declining keeps the set and shows the note to the suggester', async () => {
    const set = await published([a.id]);
    const { user, id } = await suggested(set.id, { name: set.name, year: 2021, pinIds: [a.id] });
    signInAs(staff);
    expect((await decide(id, 'REJECT', 'The card says 2020.')).status).toBe(200);
    expect((await decide(id, 'ACCEPT')).status).toBe(409); // already decided
    expect((await setNow(set.id)).year).toBe(2020);
    signInAs(user);
    expect((await (await getSet(request('/x'), params(set.id))).json()).myCorrection).toMatchObject({
      id, status: 'REJECTED', reviewNotes: 'The card says 2020.',
    });
    expect(await prisma.setChange.count({ where: { setId: set.id } })).toBe(0);
  });

  it('accepting applies only what was suggested, on top of later edits, and keeps waiting pins', async () => {
    const set = await published([a.id, waiting.id, b.id]);
    // the suggester adds c and changes the year
    const { user, id } = await suggested(set.id, { name: set.name, year: 2021, pinIds: [a.id, b.id, c.id] });
    // meanwhile a moderator renames the set
    const renamed = `Renamed ${uid()}`;
    await prisma.set.update({ where: { id: set.id }, data: { name: renamed, notes: 'Staff notes' } });

    signInAs(staff);
    const queue = await (await fixesQueue(request('/api/corrections'))).json();
    const card = queue.corrections.find((x: { id: string }) => x.id === id);
    expect(card.overridden).toEqual([]);
    expect(card.added.map((p: { id: string }) => p.id)).toEqual([c.id]);

    expect((await decide(id, 'ACCEPT')).status).toBe(200);
    const after = await setNow(set.id);
    expect(after).toMatchObject({ name: renamed, notes: 'Staff notes', year: 2021 });
    expect(after.pins.map((p) => p.pinId)).toEqual([a.id, b.id, c.id, waiting.id]);
    const change = await prisma.setChange.findFirstOrThrow({ where: { setId: set.id, kind: 'CORRECTION_ACCEPTED' } });
    expect(change).toMatchObject({ actorId: staff.id, correctionId: id });
    expect(change.details).toEqual(['Release year 2020 → 2021', `Added 1 pin: ${c.title}`]);
    expect(await prisma.setCorrection.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'ACCEPTED', reviewedById: staff.id });
    signInAs(user);
    expect((await (await getSet(request('/x'), params(set.id))).json()).myCorrection.status).toBe('ACCEPTED');
  });

  it('flags a field the set changed since, and refuses to apply what no longer fits', async () => {
    const set = await published([a.id, b.id]);
    const { id } = await suggested(set.id, { name: set.name, year: 2021, pinIds: [a.id, b.id] });
    await prisma.set.update({ where: { id: set.id }, data: { year: 2019 } });
    signInAs(staff);
    const queue = await (await fixesQueue(request('/api/corrections'))).json();
    expect(queue.corrections.find((x: { id: string }) => x.id === id).overridden).toEqual(['year']);

    // a name taken since
    const set2 = await published([a.id]);
    const wanted = `Wanted ${uid()}`;
    const { id: rename } = await suggested(set2.id, { name: wanted, year: 2020, pinIds: [a.id] });
    await published([b.id], { name: wanted });
    signInAs(staff);
    expect((await decide(rename, 'ACCEPT')).status).toBe(409);

    // a suggested pin no longer approved
    const set3 = await published([a.id]);
    const goes = await makePin(curator.id);
    const { id: adds } = await suggested(set3.id, { name: set3.name, year: 2020, pinIds: [a.id, goes.id] });
    await prisma.pin.update({ where: { id: goes.id }, data: { status: 'REJECTED' } });
    signInAs(staff);
    expect((await decide(adds, 'ACCEPT')).status).toBe(400);

    // the set unpublished since
    const set4 = await published([a.id]);
    const { id: late } = await suggested(set4.id, { name: set4.name, year: 2021, pinIds: [a.id] });
    await prisma.set.update({ where: { id: set4.id }, data: { status: 'ARCHIVED' } });
    signInAs(staff);
    expect((await decide(late, 'ACCEPT')).status).toBe(409);

    for (const c of [rename, adds, late]) {
      expect((await prisma.setCorrection.findUniqueOrThrow({ where: { id: c } })).status).toBe('PENDING');
    }
    expect((await setNow(set2.id)).name).toBe(set2.name);
    expect((await setNow(set3.id)).pins).toHaveLength(1);
  });

  it('merging clears a cover that is no longer in the set', () => {
    const base: SetSnapshot = { name: 'S', year: 2020, category: null, notes: null, coverPinId: 'p2', pinIds: ['p1', 'p2'] };
    const { result, suggested } = mergeCorrection(base, { ...base, pinIds: ['p1'] }, base);
    expect(suggested).toEqual(['pinIds']);
    expect(result).toMatchObject({ pinIds: ['p1'], coverPinId: null });
  });

  it('deleting an account removes its waiting suggestions and keeps decided ones', async () => {
    const set = await published([a.id]);
    const admin = await makeUser('ADMIN');
    const { user, id: decided } = await suggested(set.id, { name: set.name, year: 2021, pinIds: [a.id] });
    signInAs(staff);
    await decide(decided, 'REJECT');
    signInAs(user);
    const { id: open } = await (await send(set.id, { message: why, name: set.name, year: 2022, pinIds: [a.id] })).json();
    await deleteUserAccount(user.id, admin.id);
    expect(await prisma.setCorrection.count({ where: { id: open } })).toBe(0);
    expect(await prisma.setCorrection.findUniqueOrThrow({ where: { id: decided } })).toMatchObject({ createdById: null });
  });
});

describe('set history', async () => {
  const contributor = await makeUser();
  const staff = await makeUser('MODERATOR');
  const [a, b] = await Promise.all([makePin(contributor.id), makePin(contributor.id)]);

  it('records each step, and the public view starts at publication without names', async () => {
    signInAs(contributor);
    const name = `History set ${uid()}`;
    const created = await submitSet(request('/api/sets', { method: 'POST', body: { name, year: 2020, pinIds: [a.id] } }));
    expect(created.status).toBe(201);
    const { id } = await created.json();
    // edited while waiting (not public)
    await editSet(request('/x', { method: 'PATCH', body: { name, year: 2021, pinIds: [a.id] } }), params(id));
    signInAs(staff);
    expect((await moderate(request('/x', { method: 'POST', body: { action: 'APPROVE', notes: 'secret note' } }), params(id))).status).toBe(200);
    // a staff edit after publishing
    expect((await editSet(request('/x', { method: 'PATCH', body: { name, year: 2021, pinIds: [a.id, b.id] } }), params(id))).status).toBe(200);
    // an accepted fix
    const suggester = await makeUser();
    signInAs(suggester);
    const { id: fix } = await (await send(id, { message: why, name, year: 2022, pinIds: [a.id, b.id] })).json();
    signInAs(staff);
    expect((await decide(fix, 'ACCEPT')).status).toBe(200);

    const full = await setHistory(id, { withActors: true });
    expect(full.map((h) => h.kind)).toEqual(['CORRECTION_ACCEPTED', 'EDITED', 'APPROVED', 'EDITED', 'SUBMITTED']);
    expect(full.map((h) => h.actor)).toEqual([staff.name, staff.name, staff.name, contributor.name, contributor.name]);
    expect(JSON.stringify(full)).not.toContain('secret note');

    const pub = await setHistory(id, { withActors: false });
    expect(pub.map((h) => h.kind)).toEqual(['CORRECTION_ACCEPTED', 'EDITED', 'APPROVED']);
    expect(pub[0]).toMatchObject({ creditTo: suggester.name, details: ['Release year 2021 → 2022'] });
    expect(pub[1].details).toEqual([`Added 1 pin: ${b.title}`]);
    for (const h of pub) expect(h).not.toHaveProperty('actor');
    const text = JSON.stringify(pub);
    for (const secret of [contributor.email, staff.email, staff.name, contributor.name, 'secret note']) expect(text).not.toContain(secret);
  });

  it('never names a pin that is still waiting for review', async () => {
    const hidden = await makePin(contributor.id, 'PENDING');
    const before: SetSnapshot = { name: 'S', year: 2020, category: null, notes: null, coverPinId: null, pinIds: [a.id] };
    const details = await describeChange(before, { ...before, pinIds: [a.id, b.id, hidden.id] });
    expect(details).toEqual([`Added 2 pins: ${b.title}, 1 awaiting review`]);
    expect(JSON.stringify(details)).not.toContain(hidden.title);
  });
});
