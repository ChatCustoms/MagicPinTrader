'use client';

// Search the catalog by name and pick a pin: the fallback when photo
// matching doesn't list the right one (it ranks by look, and printed cards or
// neighbouring pins in a photo can push the real twin down the list).

import { useEffect, useState } from 'react';
import { Input } from '@/components/ui/input';
import { Loader2, Search } from 'lucide-react';

export interface CatalogPin {
  id: string;
  title: string;
  status: string;
  photos: { url: string }[];
  myItems: { id: string; kind: 'OWNED' | 'WISHLIST' }[];
}

interface Props {
  onPick: (pin: CatalogPin) => void;
  disabled?: boolean;
  excludeIds?: string[];
}

export function CatalogSearch({ onPick, disabled, excludeIds = [] }: Props) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<CatalogPin[]>([]);
  const [searching, setSearching] = useState(false);
  const q = query.trim();

  useEffect(() => {
    if (q.length < 2) return;
    let stale = false;
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/pins?search=${encodeURIComponent(q)}&limit=8`);
        const data = await res.json().catch(() => ({}));
        if (!stale) setResults((data.pins || []) as CatalogPin[]);
      } finally {
        if (!stale) setSearching(false);
      }
    }, 300);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [q]);

  // Results only count for a search of 2+ characters
  const shown = q.length >= 2 ? results.filter((p) => !excludeIds.includes(p.id)) : [];

  return (
    <div className="space-y-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          className="pl-9"
          placeholder="Pin name, e.g. thunder"
          value={query}
          maxLength={100}
          disabled={disabled}
          onChange={(e) => setQuery(e.target.value)}
        />
        {searching && <Loader2 className="absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin" />}
      </div>
      {q.length >= 2 && !searching && shown.length === 0 && (
        <p className="text-muted-foreground">No catalog pins found.</p>
      )}
      {shown.length > 0 && (
        <ul className="grid grid-cols-3 gap-2 sm:grid-cols-4">
          {shown.map((p) => (
            <li key={p.id}>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onPick(p)}
                className="flex w-full flex-col items-center gap-1 rounded-md border p-1.5 text-center text-xs hover:bg-muted disabled:opacity-50"
              >
                {p.photos[0]?.url ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={p.photos[0].url} alt="" className="h-16 w-16 rounded object-cover" />
                ) : (
                  <span className="flex h-16 w-16 items-center justify-center rounded bg-muted text-muted-foreground">?</span>
                )}
                <span className="line-clamp-2 break-words">{p.title}</span>
                {p.status !== 'APPROVED' && <span className="text-muted-foreground">Pending</span>}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
