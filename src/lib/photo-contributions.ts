// Photo contributions: a collector offers their own photo of an approved
// catalog pin (Add many, "Contribute this photo to the catalog"), and a
// moderator decides whether it joins the pin's gallery.
//
// Why a separate table: regular users may not change an approved pin's photos
// (canEditPin in pin-access.ts; unchanged). A contribution is only a request.
// Until a moderator approves it, it exists only here and in the staff queue,
// never as a Photo row, so no gallery, search, match or pin API can show it.
// Approval creates the ordinary Photo row (uploader = the contributor).
//
// Rules, checked on the server:
//   - the photo is a file the contributor uploaded to their own Cloudinary
//     folder (isOwnCloudinaryUrl), and they confirmed it is their own photo or
//     that they have permission to contribute it
//   - the pin is approved and not merged away
//   - at most MAX_PHOTOS_PER_PIN approved photos: checked on submission and
//     again on approval, with the pin locked FOR UPDATE so two approvals at
//     once can't both add the fifth photo
//   - one contribution per file (url is unique); sending the same file for
//     the same pin again returns the first contribution (safe retries)
//   - a photo that looks the same as one the pin already has, or as another
//     contribution waiting for it, is refused (see DUPLICATE_SIMILARITY)
//
// Locks follow the order in pin-lock.ts: the pin (level 1), then the users a
// new row points at (level 4), then the contribution row itself (level 5).

import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { isOwnCloudinaryUrl } from '@/lib/cloudinary';
import { deleteFilesLater, publicIdOf } from '@/lib/cloudinary-cleanup';
import { canSeePin, type Viewer } from '@/lib/pin-access';
import { lockPins, lockUsers, lockedTransaction, type LockedPin, type Tx } from '@/lib/pin-lock';
import { FINGERPRINT_MODEL, embeddingSchema, normalize, toVectorLiteral } from '@/lib/fingerprint';

// The same limit as POST /api/pins/[id]/photos (approved photos per pin)
export const MAX_PHOTOS_PER_PIN = 5;

// Same-photo threshold for the browser's CLIP fingerprints, compared only
// within one pin. Measured on the catalog (2026-12-30, 852 pins): different
// photos of the same pin scored at most 0.915 (12 pairs, a small sample);
// a photo's own two fingerprints (whole and centre) up to 0.975; the closest
// two DIFFERENT pins 0.972. So 0.98 is above every genuinely different photo
// seen, and meant to catch the same picture sent again. It is a first
// setting, not a guarantee: a re-sent picture is expected to score near 1,
// but that was not measured, and the fingerprint comes from the
// contributor's browser, so it can only ever be used to refuse a
// contribution, never to approve one.
export const DUPLICATE_SIMILARITY = 0.98;

// Contributions one person may have waiting for the same pin
export const MAX_PENDING_PER_PIN = 3;

export const REJECTION_REASON_MAX = 500;

export class ContributionError extends Error {
  constructor(
    message: string,
    readonly status: 400 | 403 | 404 | 409,
    readonly code?: 'FULL' | 'DUPLICATE' | 'MERGED' | 'NOT_APPROVED' | 'REVIEWED' | 'IN_USE' | 'TOO_MANY_PENDING',
  ) {
    super(message);
  }
}

export const contributeSchema = z
  .object({
    photoUrl: z.string().min(1).max(500),
    // Must be exactly true: the contributor ticked "I took this photo myself
    // or have permission to contribute it"
    confirmedOwnPhoto: z.literal(true),
    embedding: embeddingSchema.optional(),
    model: z.literal(FINGERPRINT_MODEL).optional(),
  })
  .refine((b) => !b.embedding || b.model, { message: 'A fingerprint needs its model', path: ['model'] });

export type ContributeInput = z.infer<typeof contributeSchema>;

export const reviewSchema = z.object({
  action: z.enum(['APPROVE', 'REJECT']),
  reason: z.string().trim().max(REJECTION_REASON_MAX).optional(),
});

const FULL_MESSAGE = `This pin already has ${MAX_PHOTOS_PER_PIN} photos, the most a pin can have.`;
const DUPLICATE_MESSAGE = 'This photo looks the same as one the catalog already has for this pin, or one already waiting for review.';

// Missing or hidden from the viewer: 404, as everywhere else; merged or not
// approved: 409 with the reason
function pinProblem(pin: LockedPin | undefined, viewer: Viewer) {
  if (!pin || !canSeePin(pin, viewer)) return new ContributionError('Pin not found', 404);
  if (pin.duplicateOfId) {
    return new ContributionError('This pin was merged into another pin.', 409, 'MERGED');
  }
  if (pin.status !== 'APPROVED') {
    return new ContributionError('Photos can only be contributed to approved catalog pins.', 409, 'NOT_APPROVED');
  }
  return null;
}

