// Add many, "Add all" for one row (src/lib/add-many-save.ts): the
// collection or wishlist add, the optional photo contribution, and new pins.
// No database or network: the server is a fake that records every call.
import { describe, expect, it, vi } from 'vitest';
import {
  CONTRIBUTION_SUBMITTED, canContribute, contributionUnconfirmed, needsSaving, saveRow, wantsContribution,
  type Progress, type SaveDeps, type SaveRow,
} from '@/lib/add-many-save';
import { FINGERPRINT_MODEL } from '@/lib/fingerprint';

type Reply = { status: number; body?: unknown };
type Handler = (body: Record<string, unknown>) => Reply;

// A fake server: handlers by path; records each call (path and body)
function fakeServer(handlers: Record<string, Handler>) {
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    calls.push({ path, body });
    const key = Object.keys(handlers).find((k) => (k.endsWith('*') ? path.startsWith(k.slice(0, -1)) : path === k));
    const reply = key ? handlers[key](body) : { status: 404, body: { error: 'Not found' } };
    return new Response(JSON.stringify(reply.body ?? {}), { status: reply.status });
  });
  let uploads = 0;
  const deps: SaveDeps = {
    fetch: fetch as unknown as typeof globalThis.fetch,
    uploadPhoto: vi.fn(async () => `https://res.cloudinary.com/c/image/upload/v1/magicpintrader/users/u/f${++uploads}.jpg`),
    centreFingerprint: vi.fn(async () => undefined),
  };
  return { calls, deps, paths: () => calls.map((c) => c.path) };
}

const ok = (body: unknown = {}): Handler => () => ({ status: 200, body });
const fail = (status: number, error: string): Handler => () => ({ status, body: { error } });
const CONTRIBUTED: Handler = () => ({ status: 201, body: { contribution: { id: 'contrib-1', status: 'PENDING' } } });

const file = new File([new Uint8Array([1, 2, 3])], 'board-pin-1.jpg', { type: 'image/jpeg' });
const embedding = Array.from({ length: 512 }, (_, i) => (i === 0 ? 1 : 0));

function row(patch: Partial<SaveRow> = {}): SaveRow {
  return {
    file, embedding, choice: 'existing', pinId: 'pin-1', title: '', kind: 'OWNED',
    alreadyOwned: false, pinApproved: true, contribute: false, confirmedOwnPhoto: false, ...patch,
  };
}

// Runs saveRow and applies its progress to the row, as the page does
async function run(r: SaveRow, deps: SaveDeps) {
  const progress: Progress = {};
  const result = await saveRow(r, deps, (p) => Object.assign(progress, p));
  return { result, row: { ...r, ...progress } };
}

