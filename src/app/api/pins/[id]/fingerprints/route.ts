/**
 * POST /api/pins/[id]/fingerprints
 * Stores the fingerprint of one of the pin's catalog photos, computed in
 * the browser. Follows the pin's edit rule: staff, or the submitter until
 * the pin is approved. Fingerprints are never returned by any API.
 *
 * Body: { photoId, embedding: number[512], centre?: number[512], model: FINGERPRINT_MODEL }
 * centre is the fingerprint of the photo's centre (see CENTRE_FRACTION).
 * Sending a photo's fingerprints again replaces them.
 */
import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { canEditPin, canSeePin } from '@/lib/pin-access';
import { lockPinToChange, lockedTransaction, requireActivePin } from '@/lib/pin-lock';
import { lockErrorResponse } from '@/lib/lock-response';
import { FINGERPRINT_MODEL, embeddingSchema, normalize, toVectorLiteral } from '@/lib/fingerprint';

interface RouteParams {
  params: Promise<{ id: string }>;
}

const bodySchema = z.object({
  photoId: z.string().min(1).max(100),
  embedding: embeddingSchema,
  centre: embeddingSchema.optional(),
  model: z.literal(FINGERPRINT_MODEL),
});

const MAX_PHOTOS_PER_PIN = 10;

export async function POST(req: NextRequest, context: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    const limited = await rateLimit('fingerprint-user', session.user.id, 60, 60 * 60);
    if (!limited.ok) {
      return tooManyRequests(limited.retryAfterSeconds);
    }

    const { id } = await context.params;
    const pin = await prisma.pin.findUnique({
      where: { id },
      select: { status: true, createdById: true, duplicateOfId: true },
    });
    if (!pin || !canSeePin(pin, session.user)) {
      return NextResponse.json({ error: 'Pin not found' }, { status: 404 });
    }
    requireActivePin(pin); // merged: 409, fingerprint the pin kept
    if (!canEditPin(pin, session.user)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const parsed = bodySchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid fingerprint' }, { status: 400 });
    }
    const { photoId, embedding, centre } = parsed.data;
    const vectors = [embedding, ...(centre ? [centre] : [])].map(normalize);
    if (vectors.some((v) => !v)) {
      return NextResponse.json({ error: 'Invalid fingerprint' }, { status: 400 });
    }

    // With the pin locked (FOR SHARE) and checked again: not merged or
    // deleted meanwhile, and the photo still one of its catalog photos
    const problem = await lockedTransaction(async (tx) => {
      const locked = await lockPinToChange(tx, id, session.user);
      if (!canEditPin(locked, session.user)) return { error: 'Forbidden', status: 403 };

      const photo = await tx.photo.findFirst({ where: { id: photoId, pinId: id }, select: { id: true } });
      if (!photo) return { error: 'Photo not found', status: 404 };

      const others = await tx.pinFingerprint.findMany({
        where: { pinId: id, NOT: { photoId } },
        distinct: ['photoId'],
        select: { photoId: true },
      });
      if (others.length >= MAX_PHOTOS_PER_PIN) {
        return { error: `A pin can have fingerprints for at most ${MAX_PHOTOS_PER_PIN} photos`, status: 400 };
      }

      // Replace any earlier fingerprints of this photo. The embedding column
      // is pgvector, which Prisma can't write, hence raw SQL.
      await tx.pinFingerprint.deleteMany({ where: { pinId: id, photoId } });
      for (const v of vectors) {
        await tx.$executeRaw`
          INSERT INTO "PinFingerprint" ("id", "pinId", "photoId", "model", "embedding", "createdById")
          VALUES (${randomUUID()}, ${id}, ${photoId}, ${FINGERPRINT_MODEL},
                  ${toVectorLiteral(v!)}::vector, ${session.user.id})`;
      }
      return null;
    });
    if (problem) return NextResponse.json({ error: problem.error }, { status: problem.status });

    return NextResponse.json({ ok: true }, { status: 201 });
  } catch (error) {
    const locked = lockErrorResponse(error);
    if (locked) return locked;
    logError('Error saving fingerprint', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
