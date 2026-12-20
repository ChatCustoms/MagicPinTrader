// Browser helper: add catalog pins to my collection or wishlist through
// POST /api/collection/bulk, 100 pins per request (the endpoint's limit).
// OWNED takes pins off the wishlist; WISHLIST skips pins already owned.

export interface CollectResult {
  added: number;
  already: number;
  owned: number; // WISHLIST only: skipped because already owned
  unavailable: number;
}

export async function collectPins(kind: 'OWNED' | 'WISHLIST', pinIds: string[]): Promise<CollectResult> {
  const total: CollectResult = { added: 0, already: 0, owned: 0, unavailable: 0 };
  for (let i = 0; i < pinIds.length; i += 100) {
    const res = await fetch('/api/collection/bulk', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind, pinIds: pinIds.slice(i, i + 100) }),
    });
    if (!res.ok) throw new Error(kind === 'OWNED' ? 'Could not add to your collection' : 'Could not add to your wishlist');
    const r = (await res.json()) as CollectResult;
    for (const k of Object.keys(total) as (keyof CollectResult)[]) total[k] += r[k];
  }
  return total;
}