describe('existing catalog pins', () => {
  it('with "Contribute" ticked: adds to the collection, then uploads and submits the photo', async () => {
    const s = fakeServer({ '/api/collection': ok(), '/api/pins/pin-1/contributions': CONTRIBUTED });
    const { result, row: after } = await run(row({ contribute: true, confirmedOwnPhoto: true }), s.deps);

    expect(s.paths()).toEqual(['/api/collection', '/api/pins/pin-1/contributions']);
    expect(s.deps.uploadPhoto).toHaveBeenCalledTimes(1);
    expect(s.deps.uploadPhoto).toHaveBeenCalledWith(file); // the single-pin image, nothing else
    expect(s.calls[1].body).toEqual({
      photoUrl: after.contributionUrl, confirmedOwnPhoto: true, embedding, model: FINGERPRINT_MODEL,
    });
    expect(result).toEqual({
      status: 'done', message: 'Added to your collection', contribution: 'submitted', contributionMessage: CONTRIBUTION_SUBMITTED,
    });
    expect(after.contributionId).toBe('contrib-1');
  });

  it('without "Contribute": adds to the collection only, uploads nothing', async () => {
    const s = fakeServer({ '/api/collection': ok() });
    const { result } = await run(row(), s.deps);
    expect(s.paths()).toEqual(['/api/collection']);
    expect(s.deps.uploadPhoto).not.toHaveBeenCalled();
    expect(result).toEqual({ status: 'done', message: 'Added to your collection' });
  });

  it('"I have it" with "Contribute": the collection add is OWNED', async () => {
    const s = fakeServer({ '/api/collection': ok(), '/api/pins/pin-1/contributions': CONTRIBUTED });
    await run(row({ kind: 'OWNED', contribute: true, confirmedOwnPhoto: true }), s.deps);
    expect(s.calls[0].body).toEqual({ pinId: 'pin-1', kind: 'OWNED' });
    expect(s.paths()).toContain('/api/pins/pin-1/contributions');
  });

  it('"Wishlist" with "Contribute": the add is WISHLIST and the photo is still submitted', async () => {
    const s = fakeServer({ '/api/collection': ok(), '/api/pins/pin-1/contributions': CONTRIBUTED });
    const { result } = await run(row({ kind: 'WISHLIST', contribute: true, confirmedOwnPhoto: true }), s.deps);
    expect(s.calls[0].body).toEqual({ pinId: 'pin-1', kind: 'WISHLIST' });
    expect(result.message).toBe('Added to your wishlist');
    expect(result.contribution).toBe('submitted');
  });

  it('already owned with "Contribute": no collection call, the photo is still submitted', async () => {
    const r = row({ alreadyOwned: true, contribute: true, confirmedOwnPhoto: true });
    expect(needsSaving(r)).toBe(true);
    const s = fakeServer({ '/api/pins/pin-1/contributions': CONTRIBUTED });
    const { result } = await run(r, s.deps);
    expect(s.paths()).toEqual(['/api/pins/pin-1/contributions']);
    expect(result).toEqual({ status: 'done', contribution: 'submitted', contributionMessage: CONTRIBUTION_SUBMITTED });
  });

  it('already owned without "Contribute": nothing to do (unchanged)', async () => {
    const r = row({ alreadyOwned: true });
    expect(needsSaving(r)).toBe(false);
    const s = fakeServer({});
    expect((await run(r, s.deps)).result).toEqual({ status: 'done' });
    expect(s.calls).toHaveLength(0);
  });

  it('keeps the "already in your collection" answer as before', async () => {
    const s = fakeServer({ '/api/collection': fail(409, 'This pin is already in your collection') });
    expect((await run(row(), s.deps)).result.message).toBe('Was already in your collection');
  });

  it('never contributes without the ownership confirmation', async () => {
    const r = row({ contribute: true, confirmedOwnPhoto: false });
    expect(contributionUnconfirmed(r)).toBe(true);
    const s = fakeServer({ '/api/collection': ok() });
    const { result } = await run(r, s.deps);
    expect(s.deps.uploadPhoto).not.toHaveBeenCalled();
    expect(s.paths()).toEqual(['/api/collection']);
    expect(result.contribution).toBe('error');
  });
});

describe('pins that are not approved', () => {
  it('offer no contribution, and a tick left from another pin uploads nothing', async () => {
    // e.g. the user's own pin still waiting for review, listed by photo matching
    const r = row({ pinApproved: false, contribute: true, confirmedOwnPhoto: true });
    expect(canContribute(r)).toBe(false);
    expect(wantsContribution(r)).toBe(false);
    expect(contributionUnconfirmed({ ...r, confirmedOwnPhoto: false })).toBe(false); // doesn't hold up Add all
    const s = fakeServer({ '/api/collection': ok() });
    const { result } = await run(r, s.deps);
    expect(s.paths()).toEqual(['/api/collection']); // the collection add still happens, as before
    expect(s.deps.uploadPhoto).not.toHaveBeenCalled();
    expect(result).toEqual({ status: 'done', message: 'Added to your collection' });
  });

  it('already owned and not approved: nothing to do at all', async () => {
    const r = row({ pinApproved: false, alreadyOwned: true, contribute: true, confirmedOwnPhoto: true });
    expect(needsSaving(r)).toBe(false);
    const s = fakeServer({});
    expect((await run(r, s.deps)).result).toEqual({ status: 'done' });
    expect(s.calls).toHaveLength(0);
  });
});

