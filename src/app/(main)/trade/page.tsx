'use client';

import { Suspense, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import Image from 'next/image';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSession } from 'next-auth/react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { GitCompare, Plus, CheckCircle, Clock, TrendingUp, Heart, Sparkles, Users, Inbox, ArrowRightLeft } from 'lucide-react';
import { MakeOfferDialog } from '@/components/trade/make-offer-dialog';
import { OfferStatusBadge, needsMe, type OfferSummary } from '@/components/trade/offer-status';
import { TraderDetails, traderDetails, type TraderSummary } from '@/components/trade/trader-details';
import { toast } from 'sonner';

// Matches the database's TradeListingStatus
type ListingStatus = 'LISTED' | 'PENDING' | 'TRADED';

interface TradeListing {
  id: string;
  status: ListingStatus;
  note: string | null;
  createdAt: string;
  pin: {
    id: string;
    title: string;
    isLimitedEdition: boolean;
    editionSize: number | null;
    photos: Array<{ url: string; alt: string | null }>;
  };
  user: TraderSummary;
}

// One page of GET /api/trade
type ListingCounts = Record<ListingStatus, number>;
interface ListingsPage {
  listings: TradeListing[];
  nextCursor: string | null;
  counts: ListingCounts;
}

async function fetchListings(query: { status?: ListingStatus; cursor?: string; limit?: number }): Promise<ListingsPage> {
  const qs = new URLSearchParams();
  if (query.status) qs.set('status', query.status);
  if (query.cursor) qs.set('cursor', query.cursor);
  if (query.limit) qs.set('limit', String(query.limit));
  const res = await fetch(`/api/trade${qs.size ? `?${qs}` : ''}`);
  if (!res.ok) throw new Error('Failed to fetch trade listings');
  return res.json();
}

// The listing tabs and the status each one asks the server for
const LISTING_TABS = { all: undefined, listed: 'LISTED', pending: 'PENDING', traded: 'TRADED' } as const;
type ListingTab = keyof typeof LISTING_TABS;
const isListingTab = (tab: string): tab is ListingTab => tab in LISTING_TABS;
const listingTabKey = (tab: ListingTab) => ['trade-listings', 'board', tab] as const;

interface Matches {
  haveWhatYouWant: Array<TradeListing & { wantsFromYou: Array<{ id: string; title: string }> }>;
  wantWhatYouHave: Array<{
    listingId: string;
    pin: { id: string; title: string; photoUrl: string | null };
    wantedBy: TraderSummary[];
  }>;
}

const statusConfig: Record<ListingStatus, { label: string; color: string; icon: typeof TrendingUp }> = {
  LISTED: { label: 'Active', color: 'bg-magic-gold text-primary', icon: TrendingUp },
  PENDING: { label: 'Pending', color: 'bg-blue-500 text-white', icon: Clock },
  TRADED: { label: 'Traded', color: 'bg-green-600 text-white', icon: CheckCircle },
};

function PinThumb({ url, alt }: { url?: string | null; alt: string }) {
  return (
    <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-md bg-muted">
      {url && <Image src={url} alt={alt} fill sizes="64px" className="object-cover" />}
    </div>
  );
}

function ListingCard({ listing, mine, children }: { listing: TradeListing; mine: boolean; children?: React.ReactNode }) {
  const [offering, setOffering] = useState(false);
  const status = statusConfig[listing.status];
  const StatusIcon = status.icon;
  return (
    <Card className="border-border bg-card hover:border-magic-gold transition-all">
      <CardHeader>
        <div className="flex items-start gap-4">
          <Link href={`/pins/${listing.pin.id}`}>
            <PinThumb url={listing.pin.photos?.[0]?.url} alt={listing.pin.title} />
          </Link>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle className="text-lg font-heading text-card-foreground">
                <Link href={`/pins/${listing.pin.id}`} className="hover:text-primary">
                  {listing.pin.title}
                </Link>
              </CardTitle>
              <Badge className={status.color}>
                <StatusIcon className="mr-1 h-3 w-3" />
                {status.label}
              </Badge>
              {listing.pin.isLimitedEdition && <Badge className="bg-magic-red text-white">LE</Badge>}
            </div>
            <CardDescription className="mt-1">
              {mine ? 'Your listing' : `Listed by ${listing.user.name || 'a collector'}`}
              {listing.pin.editionSize && (
                <span className="ml-2 font-semibold text-magic-gold">• Edition: {listing.pin.editionSize}</span>
              )}
            </CardDescription>
            {!mine && <TraderDetails trader={listing.user} className="block" />}
            {listing.note && <p className="mt-2 text-sm text-muted-foreground">{listing.note}</p>}
            {children}
          </div>
          {!mine && listing.status === 'LISTED' && (
            <Button
              variant="outline"
              className="shrink-0 border-primary text-primary hover:bg-primary hover:text-primary-foreground"
              onClick={() => setOffering(true)}
            >
              Make Offer
            </Button>
          )}
        </div>
      </CardHeader>
      {offering && (
        <MakeOfferDialog open={offering} onOpenChange={setOffering} toUser={listing.user} preselectGet={[listing.pin.id]} />
      )}
    </Card>
  );
}