// Highest similarity between a fingerprint and the photos the pin already
// has (its catalog fingerprints), and approved contributions whose photo is
// still there; with `pending`, also contributions still waiting. `source` is
// either a vector literal or the id of a contribution whose stored
// fingerprint to use (which is then left out of the comparison).
async function closestSimilarity(
  tx: Tx,
  pinId: string,
  source: { literal: string } | { contributionId: string },
  pending: boolean,
): Promise<number | null> {
  const probe = 'literal' in source
    ? Prisma.sql`${source.literal}::vector`
    : Prisma.sql`(SELECT embedding FROM "PhotoContribution" WHERE id = ${source.contributionId})`;
  const skip = 'contributionId' in source ? source.contributionId : '';
  const statuses = pending
    ? Prisma.sql`(c.status = 'PENDING' OR (c.status = 'APPROVED' AND c."photoId" IS NOT NULL))`
    : Prisma.sql`(c.status = 'APPROVED' AND c."photoId" IS NOT NULL)`;
  const [row] = await tx.$queryRaw<{ sim: number | null }[]>`
    SELECT max(s.sim)::float8 AS sim FROM (
      SELECT 1 - (f.embedding <=> ${probe}) AS sim
      FROM "PinFingerprint" f
      WHERE f."pinId" = ${pinId} AND f.model = ${FINGERPRINT_MODEL}
      UNION ALL
      SELECT 1 - (c.embedding <=> ${probe}) AS sim
      FROM "PhotoContribution" c
      WHERE c."pinId" = ${pinId} AND c.model = ${FINGERPRINT_MODEL} AND c.embedding IS NOT NULL
        AND c.id <> ${skip} AND ${statuses}
    ) s`;
  return row?.sim ?? null;
}

export interface SubmitResult {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  alreadySubmitted: boolean; // a retry: this file was already submitted for this pin
}

// Contributor side: offer one uploaded photo for an approved pin
export async function submitContribution(viewer: Viewer, pinId: string, input: ContributeInput): Promise<SubmitResult> {
  const url = input.photoUrl;
  // Only a file this user uploaded to their own folder (the signed upload
  // puts every file there); this also rules out any other host or path
  const publicId = isOwnCloudinaryUrl(url, viewer.id) ? publicIdOf(url) : null;
  if (!publicId) throw new ContributionError('Invalid photo URL', 400);

  let literal: string | null = null;
  if (input.embedding) {
    const v = normalize(input.embedding);
    if (!v) throw new ContributionError('Invalid fingerprint', 400);
    literal = toVectorLiteral(v);
  }

  // A retry of a submission that already went through: same answer again
  const again = async () => {
    const existing = await prisma.photoContribution.findUnique({
      where: { url },
      select: { id: true, pinId: true, contributorId: true, status: true },
    });
    if (!existing) return null;
    if (existing.contributorId !== viewer.id || existing.pinId !== pinId) {
      throw new ContributionError('This photo was already submitted for another pin.', 409, 'IN_USE');
    }
    return { id: existing.id, status: existing.status, alreadySubmitted: true };
  };
  const earlier = await again();
  if (earlier) return earlier;

  try {
    return await lockedTransaction(async (tx) => {
      const [pin] = await lockPins(tx, [pinId], 'share');
      const problem = pinProblem(pin, viewer);
      if (problem) throw problem;

      if (await tx.photo.findFirst({ where: { url }, select: { id: true } })) {
        throw new ContributionError('This photo is already in the catalog.', 409, 'IN_USE');
      }
      if ((await tx.photo.count({ where: { pinId } })) >= MAX_PHOTOS_PER_PIN) {
        throw new ContributionError(FULL_MESSAGE, 409, 'FULL');
      }
      const waiting = await tx.photoContribution.count({ where: { pinId, contributorId: viewer.id, status: 'PENDING' } });
      if (waiting >= MAX_PENDING_PER_PIN) {
        throw new ContributionError(
          `You already have ${MAX_PENDING_PER_PIN} photos of this pin waiting for review.`, 409, 'TOO_MANY_PENDING');
      }
      if (literal) {
        const sim = await closestSimilarity(tx, pinId, { literal }, true);
        if (sim !== null && sim >= DUPLICATE_SIMILARITY) throw new ContributionError(DUPLICATE_MESSAGE, 409, 'DUPLICATE');
      }

      await lockUsers(tx, [viewer.id], 'key share');
      const created = await tx.photoContribution.create({
        data: { pinId, contributorId: viewer.id, url, publicId, model: literal ? FINGERPRINT_MODEL : null },
        select: { id: true, status: true },
      });
      // pgvector: Prisma can't write it, hence raw SQL (as for PinFingerprint)
      if (literal) {
        await tx.$executeRaw`UPDATE "PhotoContribution" SET embedding = ${literal}::vector WHERE id = ${created.id}`;
      }
      return { id: created.id, status: created.status, alreadySubmitted: false };
    });
  } catch (error) {
    // The same file submitted twice at the same moment: one row won
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      const winner = await again();
      if (winner) return winner;
    }
    throw error;
  }
}