describe('rows that offer nothing', () => {
  it('skipped and same-as-another photos are never uploaded, even with "Contribute" ticked', async () => {
    for (const choice of ['skip', 'same'] as const) {
      const r = row({ choice, contribute: true, confirmedOwnPhoto: true });
      expect(wantsContribution(r)).toBe(false);
      expect(needsSaving(r)).toBe(false);
      const s = fakeServer({});
      expect((await run(r, s.deps)).result).toEqual({ status: 'done' });
      expect(s.calls).toHaveLength(0);
      expect(s.deps.uploadPhoto).not.toHaveBeenCalled();
    }
  });
});

describe('new pins (unchanged)', () => {
  const created = ok({ pin: { id: 'new-1', photos: [{ id: 'photo-1' }] } });

  it('upload, create, fingerprint; never a contribution, even with "Contribute" ticked', async () => {
    const s = fakeServer({ '/api/pins': created, '/api/pins/new-1/fingerprints': ok() });
    const r = row({ choice: 'new', pinId: undefined, title: ' Castle ', kind: 'WISHLIST', contribute: true, confirmedOwnPhoto: true });
    const { result, row: after } = await run(r, s.deps);
    expect(s.paths()).toEqual(['/api/pins', '/api/pins/new-1/fingerprints']);
    expect(s.deps.uploadPhoto).toHaveBeenCalledTimes(1);
    expect(s.calls[0].body).toEqual({
      title: 'Castle', photoUrls: [after.uploadedUrl], item: { kind: 'WISHLIST' }, confirmNotDuplicate: true,
    });
    expect(result).toEqual({ status: 'done', message: 'New pin added for review' });
  });

  it('"Catalog only" and a blank name, as before', async () => {
    const s = fakeServer({ '/api/pins': created, '/api/pins/new-1/fingerprints': ok() });
    const { result } = await run(row({ choice: 'new', pinId: undefined, kind: 'CATALOG' }), s.deps);
    expect(s.calls[0].body).toMatchObject({ title: 'Unnamed pin', catalogOnly: true });
    expect(s.calls[0].body).not.toHaveProperty('item');
    expect(result.message).toBe('New pin added for review (not added to your collection)');
  });

  it('a retry after a failed create reuses the upload', async () => {
    let first = true;
    const s = fakeServer({
      '/api/pins': (body) => (first ? ((first = false), { status: 500, body: { error: 'Down' } }) : created(body)),
      '/api/pins/new-1/fingerprints': ok(),
    });
    const r = row({ choice: 'new', pinId: undefined });
    const one = await run(r, s.deps);
    expect(one.result).toEqual({ status: 'error', message: 'Down' });
    const two = await run(one.row, s.deps);
    expect(two.result.status).toBe('done');
    expect(s.deps.uploadPhoto).toHaveBeenCalledTimes(1);
  });
});

