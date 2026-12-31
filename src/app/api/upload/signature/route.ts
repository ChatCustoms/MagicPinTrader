import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { folderRootProblem, signUpload } from '@/lib/cloudinary';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';

// POST /api/upload/signature
// Returns signed parameters for one direct browser-to-Cloudinary upload.
// Everything signed (folder, formats, size cap, timestamp) is chosen here;
// nothing from the request body is used.
export async function POST() {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // 30 uploads per hour per user
    const limited = await rateLimit('upload-user', session.user.id, 60, 60 * 60);
    if (!limited.ok) {
      return tooManyRequests(limited.retryAfterSeconds);
    }

    if (!process.env.CLOUDINARY_CLOUD_NAME || !process.env.CLOUDINARY_API_SECRET) {
      console.error('[UPLOAD] Cloudinary is not configured');
      return NextResponse.json({ error: 'Uploads are not available right now' }, { status: 503 });
    }
    // No valid folder root for this environment: refuse rather than guess
    const folderProblem = folderRootProblem();
    if (folderProblem) {
      console.error(`[UPLOAD] Cloudinary folder root: ${folderProblem}`);
      return NextResponse.json({ error: 'Uploads are not available right now' }, { status: 503 });
    }

    return NextResponse.json(signUpload(session.user.id));
  } catch (error) {
    console.error('[UPLOAD] Error generating signature:', error instanceof Error ? error.message : 'unknown');
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