// Staff queue: contributions waiting for review, oldest first
export async function listPendingContributions(limit = 100) {
  const rows = await prisma.photoContribution.findMany({
    where: { status: 'PENDING' },
    orderBy: { createdAt: 'asc' },
    take: limit,
    select: {
      id: true,
      url: true,
      createdAt: true,
      contributor: { select: { id: true, name: true } },
      pin: {
        select: {
          id: true,
          title: true,
          status: true,
          duplicateOfId: true,
          photos: { orderBy: { createdAt: 'asc' }, take: MAX_PHOTOS_PER_PIN, select: { id: true, url: true } },
          _count: { select: { photos: true } },
        },
      },
    },
  });
  const total = await prisma.photoContribution.count({ where: { status: 'PENDING' } });
  return {
    total,
    contributions: rows.map(({ pin: { _count, ...pin }, ...c }) => ({
      ...c,
      pin: { ...pin, photoCount: _count.photos, maxPhotos: MAX_PHOTOS_PER_PIN },
    })),
  };
}

interface LockedContribution {
  id: string;
  pinId: string;
  contributorId: string;
  url: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  fingerprinted: boolean;
}

async function lockContribution(tx: Tx, id: string) {
  const [row] = await tx.$queryRaw<LockedContribution[]>`
    SELECT id, "pinId", "contributorId", url, status::text AS status, (embedding IS NOT NULL) AS fingerprinted
    FROM "PhotoContribution" WHERE id = ${id} FOR UPDATE`;
  if (!row) throw new ContributionError('Contribution not found', 404);
  if (row.status !== 'PENDING') {
    throw new ContributionError(`This contribution was already ${row.status.toLowerCase()}.`, 409, 'REVIEWED');
  }
  return row;
}

export type ReviewResult =
  | { status: 'APPROVED'; pinId: string; photoId: string }
  | { status: 'REJECTED'; pinId: string };

// Staff side. The caller has checked the reviewer is staff.
export async function reviewContribution(
  reviewer: Viewer,
  id: string,
  action: 'APPROVE' | 'REJECT',
  reason?: string,
): Promise<ReviewResult> {
  const first = await prisma.photoContribution.findUnique({ where: { id }, select: { pinId: true, contributorId: true } });
  if (!first) throw new ContributionError('Contribution not found', 404);

  if (action === 'REJECT') {
    const rejected = await lockedTransaction(async (tx) => {
      await lockUsers(tx, [reviewer.id], 'key share');
      const c = await lockContribution(tx, id);
      await tx.photoContribution.update({
        where: { id },
        data: { status: 'REJECTED', reviewedById: reviewer.id, reviewedAt: new Date(), rejectionReason: reason || null },
      });
      return c;
    });
    // The file goes once the response is sent, unless something still uses
    // it (deleteUnusedFiles checks every photo, picture and pending
    // contribution first). The record, with who sent it, stays.
    deleteFilesLater([rejected.url]);
    return { status: 'REJECTED', pinId: rejected.pinId };
  }

  return lockedTransaction(async (tx) => {
    // FOR UPDATE: approvals (and staff photo changes) for this pin go one at a
    // time, so the count below can't be out of date when the photo is added
    const [pin] = await lockPins(tx, [first.pinId], 'update');
    await lockUsers(tx, [first.contributorId, reviewer.id], 'key share');
    const c = await lockContribution(tx, id);

    const problem = pinProblem(pin, reviewer);
    if (problem) {
      throw problem.code === 'MERGED' || problem.code === 'NOT_APPROVED'
        ? new ContributionError(`${problem.message} Reject this contribution instead.`, 409, problem.code)
        : problem;
    }
    if ((await tx.photo.count({ where: { pinId: c.pinId } })) >= MAX_PHOTOS_PER_PIN) {
      throw new ContributionError(
        `${FULL_MESSAGE} Nothing was changed: delete one of its photos first, or reject this contribution.`, 409, 'FULL');
    }
    if (await tx.photo.findFirst({ where: { url: c.url }, select: { id: true } })) {
      throw new ContributionError('This photo is already in the catalog.', 409, 'IN_USE');
    }
    if (c.fingerprinted) {
      const sim = await closestSimilarity(tx, c.pinId, { contributionId: c.id }, false);
      if (sim !== null && sim >= DUPLICATE_SIMILARITY) {
        throw new ContributionError(
          'This photo looks the same as one the pin already has. Reject it instead.', 409, 'DUPLICATE');
      }
    }

    const photo = await tx.photo.create({
      data: { pinId: c.pinId, url: c.url, uploadedById: c.contributorId },
      select: { id: true },
    });
    await tx.photoContribution.update({
      where: { id },
      data: { status: 'APPROVED', reviewedById: reviewer.id, reviewedAt: new Date(), photoId: photo.id },
    });
    return { status: 'APPROVED' as const, pinId: c.pinId, photoId: photo.id };
  });
}
