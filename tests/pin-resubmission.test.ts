// Rejected pins: the contributor sees the moderator's feedback, can edit the
// pin and send it back for review (REJECTED -> PENDING). Nobody else sees
// the feedback. Each test reads real route responses and the database.
import { describe, expect, it } from 'vitest';
import { randomUUID } from 'crypto';
import { GET as getPin, PATCH as editPin } from '@/app/api/pins/[id]/route';
import { GET as listPins } from '@/app/api/pins/route';
import { GET as searchPins } from '@/app/api/pins/search/route';
import { GET as publicPins } from '@/app/api/pins/public/route';
import { GET as moderationQueue, POST as moderate } from '@/app/api/pins/moderate/route';
import { POST as resubmit } from '@/app/api/pins/[id]/resubmit/route';
import { GET as listCollection } from '@/app/api/collection/route';
import { GET as listListings } from '@/app/api/trade/route';
import { contributorFeedback, resubmitBlocked } from '@/lib/pin-feedback';
import { prisma } from '@/lib/prisma';
import { give, makePin, makeUser, params, request, signInAs } from './helpers';

const send = (id: string) => resubmit(request(`/api/pins/${id}/resubmit`, { method: 'POST' }), params(id));
const edit = (id: string, body: unknown) => editPin(request(`/api/pins/${id}`, { method: 'PATCH', body }), params(id));
const detail = async (id: string) => getPin(request('/x'), params(id));
const stateOf = (id: string) =>
  prisma.pin.findUniqueOrThrow({
    where: { id },
    select: { status: true, title: true, createdById: true, moderationNotes: true, moderatedById: true, moderatedAt: true, duplicateOfId: true },
  });

