'use client';

import { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { useQuery } from '@tanstack/react-query';
import { useSession } from 'next-auth/react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { GitCompare, Plus, CheckCircle, Clock, TrendingUp, Heart, Sparkles, Users } from 'lucide-react';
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
  user: { id: string; name: string | null };
}

interface Matches {
  haveWhatYouWant: Array<TradeListing & { wantsFromYou: Array<{ id: string; title: string }> }>;
  wantWhatYouHave: Array<{
    listingId: string;
    pin: { id: string; title: string; photoUrl: string | null };
    wantedBy: Array<{ id: string; name: string | null }>;
  }>;
}

const statusConfig: Record<ListingStatus, { label: string; color: string; icon: typeof TrendingUp }> = {
  LISTED: { label: 'Active', color: 'bg-magic-gold text-primary', icon: TrendingUp },
  PENDING: { label: 'Pending', color: 'bg-blue-500 text-white', icon: Clock },
  TRADED: { label: 'Traded', color: 'bg-green-600 text-white', icon: CheckCircle },
};

const offersSoon = () => toast.info('Trade offers are coming in the next update.');

function PinThumb({ url, alt }: { url?: string | null; alt: string }) {
  return (
    <div className="relative h-16 w-16 shrink-0 overflow-hidden rounded-md bg-muted">
      {url && <Image src={url} alt={alt} fill sizes="64px" className="object-cover" />}
    </div>
  );
}

function ListingCard({ listing, mine, children }: { listing: TradeListing; mine: boolean; children?: React.ReactNode }) {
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
            {listing.note && <p className="mt-2 text-sm text-muted-foreground">{listing.note}</p>}
            {children}
          </div>
          {!mine && listing.status === 'LISTED' && (
            <Button
              variant="outline"
              className="shrink-0 border-primary text-primary hover:bg-primary hover:text-primary-foreground"
              onClick={offersSoon}
            >
              Make Offer
            </Button>
          )}
        </div>
      </CardHeader>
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
                        Wanted by {m.wantedBy.map((u) => u.name || 'a collector').join(', ')}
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

export default function TradePage() {
  const [selectedTab, setSelectedTab] = useState('matches');
  const { data: session } = useSession();
  const myId = session?.user?.id;

  const { data: listings, isLoading } = useQuery<TradeListing[]>({
    queryKey: ['trade-listings'],
    queryFn: async () => {
      const res = await fetch('/api/trade');
      if (!res.ok) throw new Error('Failed to fetch trade listings');
      return res.json();
    },
  });

  const filteredListings = listings?.filter((listing) => selectedTab === 'all' || listing.status === selectedTab.toUpperCase());

  const stats = {
    total: listings?.length || 0,
    active: listings?.filter((l) => l.status === 'LISTED').length || 0,
    pending: listings?.filter((l) => l.status === 'PENDING').length || 0,
    traded: listings?.filter((l) => l.status === 'TRADED').length || 0,
  };

  const statCards = [
    { label: 'Total Listings', value: stats.total, icon: GitCompare },
    { label: 'Active', value: stats.active, icon: TrendingUp },
    { label: 'Pending', value: stats.pending, icon: Clock },
    { label: 'Traded', value: stats.traded, icon: CheckCircle },
  ];

  const tabClass = 'data-[state=active]:bg-primary data-[state=active]:text-primary-foreground';
  const tabLabel: Record<string, string> = { listed: 'active', pending: 'pending', traded: 'traded' };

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
          <TabsTrigger value="all" className={tabClass}>All</TabsTrigger>
          <TabsTrigger value="listed" className={tabClass}>Active</TabsTrigger>
          <TabsTrigger value="pending" className={tabClass}>Pending</TabsTrigger>
          <TabsTrigger value="traded" className={tabClass}>Traded</TabsTrigger>
        </TabsList>

        <TabsContent value="matches" className="mt-6">
          <MatchesTab />
        </TabsContent>

        {['all', 'listed', 'pending', 'traded'].map((tab) => (
          <TabsContent key={tab} value={tab} className="mt-6">
            {isLoading ? (
              <ListSkeleton />
            ) : filteredListings && filteredListings.length > 0 ? (
              <div className="space-y-4">
                {filteredListings.map((listing) => (
                  <ListingCard key={listing.id} listing={listing} mine={listing.user.id === myId} />
                ))}
              </div>
            ) : (
              <EmptyCard icon={GitCompare} title={tab === 'all' ? 'No trades listed yet' : `No ${tabLabel[tab]} trades`}>
                Open a pin in{' '}
                <Link href="/pins" className="underline">
                  My Collection
                </Link>{' '}
                and tap &quot;List for trade&quot;.
              </EmptyCard>
            )}
          </TabsContent>
        ))}
      </Tabs>
    </div>
  );
}
