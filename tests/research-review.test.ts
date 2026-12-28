// Reviewing research proposals (src/lib/research/review.ts) and the
// research routes: admins only; accepting writes exactly one field, and
// only if the pin still has the value the proposal was made against.
import fs from 'fs';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';
import { mergePins } from '@/lib/merge-pins';
import { rateLimit } from '@/lib/rate-limit';
import { createManualProposal, decideProposal, manualProposalSchema, ResearchError } from '@/lib/research/review';
import { claimRunner, releaseRunner } from '@/lib/research/tasks';
import { GAP_SCAN_KEY, ensureRecurringTasks } from '@/lib/research/gap-scan';
import { GET as listProposals, POST as proposeManually } from '@/app/api/research/proposals/route';
import { POST as decideRoute } from '@/app/api/research/proposals/[id]/decide/route';
import { GET as summaryRoute } from '@/app/api/research/summary/route';
import { POST as runRoute } from '@/app/api/research/run/route';
import { POST as requeueRoute } from '@/app/api/research/tasks/[id]/requeue/route';
import { GET as researchCron } from '@/app/api/cron/research/route';
import { PATCH as editPin } from '@/app/api/pins/[id]/route';
import { give, makeUser, params, request, signInAs } from './helpers';
import { holdLock, lockPinRows, settle, waitForWaiters } from './helpers/locks';
import { makeCatalogPin, makeProposal, resetResearchQueue } from './helpers/research';

const admin = await makeUser('ADMIN');
const otherAdmin = await makeUser('ADMIN');
const moderator = await makeUser('MODERATOR');
const member = await makeUser();
const submitter = await makeUser();

const dated = { releaseDate: new Date('2019-06-01T00:00:00Z') };
const accept = (by: string, id: string) => decideProposal(by, id, { action: 'ACCEPT' });
const proposal = (id: string) => prisma.researchProposal.findUniqueOrThrow({ where: { id } });

// Pin dated 2019 with no release year, and the proposal to fill it in
async function yearCase() {
  const pin = await makeCatalogPin(submitter.id, { ...dated, manufacturer: 'Acme', description: 'Kept as it is' });
  const p = await makeProposal({ pinId: pin.id, field: 'releaseYear', base: null, proposed: 2019 });
  return { pin, p };
}

describe('accepting', () => {
  it('writes only that field and records what it did', async () => {
    const { pin, p } = await yearCase();
    expect(await accept(admin.id, p.id)).toEqual({ ok: true, status: 'ACCEPTED' });

    const after = await prisma.pin.findUniqueOrThrow({ where: { id: pin.id } });
    expect(pin.releaseYear).toBeNull();
    expect(after.releaseYear).toBe(2019);
    expect({ ...after, releaseYear: null, updatedAt: null }).toEqual({ ...pin, updatedAt: null });

    expect(await proposal(p.id)).toMatchObject({
      status: 'ACCEPTED',
      reviewedById: admin.id,
      appliedBefore: { v: null },
      appliedAfter: { v: 2019 },
    });
    const links = await prisma.pinEvidenceLink.findMany({ where: { pinId: pin.id } });
    expect(links).toEqual([expect.objectContaining({ field: 'releaseYear', proposalId: p.id })]);
  });

  it('refuses, and marks stale, a proposal whose pin changed since', async () => {
    const { pin, p } = await yearCase();
    await prisma.pin.update({ where: { id: pin.id }, data: { releaseYear: 2018 } });
    expect(await accept(admin.id, p.id)).toMatchObject({ ok: false, status: 409, proposalStatus: 'STALE' });
    expect((await prisma.pin.findUniqueOrThrow({ where: { id: pin.id } })).releaseYear).toBe(2018);
    expect((await proposal(p.id)).status).toBe('STALE');
    expect(await prisma.pinEvidenceLink.count({ where: { pinId: pin.id } })).toBe(0);
  });

  it('refuses a proposal on a merged pin', async () => {
    const { pin, p } = await yearCase();
    const kept = await makeCatalogPin(submitter.id);
    await prisma.pin.update({ where: { id: pin.id }, data: { duplicateOfId: kept.id } });
    expect(await accept(admin.id, p.id)).toMatchObject({ ok: false, status: 409, proposalStatus: 'STALE' });
    expect((await prisma.pin.findUniqueOrThrow({ where: { id: pin.id } })).releaseYear).toBeNull();
  });

  it('refuses a proposal on a pin taken out of the catalog', async () => {
    const { pin, p } = await yearCase();
    await prisma.pin.update({ where: { id: pin.id }, data: { status: 'REJECTED' } });
    expect(await accept(admin.id, p.id)).toMatchObject({ ok: false, status: 409, proposalStatus: 'STALE' });
    expect((await prisma.pin.findUniqueOrThrow({ where: { id: pin.id } })).releaseYear).toBeNull();
  });

  it('a deleted pin takes its proposals with it', async () => {
    const { pin, p } = await yearCase();
    await prisma.pin.delete({ where: { id: pin.id } });
    expect(await accept(admin.id, p.id)).toMatchObject({ ok: false, status: 404 });
  });

  it('answers the other open proposals for the same field', async () => {
    const { pin, p } = await yearCase();
    const rival = await makeProposal({ pinId: pin.id, field: 'releaseYear', base: null, proposed: 2020, rule: null });
    const otherField = await makeProposal({ pinId: pin.id, field: 'editionSize', base: null, proposed: 500 });
    await accept(admin.id, p.id);
    expect(await proposal(rival.id)).toMatchObject({ status: 'SUPERSEDED', supersededById: p.id });
    expect((await proposal(otherField.id)).status).toBe('PENDING');
    expect(await accept(admin.id, rival.id)).toMatchObject({ ok: false, status: 409 });
  });

  it('refuses a proposal already decided', async () => {
    const { p } = await yearCase();
    await accept(admin.id, p.id);
    expect(await accept(admin.id, p.id)).toMatchObject({ ok: false, status: 409, proposalStatus: 'ACCEPTED' });
  });

  it('refuses an admin who was demoted', async () => {
    const { p } = await yearCase();
    const former = await makeUser('ADMIN');
    await prisma.user.update({ where: { id: former.id }, data: { role: 'MODERATOR' } });
    await expect(accept(former.id, p.id)).rejects.toMatchObject({ status: 403 });
    expect((await proposal(p.id)).status).toBe('PENDING');
  });
});

