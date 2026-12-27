'use client';

// "Make an offer" (and counter-offer) dialog.
// Left: pins of theirs you'd like (their trade listings; in a counter-offer
// also the pins they offered you). Right: pins of yours you'd give.
// Up to 5 on each side, plus an optional message.

import { useState } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Check, Search } from 'lucide-react';
import { traderDetails, type TraderSummary } from '@/components/trade/trader-details';

const MAX = 5;

export interface OfferPin {
  id: string;
  title: string;
  photoUrl: string | null;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // A trader from a listing or offer (memberSince/completedTrades shown when given)
  toUser: { id: string; name: string | null } & Partial<Pick<TraderSummary, 'memberSince' | 'completedTrades'>>;
  preselectGet?: string[];
  preselectGive?: string[];
  // Counter-offer: the offer being answered and the pins its sender offered
  counterOf?: { id: string; offeredPins: OfferPin[] };
}

function PinTile({ pin, selected, onToggle, disabled }: { pin: OfferPin; selected: boolean; onToggle: () => void; disabled: boolean }) {
  return (
    <button
      type="button"
      onClick={onToggle}
      disabled={disabled && !selected}
      aria-pressed={selected}
      className={`relative flex items-center gap-2 rounded-lg border p-2 text-left text-sm transition-colors disabled:opacity-40 ${
        selected ? 'border-magic-gold bg-magic-gold/10' : 'border-border hover:border-magic-gold/50'
      }`}
    >
      <div className="relative h-12 w-12 shrink-0 overflow-hidden rounded bg-muted">
        {pin.photoUrl && <Image src={pin.photoUrl} alt={pin.title} fill sizes="48px" className="object-cover" />}
      </div>
      <span className="line-clamp-2 flex-1">{pin.title}</span>
      {selected && <Check className="h-4 w-4 shrink-0 text-magic-gold" />}
    </button>
  );
}

