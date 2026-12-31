/**
 * POST /api/pins/[id]/contributions
 * A collector offers their own photo of an approved catalog pin for its
 * gallery (Add many, "Contribute this photo to the catalog"). Creates a
 * PENDING contribution for staff review, never a Photo: see
 * src/lib/photo-contributions.ts. Pin photo permissions are unchanged.
 *
 * Body: { photoUrl, confirmedOwnPhoto: true, embedding?: number[512], model? }
 *   photoUrl: a file the caller uploaded through /api/upload/signature
 *   embedding: the browser's fingerprint of the photo, used only to spot
 *   duplicates
 * Returns 201 { contribution: { id, status } } (200 with alreadySubmitted
 * when the same file was already submitted for this pin: safe to retry).
 */
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { logError } from '@/lib/log';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { isLockConflict, TRY_AGAIN } from '@/lib/pin-lock';
import { ContributionError, contributeSchema, submitContribution } from '@/lib/photo-contributions';

interface RouteParams {
  params: Promise<{ id: string }>;
}

export async function POST(req: NextRequest, context: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // 30 contributions per hour per user (each also needs an upload, limited separately)
    const limited = await rateLimit('contribute-user', session.user.id, 30, 60 * 60);
    if (!limited.ok) {
      return tooManyRequests(limited.retryAfterSeconds);
    }

    const parsed = contributeSchema.safeParse(await req.json().catch(() => null));
    if (!parsed.success) {
      const unconfirmed = parsed.error.issues.some((i) => i.path[0] === 'confirmedOwnPhoto');
      return NextResponse.json(
        { error: unconfirmed ? 'Confirm that you took this photo or have permission to contribute it.' : 'Invalid request' },
        { status: 400 }
      );
    }

    const { id } = await context.params;
    const result = await submitContribution(session.user, id, parsed.data);
    return NextResponse.json(
      { contribution: { id: result.id, status: result.status }, alreadySubmitted: result.alreadySubmitted },
      { status: result.alreadySubmitted ? 200 : 201 }
    );
  } catch (error) {
    if (error instanceof ContributionError) {
      return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
    }
    if (isLockConflict(error)) {
      return NextResponse.json({ error: TRY_AGAIN }, { status: 409 });
    }
    logError('Error submitting a photo contribution', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