describe('accepting at the same moment as something else', () => {
  it('two admins accepting the same proposal: one applies it, the other is told', async () => {
    const { pin, p } = await yearCase();
    const release = await lockPinRows([pin.id]);
    const a = settle(accept(admin.id, p.id));
    const b = settle(accept(otherAdmin.id, p.id));
    await waitForWaiters(2);
    await release();
    const results = (await Promise.all([a, b])).map((r) => (r.ok ? r.value : r));
    expect(results).toContainEqual({ ok: true, status: 'ACCEPTED' });
    expect(results).toContainEqual(expect.objectContaining({ ok: false, status: 409, proposalStatus: 'ACCEPTED' }));
    expect(await prisma.pinEvidenceLink.count({ where: { pinId: pin.id } })).toBe(1);
  });

  it('a pin edit that gets in first makes the proposal stale', async () => {
    const { pin, p } = await yearCase();
    signInAs(admin);
    const release = await lockPinRows([pin.id]);
    const editing = editPin(request(`/api/pins/${pin.id}`, { method: 'PATCH', body: { releaseYear: 2017 } }), params(pin.id));
    await waitForWaiters(1);
    const accepting = settle(accept(admin.id, p.id));
    await waitForWaiters(2);
    await release();
    expect((await editing).status).toBe(200);
    expect(await accepting).toMatchObject({ ok: true, value: { ok: false, status: 409, proposalStatus: 'STALE' } });
    expect((await prisma.pin.findUniqueOrThrow({ where: { id: pin.id } })).releaseYear).toBe(2017);
  });

  it('a merge that gets in first: nothing is written to the merged pin', async () => {
    const { pin, p } = await yearCase();
    const kept = await makeCatalogPin(submitter.id);
    const held = await give((await makeUser()).id, pin.id);
    // The merge locks both pins, then waits for this collection item
    const release = await holdLock((tx) => tx.$queryRaw`SELECT id FROM "CollectionItem" WHERE id = ${held.id} FOR UPDATE`);
    const merging = settle(mergePins(pin.id, kept.id, admin.id));
    await waitForWaiters(1);
    const accepting = settle(accept(admin.id, p.id));
    await waitForWaiters(2);
    await release();
    expect((await merging).ok).toBe(true);
    expect(await accepting).toMatchObject({ ok: true, value: { ok: false, status: 409, proposalStatus: 'STALE' } });
    const merged = await prisma.pin.findUniqueOrThrow({ where: { id: pin.id } });
    expect(merged.duplicateOfId).toBe(kept.id);
    expect(merged.releaseYear).toBeNull();
  });
});

