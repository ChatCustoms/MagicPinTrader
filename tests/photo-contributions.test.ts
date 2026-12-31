// Photo contributions (Add many, "Contribute this photo to the catalog"):
// a collector's photo of an approved pin waits for staff review and only
// becomes a pin photo when a moderator approves it.
//
// Runs on the local mpt_test database (tests/setup.ts). Cloudinary is never
// called: the account name is a test value and file deletion is stubbed.
import { randomUUID } from 'crypto';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { prisma } from '@/lib/prisma';

// isOwnCloudinaryUrl reads the account name when the module loads
const saved = vi.hoisted(() => {
  const before = {
    name: process.env.CLOUDINARY_CLOUD_NAME,
    key: process.env.CLOUDINARY_API_KEY,
    secret: process.env.CLOUDINARY_API_SECRET,
  };
  process.env.CLOUDINARY_CLOUD_NAME = 'test-cloud';
  process.env.CLOUDINARY_API_KEY = 'test-key';
  process.env.CLOUDINARY_API_SECRET = 'test-secret';
  return before;
});

// deleteFilesLater schedules its work with after(): collect it to run here
const afterWork = vi.hoisted(() => [] as (() => Promise<void>)[]);
vi.mock('next/server', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: (fn: () => Promise<void>) => {
    afterWork.push(fn);
  },
}));

import cloudinary from '@/lib/cloudinary';
import { deleteUnusedFiles } from '@/lib/cloudinary-cleanup';
import { FINGERPRINT_MODEL, toVectorLiteral } from '@/lib/fingerprint';
import { MAX_PHOTOS_PER_PIN } from '@/lib/photo-contributions';
import { POST as contributeRoute } from '@/app/api/pins/[id]/contributions/route';
import { GET as listRoute } from '@/app/api/photo-contributions/route';
import { POST as reviewRoute } from '@/app/api/photo-contributions/[id]/review/route';
import { POST as addPhotosRoute } from '@/app/api/pins/[id]/photos/route';
import { GET as getPinRoute } from '@/app/api/pins/[id]/route';
import { makePin, makeUser, params, request, signInAs } from './helpers';
import { lockPinRows, settle, waitForWaiters } from './helpers/locks';

const destroy = vi.spyOn(cloudinary.uploader, 'destroy').mockResolvedValue({ result: 'ok' } as never);

afterAll(() => {
  process.env.CLOUDINARY_CLOUD_NAME = saved.name;
  process.env.CLOUDINARY_API_KEY = saved.key;
  process.env.CLOUDINARY_API_SECRET = saved.secret;
});

beforeEach(() => {
  destroy.mockClear();
  afterWork.length = 0;
});

type U = Awaited<ReturnType<typeof makeUser>>;

const staff = await makeUser('MODERATOR');
const owner = await makeUser(); // submits the catalog pins

// A file in this user's own upload folder, as the signed upload makes them
const fileOf = (userId: string) =>
  `https://res.cloudinary.com/test-cloud/image/upload/v1/magicpintrader/users/${userId}/${randomUUID().replace(/-/g, '')}.jpg`;
