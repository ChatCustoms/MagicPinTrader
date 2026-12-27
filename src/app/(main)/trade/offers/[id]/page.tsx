'use client';

// One trade offer: what each side gives, what happens next, and the
// two traders' message thread (refreshes every 15 seconds).

import { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowLeft, ArrowRightLeft, CheckCircle2, Send } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Skeleton } from '@/components/ui/skeleton';
import { MakeOfferDialog } from '@/components/trade/make-offer-dialog';
import { OfferStatusBadge, type OfferPinRow, type OfferSummary } from '@/components/trade/offer-status';
import { TraderDetails } from '@/components/trade/trader-details';

interface OfferDetail extends OfferSummary {
  counters: { id: string }[];
  messages: { id: string; body: string; createdAt: string; sender: { id: string; name: string | null } }[];
}

function PinList({ rows, empty }: { rows: OfferPinRow[]; empty: string }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">{empty}</p>;
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.pin.id}>
          <Link href={`/pins/${r.pin.id}`} className="flex items-center gap-3 rounded-md p-1 hover:bg-muted">
            <div className="relative h-14 w-14 shrink-0 overflow-hidden rounded bg-muted">
              {r.pin.photos[0] && <Image src={r.pin.photos[0].url} alt={r.pin.title} fill sizes="56px" className="object-cover" />}
            </div>
            <span className="text-sm font-medium">{r.pin.title}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default function OfferPage() {
  const { id } = useParams<{ id: string }>();
  const { data: session } = useSession();
  const me = session?.user?.id;
  const queryClient = useQueryClient();
  const [message, setMessage] = useState('');
  const [countering, setCountering] = useState(false);

  const { data: offer, isLoading, error } = useQuery<OfferDetail>({
    queryKey: ['offer', id],
    refetchInterval: 15_000,
    queryFn: async () => {
      const res = await fetch(`/api/offers/${id}`);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not load this offer');
      return data;
    },
  });

  const refresh = () => {
    queryClient.invalidateQueries({ queryKey: ['offer', id] });
    queryClient.invalidateQueries({ queryKey: ['offers'] });
    queryClient.invalidateQueries({ queryKey: ['trade-listings'] });
    queryClient.invalidateQueries({ queryKey: ['trade-matches'] });
    queryClient.invalidateQueries({ queryKey: ['collection'] });
  };

  const act = useMutation({
    mutationFn: async (action: 'ACCEPT' | 'DECLINE' | 'CANCEL' | 'CONFIRM') => {
      const res = await fetch(`/api/offers/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Something went wrong');
      return action;
    },
    onSuccess: (action) => {
      refresh();
      toast.success(
        { ACCEPT: 'Offer accepted. Arrange the swap in the messages.', DECLINE: 'Offer declined', CANCEL: 'Offer cancelled', CONFIRM: 'Marked as traded' }[action]
      );
    },
    onError: (e: Error) => {
      refresh();
      toast.error(e.message);
    },
  });

  const send = useMutation({
    mutationFn: async () => {
      const res = await fetch(`/api/offers/${id}/messages`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ body: message }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not send');
    },
    onSuccess: () => {
      setMessage('');
      refresh();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  if (isLoading) return <Skeleton className="h-96 w-full" />;
  if (error || !offer) {
    return (
      <div className="py-12 text-center">
        <p className="text-muted-foreground">{error instanceof Error ? error.message : 'Offer not found'}</p>
        <Button asChild variant="ghost" className="mt-4">
          <Link href="/trade?tab=offers">
            <ArrowLeft className="mr-2 h-4 w-4" /> Back to offers
          </Link>
        </Button>
      </div>
    );
  }

  const iSent = offer.fromUser.id === me;
  const other = iSent ? offer.toUser : offer.fromUser;
  const otherName = other.name || 'the other trader';
  // From my point of view
  const iGive = offer.items.filter((i) => (i.side === 'GIVE') === iSent);
  const iGet = offer.items.filter((i) => (i.side === 'GIVE') !== iSent);
  const myConfirm = iSent ? offer.fromConfirmedAt : offer.toConfirmedAt;
  const theirConfirm = iSent ? offer.toConfirmedAt : offer.fromConfirmedAt;
  const busy = act.isPending;
  const closed = offer.status === 'DECLINED' || offer.status === 'CANCELLED';

  const next: Record<string, string> = {
    PENDING: iSent ? `Waiting for ${otherName} to answer.` : `${otherName} made you an offer. Accept, decline, or counter with a different swap.`,
    ACCEPTED: myConfirm
      ? `You marked this as traded. Waiting for ${otherName} to confirm; then both collections update.`
      : `Agreed! Arrange the swap in the messages. Once you have their pin${iGet.length !== 1 ? 's' : ''}, tap "We traded".`,
    COMPLETED: 'Trade complete. Both collections have been updated.',
    COUNTERED: 'This offer was answered with a counter-offer.',
    DECLINED: 'This offer was declined.',
    CANCELLED: 'This offer was cancelled.',
  };

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Button asChild variant="ghost">
        <Link href="/trade?tab=offers">
          <ArrowLeft className="mr-2 h-4 w-4" /> Back to offers
        </Link>
      </Button>

      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-heading text-3xl font-bold text-primary">
          {iSent ? `Your offer to ${otherName}` : `Offer from ${otherName}`}
        </h1>
        <OfferStatusBadge status={offer.status} />
      </div>
      <p className="text-sm text-muted-foreground">
        {otherName}: <TraderDetails trader={other} />
      </p>
      <p className="text-muted-foreground">{next[offer.status]}</p>

      {offer.status === 'COUNTERED' && offer.counters[0] && (
        <Button asChild variant="outline">
          <Link href={`/trade/offers/${offer.counters[0].id}`}>See the counter-offer</Link>
        </Button>
      )}
      {offer.counterOfId && (
        <p className="text-sm">
          <Link href={`/trade/offers/${offer.counterOfId}`} className="underline">
            See the offer this answers
          </Link>
        </p>
      )}

      <Card className="border-border bg-card">
        <CardContent className="grid gap-6 pt-6 md:grid-cols-[1fr_auto_1fr]">
          <div>
            <h2 className="mb-2 font-semibold">You give</h2>
            <PinList rows={iGive} empty="Nothing yet — see the messages." />
          </div>
          <ArrowRightLeft className="mx-auto hidden h-6 w-6 self-center text-muted-foreground md:block" />
          <div>
            <h2 className="mb-2 font-semibold">You get</h2>
            <PinList rows={iGet} empty="Nothing" />
          </div>
        </CardContent>
      </Card>

      <div className="flex flex-wrap gap-2">
        {offer.status === 'PENDING' && !iSent && (
          <>
            <Button onClick={() => act.mutate('ACCEPT')} disabled={busy}>Accept</Button>
            <Button variant="outline" onClick={() => setCountering(true)} disabled={busy}>Counter-offer</Button>
            <Button variant="outline" onClick={() => act.mutate('DECLINE')} disabled={busy}>Decline</Button>
          </>
        )}
        {offer.status === 'PENDING' && iSent && (
          <Button variant="outline" onClick={() => act.mutate('CANCEL')} disabled={busy}>Cancel offer</Button>
        )}
        {offer.status === 'ACCEPTED' && (
          <>
            {!myConfirm && (
              <Button
                onClick={() => {
                  if (confirm(`Mark as traded? When ${otherName} confirms too, the pins move between your collections.`)) act.mutate('CONFIRM');
                }}
                disabled={busy}
              >
                <CheckCircle2 className="mr-2 h-4 w-4" /> We traded
              </Button>
            )}
            <Button
              variant="outline"
              onClick={() => {
                if (confirm('Cancel this trade? Nothing in either collection will change.')) act.mutate('CANCEL');
              }}
              disabled={busy}
            >
              Cancel trade
            </Button>
          </>
        )}
      </div>
      {offer.status === 'ACCEPTED' && (myConfirm || theirConfirm) && (
        <p className="text-sm text-muted-foreground">
          {myConfirm ? '✓ You confirmed' : '… You haven’t confirmed yet'} · {theirConfirm ? `✓ ${otherName} confirmed` : `… ${otherName} hasn’t confirmed yet`}
        </p>
      )}

      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle className="text-lg">Messages</CardTitle>
          <p className="text-sm text-muted-foreground">
            Only you and {otherName} can read these. Never share passwords; share contact details only if you want to.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          {offer.messages.length === 0 ? (
            <p className="text-sm text-muted-foreground">No messages yet.</p>
          ) : (
            <ul className="space-y-3">
              {offer.messages.map((m) => {
                const mine = m.sender.id === me;
                return (
                  <li key={m.id} className={`flex ${mine ? 'justify-end' : 'justify-start'}`}>
                    <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm ${mine ? 'bg-primary text-primary-foreground' : 'bg-muted'}`}>
                      <p className="whitespace-pre-wrap break-words">{m.body}</p>
                      <p className="mt-1 text-xs opacity-70">
                        {mine ? 'You' : m.sender.name || 'Trader'} · {new Date(m.createdAt).toLocaleString()}
                      </p>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
          {!closed && (
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (message.trim()) send.mutate();
              }}
            >
              <Textarea
                value={message}
                maxLength={1000}
                onChange={(e) => setMessage(e.target.value)}
                placeholder={`Message ${otherName}…`}
                className="min-h-[44px]"
              />
              <Button type="submit" disabled={!message.trim() || send.isPending} aria-label="Send message">
                <Send className="h-4 w-4" />
              </Button>
            </form>
          )}
        </CardContent>
      </Card>

      {countering && (
        <MakeOfferDialog
          open={countering}
          onOpenChange={setCountering}
          toUser={other}
          counterOf={{
            id: offer.id,
            offeredPins: iGet.map((r) => ({ id: r.pin.id, title: r.pin.title, photoUrl: r.pin.photos[0]?.url ?? null })),
          }}
          preselectGet={iGet.map((r) => r.pin.id)}
          preselectGive={iGive.map((r) => r.pin.id)}
        />
      )}
    </div>
  );
}
