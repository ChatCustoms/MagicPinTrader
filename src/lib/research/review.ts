// Admin review of research proposals, one pin field at a time, and
// proposals an admin enters with a citation. Nothing here runs without an
// admin, and nothing writes to a pin except accepting a proposal.
//
// Accepting, in one transaction and in the lock order of pin-lock.ts:
//   1. the pin, FOR UPDATE (lockPinToChange): no edit, merge, deletion or
//      other review of it runs at the same moment
//   2. the reviewer's user row (key share), checked to still be an admin
//   3. the proposal row, checked to still be open
// then the pin's field is compared with the value the proposal was made
// against: if a person (or anything else) changed it since, the proposal
// becomes STALE and nothing is written. Otherwise only that one field is
// written, through the same validation as a pin edit.

import { randomUUID } from 'crypto';
import { z } from 'zod';
import type { ResearchConfidence, ResearchProposalStatus } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { PinConflict, lockPinToChange, lockUsers, lockedTransaction, type Tx } from '@/lib/pin-lock';
import { ENRICHABLE_FIELDS, fieldJson, fieldWrite, isEnrichableField, sameValue, writtenJson, type EnrichableField } from '@/lib/research/fields';
import { OPEN_STATUSES, unwrap, wrap } from '@/lib/research/values';

export class ResearchError extends Error {
  constructor(message: string, readonly status: 400 | 401 | 403 | 404 | 409) {
    super(message);
  }
}

const notes = z.string().trim().max(1000, 'Keep the note under 1,000 characters');
const MAX_DEFER_DAYS = 365;

export const decisionSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('ACCEPT'), notes: notes.optional() }),
  z.object({ action: z.literal('REJECT'), notes: notes.optional() }),
  z.object({ action: z.literal('DEFER'), deferUntil: z.string().datetime(), notes: notes.optional() }),
  z.object({ action: z.literal('NEEDS_RESEARCH'), notes: notes.min(1, 'Say what needs researching') }),
]);
export type Decision = z.infer<typeof decisionSchema>;

// A citation an admin typed in. The URL is stored as text and never
// fetched or followed by the server; only http(s) addresses are taken.
const citationUrl = z
  .string()
  .trim()
  .max(2000, 'Keep the URL under 2,000 characters')
  .url('Enter a full web address')
  .refine((v) => {
    try {
      const u = new URL(v);
      return (u.protocol === 'https:' || u.protocol === 'http:') && !u.username && !u.password;
    } catch {
      return false;
    }
  }, 'Only http(s) web addresses, without a user name or password');

const pastDate = z
  .string()
  .datetime()
  .refine((v) => new Date(v).getTime() <= Date.now() + 24 * 3600_000, 'The date can’t be in the future');

export const manualProposalSchema = z.object({
  pinId: z.string().min(1).max(100),
  field: z.enum(ENRICHABLE_FIELDS),
  value: z.union([z.string().max(5000), z.number(), z.boolean()]),
  confidence: z.enum(['LOW', 'MEDIUM', 'HIGH']),
  citation: z.object({
    title: z.string().trim().min(1, 'Give the source a title').max(300),
    url: citationUrl,
    excerpt: z.string().trim().min(1, 'Quote what the source says').max(1000, 'Keep the excerpt under 1,000 characters'),
    publishedAt: pastDate.optional().nullable(),
    accessedAt: pastDate,
  }),
});
export type ManualProposal = z.infer<typeof manualProposalSchema>;

// Level 4: the reviewer's own row, before the proposal (level 5); they must
// still exist and still be an admin
async function lockAdmin(tx: Tx, adminId: string) {
  if ((await lockUsers(tx, [adminId], 'key share')).length === 0) throw new ResearchError('Your account no longer exists', 401);
  const user = await tx.user.findUnique({ where: { id: adminId }, select: { role: true } });
  if (user?.role !== 'ADMIN') throw new ResearchError('Only admins can review research', 403);
}