const publicIdOf = (url: string) => url.replace(/^.*\/upload\/v1\//, '').replace(/\.jpg$/, '');

// Unit-length fingerprints: `similar(base, s)` has cosine similarity s with base
function randomUnit(): number[] {
  const v = Array.from({ length: 512 }, () => Math.random() - 0.5);
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
}
function similar(base: number[], s: number): number[] {
  const r = randomUnit();
  const dot = r.reduce((acc, x, i) => acc + x * base[i], 0);
  const ortho = r.map((x, i) => x - dot * base[i]);
  const n = Math.hypot(...ortho);
  return base.map((b, i) => s * b + Math.sqrt(1 - s * s) * (ortho[i] / n));
}

async function addPhotos(pinId: string, n: number) {
  for (let i = 0; i < n; i++) {
    await prisma.photo.create({ data: { pinId, url: fileOf(owner.id), uploadedById: owner.id } });
  }
}

async function addFingerprint(pinId: string, embedding: number[]) {
  const photo = await prisma.photo.create({ data: { pinId, url: fileOf(owner.id), uploadedById: owner.id } });
  await prisma.$executeRaw`
    INSERT INTO "PinFingerprint" ("id", "pinId", "photoId", "model", "embedding", "createdById")
    VALUES (${randomUUID()}, ${pinId}, ${photo.id}, ${FINGERPRINT_MODEL}, ${toVectorLiteral(embedding)}::vector, ${owner.id})`;
}

async function contribute(user: U | null, pinId: string, body: Record<string, unknown>) {
  signInAs(user);
  const res = await contributeRoute(request(`/api/pins/${pinId}/contributions`, { method: 'POST', body }), params(pinId));
  return { status: res.status, data: await res.json() };
}

// A valid submission by `user` of a new file of theirs (or `url`)
const offer = (user: U, pinId: string, extra: Record<string, unknown> = {}) =>
  contribute(user, pinId, { photoUrl: fileOf(user.id), confirmedOwnPhoto: true, ...extra });

async function review(user: U, id: string, action: 'APPROVE' | 'REJECT', reason?: string) {
  signInAs(user);
  const res = await reviewRoute(
    request(`/api/photo-contributions/${id}/review`, { method: 'POST', body: { action, ...(reason && { reason }) } }),
    params(id)
  );
  return { status: res.status, data: await res.json() };
}

async function galleryUrls(viewer: U, pinId: string): Promise<string[]> {
  signInAs(viewer);
  const res = await getPinRoute(request(`/api/pins/${pinId}`), params(pinId));
  const pin = await res.json();
  return (pin.photos ?? []).map((p: { url: string }) => p.url);
}

describe('authorization', () => {
  it('still refuses a regular user adding photos straight to an approved pin', async () => {
    const pin = await makePin(owner.id);
    const user = await makeUser();
    signInAs(user);
    const res = await addPhotosRoute(
      request(`/api/pins/${pin.id}/photos`, { method: 'POST', body: { photoUrls: [fileOf(user.id)] } }),
      params(pin.id)
    );
    expect(res.status).toBe(403);
    expect(await prisma.photo.count({ where: { pinId: pin.id } })).toBe(0);
  });

  it('still lets a moderator add photos straight to an approved pin', async () => {
    const pin = await makePin(owner.id);
    signInAs(staff);
    const res = await addPhotosRoute(
      request(`/api/pins/${pin.id}/photos`, { method: 'POST', body: { photoUrls: [fileOf(staff.id)] } }),
      params(pin.id)
    );
    expect(res.status).toBe(200);
    expect(await prisma.photo.count({ where: { pinId: pin.id } })).toBe(1);
  });

  it('lets a regular user submit a contribution, which waits and creates no photo', async () => {
    const pin = await makePin(owner.id);
    const user = await makeUser();
    const r = await offer(user, pin.id);
    expect(r.status).toBe(201);
    expect(r.data.contribution.status).toBe('PENDING');
    const row = await prisma.photoContribution.findUniqueOrThrow({ where: { id: r.data.contribution.id } });
    expect(row).toMatchObject({ pinId: pin.id, contributorId: user.id, status: 'PENDING', reviewedById: null });
    expect(row.publicId).toBe(publicIdOf(row.url));
    expect(await prisma.photo.count({ where: { pinId: pin.id } })).toBe(0);
  });

  it('refuses signed-out callers', async () => {
    const pin = await makePin(owner.id);
    const r = await contribute(null, pin.id, { photoUrl: fileOf(owner.id), confirmedOwnPhoto: true });
    expect(r.status).toBe(401);
  });

  it("refuses files outside the caller's own upload folder", async () => {
    const pin = await makePin(owner.id);
    const user = await makeUser();
    const other = await makeUser();
    const bad = [
      fileOf(other.id), // someone else's file
      `https://evil.example/image/upload/v1/magicpintrader/users/${user.id}/a.jpg`, // another host
      `${fileOf(user.id)}?x=1`, // query string
      `https://res.cloudinary.com/other-cloud/image/upload/v1/magicpintrader/users/${user.id}/a.jpg`, // another account
      `https://res.cloudinary.com/test-cloud/image/upload/v1/magicpintrader/users/${user.id}/../${other.id}/a.jpg`,
    ];
    for (const photoUrl of bad) {
      const r = await contribute(user, pin.id, { photoUrl, confirmedOwnPhoto: true });
      expect(r.status, photoUrl).toBe(400);
    }
    expect(await prisma.photoContribution.count({ where: { pinId: pin.id } })).toBe(0);
  });

  it('refuses a contribution without the ownership confirmation', async () => {
    const pin = await makePin(owner.id);
    const user = await makeUser();
    for (const extra of [{}, { confirmedOwnPhoto: false }, { confirmedOwnPhoto: 'yes' }]) {
      const r = await contribute(user, pin.id, { photoUrl: fileOf(user.id), ...extra });
      expect(r.status).toBe(400);
      expect(r.data.error).toMatch(/permission/);
    }
    expect(await prisma.photoContribution.count({ where: { pinId: pin.id } })).toBe(0);
  });

  it('only takes contributions for approved pins that are still in the catalog', async () => {
    const user = await makeUser();
    const pending = await makePin(owner.id, 'PENDING');
    expect((await offer(user, pending.id)).status).toBe(404); // not visible to them
    const own = await makePin(user.id, 'PENDING');
    expect((await offer(user, own.id)).data.code).toBe('NOT_APPROVED');
    const kept = await makePin(owner.id);
    const merged = await makePin(owner.id);
    await prisma.pin.update({ where: { id: merged.id }, data: { duplicateOfId: kept.id } });
    expect((await offer(user, merged.id)).status).toBe(404); // merged pins are hidden from non-staff
    expect((await offer(user, 'no-such-pin')).status).toBe(404);
  });

  it('keeps the queue and reviews to staff', async () => {
    const pin = await makePin(owner.id);
    const user = await makeUser();
    const { data } = await offer(user, pin.id);
    signInAs(user);
    expect((await listRoute()).status).toBe(403);
    expect((await review(user, data.contribution.id, 'APPROVE')).status).toBe(403);
    signInAs(null);
    expect((await listRoute()).status).toBe(401);
    expect(await prisma.photo.count({ where: { pinId: pin.id } })).toBe(0);
  });
});

describe('pending contributions stay private', () => {
  it('never shows a waiting photo in the pin, to anyone but the staff queue', async () => {
    const pin = await makePin(owner.id);
    await addPhotos(pin.id, 1);
    const user = await makeUser();
    const url = fileOf(user.id);
    expect((await contribute(user, pin.id, { photoUrl: url, confirmedOwnPhoto: true })).status).toBe(201);

    const someone = await makeUser();
    expect(await galleryUrls(someone, pin.id)).not.toContain(url);
    expect(await galleryUrls(user, pin.id)).not.toContain(url);
    expect(await galleryUrls(staff, pin.id)).not.toContain(url);
    expect(await galleryUrls(someone, pin.id)).toHaveLength(1);

    signInAs(staff);
    const queue = await (await listRoute()).json();
    const mine = queue.contributions.find((c: { url: string }) => c.url === url);
    expect(mine).toMatchObject({ contributor: { id: user.id }, pin: { id: pin.id, photoCount: 1, maxPhotos: 5 } });
  });
});

describe('review', () => {
  it('approval adds the photo to the gallery, credited to the contributor', async () => {
    const pin = await makePin(owner.id);
    await addPhotos(pin.id, 2);
    const before = await prisma.photo.findMany({ where: { pinId: pin.id }, select: { id: true, url: true } });
    const user = await makeUser();
    const url = fileOf(user.id);
    const { data } = await contribute(user, pin.id, { photoUrl: url, confirmedOwnPhoto: true });

    const r = await review(staff, data.contribution.id, 'APPROVE');
    expect(r.status).toBe(200);
    expect(r.data).toMatchObject({ status: 'APPROVED', pinId: pin.id });

    const photo = await prisma.photo.findUniqueOrThrow({ where: { id: r.data.photoId } });
    expect(photo).toMatchObject({ pinId: pin.id, url, uploadedById: user.id });
    const row = await prisma.photoContribution.findUniqueOrThrow({ where: { id: data.contribution.id } });
    expect(row).toMatchObject({ status: 'APPROVED', reviewedById: staff.id, photoId: photo.id });
    expect(row.reviewedAt).toBeInstanceOf(Date);

    // Existing photos untouched, new one in the gallery
    const after = await prisma.photo.findMany({ where: { pinId: pin.id }, select: { id: true, url: true } });
    expect(after).toEqual(expect.arrayContaining(before));
    expect(after).toHaveLength(3);
    expect(await galleryUrls(await makeUser(), pin.id)).toContain(url);

    // Reviewing again is refused
    expect((await review(staff, data.contribution.id, 'REJECT')).data.code).toBe('REVIEWED');
  });

  it('rejection keeps the record and reason, adds nothing and deletes the file', async () => {
    const pin = await makePin(owner.id);
    const user = await makeUser();
    const url = fileOf(user.id);
    const { data } = await contribute(user, pin.id, { photoUrl: url, confirmedOwnPhoto: true });

    const r = await review(staff, data.contribution.id, 'REJECT', 'Blurry');
    expect(r.status).toBe(200);
    const row = await prisma.photoContribution.findUniqueOrThrow({ where: { id: data.contribution.id } });
    expect(row).toMatchObject({ status: 'REJECTED', rejectionReason: 'Blurry', contributorId: user.id, reviewedById: staff.id });
    expect(await prisma.photo.count({ where: { pinId: pin.id } })).toBe(0);
    expect(await galleryUrls(user, pin.id)).not.toContain(url);

    await Promise.all(afterWork.map((fn) => fn()));
    expect(destroy).toHaveBeenCalledWith(publicIdOf(url), { invalidate: true });
    expect((await review(staff, data.contribution.id, 'APPROVE')).data.code).toBe('REVIEWED');
  });

  it('approval is refused for a pin merged after the photo was sent', async () => {
    const pin = await makePin(owner.id);
    const kept = await makePin(owner.id);
    const user = await makeUser();
    const { data } = await offer(user, pin.id);
    await prisma.pin.update({ where: { id: pin.id }, data: { duplicateOfId: kept.id } });
    const r = await review(staff, data.contribution.id, 'APPROVE');
    expect(r.status).toBe(409);
    expect(r.data.code).toBe('MERGED');
    expect(await prisma.photo.count({ where: { pinId: { in: [pin.id, kept.id] } } })).toBe(0);
    expect((await prisma.photoContribution.findUniqueOrThrow({ where: { id: data.contribution.id } })).status).toBe('PENDING');
  });
});

describe('the five-photo limit', () => {
  it('refuses a contribution for a pin that already has five photos', async () => {
    const pin = await makePin(owner.id);
    await addPhotos(pin.id, MAX_PHOTOS_PER_PIN);
    const r = await offer(await makeUser(), pin.id);
    expect(r.status).toBe(409);
    expect(r.data.code).toBe('FULL');
    expect(await prisma.photoContribution.count({ where: { pinId: pin.id } })).toBe(0);
  });

  it('refuses approval if the pin filled up after the photo was sent, changing nothing', async () => {
    const pin = await makePin(owner.id);
    await addPhotos(pin.id, MAX_PHOTOS_PER_PIN - 1);
    const { data } = await offer(await makeUser(), pin.id);
    await addPhotos(pin.id, 1);

    const r = await review(staff, data.contribution.id, 'APPROVE');
    expect(r.status).toBe(409);
    expect(r.data.code).toBe('FULL');
    expect(await prisma.photo.count({ where: { pinId: pin.id } })).toBe(MAX_PHOTOS_PER_PIN);
    expect((await prisma.photoContribution.findUniqueOrThrow({ where: { id: data.contribution.id } })).status).toBe('PENDING');
  });

  it('lets only one of two approvals at the same moment add the fifth photo', async () => {
    const pin = await makePin(owner.id);
    await addPhotos(pin.id, MAX_PHOTOS_PER_PIN - 1);
    const a = (await offer(await makeUser(), pin.id)).data.contribution.id;
    const b = (await offer(await makeUser(), pin.id)).data.contribution.id;

    // Hold the pin so both approvals queue up behind it, then let them go
    const release = await lockPinRows([pin.id]);
    signInAs(staff);
    const approve = (id: string) =>
      settle(reviewRoute(request(`/api/photo-contributions/${id}/review`, { method: 'POST', body: { action: 'APPROVE' } }), params(id))
        .then(async (res) => ({ status: res.status, data: await res.json() })));
    const both = [approve(a), approve(b)];
    await waitForWaiters(2);
    await release();
    const results = await Promise.all(both);

    const statuses = results.map((r) => (r.ok ? r.value.status : r.status)).sort();
    expect(statuses).toEqual([200, 409]);
    const refused = results.find((r) => r.ok && r.value.status === 409);
    expect(refused?.ok && refused.value.data.code).toBe('FULL');
    expect(await prisma.photo.count({ where: { pinId: pin.id } })).toBe(MAX_PHOTOS_PER_PIN);
  });
});

describe('duplicates and retries', () => {
  it('treats the same file sent again for the same pin as a retry, not a second contribution', async () => {
    const pin = await makePin(owner.id);
    const user = await makeUser();
    const body = { photoUrl: fileOf(user.id), confirmedOwnPhoto: true };
    const first = await contribute(user, pin.id, body);
    const again = await contribute(user, pin.id, body);
    expect(first.status).toBe(201);
    expect(again.status).toBe(200);
    expect(again.data).toMatchObject({ alreadySubmitted: true, contribution: { id: first.data.contribution.id } });
    expect(await prisma.photoContribution.count({ where: { url: body.photoUrl } })).toBe(1);
  });

  it('two identical submissions at the same moment still make one record', async () => {
    const pin = await makePin(owner.id);
    const user = await makeUser();
    const body = { photoUrl: fileOf(user.id), confirmedOwnPhoto: true };
    const results = await Promise.all([contribute(user, pin.id, body), contribute(user, pin.id, body)]);
    expect(results.every((r) => r.status === 200 || r.status === 201)).toBe(true);
    expect(new Set(results.map((r) => r.data.contribution.id)).size).toBe(1);
    expect(await prisma.photoContribution.count({ where: { url: body.photoUrl } })).toBe(1);
  });

  it('refuses a file already submitted for another pin, or already a catalog photo', async () => {
    const pinA = await makePin(owner.id);
    const pinB = await makePin(owner.id);
    const user = await makeUser();
    const url = fileOf(user.id);
    expect((await contribute(user, pinA.id, { photoUrl: url, confirmedOwnPhoto: true })).status).toBe(201);
    const other = await contribute(user, pinB.id, { photoUrl: url, confirmedOwnPhoto: true });
    expect(other.status).toBe(409);
    expect(other.data.code).toBe('IN_USE');

    const used = fileOf(user.id);
    await prisma.photo.create({ data: { pinId: pinB.id, url: used, uploadedById: user.id } });
    expect((await contribute(user, pinA.id, { photoUrl: used, confirmedOwnPhoto: true })).data.code).toBe('IN_USE');
  });

  it('refuses a photo whose fingerprint matches one the pin has, or one waiting', async () => {
    const pin = await makePin(owner.id);
    const base = randomUnit();
    await addFingerprint(pin.id, base);
    const user = await makeUser();

    const same = await offer(user, pin.id, { embedding: similar(base, 0.995), model: FINGERPRINT_MODEL });
    expect(same.status).toBe(409);
    expect(same.data.code).toBe('DUPLICATE');

    const fresh = randomUnit();
    expect((await offer(user, pin.id, { embedding: fresh, model: FINGERPRINT_MODEL })).status).toBe(201);
    const twice = await offer(await makeUser(), pin.id, { embedding: similar(fresh, 0.99), model: FINGERPRINT_MODEL });
    expect(twice.data.code).toBe('DUPLICATE');
  });

  it('accepts a different photo of the same pin (similar, but under the threshold)', async () => {
    const pin = await makePin(owner.id);
    const base = randomUnit();
    await addFingerprint(pin.id, base);
    // 0.915 was the highest score measured between different photos of one pin
    const r = await offer(await makeUser(), pin.id, { embedding: similar(base, 0.92), model: FINGERPRINT_MODEL });
    expect(r.status).toBe(201);
  });

  it('refuses approval when an approved contribution already added the same picture', async () => {
    const pin = await makePin(owner.id);
    const base = randomUnit();
    const a = (await offer(await makeUser(), pin.id, { embedding: base, model: FINGERPRINT_MODEL })).data.contribution.id;
    // A near-identical second contribution that got past the submission
    // check (inserted directly here); approving the first must block it
    const user = await makeUser();
    const second = await prisma.photoContribution.create({
      data: { pinId: pin.id, contributorId: user.id, url: fileOf(user.id), publicId: 'x', model: FINGERPRINT_MODEL },
    });
    await prisma.$executeRaw`UPDATE "PhotoContribution" SET embedding = ${toVectorLiteral(similar(base, 0.995))}::vector WHERE id = ${second.id}`;

    expect((await review(staff, a, 'APPROVE')).status).toBe(200);
    const r = await review(staff, second.id, 'APPROVE');
    expect(r.status).toBe(409);
    expect(r.data.code).toBe('DUPLICATE');
  });

  it('rejects malformed fingerprints', async () => {
    const pin = await makePin(owner.id);
    const user = await makeUser();
    expect((await offer(user, pin.id, { embedding: [1, 2, 3], model: FINGERPRINT_MODEL })).status).toBe(400);
    expect((await offer(user, pin.id, { embedding: new Array(512).fill(0), model: FINGERPRINT_MODEL })).status).toBe(400);
    expect((await offer(user, pin.id, { embedding: randomUnit() })).status).toBe(400); // no model
  });

  it('limits how many photos one person can have waiting for the same pin', async () => {
    const pin = await makePin(owner.id);
    const user = await makeUser();
    for (let i = 0; i < 3; i++) expect((await offer(user, pin.id)).status).toBe(201);
    expect((await offer(user, pin.id)).data.code).toBe('TOO_MANY_PENDING');
  });
});

describe('Cloudinary cleanup', () => {
  it('never deletes a file a waiting contribution or a photo still uses', async () => {
    const pin = await makePin(owner.id);
    const user = await makeUser();
    const waitingUrl = fileOf(user.id);
    const rejectedUrl = fileOf(user.id);
    const photoUrl = fileOf(user.id);
    await contribute(user, pin.id, { photoUrl: waitingUrl, confirmedOwnPhoto: true });
    const rejected = await contribute(user, pin.id, { photoUrl: rejectedUrl, confirmedOwnPhoto: true });
    await review(staff, rejected.data.contribution.id, 'REJECT');
    await prisma.photo.create({ data: { pinId: pin.id, url: photoUrl, uploadedById: user.id } });
    destroy.mockClear();

    await deleteUnusedFiles([waitingUrl, rejectedUrl, photoUrl]);
    expect(destroy).toHaveBeenCalledTimes(1);
    expect(destroy).toHaveBeenCalledWith(publicIdOf(rejectedUrl), { invalidate: true });
  });

  it('keeps the file of a rejected contribution if a photo uses it', async () => {
    const pin = await makePin(owner.id);
    const user = await makeUser();
    const url = fileOf(user.id);
    const { data } = await contribute(user, pin.id, { photoUrl: url, confirmedOwnPhoto: true });
    // The same file attached elsewhere meanwhile (e.g. as their own new pin's photo)
    const ownPin = await makePin(user.id, 'PENDING');
    await prisma.photo.create({ data: { pinId: ownPin.id, url, uploadedById: user.id } });
    await review(staff, data.contribution.id, 'REJECT');
    await Promise.all(afterWork.map((fn) => fn()));
    expect(destroy).not.toHaveBeenCalled();
  });
});
