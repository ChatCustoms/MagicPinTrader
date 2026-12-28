/**
 * POST /api/pins/[id]/merge - merge this pin into another (staff only)
 * Body: { intoPinId, confirmPhotosPublic? } - the pin to keep. See src/lib/merge-pins.ts.
 * 409 with code "CONFIRM_PHOTOS" asks for confirmPhotosPublic: true.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { auth } from '@/lib/auth';
import { logError } from '@/lib/log';
import { isStaff } from '@/lib/pin-access';
import { mergePins, MergeError } from '@/lib/merge-pins';

const bodySchema = z.object({ intoPinId: z.string().min(1).max(100), confirmPhotosPublic: z.boolean().optional() });

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (!isStaff(session.user)) {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }

    const parsed = bodySchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: 'Choose the pin to keep' }, { status: 400 });
    }

    const { id } = await params;
    const result = await mergePins(id, parsed.data.intoPinId, session.user.id, {
      confirmPhotosPublic: parsed.data.confirmPhotosPublic,
    });
    return NextResponse.json({ message: `Merged into ${result.keep.title}`, ...result });
  } catch (error) {
    if (error instanceof MergeError) {
      return NextResponse.json({ error: error.message, ...(error.code && { code: error.code }) }, { status: error.status });
    }
    logError('Error merging pins', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
