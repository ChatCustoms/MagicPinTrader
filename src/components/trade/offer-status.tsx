// Labels and colours for trade offer statuses, and the shape the offer APIs return

import { Badge } from '@/components/ui/badge';
import type { TraderSummary } from '@/components/trade/trader-details';

export type OfferStatus = 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'COUNTERED' | 'CANCELLED' | 'COMPLETED';

export interface OfferPinRow {
  side: 'GIVE' | 'GET';
  pin: { id: string; title: string; photos: { url: string }[] };
}

export interface OfferSummary {
  id: string;
  status: OfferStatus;
  counterOfId: string | null;
  createdAt: string;
  updatedAt: string;
  fromConfirmedAt: string | null;
  toConfirmedAt: string | null;
  completedAt: string | null;
  fromUser: TraderSummary;
  toUser: TraderSummary;
  items: OfferPinRow[];
}

const STATUS: Record<OfferStatus, { label: string; className: string }> = {
  PENDING: { label: 'Waiting for answer', className: 'bg-magic-gold text-primary' },
  ACCEPTED: { label: 'Accepted', className: 'bg-blue-600 text-white' },
  COMPLETED: { label: 'Traded', className: 'bg-green-600 text-white' },
  COUNTERED: { label: 'Countered', className: 'bg-muted text-foreground' },
  DECLINED: { label: 'Declined', className: 'bg-muted text-foreground' },
  CANCELLED: { label: 'Cancelled', className: 'bg-muted text-foreground' },
};

export function OfferStatusBadge({ status }: { status: OfferStatus }) {
  return <Badge className={STATUS[status].className}>{STATUS[status].label}</Badge>;
}

// Does this offer wait for something from me?
export function needsMe(offer: OfferSummary, me: string | undefined) {
  if (!me) return false;
  if (offer.status === 'PENDING') return offer.toUser.id === me;
  if (offer.status === 'ACCEPTED') return offer.fromUser.id === me ? !offer.fromConfirmedAt : !offer.toConfirmedAt;
  return false;
}