function EmptyCard({ icon: Icon, title, children }: { icon: typeof GitCompare; title: string; children: React.ReactNode }) {
  return (
    <Card className="border-border bg-card">
      <CardContent className="py-10 text-center">
        <Icon className="mx-auto h-10 w-10 text-muted-foreground" />
        <h3 className="mt-3 font-semibold text-card-foreground">{title}</h3>
        <div className="mt-2 text-sm text-muted-foreground">{children}</div>
      </CardContent>
    </Card>
  );
}

function ListSkeleton() {
  return (
    <div className="space-y-4">
      {[...Array(3)].map((_, i) => (
        <Card key={i} className="border-border">
          <CardHeader>
            <Skeleton className="h-6 w-3/4" />
            <Skeleton className="h-4 w-1/2" />
          </CardHeader>
        </Card>
      ))}
    </div>
  );
}

function MatchesTab() {
  const { data, isLoading } = useQuery<Matches>({
    queryKey: ['trade-matches'],
    queryFn: async () => {
      const res = await fetch('/api/trade/matches');
      if (!res.ok) throw new Error('Failed to fetch matches');
      return res.json();
    },
  });

  if (isLoading) return <ListSkeleton />;

  return (
    <div className="space-y-8">
      <section className="space-y-3">
        <h2 className="flex items-center gap-2 font-heading text-xl text-primary">
          <Heart className="h-5 w-5" /> They have what you want
        </h2>
        <p className="text-sm text-muted-foreground">Pins on your wishlist that other traders have listed.</p>
        {data && data.haveWhatYouWant.length > 0 ? (
          <div className="space-y-4">
            {data.haveWhatYouWant.map((l) => (
              <ListingCard key={l.id} listing={l} mine={false}>
                {l.wantsFromYou.length > 0 && (
                  <p className="mt-2 flex items-center gap-1 text-sm font-medium text-green-700 dark:text-green-400">
                    <Sparkles className="h-4 w-4" />
                    Great match: they want your {l.wantsFromYou.map((p) => p.title).join(', ')}
                  </p>
                )}
              </ListingCard>
            ))}
          </div>
        ) : (
          <EmptyCard icon={Heart} title="No matches yet">
            Add pins to your wishlist (from a pin&apos;s page or a set&apos;s page). When someone lists one for trade,
            it shows up here.
          </EmptyCard>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="flex items-center gap-2 font-heading text-xl text-primary">
          <Users className="h-5 w-5" /> They want what you have
        </h2>
        <p className="text-sm text-muted-foreground">
          Traders who want pins you&apos;ve listed. Only people who chose to share their wishlist appear here.
        </p>
        {data && data.wantWhatYouHave.length > 0 ? (
          <div className="space-y-4">
            {data.wantWhatYouHave.map((m) => (
              <Card key={m.listingId} className="border-border bg-card">
                <CardHeader>
                  <div className="flex items-start gap-4">
                    <Link href={`/pins/${m.pin.id}`}>
                      <PinThumb url={m.pin.photoUrl} alt={m.pin.title} />
                    </Link>
                    <div className="min-w-0 flex-1">
                      <CardTitle className="text-lg font-heading text-card-foreground">
                        <Link href={`/pins/${m.pin.id}`} className="hover:text-primary">
                          {m.pin.title}
                        </Link>
                      </CardTitle>
                      <CardDescription className="mt-1">
                        Wanted by{' '}
                        {m.wantedBy.map((u) => `${u.name || 'a collector'} (${traderDetails(u)})`).join(', ')}
                      </CardDescription>
                    </div>
                  </div>
                </CardHeader>
              </Card>
            ))}
          </div>
        ) : (
          <EmptyCard icon={Users} title="No one yet">
            List pins you&apos;d trade (open a pin in{' '}
            <Link href="/pins" className="underline">
              My Collection
            </Link>{' '}
            and tap &quot;List for trade&quot;). You can also let others see your wishlist in{' '}
            <Link href="/profile" className="underline">
              Profile
            </Link>
            .
          </EmptyCard>
        )}
      </section>
    </div>
  );
}

function OfferRow({ offer, me }: { offer: OfferSummary; me?: string }) {
  const iSent = offer.fromUser.id === me;
  const otherTrader = iSent ? offer.toUser : offer.fromUser;
  const other = otherTrader.name || 'a collector';
  const titles = (give: boolean) =>
    offer.items.filter((i) => (i.side === 'GIVE') === give).map((i) => i.pin.title).join(', ') || 'nothing yet';
  const youGive = titles(iSent);
  const youGet = titles(!iSent);
  const waiting = needsMe(offer, me);
  return (
    <Link href={`/trade/offers/${offer.id}`} className="block">
      <Card className={`border-border bg-card transition-all hover:border-magic-gold ${waiting ? 'border-magic-gold' : ''}`}>
        <CardHeader>
          <div className="flex flex-wrap items-center gap-2">
            <CardTitle className="text-base">{iSent ? `To ${other}` : `From ${other}`}</CardTitle>
            <OfferStatusBadge status={offer.status} />
            {waiting && <Badge className="bg-magic-red text-white">Needs you</Badge>}
          </div>
          <TraderDetails trader={otherTrader} className="block" />
          <CardDescription className="mt-1 flex flex-wrap items-center gap-1">
            <span>You give: {youGive}</span>
            <ArrowRightLeft className="mx-1 h-3 w-3" />
            <span>You get: {youGet}</span>
          </CardDescription>
        </CardHeader>
      </Card>
    </Link>
  );
}

function OffersTab({ offers, isLoading, me }: { offers?: OfferSummary[]; isLoading: boolean; me?: string }) {
  if (isLoading) return <ListSkeleton />;
  if (!offers || offers.length === 0) {
    return (
      <EmptyCard icon={Inbox} title="No offers yet">
        Find a pin you want on the Matches or All tab and tap &quot;Make Offer&quot;.
      </EmptyCard>
    );
  }
  const waiting = offers.filter((o) => needsMe(o, me));
  const open = offers.filter((o) => !needsMe(o, me) && (o.status === 'PENDING' || o.status === 'ACCEPTED'));
  const past = offers.filter((o) => o.status !== 'PENDING' && o.status !== 'ACCEPTED');
  const group = (title: string, list: OfferSummary[]) =>
    list.length > 0 && (
      <section className="space-y-3">
        <h2 className="font-heading text-xl text-primary">{title}</h2>
        {list.map((o) => (
          <OfferRow key={o.id} offer={o} me={me} />
        ))}
      </section>
    );
  return (
    <div className="space-y-8">
      {group('Needs you', waiting)}
      {group('In progress', open)}
      {group('Past offers', past)}
    </div>
  );
}

// One listing tab: its own pages and its own "Load more". Pages already
// loaded stay on screen if the next one fails.
function ListingsTab({ tab, me }: { tab: ListingTab; me?: string }) {
  const status = LISTING_TABS[tab];
  const { data, isLoading, refetch, fetchNextPage, hasNextPage, isFetchingNextPage, isFetchNextPageError } = useInfiniteQuery({
    queryKey: listingTabKey(tab),
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchListings({ status, cursor: pageParam }),
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });

  if (isLoading) return <ListSkeleton />;
  if (!data) {
    return (
      <EmptyCard icon={GitCompare} title="Couldn't load listings">
        <Button variant="outline" size="sm" onClick={() => refetch()}>
          Try again
        </Button>
      </EmptyCard>
    );
  }
  const listings = data.pages.flatMap((p) => p.listings).filter((l, i, all) => all.findIndex((m) => m.id === l.id) === i);
  if (listings.length === 0) {
    return (
      <EmptyCard icon={GitCompare} title={tab === 'all' ? 'No trades listed yet' : `No ${tabLabel[tab]} trades`}>
        Open a pin in{' '}
        <Link href="/pins" className="underline">
          My Collection
        </Link>{' '}
        and tap &quot;List for trade&quot;.
      </EmptyCard>
    );
  }
  return (
    <div className="space-y-4">
      {listings.map((listing) => (
        <ListingCard key={listing.id} listing={listing} mine={listing.user.id === me} />
      ))}
      {hasNextPage && (
        <div className="flex flex-col items-center gap-2">
          {isFetchNextPageError && <p className="text-sm text-magic-red">Couldn&apos;t load more listings.</p>}
          <Button variant="outline" onClick={() => fetchNextPage()} disabled={isFetchingNextPage}>
            {isFetchingNextPage ? 'Loading…' : isFetchNextPageError ? 'Try again' : 'Load more'}
          </Button>
        </div>
      )}
    </div>
  );
}

const tabLabel: Record<string, string> = { listed: 'active', pending: 'pending', traded: 'traded' };

export default function TradePage() {
  return (
    <Suspense fallback={<ListSkeleton />}>
      <TradeBoard />
    </Suspense>
  );
}

function TradeBoard() {
  const searchParams = useSearchParams();
  const [selectedTab, setSelectedTab] = useState(searchParams.get('tab') === 'offers' ? 'offers' : 'matches');
  const { data: session } = useSession();
  const myId = session?.user?.id;
  const queryClient = useQueryClient();

  // Leaving a listing tab drops its pages and cursor, so coming back starts
  // again from the newest. This runs once the old tab has unmounted
  // (inactive tabs aren't rendered), so nothing is still reading it.
  useEffect(() => {
    const tab = selectedTab;
    return () => {
      if (isListingTab(tab)) queryClient.removeQueries({ queryKey: listingTabKey(tab), exact: true });
    };
  }, [selectedTab, queryClient]);

  // The stat cards: per-status totals (one row is fetched alongside)
  const { data: countsPage } = useQuery({
    queryKey: ['trade-listings', 'counts'],
    queryFn: () => fetchListings({ limit: 1 }),
  });

  const { data: offerData, isLoading: offersLoading } = useQuery<{ offers: OfferSummary[]; needingMe: number }>({
    queryKey: ['offers'],
    refetchInterval: 30_000,
    queryFn: async () => {
      const res = await fetch('/api/offers');
      if (!res.ok) throw new Error('Failed to fetch offers');
      return res.json();
    },
  });

  const counts = countsPage?.counts;
  const stats = {
    total: counts ? counts.LISTED + counts.PENDING + counts.TRADED : 0,
    active: counts?.LISTED ?? 0,
    pending: counts?.PENDING ?? 0,
    traded: counts?.TRADED ?? 0,
  };

  const statCards = [
    { label: 'Total Listings', value: stats.total, icon: GitCompare },
    { label: 'Active', value: stats.active, icon: TrendingUp },
    { label: 'Pending', value: stats.pending, icon: Clock },
    { label: 'Traded', value: stats.traded, icon: CheckCircle },
  ];

  const tabClass = 'data-[state=active]:bg-primary data-[state=active]:text-primary-foreground';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-4xl font-bold text-primary">Trade Board</h1>
          <p className="mt-2 text-muted-foreground">Find trades for your wishlist and list pins you&apos;d swap</p>
        </div>
        <Button asChild className="bg-secondary text-secondary-foreground hover:bg-accent">
          <Link
            href="/pins"
            onClick={() => toast.info('Open a pin you own and tap "List for trade".')}
          >
            <Plus className="mr-2 h-4 w-4" />
            List Pin for Trade
          </Link>
        </Button>
      </div>

      <div className="grid gap-4 grid-cols-2 md:grid-cols-4">
        {statCards.map(({ label, value, icon: Icon }) => (
          <Card key={label} className="border-border bg-card">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
              <CardTitle className="text-sm font-medium text-card-foreground">{label}</CardTitle>
              <Icon className="h-4 w-4 text-magic-gold" />
            </CardHeader>
            <CardContent>
              <div className="text-3xl font-bold text-primary">{value}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Tabs value={selectedTab} onValueChange={setSelectedTab}>
        <TabsList className="flex h-auto flex-wrap bg-card border border-border">
          <TabsTrigger value="matches" className={tabClass}>
            <Sparkles className="mr-1 h-4 w-4" /> Matches
          </TabsTrigger>
          <TabsTrigger value="offers" className={tabClass}>
            <Inbox className="mr-1 h-4 w-4" /> Offers
            {!!offerData?.needingMe && (
              <span className="ml-1 rounded-full bg-magic-red px-1.5 text-xs text-white">{offerData.needingMe}</span>
            )}
          </TabsTrigger>
          <TabsTrigger value="all" className={tabClass}>All</TabsTrigger>
          <TabsTrigger value="listed" className={tabClass}>Active</TabsTrigger>
          <TabsTrigger value="pending" className={tabClass}>Pending</TabsTrigger>
          <TabsTrigger value="traded" className={tabClass}>Traded</TabsTrigger>
        </TabsList>

        <TabsContent value="matches" className="mt-6">
          <MatchesTab />
        </TabsContent>

        <TabsContent value="offers" className="mt-6">
          <OffersTab offers={offerData?.offers} isLoading={offersLoading} me={myId} />
        </TabsContent>

        {(Object.keys(LISTING_TABS) as ListingTab[]).map((tab) => (
          <TabsContent key={tab} value={tab} className="mt-6">
            <ListingsTab tab={tab} me={myId} />
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
