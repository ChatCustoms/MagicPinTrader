// The HTTP side of the research routes (src/app/api/research/*): who may
// call them (admins only; moderators and everyone else are refused) and how
// research errors become responses. The research core (src/lib/research/)
// knows nothing about HTTP.

import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { lockErrorResponse } from '@/lib/lock-response';
import { ResearchError } from '@/lib/research/review';
import type { Viewer } from '@/lib/pin-access';

// The signed-in admin, or the response refusing everyone else. auth() reads
// the role from the database on every call (src/lib/auth.ts), so a demoted
// admin is refused at once; decisions check it again under the locks.
export async function requireResearchAdmin(): Promise<{ admin: Viewer; refused?: never } | { refused: NextResponse; admin?: never }> {
  const session = await auth();
  if (!session?.user) return { refused: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) };
  if (session.user.role !== 'ADMIN') {
    return { refused: NextResponse.json({ error: 'Forbidden - Admin access required' }, { status: 403 }) };
  }
  return { admin: { id: session.user.id, role: 'ADMIN' } };
}

export function researchErrorResponse(error: unknown): NextResponse | null {
  if (error instanceof ResearchError) return NextResponse.json({ error: error.message }, { status: error.status });
  return lockErrorResponse(error);
}
