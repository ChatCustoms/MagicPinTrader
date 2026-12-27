// The month a trader joined and their completed trades, shown beside their
// name. Display names aren't unique; these help tell a long-standing trader
// from a new account using the same name.

import { traderDetails, type TraderSummary } from '@/lib/trader-format';

export { traderDetails, type TraderSummary };

export function TraderDetails({ trader, className = '' }: { trader: TraderSummary; className?: string }) {
  return <span className={`text-xs text-muted-foreground ${className}`}>{traderDetails(trader)}</span>;
}
