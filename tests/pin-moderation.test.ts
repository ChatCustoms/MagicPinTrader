// Pin moderation only applies decisions that fit the pin's status (P0 fix).
//
// APPROVE / REJECT: pending, unmerged pins only. RESTORE: rejected ->
// approved. TAKE_DOWN: approved -> rejected. Anything else is a 409 that
// changes nothing. Each test checks the HTTP status and the database.
import { describe, expect, it } from 'vitest';
import type { PinStatus } from '@prisma/client';
import { POST as moderate } from '@/app/api/pins/moderate/route';
import { POST as moderateBulk } from '@/app/api/pins/moderate/bulk/route';
import { decisionBlocked, PIN_DECISIONS } from '@/lib/pin-moderation';
import { prisma } from '@/lib/prisma';
import { makePin, makeUser, request, signInAs } from './helpers';

const decide = (pinId: string, action: string, extra: Record<string, unknown> = {}) =>
  moderate(request('/api/pins/moderate', { method: 'POST', body: { pinId, action, ...extra } }));

const stateOf = (id: string) =>
  prisma.pin.findUniqueOrThrow({
    where: { id },
    select: { status: true, title: true, moderatedById: true, moderatedAt: true, moderationNotes: true, duplicateOfId: true },
  });

describe('single-pin moderation', async () => {
  const submitter = await makeUser();
  const staff = await makeUser('MODERATOR');
  const admin = await makeUser('ADMIN');
  const collector = await makeUser();

  it('staff approve a pending pin', async () => {
    const pin = await makePin(submitter.id, 'PENDING');
    signInAs(staff);
    const res = await decide(pin.id, 'APPROVE', { notes: 'looks good' });
    expect(res.status).toBe(200);
    expect((await res.json()).pin.status).toBe('APPROVED');
    expect(await stateOf(pin.id)).toMatchObject({ status: 'APPROVED', moderatedById: staff.id, moderationNotes: 'looks good' });
  });

  it('staff reject a pending pin', async () => {
    const pin = await makePin(submitter.id, 'PENDING');
    signInAs(admin);
    const res = await decide(pin.id, 'REJECT');
    expect(res.status).toBe(200);
    expect(await stateOf(pin.id)).toMatchObject({ status: 'REJECTED', moderatedById: admin.id });
  });

  it('won\'t reject or approve an approved pin with the normal decisions', async () => {
    const pin = await makePin(submitter.id, 'APPROVED');
    const before = await stateOf(pin.id);
    signInAs(staff);
    for (const action of ['REJECT', 'APPROVE']) {
      const res = await decide(pin.id, action);
      expect(res.status).toBe(409);
      expect((await res.json()).error).toMatch(/already approved/);
    }
    expect(await stateOf(pin.id)).toEqual(before);
  });

  it('won\'t treat a rejected pin as pending', async () => {
    const pin = await makePin(submitter.id, 'REJECTED');
    const before = await stateOf(pin.id);
    signInAs(staff);
    for (const action of ['APPROVE', 'REJECT', 'TAKE_DOWN']) {
      const res = await decide(pin.id, action);
      expect(res.status).toBe(409);
    }
    expect(await stateOf(pin.id)).toEqual(before);
  });

  it('never moderates a merged duplicate, whatever its status', async () => {
    const kept = await makePin(submitter.id, 'APPROVED');
    signInAs(staff);
    for (const status of ['PENDING', 'APPROVED', 'REJECTED'] as PinStatus[]) {
      const dup = await makePin(submitter.id, status);
      await prisma.pin.update({ where: { id: dup.id }, data: { duplicateOfId: kept.id } });
      const before = await stateOf(dup.id);
      for (const action of PIN_DECISIONS) {
        const res = await decide(dup.id, action);
        expect(res.status).toBe(409);
        expect((await res.json()).error).toMatch(/merged/);
      }
      expect(await stateOf(dup.id)).toEqual(before);
    }
  });

  it('restores a rejected pin, and takes down an approved one, only from those states', async () => {
    const rejected = await makePin(submitter.id, 'REJECTED');
    const approved = await makePin(submitter.id, 'APPROVED');
    const pending = await makePin(submitter.id, 'PENDING');
    signInAs(staff);

    expect((await decide(rejected.id, 'RESTORE')).status).toBe(200);
    expect((await stateOf(rejected.id)).status).toBe('APPROVED');

    expect((await decide(approved.id, 'TAKE_DOWN', { notes: 'Rejected after a report' })).status).toBe(200);
    expect(await stateOf(approved.id)).toMatchObject({ status: 'REJECTED', moderationNotes: 'Rejected after a report' });

    // Neither applies to a pending pin, and each needs its own starting state
    for (const action of ['RESTORE', 'TAKE_DOWN']) expect((await decide(pending.id, action)).status).toBe(409);
    expect((await stateOf(pending.id)).status).toBe('PENDING');
    expect((await decide(rejected.id, 'RESTORE')).status).toBe(409); // now approved
  });

  it('still needs a name to approve or restore an unnamed pin', async () => {
    const pin = await makePin(submitter.id, 'PENDING');
    await prisma.pin.update({ where: { id: pin.id }, data: { title: 'Unnamed pin' } });
    signInAs(staff);
    expect((await decide(pin.id, 'APPROVE')).status).toBe(400);
    expect((await stateOf(pin.id)).status).toBe('PENDING');
    expect((await decide(pin.id, 'APPROVE', { title: 'Named now' })).status).toBe(200);
    expect(await stateOf(pin.id)).toMatchObject({ status: 'APPROVED', title: 'Named now' });
  });

  it('refuses collectors (even the submitter) and signed-out requests, changing nothing', async () => {
    const pin = await makePin(submitter.id, 'PENDING');
    for (const who of [collector, submitter]) {
      signInAs(who);
      expect((await decide(pin.id, 'APPROVE')).status).toBe(403);
    }
    signInAs(null);
    expect((await decide(pin.id, 'APPROVE')).status).toBe(401);
    expect(await stateOf(pin.id)).toMatchObject({ status: 'PENDING', moderatedById: null, moderatedAt: null });
  });

  it('a repeated request changes nothing the second time', async () => {
    const pin = await makePin(submitter.id, 'PENDING');
    signInAs(staff);
    expect((await decide(pin.id, 'APPROVE', { notes: 'first' })).status).toBe(200);
    const after = await stateOf(pin.id);

    signInAs(admin);
    expect((await decide(pin.id, 'APPROVE', { notes: 'second' })).status).toBe(409);
    expect((await decide(pin.id, 'REJECT', { notes: 'second' })).status).toBe(409);
    expect(await stateOf(pin.id)).toEqual(after); // still the first decision, by the first moderator
  });

  it('two moderators at once: exactly one decision lands', async () => {
    const pin = await makePin(submitter.id, 'PENDING');
    signInAs(staff);
    const results = await Promise.all([decide(pin.id, 'APPROVE'), decide(pin.id, 'REJECT'), decide(pin.id, 'APPROVE')]);
    const codes = results.map((r) => r.status).sort();
    expect(codes).toEqual([200, 409, 409]);
    expect(['APPROVED', 'REJECTED']).toContain((await stateOf(pin.id)).status);
  });

  it('answers 404 for a missing pin and 400 for an unknown action', async () => {
    signInAs(staff);
    expect((await decide('no-such-pin', 'APPROVE')).status).toBe(404);
    const pin = await makePin(submitter.id, 'PENDING');
    expect((await decide(pin.id, 'DELETE')).status).toBe(400);
    expect((await stateOf(pin.id)).status).toBe('PENDING');
  });

  it('the rules themselves', () => {
    const open = { duplicateOfId: null };
    expect(decisionBlocked('APPROVE', { status: 'PENDING', ...open })).toBeNull();
    expect(decisionBlocked('REJECT', { status: 'PENDING', ...open })).toBeNull();
    expect(decisionBlocked('RESTORE', { status: 'REJECTED', ...open })).toBeNull();
    expect(decisionBlocked('TAKE_DOWN', { status: 'APPROVED', ...open })).toBeNull();
    expect(decisionBlocked('APPROVE', { status: 'PENDING_DELETION', ...open })).not.toBeNull();
    expect(decisionBlocked('APPROVE', { status: 'PENDING', duplicateOfId: 'x' })).toMatch(/merged/);
  });
});