describe('failures', () => {
  it('a failed contribution does not undo a collection add', async () => {
    const s = fakeServer({ '/api/collection': ok(), '/api/pins/pin-1/contributions': fail(500, 'Internal server error') });
    const { result, row: after } = await run(row({ contribute: true, confirmedOwnPhoto: true }), s.deps);
    expect(result).toMatchObject({ status: 'error', message: 'Added to your collection', contribution: 'error' });
    expect(result.contributionMessage).toBe('Photo not contributed: Internal server error');
    expect(after.collected).toBe('Added to your collection');
    // No call that removes anything from the collection
    expect(s.paths()).toEqual(['/api/collection', '/api/pins/pin-1/contributions']);
  });

  it('a failed contribution does not undo a wishlist add', async () => {
    const s = fakeServer({ '/api/collection': ok(), '/api/pins/pin-1/contributions': fail(409, 'This pin already has 5 photos') });
    const { result, row: after } = await run(row({ kind: 'WISHLIST', contribute: true, confirmedOwnPhoto: true }), s.deps);
    expect(result).toMatchObject({ status: 'error', message: 'Added to your wishlist', contribution: 'error' });
    expect(after.collected).toBe('Added to your wishlist');
  });

  it('an upload failure is reported for the photo, not the collection', async () => {
    const s = fakeServer({ '/api/collection': ok() });
    s.deps.uploadPhoto = vi.fn(async () => {
      throw new Error('Upload failed');
    });
    const { result } = await run(row({ contribute: true, confirmedOwnPhoto: true }), s.deps);
    expect(result).toMatchObject({ status: 'error', message: 'Added to your collection', contribution: 'error' });
    expect(result.contributionMessage).toBe('Photo not contributed: Upload failed');
  });

  it('a failed collection add still lets the photo go, and says which failed', async () => {
    const s = fakeServer({ '/api/collection': fail(500, 'Could not add it'), '/api/pins/pin-1/contributions': CONTRIBUTED });
    const { result, row: after } = await run(row({ contribute: true, confirmedOwnPhoto: true }), s.deps);
    expect(result).toMatchObject({ status: 'error', message: 'Could not add it', contribution: 'submitted' });
    expect(after.collected).toBeUndefined();
    expect(after.contributionId).toBe('contrib-1');
  });

  it('reports each row of a batch on its own', async () => {
    const s = fakeServer({
      '/api/collection': ok(),
      '/api/pins/pin-1/contributions': CONTRIBUTED,
      '/api/pins/pin-2/contributions': fail(409, 'This photo looks the same as one the catalog already has'),
      '/api/pins/pin-3/contributions': CONTRIBUTED,
    });
    const rows = ['pin-1', 'pin-2', 'pin-3'].map((pinId) => row({ pinId, contribute: true, confirmedOwnPhoto: true }));
    const results = [];
    for (const r of rows) results.push((await run(r, s.deps)).result);
    expect(results.map((r) => [r.status, r.message, r.contribution])).toEqual([
      ['done', 'Added to your collection', 'submitted'],
      ['error', 'Added to your collection', 'error'],
      ['done', 'Added to your collection', 'submitted'],
    ]);
    expect(results[1].contributionMessage).toMatch(/looks the same/);
  });

  it('retrying a failed contribution repeats only that: no second add, no second upload', async () => {
    let down = true;
    const s = fakeServer({
      '/api/collection': ok(),
      '/api/pins/pin-1/contributions': (body) => (down ? { status: 500, body: { error: 'Down' } } : CONTRIBUTED(body)),
    });
    const first = await run(row({ contribute: true, confirmedOwnPhoto: true }), s.deps);
    expect(first.result.status).toBe('error');

    down = false;
    const second = await run(first.row, s.deps);
    expect(second.result).toEqual({
      status: 'done', message: 'Added to your collection', contribution: 'submitted', contributionMessage: CONTRIBUTION_SUBMITTED,
    });
    expect(s.paths().filter((p) => p === '/api/collection')).toHaveLength(1);
    expect(s.deps.uploadPhoto).toHaveBeenCalledTimes(1);
    // The retry sends the same file, which the server treats as the same contribution
    const sent = s.calls.filter((c) => c.path.endsWith('/contributions')).map((c) => c.body.photoUrl);
    expect(new Set(sent).size).toBe(1);

    // A third run does nothing more
    const third = await run(second.row, s.deps);
    expect(third.result.status).toBe('done');
    expect(s.calls).toHaveLength(3);
  });

  it('retrying a failed collection add repeats only that', async () => {
    let down = true;
    const s = fakeServer({
      '/api/collection': (body) => (down ? { status: 500, body: { error: 'Down' } } : ok()(body)),
      '/api/pins/pin-1/contributions': CONTRIBUTED,
    });
    const first = await run(row({ contribute: true, confirmedOwnPhoto: true }), s.deps);
    down = false;
    const second = await run(first.row, s.deps);
    expect(second.result.status).toBe('done');
    expect(s.paths().filter((p) => p.endsWith('/contributions'))).toHaveLength(1);
    expect(s.deps.uploadPhoto).toHaveBeenCalledTimes(1);
  });
});
