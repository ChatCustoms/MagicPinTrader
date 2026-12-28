// Browser helper: add catalog pins to my collection or wishlist through
// POST /api/collection/bulk, 100 pins per request (the endpoint's limit).
// OWNED takes pins off the wishlist; WISHLIST skips pins already owned.

export interface CollectResult {
  added: number;
  already: number;
  owned: number; // WISHLIST only: skipped because already owned
  unavailable: number;
  merged: number; // of those added or already there: merged pins, added as the pin kept
  redirects: { from: string; to: string }[]; // which pin each of those went to
}

type Count = Exclude<keyof CollectResult, 'redirects'>;
const COUNTS: Count[] = ['added', 'already', 'owned', 'unavailable', 'merged'];

export async function collectPins(kind: 'OWNED' | 'WISHLIST', pinIds: string[]): Promise<CollectResult> {
  const total: CollectResult = { added: 0, already: 0, owned: 0, unavailable: 0, merged: 0, redirects: [] };
  for (let i = 0; i < pinIds.length; i += 100) {
    const res = await fetch('/api/collection/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, pinIds: pinIds.slice(i, i + 100) }),
    });
    if (!res.ok) throw new Error(kind === 'OWNED' ? 'Could not add to your collection' : 'Could not add to your wishlist');
    const r = (await res.json()) as CollectResult;
    for (const k of COUNTS) total[k] += r[k];
    total.redirects.push(...r.redirects);
  }
  return total;
}

// For a toast: some pins had been merged into others and were added as those
export function mergedNote(merged: number) {
  return merged === 1
    ? 'That pin was merged into another, so the other one was added.'
    : `${merged} pins were merged into others, so those were added instead.`;
}