describe('rejected pin resubmission', async () => {
  const contributor = await makeUser();
  const other = await makeUser();
  const staff = await makeUser('MODERATOR');
  const note = () => `Photo is blurry, please retake ${randomUUID().slice(0, 6)}`;

  // A pin this contributor submitted that a moderator rejected with a note
  async function rejectedPin(text = note()) {
    const pin = await makePin(contributor.id, 'REJECTED');
    await prisma.pin.update({
      where: { id: pin.id },
      data: { moderationNotes: text, moderatedById: staff.id, moderatedAt: new Date('2026-12-20T10:00:00Z') },
    });
    return { ...pin, text };
  }

  describe('who sees the feedback', () => {
    it('the contributor sees the note on their rejected pin, without moderator ids or staff fields', async () => {
      const pin = await rejectedPin();
      signInAs(contributor);
      const res = await detail(pin.id);
      expect(res.status).toBe(200);
      const json = await res.json();
      expect(json.status).toBe('REJECTED');
      expect(json.myFeedback).toEqual({ notes: pin.text, decidedAt: '2026-12-20T10:00:00.000Z', earlier: false });
      expect(json.canResubmit).toBe(true);
      expect(json.canEdit).toBe(true);
      for (const k of ['moderationNotes', 'moderatedById', 'moderatedAt', 'moderatedBy', 'createdById', 'createdBy']) {
        expect(json).not.toHaveProperty(k);
      }
      expect(JSON.stringify(json)).not.toContain(staff.id);
    });

    it('another collector and a signed-out visitor get nothing', async () => {
      const pin = await rejectedPin();
      signInAs(other);
      const res = await detail(pin.id);
      expect(res.status).toBe(404); // someone else's rejected pin is hidden, as before
      expect(JSON.stringify(await res.json())).not.toContain(pin.text);
      signInAs(null);
      expect((await detail(pin.id)).status).toBe(401);
    });

    it('no feedback on an approved pin, even for its contributor, or on someone else\'s', async () => {
      const pin = await makePin(contributor.id, 'APPROVED');
      const text = note();
      await prisma.pin.update({ where: { id: pin.id }, data: { moderationNotes: text, moderatedById: staff.id, moderatedAt: new Date() } });
      for (const who of [contributor, other]) {
        signInAs(who);
        const json = await (await detail(pin.id)).json();
        expect(json.myFeedback).toBeNull();
        expect(json.canResubmit).toBe(false);
        expect(JSON.stringify(json)).not.toContain(text);
      }
    });

    it('lists, search, public list, collection and trading never carry the note', async () => {
      const pin = await rejectedPin();
      await give(contributor.id, pin.id);
      const approved = await makePin(contributor.id, 'APPROVED');
      await prisma.pin.update({ where: { id: approved.id }, data: { moderationNotes: pin.text } });
      const item = await give(contributor.id, approved.id);
      await prisma.tradeListing.create({ data: { collectionItemId: item.id } });

      signInAs(contributor);
      const own = await (await listPins(request(`/api/pins?search=${encodeURIComponent(pin.title)}`))).json();
      expect(own.pins.map((p: { id: string }) => p.id)).toContain(pin.id); // still listed for its contributor
      const responses = [
        own,
        await (await listCollection(request('/api/collection?kind=OWNED'))).json(),
        await (await listListings(request(`/api/trade?userId=${contributor.id}`))).json(),
      ];
      signInAs(other);
      responses.push(
        await (await listPins(request(`/api/pins?search=${encodeURIComponent(approved.title)}`))).json(),
        await (await searchPins(request(`/api/pins/search?q=${encodeURIComponent(approved.title)}`))).json(),
        await (await listListings(request(`/api/trade?userId=${contributor.id}`))).json(),
      );
      signInAs(null);
      responses.push(await (await publicPins(request(`/api/pins/public?search=${encodeURIComponent(approved.title)}`))).json());
      for (const r of responses) {
        const text = JSON.stringify(r);
        expect(text).not.toContain(pin.text);
        expect(text).not.toContain('moderationNotes');
        expect(text).not.toContain('myFeedback');
      }
    });

    it('staff keep the note on the pin and in the queue', async () => {
      const pin = await rejectedPin();
      await prisma.pin.update({ where: { id: pin.id }, data: { createdAt: new Date('2000-01-01T00:00:00Z') } });
      signInAs(staff);
      const json = await (await detail(pin.id)).json();
      expect(json.moderationNotes).toBe(pin.text);
      expect(json.myFeedback).toBeNull(); // not their submission
      const queue = await (await moderationQueue(request('/api/pins/moderate?status=REJECTED&limit=100'))).json();
      expect(queue.pins.find((p: { id: string }) => p.id === pin.id)?.moderationNotes).toBe(pin.text);
    });
  });

  describe('editing a rejected pin', () => {
    it('the contributor can edit it; it stays rejected and keeps its id and feedback', async () => {
      const pin = await rejectedPin();
      signInAs(contributor);
      const res = await edit(pin.id, { title: 'Fixed title', description: 'Clearer photo added' });
      expect(res.status).toBe(200);
      expect(await stateOf(pin.id)).toMatchObject({ title: 'Fixed title', status: 'REJECTED', moderationNotes: pin.text, createdById: contributor.id });
    });

    it('can\'t change status, ownership or moderation fields', async () => {
      const pin = await rejectedPin();
      const before = await stateOf(pin.id);
      signInAs(contributor);
      const res = await edit(pin.id, {
        title: 'Still mine', status: 'APPROVED', createdById: other.id, moderationNotes: 'all good',
        moderatedById: contributor.id, moderatedAt: new Date().toISOString(), duplicateOfId: null,
      });
      expect(res.status).toBe(200);
      expect(await stateOf(pin.id)).toEqual({ ...before, title: 'Still mine' });
    });

    it('others and signed-out visitors can\'t edit it', async () => {
      const pin = await rejectedPin();
      const before = await stateOf(pin.id);
      signInAs(other);
      expect((await edit(pin.id, { title: 'Hijacked' })).status).toBe(404);
      signInAs(null);
      expect((await edit(pin.id, { title: 'Hijacked' })).status).toBe(401);
      expect(await stateOf(pin.id)).toEqual(before);
    });

    it('the contributor can\'t edit an approved or a merged pin', async () => {
      const approved = await makePin(contributor.id, 'APPROVED');
      const merged = await rejectedPin();
      await prisma.pin.update({ where: { id: merged.id }, data: { duplicateOfId: approved.id } });
      signInAs(contributor);
      expect((await edit(approved.id, { title: 'Changed' })).status).toBe(403);
      expect((await edit(merged.id, { title: 'Changed' })).status).toBe(404);
      expect((await stateOf(approved.id)).title).toBe(approved.title);
      expect((await stateOf(merged.id)).title).toBe(merged.title);
    });
  });

  describe('resubmitting', () => {
    it('the contributor resubmits: pending again, feedback kept, back in the normal queue, not approved', async () => {
      const pin = await rejectedPin();
      await prisma.pin.update({ where: { id: pin.id }, data: { createdAt: new Date('2000-01-01T00:00:00Z') } });
      signInAs(contributor);
      const res = await send(pin.id);
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ status: 'PENDING' });
      expect(await stateOf(pin.id)).toMatchObject({
        status: 'PENDING', moderationNotes: pin.text, moderatedById: staff.id, createdById: contributor.id, duplicateOfId: null,
      });

      // The contributor still sees the earlier feedback, and can't send it again
      const json = await (await detail(pin.id)).json();
      expect(json.status).toBe('PENDING');
      expect(json.myFeedback).toMatchObject({ notes: pin.text, earlier: true });
      expect(json.canResubmit).toBe(false);

      // In the pending queue, where the normal decision applies
      signInAs(staff);
      const queue = await (await moderationQueue(request('/api/pins/moderate?status=PENDING&limit=100'))).json();
      const queued = queue.pins.find((p: { id: string }) => p.id === pin.id);
      expect(queued).toBeDefined();
      expect(queued.moderationNotes).toBe(pin.text);
      const approve = await moderate(request('/api/pins/moderate', { method: 'POST', body: { pinId: pin.id, action: 'APPROVE' } }));
      expect(approve.status).toBe(200);
      expect((await stateOf(pin.id)).status).toBe('APPROVED');
    });

    it('a pin rejected without a note can be resubmitted too', async () => {
      const pin = await makePin(contributor.id, 'REJECTED');
      signInAs(contributor);
      expect((await (await detail(pin.id)).json()).myFeedback).toMatchObject({ notes: null, earlier: false });
      expect((await send(pin.id)).status).toBe(200);
      expect((await stateOf(pin.id)).status).toBe('PENDING');
    });

    it('others and signed-out visitors can\'t resubmit', async () => {
      const pin = await rejectedPin();
      signInAs(other);
      expect((await send(pin.id)).status).toBe(404); // they can't see it
      signInAs(null);
      expect((await send(pin.id)).status).toBe(401);
      expect((await stateOf(pin.id)).status).toBe('REJECTED');

      // Even a pin they can see (approved) isn't theirs to resubmit
      const approved = await makePin(contributor.id, 'APPROVED');
      signInAs(other);
      expect((await send(approved.id)).status).toBe(403);
    });

    it('only from rejected: approved and already-pending pins are refused, changing nothing', async () => {
      const approved = await makePin(contributor.id, 'APPROVED');
      const pending = await makePin(contributor.id, 'PENDING');
      signInAs(contributor);
      for (const pin of [approved, pending]) {
        const before = await stateOf(pin.id);
        const res = await send(pin.id);
        expect(res.status).toBe(409);
        expect(await stateOf(pin.id)).toEqual(before);
      }
      const again = await rejectedPin();
      expect((await send(again.id)).status).toBe(200);
      expect((await send(again.id)).status).toBe(409); // a second tap
    });

    it('merged pins can\'t be resubmitted, by the contributor or staff', async () => {
      const kept = await makePin(contributor.id, 'APPROVED');
      const merged = await rejectedPin();
      await prisma.pin.update({ where: { id: merged.id }, data: { duplicateOfId: kept.id } });
      signInAs(contributor);
      expect((await send(merged.id)).status).toBe(404); // hidden from non-staff, as before
      signInAs(staff);
      const res = await send(merged.id);
      expect(res.status).toBe(409);
      expect((await res.json()).error).toMatch(/merged/);
      expect((await stateOf(merged.id)).status).toBe('REJECTED');
    });

    it('staff may resubmit a rejected pin for its contributor', async () => {
      const pin = await rejectedPin();
      signInAs(staff);
      expect((await send(pin.id)).status).toBe(200);
      expect((await stateOf(pin.id)).status).toBe('PENDING');
    });

    it('several resubmits at once: exactly one goes through', async () => {
      const pin = await rejectedPin();
      signInAs(contributor);
      const codes = (await Promise.all([send(pin.id), send(pin.id), send(pin.id)])).map((r) => r.status).sort();
      expect(codes).toEqual([200, 409, 409]);
      expect(await stateOf(pin.id)).toMatchObject({ status: 'PENDING', moderationNotes: pin.text });
    });

    it('resubmitting while a moderator restores it: one wins, the state stays valid', async () => {
      const pin = await rejectedPin();
      signInAs(contributor);
      const mine = send(pin.id);
      signInAs(staff);
      const theirs = moderate(request('/api/pins/moderate', { method: 'POST', body: { pinId: pin.id, action: 'RESTORE' } }));
      await Promise.all([mine, theirs]);
      expect(['PENDING', 'APPROVED']).toContain((await stateOf(pin.id)).status);
    });
  });

  it('the rules themselves', () => {
    const base = { createdById: contributor.id, duplicateOfId: null, moderationNotes: 'n', moderatedAt: new Date() };
    expect(contributorFeedback({ ...base, status: 'REJECTED' }, contributor)).toMatchObject({ notes: 'n', earlier: false });
    expect(contributorFeedback({ ...base, status: 'PENDING' }, contributor)).toMatchObject({ earlier: true });
    expect(contributorFeedback({ ...base, status: 'PENDING', moderatedAt: null }, contributor)).toBeNull(); // never decided
    expect(contributorFeedback({ ...base, status: 'APPROVED' }, contributor)).toBeNull();
    expect(contributorFeedback({ ...base, status: 'REJECTED' }, other)).toBeNull();
    expect(contributorFeedback({ ...base, status: 'REJECTED', duplicateOfId: 'x' }, contributor)).toBeNull();
    expect(resubmitBlocked({ status: 'REJECTED', duplicateOfId: null })).toBeNull();
    expect(resubmitBlocked({ status: 'PENDING_DELETION', duplicateOfId: null })).not.toBeNull();
  });
});
