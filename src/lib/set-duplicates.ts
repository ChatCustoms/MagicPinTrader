// Possible duplicates of a set, for moderators: other sets (not archived)
// with a similar name, or that share pins with it. Pins may belong to more
// than one set, so sharing a few pins is shown as information; sharing most
// of them suggests the same set submitted twice.

import { prisma } from '@/lib/prisma';

export interface SetMatch {
  id: string;
  name: string;
  status: string;
  sameName: boolean; // names match once case, punctuation and spacing are ignored
  similarName: boolean; // one name contains the other
  sharedPins: number;
  pinCount: number; // pins in the other set
  likely: boolean; // same name, or shares at least half of either set's pins
}

// "Resort Christmas Sleighs (2026)!" -> "resort christmas sleighs 2026"
export function normalizeSetName(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function namesMatch(a: string, b: string) {
  const x = normalizeSetName(a);
  const y = normalizeSetName(b);
  const same = x === y;
  const shorter = x.length < y.length ? x : y;
  const similar = !same && shorter.length >= 6 && (x.includes(y) || y.includes(x));
  return { same, similar };
}

// For each given set, its possible duplicates, most likely first (at most 5)
export async function findSetMatches(sets: { id: string; name: string; pinIds: string[] }[]): Promise<Map<string, SetMatch[]>> {
  const result = new Map<string, SetMatch[]>();
  if (sets.length === 0) return result;

  const allPinIds = [...new Set(sets.flatMap((s) => s.pinIds))];
  const [others, links] = await Promise.all([
    prisma.set.findMany({
      where: { status: { not: 'ARCHIVED' } },
      select: { id: true, name: true, status: true, _count: { select: { pins: true } } },
    }),
    allPinIds.length
      ? prisma.pinOnSet.findMany({ where: { pinId: { in: allPinIds } }, select: { setId: true, pinId: true } })
      : Promise.resolve([]),
  ]);

  const setsOfPin = new Map<string, string[]>();
  for (const l of links) setsOfPin.set(l.pinId, [...(setsOfPin.get(l.pinId) ?? []), l.setId]);

  for (const set of sets) {
    const shared = new Map<string, number>();
    for (const pinId of set.pinIds) {
      for (const otherId of setsOfPin.get(pinId) ?? []) {
        if (otherId !== set.id) shared.set(otherId, (shared.get(otherId) ?? 0) + 1);
      }
    }
    const matches: SetMatch[] = [];
    for (const other of others) {
      if (other.id === set.id) continue;
      const { same, similar } = namesMatch(set.name, other.name);
      const sharedPins = shared.get(other.id) ?? 0;
      if (!same && !similar && sharedPins === 0) continue;
      const pinCount = other._count.pins;
      const most = sharedPins > 0 && (sharedPins * 2 >= set.pinIds.length || sharedPins * 2 >= pinCount);
      matches.push({ id: other.id, name: other.name, status: other.status, sameName: same, similarName: similar, sharedPins, pinCount, likely: same || most });
    }
    matches.sort((a, b) => Number(b.likely) - Number(a.likely) || Number(b.sameName) - Number(a.sameName) || b.sharedPins - a.sharedPins);
    result.set(set.id, matches.slice(0, 5));
  }
  return result;
}
