/**
 * POST /api/pins/match
 * Photo matching: takes one fingerprint computed in the browser from a
 * photo and returns the 5 closest catalog pins the caller may see, best
 * first. Neither the photo nor the fingerprint is stored.
 *
 * Body: { embedding: number[512], model: FINGERPRINT_MODEL }
 * Returns: { matches: [{ pin, similarity }] }
 *
 * Similarity scores differ between phones (see the matching test), so the
 * app shows the ranking and lets the user confirm; there is no cut-off.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';
import { pinFor } from '@/lib/pin-response';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { isStaff } from '@/lib/pin-access';
import { FINGERPRINT_MODEL, embeddingSchema, normalize, toVectorLiteral } from '@/lib/fingerprint';

const bodySchema = z.object({
  embedding: embeddingSchema,
  model: z.literal(FINGERPRINT_MODEL),
});

const MAX_MATCHES = 5;

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // 200 photo searches per hour per user: plenty for a day at the parks
    const limited = await rateLimit('match-user', session.user.id, 200, 60 * 60);
    if (!limited.ok) {
      return tooManyRequests(limited.retryAfterSeconds);
    }

    const parsed = bodySchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: 'Invalid fingerprint' }, { status: 400 });
    }
    const vector = normalize(parsed.data.embedding);
    if (!vector) {
      return NextResponse.json({ error: 'Invalid fingerprint' }, { status: 400 });
    }
    const literal = toVectorLiteral(vector);
    const staff = isStaff(session.user);

    // Best fingerprint per pin, then the closest pins the caller may see
    // (same rule as src/lib/pin-access.ts: approved and not merged away,
    // or the caller's own submission; staff see all)
    const ranked = await prisma.$queryRaw<{ pinId: string; similarity: number }[]>`
      SELECT best."pinId", best.similarity
      FROM (
        SELECT DISTINCT ON (f."pinId") f."pinId",
               1 - (f.embedding <=> ${literal}::vector) AS similarity
        FROM "PinFingerprint" f
        WHERE f.model = ${FINGERPRINT_MODEL}
        ORDER BY f."pinId", f.embedding <=> ${literal}::vector
      ) best
      JOIN "Pin" p ON p.id = best."pinId"
      WHERE ${staff}
         OR (p."duplicateOfId" IS NULL
             AND (p.status = 'APPROVED' OR p."createdById" = ${session.user.id}))
      ORDER BY best.similarity DESC
      LIMIT ${MAX_MATCHES}`;

    if (ranked.length === 0) {
      return NextResponse.json({ matches: [] });
    }

    const pins = await prisma.pin.findMany({
      where: { id: { in: ranked.map((r) => r.pinId) } },
      include: {
        photos: { take: 1, orderBy: { createdAt: 'asc' } },
        franchise: true,
        collectionItems: {
          where: { userId: session.user.id },
          select: { id: true, kind: true, quantity: true },
        },
      },
    });
    const byId = new Map(pins.map(({ collectionItems, ...pin }) => [pin.id, { ...pinFor(pin, session.user), myItems: collectionItems }]));

    return NextResponse.json({
      matches: ranked
        .filter((r) => byId.has(r.pinId))
        .map((r) => ({ pin: byId.get(r.pinId), similarity: Number(r.similarity) })),
    });
  } catch (error) {
    logError('Error matching photo', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
