'use client';

import { useEffect, useRef } from 'react';
import { Heart, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface Props {
  onPage: number; // pins on this page
  selectedOnPage: number;
  selected: number; // in total, other pages included
  busy: boolean;
  onTogglePage: () => void;
  onClear: () => void;
  onAdd: (kind: 'OWNED' | 'WISHLIST') => void;
  onDone: () => void;
}

// Shown above the catalog while picking pins to add
export function SelectBar({ onPage, selectedOnPage, selected, busy, onTogglePage, onClear, onAdd, onDone }: Props) {
  const box = useRef<HTMLInputElement>(null);
  const all = onPage > 0 && selectedOnPage === onPage;
  const elsewhere = selected - selectedOnPage;

  // The "some selected" dash can only be set from code
  useEffect(() => {
    if (box.current) box.current.indeterminate = selectedOnPage > 0 && !all;
  }, [selectedOnPage, all]);

  return (
    <div className="sticky top-2 z-20 space-y-2 rounded-lg border-2 border-border bg-card p-3 shadow-md">
      <div className="flex items-center justify-between gap-2">
        <label className="flex min-h-9 cursor-pointer items-center gap-3 text-sm font-semibold text-card-foreground">
          <input
            ref={box}
            type="checkbox"
            className="h-5 w-5"
            checked={all}
            disabled={busy || onPage === 0}
            onChange={onTogglePage}
          />
          Select this page
        </label>
        <div className="flex gap-1">
          {selected > 0 && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={onClear}>
              Clear
            </Button>
          )}
          <Button variant="outline" size="sm" disabled={busy} onClick={onDone}>
            Done
          </Button>
        </div>
      </div>
      <p className="text-sm text-muted-foreground" aria-live="polite">
        {selected === 0
          ? 'Tap the pins you want to add.'
          : `${selected} ${selected === 1 ? 'pin' : 'pins'} selected${elsewhere > 0 ? ` (${elsewhere} not on this page)` : ''}`}
      </p>
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <Button
          disabled={busy || selected === 0}
          onClick={() => onAdd('OWNED')}
          className="bg-secondary text-secondary-foreground hover:bg-accent"
        >
          <Plus className="mr-1 h-4 w-4" />
          I have {selected === 1 ? 'it' : 'these'}
        </Button>
        <Button variant="outline" disabled={busy || selected === 0} onClick={() => onAdd('WISHLIST')}>
          <Heart className="mr-1 h-4 w-4" />
          Wishlist
        </Button>
      </div>
    </div>
  );
}