export function MakeOfferDialog({ open, onOpenChange, toUser, preselectGet = [], preselectGive = [], counterOf }: Props) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const [get, setGet] = useState<string[]>(preselectGet);
  const [give, setGive] = useState<string[]>(preselectGive);
  const [message, setMessage] = useState('');
  const [search, setSearch] = useState('');

  // Their active trade listings
  const { data: theirListings, isLoading: loadingTheirs } = useQuery<OfferPin[]>({
    queryKey: ['trade-listings', 'user', toUser.id],
    enabled: open,
    queryFn: async () => {
      // Their newest 100 active listings (one page); at most MAX are picked
      const res = await fetch(`/api/trade?status=LISTED&userId=${encodeURIComponent(toUser.id)}&limit=100`);
      if (!res.ok) throw new Error('Failed to load their listings');
      const { listings: rows }: { listings: { pin: { id: string; title: string; photos?: { url: string }[] } }[] } = await res.json();
      return rows.map((r) => ({ id: r.pin.id, title: r.pin.title, photoUrl: r.pin.photos?.[0]?.url ?? null }));
    },
  });

  // My owned pins (searchable)
  const { data: mine, isLoading: loadingMine } = useQuery<OfferPin[]>({
    queryKey: ['collection', 'offer-picker', search],
    enabled: open,
    queryFn: async () => {
      const qs = new URLSearchParams({ kind: 'OWNED', limit: '100', ...(search && { search }) });
      const res = await fetch(`/api/collection?${qs}`);
      if (!res.ok) throw new Error('Failed to load your collection');
      const data: { items: { pin: { id: string; title: string; status: string; photos?: { url: string }[] } }[] } = await res.json();
      return data.items
        .filter((i) => i.pin.status === 'APPROVED')
        .map((i) => ({ id: i.pin.id, title: i.pin.title, photoUrl: i.pin.photos?.[0]?.url ?? null }));
    },
  });

  // Theirs: listings plus (counter-offer) what they offered, without repeats
  const theirs: OfferPin[] = [...(counterOf?.offeredPins ?? []), ...(theirListings ?? [])].filter(
    (p, i, all) => all.findIndex((q) => q.id === p.id) === i
  );

  const toggle = (list: string[], set: (v: string[]) => void, id: string) =>
    set(list.includes(id) ? list.filter((x) => x !== id) : list.length < MAX ? [...list, id] : list);

  const send = useMutation({
    mutationFn: async () => {
      const res = await fetch('/api/offers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          toUserId: toUser.id,
          getPinIds: get,
          givePinIds: give,
          ...(message.trim() && { message: message.trim() }),
          ...(counterOf && { counterOfId: counterOf.id }),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not send the offer');
      return data as { id: string };
    },
    onSuccess: ({ id }) => {
      queryClient.invalidateQueries({ queryKey: ['offers'] });
      if (counterOf) queryClient.invalidateQueries({ queryKey: ['offer', counterOf.id] });
      toast.success(counterOf ? 'Counter-offer sent' : 'Offer sent');
      onOpenChange(false);
      router.push(`/trade/offers/${id}`);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const name = toUser.name || 'this trader';
  const canSend = get.length > 0 && (give.length > 0 || message.trim().length > 0) && !send.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{counterOf ? `Counter-offer to ${name}` : `Make an offer to ${name}`}</DialogTitle>
          {toUser.memberSince !== undefined && toUser.completedTrades !== undefined && (
            <p className="text-xs text-muted-foreground">
              {name}: {traderDetails({ memberSince: toUser.memberSince, completedTrades: toUser.completedTrades })}
            </p>
          )}
          <DialogDescription>
            Pick up to {MAX} of their pins and up to {MAX} of yours. Your email is never shown; arrange the swap in the
            offer&apos;s messages.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-6 md:grid-cols-2">
          <section className="space-y-2">
            <h3 className="font-semibold">You&apos;d like ({get.length}/{MAX})</h3>
            {loadingTheirs ? (
              <p className="text-sm text-muted-foreground">Loading…</p>
            ) : theirs.length === 0 ? (
              <p className="text-sm text-muted-foreground">{name} has no pins listed for trade right now.</p>
            ) : (
              <div className="grid gap-2">
                {theirs.map((p) => (
                  <PinTile key={p.id} pin={p} selected={get.includes(p.id)} disabled={get.length >= MAX} onToggle={() => toggle(get, setGet, p.id)} />
                ))}
              </div>
            )}
          </section>

          <section className="space-y-2">
            <h3 className="font-semibold">You&apos;d give ({give.length}/{MAX})</h3>
            <div className="relative">
              <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <Input placeholder="Search your pins…" value={search} onChange={(e) => setSearch(e.target.value)} className="pl-10" />
            </div>
            {loadingMine ? (
              <p className="text-sm text-muted-foreground">Loading…</p>
            ) : !mine || mine.length === 0 ? (
              <p className="text-sm text-muted-foreground">{search ? 'No pins match.' : 'Your collection is empty.'}</p>
            ) : (
              <div className="grid max-h-80 gap-2 overflow-y-auto">
                {mine.map((p) => (
                  <PinTile key={p.id} pin={p} selected={give.includes(p.id)} disabled={give.length >= MAX} onToggle={() => toggle(give, setGive, p.id)} />
                ))}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              Not sure what to offer? Leave this empty and ask in the message what they&apos;d like.
            </p>
          </section>
        </div>

        <div className="space-y-2">
          <label htmlFor="offer-message" className="font-semibold">
            Message {give.length === 0 ? '(needed when you offer nothing yet)' : '(optional)'}
          </label>
          <Textarea
            id="offer-message"
            value={message}
            maxLength={1000}
            onChange={(e) => setMessage(e.target.value)}
            placeholder="Hi! Would you swap for…"
          />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => send.mutate()} disabled={!canSend}>
            {send.isPending ? 'Sending…' : counterOf ? 'Send counter-offer' : 'Send offer'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
