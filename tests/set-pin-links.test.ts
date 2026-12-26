// Who may put pins into a set through POST /api/lookup/sets/[id]/pins (the
// pin page's "Add to Set"). Non-staff: only their own set while it is pending
// or needs revision; a published set changes through a correction. Staff:
// any set they can see. Taking pins out (DELETE) is unchanged.
import { describe, expect, it } from 'vitest';
import { DELETE as removeSetPins, POST as addSetPins } from '@/app/api/lookup/sets/[id]/pins/route';
import { prisma } from '@/lib/prisma';
import { makePin, makeSet, makeUser, params, request, signInAs } from './helpers';

const add = (setId: string, pinIds: string[]) =>
  addSetPins(request('/x', { method: 'POST', body: { pinIds } }), params(setId));
const remove = (setId: string, pinIds: string[]) =>
  removeSetPins(request('/x', { method: 'DELETE', body: { pinIds } }), params(setId));
const linked = (setId: string, pinId: string) =>
  prisma.pinOnSet.count({ where: { setId, pinId } });

describe('adding pins to a set', async () => {
  const user = await makeUser();
  const other = await makeUser();
  const staff = await makeUser('MODERATOR');
  const approved = await makePin(other.id);

  it('refuses a user\'s pending pin in a published set, adding nothing', async () => {
    const published = await makeSet({ pinIds: [approved.id] });
    const pin = await makePin(user.id, 'PENDING');
    signInAs(user);
    const res = await add(published.id, [pin.id]);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toMatch(/published/);
    expect(await linked(published.id, pin.id)).toBe(0);
  });

  it('refuses a published set even if the user contributed it', async () => {
    const theirsPublished = await makeSet({ createdById: user.id });
    const pin = await makePin(user.id, 'PENDING');
    signInAs(user);
    expect((await add(theirsPublished.id, [pin.id])).status).toBe(403);
    expect(await linked(theirsPublished.id, pin.id)).toBe(0);
  });

  it('allows the user\'s own pending and needs-revision sets', async () => {
    const pin = await makePin(user.id, 'PENDING');
    signInAs(user);
    for (const status of ['PENDING', 'NEEDS_REVISION'] as const) {
      const set = await makeSet({ status, createdById: user.id });
      expect((await add(set.id, [pin.id])).status).toBe(200);
      expect(await linked(set.id, pin.id)).toBe(1);
    }
  });

  it('refuses the user\'s own rejected set', async () => {
    const rejected = await makeSet({ status: 'REJECTED', createdById: user.id });
    const pin = await makePin(user.id, 'PENDING');
    signInAs(user);
    const res = await add(rejected.id, [pin.id]);
    expect(res.status).toBe(403);
    expect((await res.json()).error).toBe('This set can no longer be changed.');
  });

  it('hides someone else\'s unpublished set', async () => {
    const theirs = await makeSet({ status: 'PENDING', createdById: other.id });
    const pin = await makePin(user.id, 'PENDING');
    signInAs(user);
    expect((await add(theirs.id, [pin.id])).status).toBe(404);
    expect(await linked(theirs.id, pin.id)).toBe(0);
  });

  it('still refuses approved pins a user doesn\'t edit, even in their own set', async () => {
    const mine = await makeSet({ status: 'PENDING', createdById: user.id });
    const pin = await makePin(user.id); // approved: catalog data, staff only
    signInAs(user);
    expect((await add(mine.id, [pin.id])).status).toBe(403);
  });

  it('lets staff add to published, pending and archived sets as before', async () => {
    const pin = await makePin(user.id, 'PENDING');
    signInAs(staff);
    for (const set of [
      await makeSet(),
      await makeSet({ status: 'PENDING', createdById: other.id }),
      await makeSet({ status: 'ARCHIVED' }),
    ]) {
      expect((await add(set.id, [pin.id])).status).toBe(200);
      expect(await linked(set.id, pin.id)).toBe(1);
    }
  });

  it('takes at most 300 pins at once', async () => {
    const mine = await makeSet({ status: 'PENDING', createdById: user.id });
    signInAs(user);
    const res = await add(mine.id, Array.from({ length: 301 }, (_, i) => `pin-${i}`));
    expect(res.status).toBe(400);
    expect((await res.json()).error).toBe('At most 300 pins at once');
  });
});

describe('taking pins out of a set (unchanged)', async () => {
  const user = await makeUser();

  it('lets a user take their own pending pin out of a published set, keeping other links', async () => {
    const kept = await makePin(user.id);
    const pin = await makePin(user.id, 'PENDING');
    const published = await makeSet({ pinIds: [kept.id, pin.id] });
    signInAs(user);
    expect((await remove(published.id, [pin.id])).status).toBe(200);
    expect(await linked(published.id, pin.id)).toBe(0);
    expect(await linked(published.id, kept.id)).toBe(1);
  });

  it('still refuses taking out an approved pin', async () => {
    const pin = await makePin(user.id);
    const published = await makeSet({ pinIds: [pin.id] });
    signInAs(user);
    expect((await remove(published.id, [pin.id])).status).toBe(403);
    expect(await linked(published.id, pin.id)).toBe(1);
  });
});
