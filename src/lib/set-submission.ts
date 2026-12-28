// Saving a set from the set form (new submissions and edits). The routes
// check who may do it; this checks the content and writes it.

import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { prisma } from '@/lib/prisma';
import { setSubmissionSchema } from '@/lib/validations';
import type { Viewer } from '@/lib/pin-access';
import { addPinsRefusal, canAddPinsToSet, visibleSetsWhere } from '@/lib/set-access';

export type SetSubmission = z.infer<typeof setSubmissionSchema>;
type Db = Prisma.TransactionClient | typeof prisma;

export class SetSubmissionError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

// Every pin must be in the catalog: approved, or a pending pin of the
// person saving or of the set's contributor. Merged duplicates are refused.
// Pass the transaction (`db`) when the pins are locked, so the check holds.
export async function checkPins(pinIds: string[], viewer: Viewer, contributorId?: string | null, db: Db = prisma) {
  const pendingFrom = [viewer.id, ...(contributorId ? [contributorId] : [])];
  const usable = await db.pin.count({
    where: {
      id: { in: pinIds },
      duplicateOfId: null,
      OR: [{ status: 'APPROVED' }, { status: 'PENDING', createdById: { in: pendingFrom } }],
    },
  });
  if (usable !== pinIds.length) {
    throw new SetSubmissionError('Some pins are no longer in the catalog. Remove them and try again.');
  }
}

// Another approved set already uses this name (ignoring case)
export async function approvedNameTaken(name: string, exceptSetId?: string) {
  const other = await prisma.set.findFirst({
    where: {
      status: 'APPROVED',
      name: { equals: name, mode: 'insensitive' },
      ...(exceptSetId && { NOT: { id: exceptSetId } }),
    },
    select: { id: true },
  });
  return other?.id ?? null;
}

export function setFields(s: SetSubmission) {
  return {
    name: s.name,
    year: s.year,
    notes: s.notes || null,
    category: s.category ?? null,
    coverPinId: s.coverPinId ?? null,
  };
}

export const pinLinks = (pinIds: string[]) => pinIds.map((pinId, i) => ({ pinId, position: i + 1 }));

export function isUniqueViolation(error: unknown) {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
}

// Links for putting one pin into sets by id (pin create/edit), each at the
// end of its set. Every set must be one the viewer can see, so a pin can't
// be slipped into someone else's unpublished set, and one they may add pins
// to (canAddPinsToSet), so non-staff can't change a published set this way.
// `skip`: sets the pin is already in, which keep their place (links made
// before this rule are kept).
export async function pinSetLinks(setIds: string[], viewer: Viewer, skip: string[] = [], db: Db = prisma) {
  const wanted = [...new Set(setIds)].filter((id) => !skip.includes(id));
  if (wanted.length === 0) return [];
  const sets = await db.set.findMany({
    where: { AND: [{ id: { in: wanted } }, visibleSetsWhere(viewer)] },
    select: {
      id: true,
      status: true,
      createdById: true,
      pins: { orderBy: { position: 'desc' }, take: 1, select: { position: true } },
    },
  });
  if (sets.length !== wanted.length) throw new SetSubmissionError('One or more sets were not found', 400);
  const refused = sets.find((s) => !canAddPinsToSet(s, viewer));
  if (refused) throw new SetSubmissionError(addPinsRefusal(refused), 403);
  return sets.map((s) => ({ setId: s.id, position: (s.pins[0]?.position ?? 0) + 1 }));
}
