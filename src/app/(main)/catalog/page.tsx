'use client';

import { useState } from 'react';
import { usePins, useBulkAddToCollection } from '@/lib/api-hooks';
import { PinCard } from '@/components/pins/pin-card';
import { PinFilters, activeFilterCount } from '@/components/pins/pin-filters';
import { SelectBar } from '@/components/pins/select-bar';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { CheckSquare, Plus, Pin } from 'lucide-react';
import { toast } from 'sonner';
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

  // Picking pins to add. The selection is kept across pages and filters.
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const bulkAdd = useBulkAddToCollection();
  const pageIds: string[] = pins.map((p: { id: string }) => p.id);
  const selectedOnPage = pageIds.filter((id) => selected.has(id)).length;

  const toggle = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });

  const togglePage = () =>
    setSelected((prev) => {
      const next = new Set(prev);
      const all = selectedOnPage === pageIds.length;
      pageIds.forEach((id) => (all ? next.delete(id) : next.add(id)));
      return next;
    });

  const addSelected = async (kind: 'OWNED' | 'WISHLIST') => {
    const place = kind === 'OWNED' ? 'collection' : 'wishlist';
    try {
      const r = await bulkAdd.mutateAsync({ pinIds: [...selected], kind });
      const skipped = [
        r.already > 0 && `${r.already} already there`,
        r.owned > 0 && `${r.owned} you already own`,
        r.unavailable > 0 && `${r.unavailable} no longer in the catalog`,
      ].filter(Boolean).join(', ');
      const message = r.added > 0
        ? `Added ${r.added} pin${r.added !== 1 ? 's' : ''} to your ${place}`
        : `Nothing new to add to your ${place}`;
      const description = [
        skipped && `Skipped: ${skipped}`,
        r.merged > 0 && `${r.merged} merged into another pin, added as that pin`,
      ].filter(Boolean).join('. ');
      (r.added > 0 ? toast.success : toast.info)(message, description ? { description } : undefined);
      setSelected(new Set());
      // With a "My Pins" filter on, added pins can leave the list, and with
      // them the page you were on
      if (filters.mine) handleFilterChange({});
    } catch {
      toast.error('Some pins could not be added. They are still selected, so you can try again.');
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="font-heading text-4xl font-bold text-primary">Pin Catalog</h1>
          <p className="text-muted-foreground mt-2">
            {pagination
              ? `${pagination.total} pin${pagination.total !== 1 ? 's' : ''} ${filtered ? 'found' : 'in the catalog'}`
              : 'Every pin collectors have added'}
          </p>
        </div>
        <div className="flex gap-2">
          {!selecting && (
            <Button variant="outline" className="border-primary text-primary" onClick={() => setSelecting(true)}>
              <CheckSquare className="mr-2 h-4 w-4" />
              Select pins
            </Button>
          )}
          <Button asChild className="bg-secondary text-secondary-foreground hover:bg-accent">
            <Link href="/pins/new">
              <Plus className="mr-2 h-4 w-4" />
              Add Pin
            </Link>
          </Button>
        </div>
      </div>

      <PinFilters
        filters={filters}
        onFilterChange={handleFilterChange}
        onClearFilters={handleClearFilters}
      />

      {selecting && (
        <SelectBar
          onPage={pageIds.length}
          selectedOnPage={selectedOnPage}
          selected={selected.size}
          busy={bulkAdd.isPending}
          onTogglePage={togglePage}
          onClear={() => setSelected(new Set())}
          onAdd={addSelected}
          onDone={() => {
            setSelecting(false);
            setSelected(new Set());
          }}
        />
      )}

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
                  select={selecting ? {
                    checked: selected.has(pin.id),
                    disabled: bulkAdd.isPending,
                    onToggle: () => toggle(pin.id),
                  } : undefined}
                  badges={
                    <>
                      {owned && (
                        <Badge className="bg-green-600 text-white text-xs">
                          In your collection{owned.quantity > 1 ? ` ×${owned.quantity}` : ''}
                        </Badge>
                      )}
                      {wished && <Badge variant="outline" className="text-xs">On your wishlist</Badge>}
                      {pin.status !== 'APPROVED' && (
                        <Badge variant="outline" className="text-xs">{pin.status === 'REJECTED' ? 'Rejected' : 'Pending review'}</Badge>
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
