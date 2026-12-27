// Server-only. A pin's franchise, characters and tags are given by id. An
// unknown id would otherwise fail inside the database write and come back
// as a 500; this finds it first so the route can answer 400. (Set ids are
// checked by pinSetLinks in set-submission.ts.)

import { prisma } from '@/lib/prisma';

interface PinRelationIds {
  franchiseId?: string | null;
  characterIds?: string[];
  tagIds?: string[];
}

// The message for the first unknown id, or null when every id exists. The
// id lists are already free of repeats (see idList in validations.ts).
export async function unknownPinRelation(data: PinRelationIds): Promise<string | null> {
  const [franchise, characters, tags] = await Promise.all([
    data.franchiseId ? prisma.franchise.count({ where: { id: data.franchiseId } }) : 1,
    data.characterIds?.length ? prisma.character.count({ where: { id: { in: data.characterIds } } }) : 0,
    data.tagIds?.length ? prisma.tag.count({ where: { id: { in: data.tagIds } } }) : 0,
  ]);
  if (franchise !== 1) return 'That franchise was not found';
  if (characters !== (data.characterIds?.length ?? 0)) return 'One or more characters were not found';
  if (tags !== (data.tagIds?.length ?? 0)) return 'One or more tags were not found';
  return null;
}