async function lockProposal(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT id FROM "ResearchProposal" WHERE id = ${id} FOR UPDATE`;
  return tx.researchProposal.findUnique({
    where: { id },
    include: { evidence: { select: { evidenceId: true, role: true } } },
  });
}

const isOpen = (status: ResearchProposalStatus) => OPEN_STATUSES.includes(status);

// The pin's status and every field research may change
const reviewSelect = {
  status: true,
  releaseDate: true,
  releaseYear: true,
  manufacturer: true,
  backstampText: true,
  description: true,
  isLimitedEdition: true,
  editionSize: true,
} as const;

export type DecisionResult =
  | { ok: true; status: ResearchProposalStatus }
  | { ok: false; status: 400 | 404 | 409; error: string; proposalStatus?: ResearchProposalStatus };

export async function decideProposal(adminId: string, proposalId: string, decision: Decision): Promise<DecisionResult> {
  const found = await prisma.researchProposal.findUnique({ where: { id: proposalId }, select: { kind: true, pinId: true, field: true } });
  if (!found) return { ok: false, status: 404, error: 'Proposal not found' };
  if (found.kind !== 'PIN_FIELD' || !found.pinId || !isEnrichableField(found.field)) {
    return { ok: false, status: 400, error: 'This kind of proposal can’t be reviewed yet' };
  }
  return decision.action === 'ACCEPT'
    ? accept(adminId, proposalId, found.pinId, found.field, decision.notes)
    : decide(adminId, proposalId, decision);
}

async function accept(adminId: string, proposalId: string, pinId: string, field: EnrichableField, reviewNotes?: string): Promise<DecisionResult> {
  return lockedTransaction(async (tx) => {
    const viewer = { id: adminId, role: 'ADMIN' as const };
    let pinGone: string | null = null;
    try {
      await lockPinToChange(tx, pinId, viewer, 'update');
    } catch (error) {
      if (!(error instanceof PinConflict)) throw error;
      pinGone = error.status === 404 ? 'The pin no longer exists' : 'The pin was merged into another pin';
    }
    await lockAdmin(tx, adminId);
    const proposal = await lockProposal(tx, proposalId);
    if (!proposal) return { ok: false, status: 404, error: 'Proposal not found' };
    if (!isOpen(proposal.status)) {
      return { ok: false, status: 409, error: 'This proposal was already decided', proposalStatus: proposal.status };
    }

    const stale = async (error: string): Promise<DecisionResult> => {
      await tx.researchProposal.update({ where: { id: proposalId }, data: { status: 'STALE' } });
      return { ok: false, status: 409, error, proposalStatus: 'STALE' };
    };
    if (pinGone) return stale(`${pinGone}, so this can’t be applied`);

    const pin = await tx.pin.findUnique({ where: { id: pinId }, select: reviewSelect });
    if (!pin) return stale('The pin no longer exists, so this can’t be applied');
    if (pin.status !== 'APPROVED') return stale('The pin is no longer in the catalog, so this can’t be applied');
    const current = fieldJson(field, pin[field]);
    if (!sameValue(current, unwrap(proposal.baseValue))) {
      return stale('The pin was changed since this was proposed, so it wasn’t applied. Review the pin as it is now.');
    }

    const write = fieldWrite(field, unwrap(proposal.proposedValue));
    if (!write.ok) return { ok: false, status: 400, error: write.error };
    const after = writtenJson(field, write.data);
    if (sameValue(current, after)) return stale('The pin already has this value');

    await tx.pin.update({ where: { id: pinId }, data: write.data });
    const now = new Date();
    await tx.researchProposal.update({
      where: { id: proposalId },
      data: {
        status: 'ACCEPTED',
        reviewedById: adminId,
        reviewedAt: now,
        reviewNotes: reviewNotes || null,
        appliedBefore: wrap(current),
        appliedAfter: wrap(after),
      },
    });
    const supporting = proposal.evidence.filter((e) => e.role === 'SUPPORTS').map((e) => e.evidenceId);
    if (supporting.length > 0) {
      await tx.pinEvidenceLink.createMany({
        data: supporting.map((evidenceId) => ({ pinId, evidenceId, field, proposalId })),
        skipDuplicates: true,
      });
    }
    // Other open proposals for the same field are answered by this one
    await tx.researchProposal.updateMany({
      where: { pinId, field, status: { in: OPEN_STATUSES }, NOT: { id: proposalId } },
      data: { status: 'SUPERSEDED', supersededById: proposalId },
    });
    return { ok: true, status: 'ACCEPTED' };
  });
}

async function decide(adminId: string, proposalId: string, decision: Exclude<Decision, { action: 'ACCEPT' }>): Promise<DecisionResult> {
  let deferUntil: Date | null = null;
  if (decision.action === 'DEFER') {
    deferUntil = new Date(decision.deferUntil);
    const days = (deferUntil.getTime() - Date.now()) / 86_400_000;
    if (days <= 0 || days > MAX_DEFER_DAYS) return { ok: false, status: 400, error: `Choose a date within the next ${MAX_DEFER_DAYS} days` };
  }
  const status: ResearchProposalStatus = decision.action === 'REJECT' ? 'REJECTED' : decision.action === 'DEFER' ? 'DEFERRED' : 'NEEDS_RESEARCH';
  return lockedTransaction(async (tx) => {
    await lockAdmin(tx, adminId);
    const { count } = await tx.researchProposal.updateMany({
      where: { id: proposalId, status: { in: OPEN_STATUSES } },
      data: { status, deferUntil, reviewedById: adminId, reviewedAt: new Date(), reviewNotes: decision.notes || null },
    });
    if (count === 0) return { ok: false, status: 409, error: 'This proposal was already decided' };
    return { ok: true, status };
  });
}

// An admin proposes a value for one field, backed by a citation they typed
// in. It goes through the same review as any other proposal.
export async function createManualProposal(adminId: string, input: ManualProposal): Promise<{ id: string }> {
  const field = input.field;
  const write = fieldWrite(field, input.value);
  if (!write.ok) throw new ResearchError(write.error, 400);
  const proposed = writtenJson(field, write.data);
  const confidence = input.confidence as ResearchConfidence;

  return lockedTransaction(async (tx) => {
    const viewer = { id: adminId, role: 'ADMIN' as const };
    try {
      await lockPinToChange(tx, input.pinId, viewer, 'share');
    } catch (error) {
      if (error instanceof PinConflict) throw new ResearchError(error.status === 404 ? 'Pin not found' : 'This pin was merged into another pin', error.status === 404 ? 404 : 409);
      throw error;
    }
    await lockAdmin(tx, adminId);
    const pin = await tx.pin.findUnique({ where: { id: input.pinId }, select: reviewSelect });
    if (!pin || pin.status !== 'APPROVED') throw new ResearchError('Only approved catalog pins can be enriched', 400);
    const current = fieldJson(field, pin[field]);
    if (sameValue(current, proposed)) throw new ResearchError('The pin already has this value', 400);

    const { citation } = input;
    const proposal = await tx.researchProposal.create({
      data: {
        kind: 'PIN_FIELD',
        pinId: input.pinId,
        field,
        baseValue: wrap(current),
        proposedValue: wrap(proposed),
        reason: 'Entered by an admin, with the citation below.',
        confidence,
        dedupeKey: `manual:${randomUUID()}`,
        createdById: adminId,
        evidence: {
          create: {
            role: 'SUPPORTS',
            evidence: {
              create: {
                type: 'CITATION',
                pinId: input.pinId,
                title: citation.title,
                url: citation.url,
                excerpt: citation.excerpt,
                publishedAt: citation.publishedAt ? new Date(citation.publishedAt) : null,
                accessedAt: new Date(citation.accessedAt),
                confidence,
                enteredById: adminId,
              },
            },
          },
        },
      },
      select: { id: true },
    });
    return proposal;
  });
}