describe('other decisions', () => {
  it('reject, defer and needs-research change only the proposal', async () => {
    const { pin, p } = await yearCase();
    const q = await makeProposal({ pinId: pin.id, field: 'editionSize', base: null, proposed: 500 });
    const r = await makeProposal({ pinId: pin.id, field: 'manufacturer', base: 'Acme', proposed: 'Other' });
    const until = new Date(Date.now() + 7 * 86_400_000);

    expect(await decideProposal(admin.id, p.id, { action: 'REJECT', notes: 'Wrong date' })).toEqual({ ok: true, status: 'REJECTED' });
    expect(await decideProposal(admin.id, q.id, { action: 'DEFER', deferUntil: until.toISOString() })).toEqual({ ok: true, status: 'DEFERRED' });
    expect(await decideProposal(admin.id, r.id, { action: 'NEEDS_RESEARCH', notes: 'Check the backstamp' })).toEqual({ ok: true, status: 'NEEDS_RESEARCH' });

    expect(await proposal(p.id)).toMatchObject({ status: 'REJECTED', reviewNotes: 'Wrong date', reviewedById: admin.id });
    expect((await proposal(q.id)).deferUntil?.getTime()).toBe(until.getTime());
    const after = await prisma.pin.findUniqueOrThrow({ where: { id: pin.id } });
    expect([after.releaseYear, after.editionSize, after.manufacturer]).toEqual([null, null, 'Acme']);

    // Rejected is final; deferred and needs-research can still be accepted
    expect(await accept(admin.id, p.id)).toMatchObject({ ok: false, status: 409 });
    expect(await decideProposal(admin.id, p.id, { action: 'REJECT' })).toMatchObject({ ok: false, status: 409 });
    expect(await accept(admin.id, q.id)).toEqual({ ok: true, status: 'ACCEPTED' });
  });

  it('refuses a defer date in the past or more than a year away', async () => {
    const { p } = await yearCase();
    for (const days of [-1, 400]) {
      const deferUntil = new Date(Date.now() + days * 86_400_000).toISOString();
      expect(await decideProposal(admin.id, p.id, { action: 'DEFER', deferUntil })).toMatchObject({ ok: false, status: 400 });
    }
    expect((await proposal(p.id)).status).toBe('PENDING');
  });
});

describe('admin-entered proposals', () => {
  const citation = {
    title: 'Pin release notice',
    url: 'https://example.com/notice',
    excerpt: 'Released in 2019 as a limited edition of 500.',
    accessedAt: new Date(Date.now() - 3600_000).toISOString(),
  };
  const input = (pinId: string, over: Record<string, unknown> = {}) => ({ pinId, field: 'editionSize', value: 500, confidence: 'MEDIUM', citation, ...over });

  it.each([
    ['a javascript: URL', { citation: { ...citation, url: 'javascript:alert(1)' } }],
    ['an ftp URL', { citation: { ...citation, url: 'ftp://example.com/x' } }],
    ['a URL with credentials', { citation: { ...citation, url: 'https://user:pass@example.com/' } }],
    ['an over-long excerpt', { citation: { ...citation, excerpt: 'x'.repeat(1001) } }],
    ['an empty excerpt', { citation: { ...citation, excerpt: '  ' } }],
    ['a future access date', { citation: { ...citation, accessedAt: new Date(Date.now() + 7 * 86_400_000).toISOString() } }],
    ['a future publication date', { citation: { ...citation, publishedAt: new Date(Date.now() + 7 * 86_400_000).toISOString() } }],
    ['a field research may not change', { field: 'title' }],
  ])('refuses %s', (_name, over) => {
    expect(manualProposalSchema.safeParse(input('pin', over)).success).toBe(false);
  });

  it('stores the citation as evidence and goes to review', async () => {
    const pin = await makeCatalogPin(submitter.id);
    const { id } = await createManualProposal(admin.id, manualProposalSchema.parse(input(pin.id)));
    const made = await prisma.researchProposal.findUniqueOrThrow({ where: { id }, include: { evidence: { include: { evidence: true } } } });
    expect(made).toMatchObject({ status: 'PENDING', field: 'editionSize', baseValue: { v: null }, proposedValue: { v: 500 }, createdById: admin.id, rule: null });
    expect(made.evidence[0].evidence).toMatchObject({ type: 'CITATION', url: citation.url, excerpt: citation.excerpt, enteredById: admin.id });
    expect((await prisma.pin.findUniqueOrThrow({ where: { id: pin.id } })).editionSize).toBeNull();
  });

  it('refuses a value the pin already has, an invalid value, and pins outside the catalog', async () => {
    const pin = await makeCatalogPin(submitter.id, { editionSize: 500 });
    const pending = await makeCatalogPin(submitter.id, { status: 'PENDING' });
    const kept = await makeCatalogPin(submitter.id);
    const merged = await makeCatalogPin(submitter.id, { duplicateOfId: kept.id });
    const attempt = (over: Record<string, unknown>) => createManualProposal(admin.id, manualProposalSchema.parse(input(pin.id, over)));

    await expect(attempt({})).rejects.toMatchObject({ status: 400 });
    await expect(attempt({ field: 'releaseYear', value: 1800 })).rejects.toBeInstanceOf(ResearchError);
    await expect(attempt({ pinId: pending.id })).rejects.toMatchObject({ status: 400 });
    await expect(attempt({ pinId: merged.id })).rejects.toMatchObject({ status: 409 });
    await expect(attempt({ pinId: 'no-such-pin' })).rejects.toMatchObject({ status: 404 });
    expect(await prisma.researchProposal.count({ where: { pinId: { in: [pin.id, pending.id, merged.id] } } })).toBe(0);
  });
});

