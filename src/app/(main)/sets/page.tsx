'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Layers, Search, Plus, Calendar, CheckCircle2, Heart } from 'lucide-react';
import Link from 'next/link';
import { SetProgress } from '@/components/sets/set-progress';

// Shown on sets that aren't published yet (your own submissions; staff see all)
const STATUS_BADGE: Partial<Record<Set['status'], { label: string; className: string }>> = {
  PENDING: { label: 'Pending review', className: 'bg-muted text-foreground' },
  NEEDS_REVISION: { label: 'Needs changes', className: 'bg-magic-gold/20 text-foreground' },
  REJECTED: { label: 'Not approved', className: 'bg-magic-red/15 text-magic-red' },
};

interface Set {
  id: string;
  name: string;
  year: number | null;
  notes: string | null;
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'NEEDS_REVISION' | 'ARCHIVED';
  _count: {
    pins: number; // pins you can see in this set
  };
  ownedCount: number; // of those, how many you own
  wishlistCount: number; // and how many more are on your wishlist
  inMySets: boolean; // on your own list of sets
}

export default function SetsPage() {
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyStarted, setOnlyStarted] = useState(false);
  // My Sets: the sets you keep track of; All sets: every set you can see
  const [view, setView] = useState<'mine' | 'all'>('mine');

  const { data: sets, isLoading } = useQuery<Set[]>({
    queryKey: ['sets'],
    queryFn: async () => {
      const res = await fetch('/api/lookup/sets');
      if (!res.ok) throw new Error('Failed to fetch sets');
      return res.json();
    },
  });

  const viewed = sets?.filter((set) => view === 'all' || set.inMySets);
  const mineCount = sets?.filter((s) => s.inMySets).length ?? 0;
  const filteredSets = viewed?.filter((set) =>
    set.name.toLowerCase().includes(searchQuery.toLowerCase()) &&
    (!onlyStarted || set.ownedCount > 0)
  );
  const completeSets = viewed?.filter((s) => s._count.pins > 0 && s.ownedCount >= s._count.pins).length ?? 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-heading text-4xl font-bold text-primary">{view === 'mine' ? 'My Sets' : 'All Sets'}</h1>
          <p className="mt-2 text-muted-foreground">
            {view === 'mine' ? 'The sets you are collecting, and how far along you are' : 'Every set in the catalog'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline">
            <Link href="/community">Public set pages</Link>
          </Button>
          <Button asChild className="bg-secondary text-secondary-foreground hover:bg-accent">
            <Link href="/sets/new">
              <Plus className="mr-2 h-4 w-4" />
              Submit a Set
            </Link>
          </Button>
        </div>
      </div>

      {/* Search */}
      <div className="flex gap-2" role="group" aria-label="Which sets">
        <Button variant={view === 'mine' ? 'default' : 'outline'} aria-pressed={view === 'mine'} onClick={() => setView('mine')}>
          My Sets{sets && ` (${mineCount})`}
        </Button>
        <Button variant={view === 'all' ? 'default' : 'outline'} aria-pressed={view === 'all'} onClick={() => setView('all')}>
          All sets{sets && ` (${sets.length})`}
        </Button>
      </div>

      <Card className="border-border bg-card">
        <CardContent className="pt-6">
          <div className="relative">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search sets..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10"
            />
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={onlyStarted}
              onChange={(e) => setOnlyStarted(e.target.checked)}
              className="h-4 w-4"
            />
            Only sets I&apos;ve started
          </label>
        </CardContent>
      </Card>

      {/* Stats */}
      <div className="grid gap-4 md:grid-cols-3">
        <Card className="border-border bg-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-card-foreground">Total Sets</CardTitle>
            <Layers className="h-4 w-4 text-magic-gold" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-primary">{viewed?.length || 0}</div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-card-foreground">Total Pins</CardTitle>
            <Layers className="h-4 w-4 text-magic-gold" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-primary">
              {viewed?.reduce((acc, set) => acc + set._count.pins, 0) || 0}
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-card-foreground">Sets You&apos;ve Completed</CardTitle>
            <CheckCircle2 className="h-4 w-4 text-magic-gold" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-primary">{completeSets}</div>
          </CardContent>
        </Card>
      </div>

      {/* Sets Grid */}
      {isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[...Array(6)].map((_, i) => (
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
      ) : filteredSets && filteredSets.length > 0 ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filteredSets.map((set) => (
            <Link href={`/sets/${set.id}`} key={set.id}>
              <Card className="border-border bg-card hover:border-magic-gold hover:shadow-lg transition-all cursor-pointer group">
                <CardHeader>
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <CardTitle className="text-lg font-heading text-card-foreground group-hover:text-primary transition-colors">
                        {set.name}
                      </CardTitle>
                      {view === 'all' && set.inMySets && (
                        <Badge variant="outline" className="mt-1 mr-1">In My Sets</Badge>
                      )}
                      {STATUS_BADGE[set.status] && (
                        <Badge variant="outline" className={`mt-1 ${STATUS_BADGE[set.status]!.className}`}>
                          {STATUS_BADGE[set.status]!.label}
                        </Badge>
                      )}
                      {set.year && (
                        <CardDescription className="mt-1 flex items-center gap-1">
                          <Calendar className="h-3 w-3" />
                          {set.year}
                        </CardDescription>
                      )}
                    </div>
                    <Badge className="bg-magic-gold text-primary font-semibold">
                      {set._count.pins}
                    </Badge>
                  </div>
                  {set._count.pins > 0 && (
                    <SetProgress owned={set.ownedCount} total={set._count.pins} className="mt-3" />
                  )}
                  {set.wishlistCount > 0 && (
                    <p className="mt-1 flex items-center gap-1 text-xs text-muted-foreground">
                      <Heart className="h-3 w-3" />
                      {set.wishlistCount} more on your wishlist
                    </p>
                  )}
                </CardHeader>
                {set.notes && (
                  <CardContent>
                    <p className="text-sm text-muted-foreground line-clamp-2">
                      {set.notes}
                    </p>
                  </CardContent>
                )}
              </Card>
            </Link>
          ))}
        </div>
      ) : (
        <Card className="border-border bg-card">
          <CardContent className="py-12 text-center">
            <Layers className="mx-auto h-12 w-12 text-muted-foreground" />
            <h3 className="mt-4 text-lg font-semibold text-card-foreground">
              {view === 'mine' && !searchQuery && !onlyStarted ? 'No sets in My Sets yet' : 'No sets found'}
            </h3>
            <p className="mt-2 text-sm text-muted-foreground">
              {searchQuery || onlyStarted
                ? 'Try adjusting your search terms'
                : view === 'mine'
                  ? 'Open any set and tap \u201cAdd to My Sets\u201d to keep track of it here.'
                  : 'Know a set that isn\u2019t here yet? Submit it.'}
            </p>
            {view === 'mine' && !searchQuery && !onlyStarted && (
              <Button className="mt-4" onClick={() => setView('all')}>
                Show all sets
              </Button>
            )}
            {view === 'all' && !searchQuery && (
              <Button asChild className="mt-4 bg-secondary text-secondary-foreground hover:bg-accent">
                <Link href="/sets/new">
                  <Plus className="mr-2 h-4 w-4" />
                  Submit a Set
                </Link>
              </Button>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
