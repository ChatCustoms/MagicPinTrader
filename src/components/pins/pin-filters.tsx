'use client';

import { useState } from 'react';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useFranchises, useSets, useCharacters, useTags, usePinFilterOptions } from '@/lib/api-hooks';
import { Button } from '@/components/ui/button';
import { SlidersHorizontal, X } from 'lucide-react';

type Filters = Record<string, string>;
type Option = { value: string; label: string };
type Named = { id: string; name: string; _count: { pins: number } };

interface PinFiltersProps {
  filters: Filters;
  onFilterChange: (changes: Filters) => void;
  onClearFilters: () => void;
}

const SORTS: Option[] = [
  { value: 'createdAt-desc', label: 'Newest added' },
  { value: 'createdAt-asc', label: 'Oldest added' },
  { value: 'title-asc', label: 'Name A–Z' },
  { value: 'releaseYear-desc', label: 'Release year (newest)' },
  { value: 'editionSize-asc', label: 'Edition size (smallest)' },
];

// Edition sizes as "min-max"; either end may be empty
const SIZES: Option[] = [
  { value: '-250', label: 'Up to 250' },
  { value: '251-500', label: '251–500' },
  { value: '501-1000', label: '501–1,000' },
  { value: '1001-', label: 'Over 1,000' },
];

const MINE: Option[] = [
  { value: 'owned', label: 'In my collection' },
  { value: 'wishlist', label: 'On my wishlist' },
  { value: 'notOwned', label: 'Not in my collection' },
];

const EDITIONS: Option[] = [
  { value: 'true', label: 'Limited Edition' },
  { value: 'false', label: 'Open Edition' },
];

// Names no pin uses yet are left out: picking one would find nothing
const named = (list?: Named[]): Option[] =>
  (list ?? []).filter((n) => n._count.pins > 0).map((n) => ({ value: n.id, label: `${n.name} (${n._count.pins})` }));

const sizeOf = (f: Filters) =>
  f.minEditionSize || f.maxEditionSize ? `${f.minEditionSize || ''}-${f.maxEditionSize || ''}` : '';

// How many filters are set. The page and sort order aren't filters, and an
// edition size range counts once.
export function activeFilterCount(filters: Filters): number {
  const ignored = ['page', 'sortBy', 'sortOrder', 'minEditionSize', 'maxEditionSize'];
  const set = Object.entries(filters).filter(([key, value]) => value && !ignored.includes(key));
  return set.length + (sizeOf(filters) ? 1 : 0);
}

interface FilterSelectProps {
  id: string;
  label: string;
  all: string; // the "no filter" choice
  value?: string;
  options: Option[];
  onChange: (value: string) => void;
}

function FilterSelect({ id, label, all, value, options, onChange }: FilterSelectProps) {
  // Nothing to choose from (e.g. no pin has a tag yet). It appears by itself
  // once there is. A filter that is on always stays, so it can be turned off.
  if (options.length === 0 && !value) return null;

  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value || 'all'} onValueChange={(v) => onChange(v === 'all' ? '' : v)}>
        <SelectTrigger id={id} className="w-full">
          <SelectValue placeholder={all} />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="all">{all}</SelectItem>
          {options.map((o) => (
            <SelectItem key={o.value} value={o.value}>
              {o.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function PinFilters({ filters, onFilterChange, onClearFilters }: PinFiltersProps) {
  const { data: franchises } = useFranchises();
  const { data: sets } = useSets();
  const { data: characters } = useCharacters();
  const { data: tags } = useTags();
  const { data: options } = usePinFilterOptions();
  const [open, setOpen] = useState(false); // phones only; wider screens show everything

  const active = activeFilterCount(filters);
  const hidden = active - (filters.search ? 1 : 0); // set filters a closed panel hides
  const pick = (key: string) => (value: string) => onFilterChange({ [key]: value });

  return (
    <div className="space-y-4 rounded-lg border-2 border-border bg-card p-4 shadow-md sm:p-6">
      <div className="flex h-8 items-center justify-between">
        <h3 className="font-heading text-lg font-bold text-card-foreground">Filter the Catalog</h3>
        {active > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={onClearFilters}
            className="h-8 text-magic-red hover:text-magic-red hover:bg-magic-red/10"
          >
            <X className="mr-2 h-4 w-4" />
            Clear All
          </Button>
        )}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="search">Search</Label>
          <Input
            id="search"
            placeholder="Search pins..."
            value={filters.search || ''}
            onChange={(e) => onFilterChange({ search: e.target.value })}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="sort">Sort by</Label>
          <Select
            value={`${filters.sortBy || 'createdAt'}-${filters.sortOrder || 'desc'}`}
            onValueChange={(v) => {
              const [sortBy, sortOrder] = v.split('-');
              onFilterChange({ sortBy, sortOrder });
            }}
          >
            <SelectTrigger id="sort" className="w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SORTS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <Button
        variant="outline"
        className="w-full sm:hidden"
        aria-expanded={open}
        aria-controls="more-filters"
        onClick={() => setOpen(!open)}
      >
        <SlidersHorizontal className="mr-2 h-4 w-4" />
        {open ? 'Hide filters' : `Filters${hidden > 0 ? ` (${hidden} on)` : ''}`}
      </Button>

      <div
        id="more-filters"
        className={`${open ? 'grid' : 'hidden'} gap-4 sm:grid sm:grid-cols-2 lg:grid-cols-3`}
      >
        <FilterSelect
          id="mine" label="My Pins" all="All pins"
          value={filters.mine} options={MINE} onChange={pick('mine')}
        />
        <FilterSelect
          id="set" label="Set" all="All sets"
          value={filters.setId} options={named(sets)} onChange={pick('setId')}
        />
        <FilterSelect
          id="character" label="Character" all="All characters"
          value={filters.characterId} options={named(characters)} onChange={pick('characterId')}
        />
        <FilterSelect
          id="franchise" label="Franchise" all="All franchises"
          value={filters.franchiseId} options={named(franchises)} onChange={pick('franchiseId')}
        />
        <FilterSelect
          id="manufacturer" label="Manufacturer" all="All manufacturers"
          value={filters.manufacturer} onChange={pick('manufacturer')}
          options={(options?.manufacturers ?? []).map((m) => ({ value: m.name, label: `${m.name} (${m.count})` }))}
        />
        <FilterSelect
          id="releaseYear" label="Release Year" all="All years"
          value={filters.releaseYear} onChange={pick('releaseYear')}
          options={(options?.years ?? []).map((y) => ({ value: String(y.year), label: `${y.year} (${y.count})` }))}
        />
        <FilterSelect
          id="isLimitedEdition" label="Edition Type" all="All editions"
          value={filters.isLimitedEdition} options={EDITIONS} onChange={pick('isLimitedEdition')}
        />
        <FilterSelect
          id="editionSize" label="Edition Size" all="All sizes"
          value={sizeOf(filters)} options={SIZES}
          onChange={(v) => {
            const [minEditionSize = '', maxEditionSize = ''] = v.split('-');
            onFilterChange({ minEditionSize, maxEditionSize });
          }}
        />
        <FilterSelect
          id="tag" label="Tag" all="All tags"
          value={filters.tagId} options={named(tags)} onChange={pick('tagId')}
        />
      </div>
    </div>
  );
}
