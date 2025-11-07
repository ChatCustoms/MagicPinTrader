'use client';

import { usePins, useTradeListings } from '@/lib/api-hooks';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Pin, Layers, GitCompare, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';

export default function DashboardPage() {
  const { data: pinsData, isLoading: pinsLoading } = usePins({ limit: 6 });
  const { data: allPinsData } = usePins({ limit: 1000 }); // For stats
  const { data: tradeData } = useTradeListings({ status: 'LISTED' });

  const pins = pinsData?.pins || [];
  const allPins = allPinsData?.pins || [];
  const tradeListings = tradeData || [];

  const stats = {
    totalPins: allPins.length,
    limitedEdition: allPins.filter((p: any) => p.isLimitedEdition).length,
    activeListings: tradeListings.length,
    setsCount: new Set(
      allPins.flatMap((p: any) => p.sets.map((s: any) => s.setId))
    ).size,
  };

  const lePercentage = stats.totalPins > 0
    ? Math.round((stats.limitedEdition / stats.totalPins) * 100)
    : 0;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-3xl font-bold tracking-tight">Dashboard</h1>
        <p className="text-muted-foreground">
          Welcome to your pin collection
        </p>
      </div>

      {/* Stats Grid */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Total Pins
            </CardTitle>
            <Pin className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.totalPins}</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Limited Edition
            </CardTitle>
            <Sparkles className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.limitedEdition}</div>
            <p className="text-xs text-muted-foreground">
              {lePercentage}% of collection
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Sets
            </CardTitle>
            <Layers className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.setsCount}</div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">
              Active Trades
            </CardTitle>
            <GitCompare className="h-4 w-4 text-muted-foreground" />
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold">{stats.activeListings}</div>
          </CardContent>
        </Card>
      </div>

      {/* Recent Pins */}
      <div>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-2xl font-bold">Recent Pins</h2>
          <Button asChild variant="outline">
            <Link href="/pins">View All</Link>
          </Button>
        </div>

        {pinsLoading ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[...Array(6)].map((_, i) => (
              <Card key={i}>
                <CardHeader>
                  <Skeleton className="h-48 w-full" />
                </CardHeader>
                <CardContent>
                  <Skeleton className="mb-2 h-4 w-3/4" />
                  <Skeleton className="h-3 w-1/2" />
                </CardContent>
              </Card>
            ))}
          </div>
        ) : pins.length === 0 ? (
          <Card>
            <CardContent className="flex flex-col items-center justify-center py-12">
              <Pin className="mb-4 h-12 w-12 text-muted-foreground" />
              <p className="mb-2 text-lg font-medium">No pins yet</p>
              <p className="mb-4 text-sm text-muted-foreground">
                Start building your collection
              </p>
              <Button asChild>
                <Link href="/pins/new">Add Your First Pin</Link>
              </Button>
            </CardContent>
          </Card>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {pins.map((pin: any) => (
              <Link key={pin.id} href={`/pins/${pin.id}`}>
                <Card className="overflow-hidden transition-shadow hover:shadow-lg">
                  {pin.photos[0] ? (
                    <div className="relative h-48 w-full overflow-hidden bg-muted">
                      <img
                        src={pin.photos[0].url}
                        alt={pin.title}
                        className="h-full w-full object-cover transition-transform hover:scale-105"
                      />
                    </div>
                  ) : (
                    <div className="flex h-48 items-center justify-center bg-muted">
                      <Pin className="h-12 w-12 text-muted-foreground" />
                    </div>
                  )}
                  <CardHeader>
                    <CardTitle className="line-clamp-2 text-base">
                      {pin.title}
                    </CardTitle>
                    <div className="flex flex-wrap gap-1">
                      {pin.isLimitedEdition && (
                        <Badge variant="secondary" className="text-xs">
                          LE {pin.editionSize || ''}
                        </Badge>
                      )}
                      {pin.releaseYear && (
                        <Badge variant="outline" className="text-xs">
                          {pin.releaseYear}
                        </Badge>
                      )}
                    </div>
                  </CardHeader>
                </Card>
              </Link>
            ))}
          </div>
        )}
      </div>

      {/* Quick Actions */}
      <div>
        <h2 className="mb-4 text-2xl font-bold">Quick Actions</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <Button asChild variant="outline" className="h-24 flex-col">
            <Link href="/pins/new">
              <Pin className="mb-2 h-6 w-6" />
              Add Pin
            </Link>
          </Button>
          <Button asChild variant="outline" className="h-24 flex-col">
            <Link href="/import">
              <svg
                className="mb-2 h-6 w-6"
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M7 16a4 4 0 01-.88-7.903A5 5 0 1115.9 6L16 6a5 5 0 011 9.9M15 13l-3-3m0 0l-3 3m3-3v12"
                />
              </svg>
              Import CSV
            </Link>
          </Button>
          <Button asChild variant="outline" className="h-24 flex-col">
            <Link href="/trade">
              <GitCompare className="mb-2 h-6 w-6" />
              Trade Board
            </Link>
          </Button>
          <Button asChild variant="outline" className="h-24 flex-col">
            <Link href="/sets">
              <Layers className="mb-2 h-6 w-6" />
              View Sets
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
