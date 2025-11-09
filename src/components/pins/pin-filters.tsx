'use client';

import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useFranchises, useSets, useCharacters, useTags } from '@/lib/api-hooks';
import { Button } from '@/components/ui/button';
import { X } from 'lucide-react';

interface PinFiltersProps {
  filters: {
    search?: string;
    releaseYear?: string;
    isLimitedEdition?: string;
    franchiseId?: string;
    setId?: string;
    characterId?: string;
    tagId?: string;
  };
  onFilterChange: (key: string, value: string) => void;
  onClearFilters: () => void;
}

export function PinFilters({ filters, onFilterChange, onClearFilters }: PinFiltersProps) {
  const { data: franchises } = useFranchises();
  const { data: sets } = useSets();
  const { data: characters } = useCharacters();
  const { data: tags } = useTags();

  const hasActiveFilters = Object.values(filters).some(v => v);

  return (
    <div className="space-y-4 rounded-lg border-2 border-border bg-card p-6 shadow-md">
      <div className="flex items-center justify-between">
        <h3 className="font-heading text-lg font-bold text-card-foreground">Filter Your Collection</h3>
        {hasActiveFilters && (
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

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-2">
          <Label htmlFor="search">Search</Label>
          <Input
            id="search"
            placeholder="Search pins..."
            value={filters.search || ''}
            onChange={(e) => onFilterChange('search', e.target.value)}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="releaseYear">Release Year</Label>
          <Input
            id="releaseYear"
            type="number"
            placeholder="e.g., 2021"
            value={filters.releaseYear || ''}
            onChange={(e) => onFilterChange('releaseYear', e.target.value)}
          />
        </div>

        <div className="space-y-2">
          <Label htmlFor="isLimitedEdition">Edition Type</Label>
          <Select
            value={filters.isLimitedEdition || 'all'}
            onValueChange={(value) => onFilterChange('isLimitedEdition', value === 'all' ? '' : value)}
          >
            <SelectTrigger id="isLimitedEdition">
              <SelectValue placeholder="All editions" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All editions</SelectItem>
              <SelectItem value="true">Limited Edition</SelectItem>
              <SelectItem value="false">Open Edition</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <Label htmlFor="franchise">Franchise</Label>
          <Select
            value={filters.franchiseId || 'all'}
            onValueChange={(value) => onFilterChange('franchiseId', value === 'all' ? '' : value)}
          >
            <SelectTrigger id="franchise">
              <SelectValue placeholder="All franchises" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All franchises</SelectItem>
              {franchises?.map((franchise: any) => (
                <SelectItem key={franchise.id} value={franchise.id}>
                  {franchise.name} ({franchise._count.pins})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <Label htmlFor="set">Set</Label>
          <Select
            value={filters.setId || 'all'}
            onValueChange={(value) => onFilterChange('setId', value === 'all' ? '' : value)}
          >
            <SelectTrigger id="set">
              <SelectValue placeholder="All sets" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All sets</SelectItem>
              {sets?.map((set: any) => (
                <SelectItem key={set.id} value={set.id}>
                  {set.name} ({set._count.pins})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <Label htmlFor="character">Character</Label>
          <Select
            value={filters.characterId || 'all'}
            onValueChange={(value) => onFilterChange('characterId', value === 'all' ? '' : value)}
          >
            <SelectTrigger id="character">
              <SelectValue placeholder="All characters" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All characters</SelectItem>
              {characters?.map((character: any) => (
                <SelectItem key={character.id} value={character.id}>
                  {character.name} ({character._count.pins})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <Label htmlFor="tag">Tag</Label>
          <Select
            value={filters.tagId || 'all'}
            onValueChange={(value) => onFilterChange('tagId', value === 'all' ? '' : value)}
          >
            <SelectTrigger id="tag">
              <SelectValue placeholder="All tags" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All tags</SelectItem>
              {tags?.map((tag: any) => (
                <SelectItem key={tag.id} value={tag.id}>
                  {tag.name} ({tag._count.pins})
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>
    </div>
  );
}
