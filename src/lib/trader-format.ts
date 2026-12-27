// The words shown beside a trader's name (client-safe: no database code).
// Shape from src/lib/trader.ts.

export interface TraderSummary {
  id: string;
  name: string | null;
  memberSince: string; // "YYYY-MM"
  completedTrades: number;
}

export function traderDetails(trader: Pick<TraderSummary, 'memberSince' | 'completedTrades'>): string {
  const joined = new Date(`${trader.memberSince}-01T00:00:00Z`).toLocaleDateString(undefined, {
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
  const n = trader.completedTrades;
  return `joined ${joined} · ${n === 0 ? 'no completed trades yet' : n === 1 ? '1 completed trade' : `${n} completed trades`}`;
}
