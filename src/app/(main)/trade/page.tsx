'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { GitCompare, Plus, CheckCircle, XCircle, Clock, TrendingUp } from 'lucide-react';
import { toast } from 'sonner';

interface TradeListing {
  id: string;
  status: 'LISTED' | 'PENDING' | 'COMPLETED' | 'CANCELLED';
  note: string | null;
  createdAt: string;
  pin: {
    id: string;
    title: string;
    isLimitedEdition: boolean;
    editionSize: number | null;
  };
  user: {
    name: string | null;
    email: string;
  };
}

const statusConfig = {
  LISTED: {
    label: 'Active',
    color: 'bg-magic-gold text-primary',
    icon: TrendingUp,
  },
  PENDING: {
    label: 'Pending',
    color: 'bg-blue-500 text-white',
    icon: Clock,
  },
  COMPLETED: {
    label: 'Completed',
    color: 'bg-green-500 text-white',
    icon: CheckCircle,
  },
  CANCELLED: {
    label: 'Cancelled',
    color: 'bg-magic-red text-white',
    icon: XCircle,
  },
};

export default function TradePage() {
  const [selectedTab, setSelectedTab] = useState('all');

  const { data: listings, isLoading } = useQuery<TradeListing[]>({
    queryKey: ['trade-listings'],
    queryFn: async () => {
      const res = await fetch('/api/trade');
      if (!res.ok) throw new Error('Failed to fetch trade listings');
      return res.json();
    },
  });

  const filteredListings = listings?.filter((listing) => {
    if (selectedTab === 'all') return true;
    return listing.status === selectedTab.toUpperCase();
  });

  const stats = {
    total: listings?.length || 0,
    active: listings?.filter((l) => l.status === 'LISTED').length || 0,
    pending: listings?.filter((l) => l.status === 'PENDING').length || 0,
    completed: listings?.filter((l) => l.status === 'COMPLETED').length || 0,
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-heading text-4xl font-bold text-primary">Trade Board</h1>
          <p className="mt-2 text-muted-foreground">
            List pins for trade and browse available trades
          </p>
        </div>
        <Button
          className="bg-secondary text-secondary-foreground hover:bg-accent"
          onClick={() => toast.info('Feature coming soon! Stay tuned.')}
        >
          <Plus className="mr-2 h-4 w-4" />
          List Pin for Trade
        </Button>
      </div>

      {/* Stats */}
      <div className="grid gap-4 md:grid-cols-4">
        <Card className="border-border bg-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-card-foreground">
              Total Listings
            </CardTitle>
            <GitCompare className="h-4 w-4 text-magic-gold" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-primary">{stats.total}</div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-card-foreground">Active</CardTitle>
            <TrendingUp className="h-4 w-4 text-magic-gold" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-primary">{stats.active}</div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-card-foreground">Pending</CardTitle>
            <Clock className="h-4 w-4 text-magic-gold" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-primary">{stats.pending}</div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-card-foreground">Completed</CardTitle>
            <CheckCircle className="h-4 w-4 text-magic-gold" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-primary">{stats.completed}</div>
          </CardContent>
        </Card>
      </div>

      {/* Tabs */}
      <Tabs value={selectedTab} onValueChange={setSelectedTab}>
        <TabsList className="bg-card border border-border">
          <TabsTrigger value="all" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
            All Trades
          </TabsTrigger>
          <TabsTrigger value="listed" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
            Active
          </TabsTrigger>
          <TabsTrigger value="pending" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
            Pending
          </TabsTrigger>
          <TabsTrigger value="completed" className="data-[state=active]:bg-primary data-[state=active]:text-primary-foreground">
            Completed
          </TabsTrigger>
        </TabsList>

        <TabsContent value={selectedTab} className="mt-6">
          {isLoading ? (
            <div className="space-y-4">
              {[...Array(3)].map((_, i) => (
                <Card key={i} className="border-border">
                  <CardHeader>
                    <Skeleton className="h-6 w-3/4" />
                    <Skeleton className="h-4 w-1/2" />
                  </CardHeader>
                  <CardContent>
                    <Skeleton className="h-4 w-full" />
                  </CardContent>
                </Card>
              ))}
            </div>
          ) : filteredListings && filteredListings.length > 0 ? (
            <div className="space-y-4">
              {filteredListings.map((listing) => {
                const StatusIcon = statusConfig[listing.status].icon;
                return (
                  <Card
                    key={listing.id}
                    className="border-border bg-card hover:border-magic-gold hover:shadow-lg transition-all"
                  >
                    <CardHeader>
                      <div className="flex items-start justify-between">
                        <div className="flex-1">
                          <div className="flex items-center gap-3">
                            <CardTitle className="text-xl font-heading text-card-foreground">
                              {listing.pin.title}
                            </CardTitle>
                            <Badge className={statusConfig[listing.status].color}>
                              <StatusIcon className="mr-1 h-3 w-3" />
                              {statusConfig[listing.status].label}
                            </Badge>
                            {listing.pin.isLimitedEdition && (
                              <Badge className="bg-magic-red text-white">LE</Badge>
                            )}
                          </div>
                          <CardDescription className="mt-2">
                            Listed by {listing.user.name || listing.user.email}
                            {listing.pin.editionSize && (
                              <span className="ml-2 text-magic-gold font-semibold">
                                • Edition: {listing.pin.editionSize}
                              </span>
                            )}
                          </CardDescription>
                        </div>
                        <Button
                          variant="outline"
                          className="border-primary text-primary hover:bg-primary hover:text-primary-foreground"
                          onClick={() => toast.info('Feature coming soon! Stay tuned.')}
                        >
                          Make Offer
                        </Button>
                      </div>
                    </CardHeader>
                    {listing.note && (
                      <CardContent>
                        <p className="text-sm text-muted-foreground">{listing.note}</p>
                      </CardContent>
                    )}
                  </Card>
                );
              })}
            </div>
          ) : (
            <Card className="border-border bg-card">
              <CardContent className="py-12 text-center">
                <GitCompare className="mx-auto h-12 w-12 text-muted-foreground" />
                <h3 className="mt-4 text-lg font-semibold text-card-foreground">
                  No {selectedTab !== 'all' && selectedTab} trades found
                </h3>
                <p className="mt-2 text-sm text-muted-foreground">
                  {selectedTab === 'all'
                    ? 'Get started by listing a pin for trade'
                    : `No ${selectedTab} trades at the moment`}
                </p>
                <Button
                  className="mt-4 bg-secondary text-secondary-foreground hover:bg-accent"
                  onClick={() => toast.info('Feature coming soon! Stay tuned.')}
                >
                  <Plus className="mr-2 h-4 w-4" />
                  List Pin for Trade
                </Button>
              </CardContent>
            </Card>
          )}
        </TabsContent>
      </Tabs>
    </div>
  );
}
