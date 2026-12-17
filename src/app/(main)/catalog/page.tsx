'use client';

import { useState } from 'react';
import { usePins } from '@/lib/api-hooks';
import { PinCard } from '@/components/pins/pin-card';
import { PinFilters, activeFilterCount } from '@/components/pins/pin-filters';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Plus, Pin } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import Link from 'next/link';

// The shared catalog: every approved pin, plus your own submissions.
export default function CatalogPage() {
  const [filters, setFilters] = useState<Record<string, string>>({});

  const { data, isLoading } = usePins(filters);

  const pins = data?.pins || [];
  const pagination = data?.pagination;

  const filtered = activeFilterCount(filters) > 0;

  // A changed filter or sort starts again at page 1: the page you were on may
  // not exist in the new results
  const handleFilterChange = (changes: Record<string, string>) => {
    setFilters((prev) => ({ ...prev, page: '', ...changes }));
  };

  // The sort order isn't a filter, so it stays
  const handleClearFilters = () => {
    setFilters(({ sortBy = '', sortOrder = '' }) => ({ sortBy, sortOrder }));
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-heading text-4xl font-bold text-primary">Pin Catalog</h1>
          <p className="text-muted-foreground mt-2">
            {pagination
              ? `${pagination.total} pin${pagination.total !== 1 ? 's' : ''} ${filtered ? 'found' : 'in the catalog'}`
              : 'Every pin collectors have added'}
          </p>
        </div>
        <Button asChild className="bg-secondary text-secondary-foreground hover:bg-accent">
          <Link href="/pins/new">
            <Plus className="mr-2 h-4 w-4" />
            Add Pin
          </Link>
        </Button>
      </div>

      <PinFilters
        filters={filters}
        onFilterChange={handleFilterChange}
        onClearFilters={handleClearFilters}
      />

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
      ) : pins.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-lg border-2 border-dashed border-border bg-card py-16">
          <Pin className="mb-4 h-16 w-16 text-muted-foreground" />
          <h3 className="mb-2 text-xl font-heading font-bold text-card-foreground">No pins found</h3>
          <p className="mb-6 text-sm text-muted-foreground">
            {filtered
              ? 'Try adjusting your filters to see more results'
              : 'The catalog is empty. Add the first pin'}
          </p>
          {filtered ? (
            <Button variant="outline" onClick={handleClearFilters} className="border-primary text-primary hover:bg-primary hover:text-primary-foreground">
              Clear Filters
            </Button>
          ) : (
            <Button asChild className="bg-secondary text-secondary-foreground hover:bg-accent">
              <Link href="/pins/new">
                <Plus className="mr-2 h-4 w-4" />
                Add a Pin
              </Link>
            </Button>
          )}
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {pins.map((pin: any) => {
              const owned = pin.myItems?.find((i: any) => i.kind === 'OWNED');
              const wished = pin.myItems?.some((i: any) => i.kind === 'WISHLIST');
              return (
                <PinCard
                  key={pin.id}
                  pin={pin}
                  badges={
                    <>
                      {owned && (
                        <Badge className="bg-green-600 text-white text-xs">
                          In your collection{owned.quantity > 1 ? ` ×${owned.quantity}` : ''}
                        </Badge>
                      )}
                      {wished && <Badge variant="outline" className="text-xs">On your wishlist</Badge>}
                      {pin.status !== 'APPROVED' && (
                        <Badge variant="outline" className="text-xs">Pending review</Badge>
                      )}
                    </>
                  }
                />
              );
            })}
          </div>

          {pagination && pagination.totalPages > 1 && (
            <div className="flex items-center justify-center gap-4 pt-4">
              <Button
                variant="outline"
                disabled={pagination.page === 1}
                onClick={() => handleFilterChange({ page: String(pagination.page - 1) })}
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
                onClick={() => handleFilterChange({ page: String(pagination.page + 1) })}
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
