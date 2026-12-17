import { NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';
import { visiblePinsWhere } from '@/lib/pin-access';

// GET /api/pins/filters - The release years and manufacturers that appear in
// the catalog pins this viewer can see, with how many pins each has
export async function GET() {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const visible = visiblePinsWhere(session.user);

    const [years, makers] = await Promise.all([
      prisma.pin.groupBy({
        by: ['releaseYear'],
        where: { AND: [visible, { releaseYear: { not: null } }] },
        _count: { _all: true },
        orderBy: { releaseYear: 'desc' },
      }),
      prisma.pin.groupBy({
        by: ['manufacturer'],
        where: { AND: [visible, { manufacturer: { not: null } }] },
        _count: { _all: true },
        orderBy: { manufacturer: 'asc' },
      }),
    ]);

    // "Disney" and "disney" are one choice, as the filter ignores case. The
    // spelling used by the most pins is shown.
    const merged = new Map<string, { name: string; best: number; count: number }>();
    for (const { manufacturer, _count } of makers) {
      if (!manufacturer?.trim()) continue;
      const key = manufacturer.toLowerCase();
      const seen = merged.get(key);
      if (!seen) {
        merged.set(key, { name: manufacturer, best: _count._all, count: _count._all });
      } else {
        seen.count += _count._all;
        if (_count._all > seen.best) {
          seen.name = manufacturer;
          seen.best = _count._all;
        }
      }
    }

    return NextResponse.json({
      years: years.map((y) => ({ year: y.releaseYear, count: y._count._all })),
      manufacturers: [...merged.values()]
        .map(({ name, count }) => ({ name, count }))
        .sort((a, b) => a.name.localeCompare(b.name)),
    });
  } catch (error) {
    logError('Error fetching pin filters', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
