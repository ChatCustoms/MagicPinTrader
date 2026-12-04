import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';

// POST /api/import/csv
// Turned off while the catalog / collection split settles: the old importer
// wrote pins in the previous data model. It will come back as "add these
// pins to my collection" (see PROJECT_SUMMARY.md). The previous
// implementation is in git history.
export async function POST() {
  const session = await auth();
  if (!session?.user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  return NextResponse.json(
    { error: 'CSV import is temporarily unavailable while it is being rebuilt.' },
    { status: 503 }
  );
}
