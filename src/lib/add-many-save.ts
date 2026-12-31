// Add many: what "Add all" does for one row (src/app/(main)/import/page.tsx).
// Runs in the browser; the network calls are passed in, so tests can run it.
//
// Per row:
//   - an existing pin → added to the collection (or wishlist), unless
//     already owned; and, if ticked, its photo offered to the catalog
//     (uploaded, then sent for staff review): two separate steps, so a
//     failed contribution never undoes the collection or wishlist add
//   - a new pin      → photo uploaded, pending pin created, fingerprint saved
//   - same / skip    → nothing (nothing is uploaded)
// Each step records its progress on the row, so Retry only redoes the steps
// that failed: the collection add, upload, pin and contribution happen once.

import { FINGERPRINT_MODEL } from '@/lib/fingerprint';
import { UNNAMED_PIN_TITLE } from '@/lib/unnamed-pin';

// 'same': same pin as an earlier photo in this batch, so nothing to add
export type Choice = 'existing' | 'new' | 'same' | 'skip';
// CATALOG: a new pin submitted without adding it to the collection or
// wishlist. Only offered for new pins: for an existing pin it would do nothing.
export type Kind = 'OWNED' | 'WISHLIST' | 'CATALOG';

export interface SaveRow {
  file: File; // the single-pin image (a Bulk Pin Scanner crop, or a one-pin photo)
  embedding?: number[];
  choice: Choice;
  pinId?: string; // for 'existing'
  title: string; // for 'new'
  kind: Kind;
  alreadyOwned: boolean; // 'existing' pin already in the collection: nothing to add there
  pinApproved: boolean; // 'existing' pin is an approved catalog pin (only those take contributions)
  contribute: boolean; // "Contribute this photo to the catalog"
  confirmedOwnPhoto: boolean; // "I took this photo myself or have permission…"
  // Progress kept across retries so nothing is done twice
  collected?: string; // the collection/wishlist step's result, once done
  uploadedUrl?: string; // new pin
  createdPinId?: string; // new pin
  contributionUrl?: string; // contribution: the uploaded image
  contributionId?: string; // contribution: submitted
}

export type Progress = Partial<Pick<SaveRow, 'collected' | 'uploadedUrl' | 'createdPinId' | 'contributionUrl' | 'contributionId'>>;

export interface SaveDeps {
  fetch: typeof fetch;
  uploadPhoto: (file: File) => Promise<string>;
  centreFingerprint: (file: File) => Promise<number[] | undefined>;
}

export interface SaveResult {
  status: 'done' | 'error';
  message?: string; // the collection/wishlist or new pin result
  contribution?: 'submitted' | 'error';
  contributionMessage?: string;
}

export const CONTRIBUTION_SUBMITTED =
  'Photo sent for staff review. It appears in the catalog only once a moderator approves it.';

// The row may offer its photo: matched to an existing, approved catalog pin.
// Photo matching also lists the user's own pins still waiting for review;
// those can't take contributions (the server refuses them too).
export function canContribute(row: Pick<SaveRow, 'choice' | 'pinId' | 'pinApproved'>) {
  return row.choice === 'existing' && !!row.pinId && row.pinApproved;
}

// The row offers its photo to an existing catalog pin
export function wantsContribution(row: Pick<SaveRow, 'choice' | 'pinId' | 'pinApproved' | 'contribute'>) {
  return canContribute(row) && row.contribute;
}

// The collection/wishlist step: existing pins not already owned (unchanged)
export function needsCollecting(row: Pick<SaveRow, 'choice' | 'alreadyOwned'>) {
  return row.choice === 'existing' && !row.alreadyOwned;
}

// Rows that "Add all" does something for
export function needsSaving(row: Pick<SaveRow, 'choice' | 'pinId' | 'pinApproved' | 'contribute' | 'alreadyOwned'>) {
  return row.choice === 'new' || needsCollecting(row) || wantsContribution(row);
}

// A contribution ticked without the ownership confirmation: Add all waits
export function contributionUnconfirmed(row: Pick<SaveRow, 'choice' | 'pinId' | 'pinApproved' | 'contribute' | 'confirmedOwnPhoto'>) {
  return wantsContribution(row) && !row.confirmedOwnPhoto;
}

const errorText = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

