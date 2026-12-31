/**
 * Unused photo cleanup (ADMIN only), see src/lib/cloudinary-cleanup.ts
 *   GET  - dry run: what would be deleted
 *   POST - delete unused files older than 24 hours; 409 (nothing deleted)
 *          when the sweep safety limit refuses (see SWEEP_LIMITS)
 * Each run lists the Cloudinary folder (Admin API, 500 calls/hour on the
 * free plan), so runs are limited to 10 an hour.
 */
import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { logError } from '@/lib/log';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { sweepUnusedFiles } from '@/lib/cloudinary-cleanup';
import { folderRootProblem } from '@/lib/cloudinary';

async function run(dryRun: boolean) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    if (session.user.role !== 'ADMIN') {
      return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    }
    if (!process.env.CLOUDINARY_API_SECRET) {
      return NextResponse.json({ error: 'Cloudinary is not configured' }, { status: 503 });
    }
    // Never list or delete without this environment's own folder root
    const folderProblem = folderRootProblem();
    if (folderProblem) {
      console.error(`[CLEANUP] Cloudinary folder root: ${folderProblem}`);
      return NextResponse.json({ error: 'Cloudinary folder is not configured for this site' }, { status: 503 });
    }
    const limited = await rateLimit('cleanup-admin', session.user.id, 10, 60 * 60);
    if (!limited.ok) {
      return tooManyRequests(limited.retryAfterSeconds);
    }

    const result = await sweepUnusedFiles(dryRun);
    // The safety limit blocked a real deletion: nothing was deleted
    if (!dryRun && result.refusal) {
      return NextResponse.json({ ...result, error: result.refusal }, { status: 409 });
    }
    return NextResponse.json(result);
  } catch (error) {
    logError('Photo cleanup failed', error);
    return NextResponse.json({ error: 'Photo cleanup failed' }, { status: 500 });
  }
}

export function GET() {
  return run(true);
}

export function POST() {
  return run(false);
}
