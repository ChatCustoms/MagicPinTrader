import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import type { PinWithRelations, PinListItem, TradeListingWithRelations } from '@/types';

// API helper
async function fetcher(url: string, options?: RequestInit) {
  const res = await fetch(url, options);
  if (!res.ok) {
    const error = await res.json().catch(() => ({ error: 'Request failed' }));
    throw new Error(error.error || 'Request failed');
  }
  return res.json();
}

// Pins
export function usePins(filters?: Record<string, any>) {
  const params = new URLSearchParams();
  if (filters) {
    Object.entries(filters).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') {
        params.append(key, String(value));
      }
    });
  }

  return useQuery({
    queryKey: ['pins', filters],
    queryFn: () => fetcher(`/api/pins?${params.toString()}`),
  });
}

// Years and manufacturers in the catalog, for the filter drop-downs
export function usePinFilterOptions() {
  return useQuery<{
    years: { year: number; count: number }[];
    manufacturers: { name: string; count: number }[];
  }>({
    queryKey: ['pins', 'filter-options'],
    queryFn: () => fetcher('/api/pins/filters'),
  });
}

export function usePin(id: string) {
  return useQuery({
    queryKey: ['pin', id],
    queryFn: () => fetcher(`/api/pins/${id}`),
    enabled: !!id,
  });
}

export function useCreatePin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: any) =>
      fetcher('/api/pins', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pins'] });
    },
  });
}

export function useUpdatePin(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: any) =>
      fetcher(`/api/pins/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pin', id] });
      queryClient.invalidateQueries({ queryKey: ['pins'] });
    },
  });
}

export function useDeletePin() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => fetcher(`/api/pins/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['pins'] });
    },
  });
}

// Lookups
// ============================================
// MY COLLECTION (private to the signed-in user)
// ============================================
export function useCollection(filters?: Record<string, any>) {
  const params = new URLSearchParams();
  Object.entries(filters ?? {}).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') params.append(key, String(value));
  });
  return useQuery({
    queryKey: ['collection', filters],
    queryFn: () => fetcher(`/api/collection?${params.toString()}`),
  });
}

// After any change to my items, refresh my collection and the pin views
// that show "in your collection"
function invalidateCollection(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: ['collection'] });
  queryClient.invalidateQueries({ queryKey: ['pins'] });
  queryClient.invalidateQueries({ queryKey: ['pin'] });
  queryClient.invalidateQueries({ queryKey: ['sets'] }); // set progress
  queryClient.invalidateQueries({ queryKey: ['set-pins'] });
}

export type BulkAddResult = {
  added: number;
  already: number;
  owned: number;
  unavailable: number;
  merged: number; // merged pins added as the pin kept
  redirects: { from: string; to: string }[];
};
const BULK_COUNTS = ['added', 'already', 'owned', 'unavailable', 'merged'] as const;

// Adds any number of pins, 100 per request (the most the API takes)
export function useBulkAddToCollection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ pinIds, kind }: { pinIds: string[]; kind: 'OWNED' | 'WISHLIST' }) => {
      const sum: BulkAddResult = { added: 0, already: 0, owned: 0, unavailable: 0, merged: 0, redirects: [] };
      for (let i = 0; i < pinIds.length; i += 100) {
        const part: BulkAddResult = await fetcher('/api/collection/bulk', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ kind, pinIds: pinIds.slice(i, i + 100) }),
        });
        for (const key of BULK_COUNTS) sum[key] += part[key];
        sum.redirects.push(...part.redirects);
      }
      return sum;
    },
    // Also after an error: earlier requests may have added some
    onSettled: () => invalidateCollection(queryClient),
  });
}

export function useAddToCollection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { pinId: string; kind?: 'OWNED' | 'WISHLIST'; [key: string]: unknown }) =>
      fetcher('/api/collection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    onSuccess: () => invalidateCollection(queryClient),
  });
}

export function useUpdateCollectionItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...data }: { id: string; [key: string]: unknown }) =>
      fetcher(`/api/collection/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    onSuccess: () => invalidateCollection(queryClient),
  });
}

export function useRemoveFromCollection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => fetcher(`/api/collection/${id}`, { method: 'DELETE' }),
    onSuccess: () => invalidateCollection(queryClient),
  });
}

export function useCharacters(search?: string) {
  return useQuery({
    queryKey: ['characters', search],
    queryFn: () => fetcher(`/api/lookup/characters${search ? `?search=${search}` : ''}`),
  });
}

export function useFranchises(search?: string) {
  return useQuery({
    queryKey: ['franchises', search],
    queryFn: () => fetcher(`/api/lookup/franchises${search ? `?search=${search}` : ''}`),
  });
}

export function useSets(search?: string) {
  return useQuery({
    queryKey: ['sets', search],
    queryFn: () => fetcher(`/api/lookup/sets${search ? `?search=${search}` : ''}`),
  });
}

export function useTags(search?: string) {
  return useQuery({
    queryKey: ['tags', search],
    queryFn: () => fetcher(`/api/lookup/tags${search ? `?search=${search}` : ''}`),
  });
}

// Trading
// One page of GET /api/trade: { listings, nextCursor, counts }
export function useTradeListings(filters?: { status?: string; userId?: string; limit?: number }) {
  const params = new URLSearchParams();
  if (filters?.status) params.append('status', filters.status);
  if (filters?.userId) params.append('userId', filters.userId);
  if (filters?.limit) params.append('limit', String(filters.limit));

  return useQuery({
    queryKey: ['trade-listings', filters],
    queryFn: () => fetcher(`/api/trade?${params.toString()}`),
  });
}

export function useCreateTradeListing() {
  const queryClient = useQueryClient();
  return useMutation({
    // collectionItemId: one of your OWNED collection items
    mutationFn: (data: { collectionItemId: string; note?: string }) =>
      fetcher('/api/trade', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trade-listings'] });
    },
  });
}

export function useUpdateTradeListing(id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { status: string; note?: string }) =>
      fetcher(`/api/trade/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trade-listings'] });
    },
  });
}

export function useDeleteTradeListing() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => fetcher(`/api/trade/${id}`, { method: 'DELETE' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['trade-listings'] });
    },
  });
}

// CSV Import
export function useImportCSV() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (data: { rows: any[]; dryRun?: boolean }) =>
      fetcher('/api/import/csv', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      }),
    onSuccess: (data) => {
      if (!data.dryRun) {
        queryClient.invalidateQueries({ queryKey: ['pins'] });
      }
    },
  });
}