describe('routes', () => {
  const calls = {
    list: () => listProposals(request('/api/research/proposals')),
    propose: () => proposeManually(request('/api/research/proposals', { method: 'POST', body: {} })),
    decide: () => decideRoute(request('/api/research/proposals/x/decide', { method: 'POST', body: { action: 'REJECT' } }), params('x')),
    summary: () => summaryRoute(),
    run: () => runRoute(),
    requeue: () => requeueRoute(request('/api/research/tasks/x/requeue', { method: 'POST' }), params('x')),
  };

  it.each(Object.keys(calls))('%s: refused to moderators and members, and to anyone signed out', async (name) => {
    const call = calls[name as keyof typeof calls];
    signInAs(moderator);
    expect((await call()).status).toBe(403);
    signInAs(member);
    expect((await call()).status).toBe(403);
    signInAs(null);
    expect((await call()).status).toBe(401);
  });

  it('lists and decides for an admin', async () => {
    const { pin, p } = await yearCase();
    signInAs(admin);
    const listed = await (await listProposals(request(`/api/research/proposals?pinId=${pin.id}`))).json();
    expect(listed.proposals.map((i: { id: string }) => i.id)).toEqual([p.id]);
    const decided = await decideRoute(request(`/api/research/proposals/${p.id}/decide`, { method: 'POST', body: { action: 'ACCEPT' } }), params(p.id));
    expect(await decided.json()).toEqual({ id: p.id, status: 'ACCEPTED' });
    const again = await decideRoute(request(`/api/research/proposals/${p.id}/decide`, { method: 'POST', body: { action: 'ACCEPT' } }), params(p.id));
    expect(again.status).toBe(409);
  });

  it('summary works for an admin', async () => {
    signInAs(admin);
    const res = await summaryRoute();
    expect(res.status).toBe(200);
  });

  it('run: answers 409 while another run holds the runner', async () => {
    await resetResearchQueue();
    const held = (await claimRunner())!;
    try {
      signInAs(admin);
      const res = await runRoute();
      expect(res.status).toBe(409);
      expect((await res.json()).stoppedBecause).toBe('BUSY');
    } finally {
      await releaseRunner(held);
    }
  });

  it('run: limited to 20 an hour per admin', async () => {
    const busy = await makeUser('ADMIN');
    for (let i = 0; i < 20; i++) await rateLimit('research-run-admin', busy.id, 20, 60 * 60);
    signInAs(busy);
    expect((await runRoute()).status).toBe(429);
  });

  it('requeue: 404 for a task that is not parked', async () => {
    await resetResearchQueue();
    await ensureRecurringTasks();
    const task = await prisma.researchTask.findUniqueOrThrow({ where: { dedupeKey: GAP_SCAN_KEY } });
    signInAs(admin);
    expect((await requeueRoute(request(`/api/research/tasks/${task.id}/requeue`, { method: 'POST' }), params(task.id))).status).toBe(404);
  });
});

describe('the research cron', () => {
  const cron = (authorization?: string) =>
    researchCron(new Request('http://localhost/api/cron/research', { headers: authorization ? { authorization } : {} }));

  it('needs the cron secret', async () => {
    vi.stubEnv('CRON_SECRET', 'test-cron-secret');
    try {
      expect((await cron()).status).toBe(401);
      expect((await cron('Bearer wrong')).status).toBe(401);

      await resetResearchQueue();
      await ensureRecurringTasks();
      await prisma.researchTask.update({ where: { dedupeKey: GAP_SCAN_KEY }, data: { nextRunAt: new Date(Date.now() + 3600_000) } });
      const res = await cron('Bearer test-cron-secret');
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, stoppedBecause: 'EMPTY' });
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('is refused for everyone when no secret is set', async () => {
    vi.stubEnv('CRON_SECRET', '');
    try {
      expect((await cron('Bearer ')).status).toBe(401);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('is its own job, at 11:00 UTC, leaving the daily job as it was', () => {
    const config = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8'));
    expect(config.crons).toContainEqual({ path: '/api/cron/research', schedule: '0 11 * * *' });
    expect(config.crons).toContainEqual({ path: '/api/cron/daily', schedule: '0 9 * * *' });
    const daily = fs.readFileSync(path.join(__dirname, '..', 'src/app/api/cron/daily/route.ts'), 'utf8');
    expect(daily).not.toMatch(/research/i);
  });
});