describe('bulk moderation (unchanged)', async () => {
  const submitter = await makeUser();
  const staff = await makeUser('MODERATOR');
  const bulk = (action: string, pinIds: string[]) =>
    moderateBulk(request('/api/pins/moderate/bulk', { method: 'POST', body: { action, pins: pinIds.map((pinId) => ({ pinId })) } }));

  it('changes only pending, unmerged pins and reports the rest', async () => {
    const a = await makePin(submitter.id, 'PENDING');
    const b = await makePin(submitter.id, 'PENDING');
    const approved = await makePin(submitter.id, 'APPROVED');
    const rejected = await makePin(submitter.id, 'REJECTED');
    const merged = await makePin(submitter.id, 'PENDING');
    await prisma.pin.update({ where: { id: merged.id }, data: { duplicateOfId: approved.id } });

    signInAs(staff);
    const res = await bulk('REJECT', [a.id, b.id, approved.id, rejected.id, merged.id]);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.done.sort()).toEqual([a.id, b.id].sort());
    expect(json.notPending.sort()).toEqual([approved.id, rejected.id, merged.id].sort());
    expect((await stateOf(a.id)).status).toBe('REJECTED');
    expect((await stateOf(approved.id)).status).toBe('APPROVED');
    expect((await stateOf(merged.id)).status).toBe('PENDING');
  });

  it('is for staff only', async () => {
    const pin = await makePin(submitter.id, 'PENDING');
    signInAs(submitter);
    expect((await bulk('APPROVE', [pin.id])).status).toBe(403);
    signInAs(null);
    expect((await bulk('APPROVE', [pin.id])).status).toBe(401);
    expect((await stateOf(pin.id)).status).toBe('PENDING');
  });
});