async function collect(row: SaveRow, deps: SaveDeps): Promise<string> {
  const res = await deps.fetch('/api/collection', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pinId: row.pinId, kind: row.kind }),
  });
  const data = await res.json().catch(() => ({}));
  // 409 also means "try again" (someone changed the pin at that moment)
  if (res.status === 409 && /already/i.test(data.error ?? '')) return 'Was already in your collection';
  if (!res.ok) throw new Error(data.error || 'Could not add it to your collection');
  const place = row.kind === 'WISHLIST' ? 'Added to your wishlist' : 'Added to your collection';
  return data.mergedFrom ? `${place} (as the pin it was merged into)` : place;
}

async function contribute(row: SaveRow, deps: SaveDeps, progress: (p: Progress) => void): Promise<void> {
  if (!row.confirmedOwnPhoto) throw new Error('Confirm that you took this photo or have permission to contribute it.');
  // Upload once: a retry sends the same file again, which the server
  // recognises (one contribution per file)
  let url = row.contributionUrl;
  if (!url) {
    url = await deps.uploadPhoto(row.file);
    progress({ contributionUrl: url });
  }
  const res = await deps.fetch(`/api/pins/${row.pinId}/contributions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      photoUrl: url,
      confirmedOwnPhoto: true,
      ...(row.embedding && { embedding: row.embedding, model: FINGERPRINT_MODEL }),
    }),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 429) throw new Error('Too many photos contributed this hour. Try again later.');
  if (!res.ok || !data.contribution?.id) throw new Error(data.error || 'Could not send the photo for review');
  progress({ contributionId: data.contribution.id as string });
}

async function saveExisting(row: SaveRow, deps: SaveDeps, progress: (p: Progress) => void): Promise<SaveResult> {
  const result: SaveResult = { status: 'done' };

  if (needsCollecting(row)) {
    if (row.collected) {
      result.message = row.collected;
    } else {
      try {
        const message = await collect(row, deps);
        progress({ collected: message });
        result.message = message;
      } catch (error) {
        result.status = 'error';
        result.message = errorText(error, 'Could not add it to your collection');
      }
    }
  }

  // Separate from the step above: tried even if that failed, and its
  // failure leaves that step's result alone
  if (wantsContribution(row)) {
    if (row.contributionId) {
      result.contribution = 'submitted';
      result.contributionMessage = CONTRIBUTION_SUBMITTED;
    } else {
      try {
        await contribute(row, deps, progress);
        result.contribution = 'submitted';
        result.contributionMessage = CONTRIBUTION_SUBMITTED;
      } catch (error) {
        result.status = 'error';
        result.contribution = 'error';
        result.contributionMessage = `Photo not contributed: ${errorText(error, 'something went wrong')}`;
      }
    }
  }
  return result;
}

// New pin: upload (once), create (once), then save its fingerprint
async function saveNew(row: SaveRow, deps: SaveDeps, progress: (p: Progress) => void): Promise<SaveResult> {
  try {
    let url = row.uploadedUrl;
    if (!url) {
      url = await deps.uploadPhoto(row.file);
      progress({ uploadedUrl: url });
    }

    let pinId = row.createdPinId;
    let photoId: string | undefined;
    if (!pinId) {
      const res = await deps.fetch('/api/pins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: row.title.trim() || UNNAMED_PIN_TITLE,
          photoUrls: [url],
          ...(row.kind === 'CATALOG' ? { catalogOnly: true } : { item: { kind: row.kind } }),
          confirmNotDuplicate: true,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429) throw new Error('Too many pins added this hour. Try again later.');
      if (!res.ok || !data.pin?.id) throw new Error(data.error || 'Could not create the pin');
      pinId = data.pin.id as string;
      photoId = data.pin.photos?.[0]?.id;
      progress({ createdPinId: pinId });
    }

    let matchable = false;
    if (row.embedding && photoId) {
      const centre = await deps.centreFingerprint(row.file).catch(() => undefined);
      const res = await deps.fetch(`/api/pins/${pinId}/fingerprints`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ photoId, embedding: row.embedding, centre, model: FINGERPRINT_MODEL }),
      });
      matchable = res.ok;
    }
    const note = row.kind === 'CATALOG' ? ' (not added to your collection)' : '';
    return {
      status: 'done',
      message: matchable
        ? `New pin added for review${note}`
        : `New pin added for review${note}. Open it to make its photo matchable.`,
    };
  } catch (error) {
    return { status: 'error', message: errorText(error, 'Something went wrong') };
  }
}

// Does one row's work; safe to call again after an error
export async function saveRow(row: SaveRow, deps: SaveDeps, progress: (p: Progress) => void): Promise<SaveResult> {
  if (!needsSaving(row)) return { status: 'done' };
  if (row.choice === 'new') return saveNew(row, deps, progress);
  return saveExisting(row, deps, progress);
}
