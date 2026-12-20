// Duplicate finding: centre fingerprints saved with catalog photos, and the
// moderators' "Already in the catalog?" list.
import { randomUUID } from 'crypto';
import { describe, expect, it } from 'vitest';
import { POST as saveFingerprints } from '@/app/api/pins/[id]/fingerprints/route';
import { GET as similar } from '@/app/api/pins/[id]/similar/route';
import { prisma } from '@/lib/prisma';
import { FINGERPRINT_MODEL, toVectorLiteral } from '@/lib/fingerprint';
import { makePin, makeUser, params, request, signInAs } from './helpers';

const tag = () => randomUUID().slice(0, 8);

// Unit vector mixing basis directions, e.g. vec([0, 1]) points between e0 and e1
function vec(dims: number[]) {
  const v = new Array(512).fill(0);
  for (const d of dims) v[d] = 1;
  const n = Math.sqrt(dims.length);
  return v.map((x) => x / n);
}

async function addFingerprint(pinId: string, v: number[]) {
  await prisma.$executeRaw`
    INSERT INTO "PinFingerprint" ("id", "pinId", "model", "embedding")
    VALUES (${randomUUID()}, ${pinId}, ${FINGERPRINT_MODEL}, ${toVectorLiteral(v)}::vector)`;
}

async function named(title: string, createdById: string, status: 'APPROVED' | 'PENDING' | 'REJECTED' = 'APPROVED') {
  return prisma.pin.create({ data: { title, status, createdById } });
}

const list = async (pinId: string) => {
  const res = await similar(request(`/api/pins/${pinId}/similar`), params(pinId));
  return { status: res.status, body: await res.json() };
};

describe('saving fingerprints with a centre one', async () => {
  const user = await makeUser();
  const save = (pinId: string, body: object) =>
    saveFingerprints(request(`/api/pins/${pinId}/fingerprints`, { method: 'POST', body }), params(pinId));

  it('stores both fingerprints of a photo, and replaces both when sent again', async () => {
    signInAs(user);
    const pin = await makePin(user.id, 'PENDING');
    const photo = await prisma.photo.create({ data: { pinId: pin.id, url: 'https://example.test/a.jpg' } });

    expect((await save(pin.id, { photoId: photo.id, embedding: vec([1]), centre: vec([2]), model: FINGERPRINT_MODEL })).status).toBe(201);
    expect(await prisma.pinFingerprint.count({ where: { pinId: pin.id, photoId: photo.id } })).toBe(2);

    expect((await save(pin.id, { photoId: photo.id, embedding: vec([3]), centre: vec([4]), model: FINGERPRINT_MODEL })).status).toBe(201);
    expect(await prisma.pinFingerprint.count({ where: { pinId: pin.id, photoId: photo.id } })).toBe(2);

    // Without a centre one (older pages): one fingerprint
    expect((await save(pin.id, { photoId: photo.id, embedding: vec([5]), model: FINGERPRINT_MODEL })).status).toBe(201);
    expect(await prisma.pinFingerprint.count({ where: { pinId: pin.id, photoId: photo.id } })).toBe(1);
  });

  it('rejects a bad centre fingerprint and saves nothing', async () => {
    signInAs(user);
    const pin = await makePin(user.id, 'PENDING');
    const photo = await prisma.photo.create({ data: { pinId: pin.id, url: 'https://example.test/b.jpg' } });
    const res = await save(pin.id, { photoId: photo.id, embedding: vec([1]), centre: new Array(512).fill(0), model: FINGERPRINT_MODEL });
    expect(res.status).toBe(400);
    expect(await prisma.pinFingerprint.count({ where: { pinId: pin.id } })).toBe(0);
  });

  it('limits photos per pin, not fingerprint rows', async () => {
    signInAs(user);
    const pin = await makePin(user.id, 'PENDING');
    for (let i = 0; i < 6; i++) {
      const photo = await prisma.photo.create({ data: { pinId: pin.id, url: `https://example.test/${i}.jpg` } });
      // 6 photos x 2 = 12 rows: still allowed (the limit is 10 photos)
      expect((await save(pin.id, { photoId: photo.id, embedding: vec([i]), centre: vec([i, 9]), model: FINGERPRINT_MODEL })).status).toBe(201);
    }
    expect(await prisma.pinFingerprint.count({ where: { pinId: pin.id } })).toBe(12);
  });
});

describe('possible duplicates for moderators', async () => {
  const user = await makeUser();
  const mod = await makeUser('MODERATOR');

  it('is for staff only', async () => {
    const pin = await makePin(user.id, 'PENDING');
    signInAs(null);
    expect((await list(pin.id)).status).toBe(401);
    signInAs(user);
    expect((await list(pin.id)).status).toBe(403);
    signInAs(mod);
    expect((await list('no-such-pin')).status).toBe(404);
  });

  it('finds pins by name in both directions, ignoring case, but not mere prefixes', async () => {
    signInAs(mod);
    const t = `Qx${tag()}`;
    const pending = await named(t, user.id, 'PENDING');
    const longer = await named(`${t.toLowerCase()} big thunder mountain`, user.id);
    const same = await named(t.toUpperCase(), user.id);
    const notAWord = await named(`${t}ambi`, user.id); // starts with it, but not as a word
    const rejected = await named(`${t} rejected`, user.id, 'REJECTED');
    const merged = await prisma.pin.create({ data: { title: `${t} merged`, status: 'APPROVED', createdById: user.id, duplicateOfId: same.id } });

    const ids = (await list(pending.id)).body.similar.map((s: { pin: { id: string } }) => s.pin.id);
    expect(ids).toEqual(expect.arrayContaining([longer.id, same.id]));
    expect(ids).not.toContain(notAWord.id);
    expect(ids).not.toContain(rejected.id);
    expect(ids).not.toContain(merged.id);
    expect(ids).not.toContain(pending.id);

    // The other way round: the long name finds the short one
    const back = (await list(longer.id)).body.similar.map((s: { pin: { id: string } }) => s.pin.id);
    expect(back).toContain(pending.id);
  });

  it('ranks by the best of each pin\'s fingerprints and skips rejected pins', async () => {
    signInAs(mod);
    const pending = await named(`Pp${tag()}`, user.id, 'PENDING');
    await addFingerprint(pending.id, vec([100]));
    await addFingerprint(pending.id, vec([101])); // its centre one

    const twin = await named(`Tw${tag()}`, user.id);
    await addFingerprint(twin.id, vec([300])); // unrelated full photo
    await addFingerprint(twin.id, vec([101])); // centre matches exactly
    const near = await named(`Nr${tag()}`, user.id);
    await addFingerprint(near.id, vec([100, 200]));
    const rejected = await named(`Rj${tag()}`, user.id, 'REJECTED');
    await addFingerprint(rejected.id, vec([100]));

    const { body } = await list(pending.id);
    const rows = body.similar as { pin: { id: string }; similarity: number | null; byName: boolean }[];
    expect(rows[0].pin.id).toBe(twin.id);
    expect(rows[0].similarity).toBeCloseTo(1, 5);
    expect(rows.find((r) => r.pin.id === near.id)?.similarity).toBeCloseTo(Math.SQRT1_2, 5);
    expect(rows.map((r) => r.pin.id)).not.toContain(rejected.id);
  });

  it('does not match unnamed pins by name', async () => {
    signInAs(mod);
    const a = await named('Unnamed pin', user.id, 'PENDING');
    const b = await named('Unnamed pin', user.id, 'PENDING');
    const ids = (await list(a.id)).body.similar.map((s: { pin: { id: string } }) => s.pin.id);
    expect(ids).not.toContain(b.id);
  });
});
