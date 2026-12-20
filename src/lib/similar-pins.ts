// Likely duplicates of a catalog pin, for moderators reviewing a submission:
//   - by photo: the pins whose stored fingerprints come closest to any of
//     this pin's fingerprints (best per pin)
//   - by name: pins called the same, or whose name starts with this one's
//     followed by a space, or the other way round ("B" and
//     "B big thunder mountain")
// Merged-away and rejected pins are left out. Staff only: it can list
// pending pins.

import { prisma } from '@/lib/prisma';
import { FINGERPRINT_MODEL } from '@/lib/fingerprint';
import { isUnnamedPin } from '@/lib/unnamed-pin';

const BY_PHOTO = 4;
const BY_NAME = 4;

export interface SimilarPin {
  pin: { id: string; title: string; status: string; photo: string | null };
  similarity: number | null; // by photo; null when found by name only
  byName: boolean;
}

export async function similarPins(pinId: string): Promise<SimilarPin[] | null> {
  const pin = await prisma.pin.findUnique({ where: { id: pinId }, select: { title: true } });
  if (!pin) return null;

  const byPhoto = await prisma.$queryRaw<{ pinId: string; similarity: number }[]>`
    SELECT o."pinId", MAX(1 - (o.embedding <=> f.embedding)) AS similarity
    FROM "PinFingerprint" f
    JOIN "PinFingerprint" o ON o."pinId" <> f."pinId" AND o.model = f.model
    JOIN "Pin" p ON p.id = o."pinId"
    WHERE f."pinId" = ${pinId}
      AND f.model = ${FINGERPRINT_MODEL}
      AND p."duplicateOfId" IS NULL
      AND p.status <> 'REJECTED'
    GROUP BY o."pinId"
    ORDER BY similarity DESC
    LIMIT ${BY_PHOTO}`;

  const title = pin.title.trim();
  const byName =
    title && !isUnnamedPin(title)
      ? await prisma.$queryRaw<{ id: string }[]>`
          SELECT p.id FROM "Pin" p
          WHERE p.id <> ${pinId}
            AND p."duplicateOfId" IS NULL
            AND p.status <> 'REJECTED'
            AND (lower(p.title) = lower(${title})
                 OR starts_with(lower(p.title), lower(${title}) || ' ')
                 OR starts_with(lower(${title}), lower(p.title) || ' '))
          ORDER BY (p.status = 'APPROVED') DESC, length(p.title)
          LIMIT ${BY_NAME}`
      : [];

  const ids = [...new Set([...byPhoto.map((r) => r.pinId), ...byName.map((r) => r.id)])];
  if (ids.length === 0) return [];
  const pins = await prisma.pin.findMany({
    where: { id: { in: ids } },
    select: { id: true, title: true, status: true, photos: { take: 1, orderBy: { createdAt: 'asc' }, select: { url: true } } },
  });
  const byId = new Map(pins.map((p) => [p.id, p]));
  const named = new Set(byName.map((r) => r.id));
  const score = new Map(byPhoto.map((r) => [r.pinId, Number(r.similarity)]));

  // Name matches first (they are rarely wrong), then by photo, best first
  return ids
    .filter((id) => byId.has(id))
    .sort((a, b) => Number(named.has(b)) - Number(named.has(a)) || (score.get(b) ?? 0) - (score.get(a) ?? 0))
    .map((id) => {
      const p = byId.get(id)!;
      return {
        pin: { id: p.id, title: p.title, status: p.status, photo: p.photos[0]?.url ?? null },
        similarity: score.get(id) ?? null,
        byName: named.has(id),
      };
    });
}
