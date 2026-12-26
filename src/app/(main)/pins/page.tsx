'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useCollection } from '@/lib/api-hooks';
import { PinCard } from '@/components/pins/pin-card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { isUnnamedPin } from '@/lib/unnamed-pin';
import { Skeleton } from '@/components/ui/skeleton';
import { Plus, Pin, Search } from 'lucide-react';

type Kind = 'OWNED' | 'WISHLIST';

// My collection: the pins I own (or want). Private to me.
export default function MyCollectionPage() {
  const [kind, setKind] = useState<Kind>('OWNED');
  const [searchInput, setSearchInput] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  // Search after the user pauses typing
  useEffect(() => {
    const t = setTimeout(() => {
      setSearch(searchInput.trim());
      setPage(1);
    }, 300);
    return () => clearTimeout(t);
  }, [searchInput]);

  const { data, isLoading } = useCollection({ kind, search, page });
  const items = data?.items || [];
  const pagination = data?.pagination;

  const switchKind = (k: Kind) => {
    setKind(k);
    setPage(1);
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-4xl font-bold text-primary">My Collection</h1>
          <p className="text-muted-foreground mt-2">
            {pagination
              ? `${pagination.total} pin${pagination.total !== 1 ? 's' : ''} ${kind === 'OWNED' ? 'owned' : 'on your wishlist'}`
              : 'Only you can see your collection'}
          </p>
        </div>
        <div className="flex gap-2">
          <Button asChild variant="outline" className="border-primary text-primary">
            <Link href="/catalog">Browse Catalog</Link>
          </Button>
          <Button asChild className="bg-secondary text-secondary-foreground hover:bg-accent">
            <Link href="/pins/new">
              <Plus className="mr-2 h-4 w-4" />
              Add Pin
            </Link>
          </Button>
        </div>
      </div>

      {/* Owned / Wishlist + search */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="inline-flex rounded-md border border-border p-1" role="tablist">
          {(['OWNED', 'WISHLIST'] as Kind[]).map((k) => (
            <button
              key={k}
              type="button"
              role="tab"
              aria-selected={kind === k}
              onClick={() => switchKind(k)}
              className={`rounded px-4 py-1.5 text-sm font-medium transition-colors ${
                kind === k ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-primary'
              }`}
            >
              {k === 'OWNED' ? 'Owned' : 'Wishlist'}
            </button>
          ))}
        </div>
        <div className="relative flex-1 min-w-[200px] max-w-sm">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search my pins..."
            className="pl-9"
          />
        </div>
      </div>

      {isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {[...Array(8)].map((_, i) => (
            <div key={i} className="space-y-3">
              <Skeleton className="aspect-square w-full" />
              <Skeleton className="h-4 w-3/4" />
              <Skeleton className="h-3 w-1/2" />
            </div>
          ))}
        </div>
      ) : items.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-border bg-card py-16">
          <Pin className="mb-4 h-16 w-16 text-muted-foreground" />
          <h3 className="mb-2 text-xl font-heading font-bold text-card-foreground">
            {search ? 'No matching pins' : kind === 'OWNED' ? 'Your collection is empty' : 'Your wishlist is empty'}
          </h3>
          <p className="mb-6 text-sm text-muted-foreground">
            {search
              ? 'Try a different search'
              : 'Find a pin in the catalog and add it, or add a new pin'}
          </p>
          <div className="flex gap-2">
            <Button asChild variant="outline" className="border-primary text-primary">
              <Link href="/catalog">Browse Catalog</Link>
            </Button>
            <Button asChild className="bg-secondary text-secondary-foreground hover:bg-accent">
              <Link href="/pins/new">
                <Plus className="mr-2 h-4 w-4" />
                Add Pin
              </Link>
            </Button>
          </div>
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {items.map((item: any) => (
              <PinCard
                key={item.id}
                pin={item.pin}
                badges={
                  <>
                    {item.quantity > 1 && <Badge variant="outline" className="text-xs">×{item.quantity}</Badge>}
                    {item.tradeListings?.length > 0 && (
                      <Badge variant="outline" className="text-xs">Listed for trade</Badge>
                    )}
                    {item.pin.status !== 'APPROVED' && (
                      <Badge variant="outline" className="text-xs">{item.pin.status === 'REJECTED' ? 'Rejected' : 'Pending review'}</Badge>
                    )}
                    {isUnnamedPin(item.pin.title) && (
                      <Badge className="bg-amber-500 text-white text-xs">Needs a name</Badge>
                    )}
                  </>
                }
              />
            ))}
          </div>

          {pagination && pagination.totalPages > 1 && (
            <div className="flex items-center justify-center gap-4 pt-4">
              <Button
                variant="outline"
                disabled={pagination.page === 1}
                onClick={() => setPage(pagination.page - 1)}
                className="border-primary text-primary hover:bg-primary hover:text-primary-foreground disabled:opacity-50"
              >
                Previous
              </Button>
              <span className="text-sm font-medium text-card-foreground">
                Page {pagination.page} of {pagination.totalPages}
              </span>
              <Button
                variant="outline"
                disabled={pagination.page === pagination.totalPages}
                onClick={() => setPage(pagination.page + 1)}
                className="border-primary text-primary hover:bg-primary hover:text-primary-foreground disabled:opacity-50"
              >
                Next
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}
