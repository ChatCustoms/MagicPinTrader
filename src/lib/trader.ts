// How a trader appears to other traders. Display names aren't unique, so a
// name alone could be copied by a new account; beside it each trader shows
// the month they joined and how many trades they have completed, which a
// fresh look-alike can't fake. Nothing else about the account (email, exact
// sign-up time, collection) is shared.

import type { Prisma } from '@prisma/client';

export const traderSelect = {
  id: true,
  name: true,
  createdAt: true,
  _count: {
    select: {
      offersSent: { where: { status: 'COMPLETED' } },
      offersReceived: { where: { status: 'COMPLETED' } },
    },
  },
} satisfies Prisma.UserSelect;

export type TraderRow = Prisma.UserGetPayload<{ select: typeof traderSelect }>;

export interface Trader {
  id: string;
  name: string | null;
  memberSince: string; // "YYYY-MM" (UTC), month only
  completedTrades: number;
}

export function presentTrader(user: TraderRow): Trader {
  const d = user.createdAt;
  return {
    id: user.id,
    name: user.name,
    memberSince: `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`,
    completedTrades: user._count.offersSent + user._count.offersReceived,
  };
}
