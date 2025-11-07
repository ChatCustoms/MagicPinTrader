'use client';

import { useState } from 'react';
import { usePins } from '@/lib/api-hooks';
import { PinCard } from '@/components/pins/pin-card';
import { PinFilters } from '@/components/pins/pin-filters';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Plus, Pin } from 'lucide-react';
import Link from 'next/link';

export default function PinsPage() {
  const [filters, setFilters] = useState<Record<string, string>>({});

  const { data, isLoading } = usePins(filters);

  const pins = data?.pins || [];
  const pagination = data?.pagination;

  const handleFilterChange = (key: string, value: string) => {
    setFilters((prev) => ({
      ...prev,
      [key]: value,
    }));
  };

  const handleClearFilters = () => {
    setFilters({});
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-3xl font-bold tracking-tight">Pins</h1>
          <p className="text-muted-foreground">
            {pagination
              ? `${pagination.total} pin${pagination.total !== 1 ? 's' : ''} in your collection`
              : 'Browse your collection'}
          </p>
        </div>
        <Button asChild>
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
        <div className="flex flex-col items-center justify-center rounded-lg border border-dashed py-12">
          <Pin className="mb-4 h-12 w-12 text-muted-foreground" />
          <h3 className="mb-2 text-lg font-semibold">No pins found</h3>
          <p className="mb-4 text-sm text-muted-foreground">
            {Object.keys(filters).length > 0
              ? 'Try adjusting your filters'
              : 'Get started by adding your first pin'}
          </p>
          {Object.keys(filters).length > 0 ? (
            <Button variant="outline" onClick={handleClearFilters}>
              Clear Filters
            </Button>
          ) : (
            <Button asChild>
              <Link href="/pins/new">Add Pin</Link>
            </Button>
          )}
        </div>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {pins.map((pin: any) => (
              <PinCard key={pin.id} pin={pin} />
            ))}
          </div>

          {pagination && pagination.totalPages > 1 && (
            <div className="flex items-center justify-center gap-2">
              <Button
                variant="outline"
                disabled={pagination.page === 1}
                onClick={() => handleFilterChange('page', String(pagination.page - 1))}
              >
                Previous
              </Button>
              <span className="text-sm text-muted-foreground">
                Page {pagination.page} of {pagination.totalPages}
              </span>
              <Button
                variant="outline"
                disabled={pagination.page === pagination.totalPages}
                onClick={() => handleFilterChange('page', String(pagination.page + 1))}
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
