// Browse published pin sets. Public: works signed out, and without
// JavaScript (the filters are a plain GET form, the pages plain links).
import type { Metadata } from 'next';
import Link from 'next/link';
import { Layers, Search } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { SetCard } from '@/components/community/set-card';
import { COMMUNITY_SIZES, COMMUNITY_SORTS, listCommunitySets, parseCommunityFilters, type CommunityFilters } from '@/lib/community-sets';
import { SET_CATEGORIES } from '@/lib/set-categories';

const title = 'Browse Pin Sets | MagicPinTrader';
const description = 'Browse Disney pin sets catalogued by collectors: every pin in each set, in order, with photos.';
export const metadata: Metadata = {
  title,
  description,
  openGraph: { title, description, type: 'website' },
  twitter: { card: 'summary', title, description },
};

const selectClass =
  'h-10 w-full min-w-0 rounded-md border border-input bg-background px-2 sm:px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-ring';

function pageHref(f: CommunityFilters, page: number) {
  const p = new URLSearchParams();
  if (f.q) p.set('q', f.q);
  if (f.category) p.set('category', f.category);
  if (f.year) p.set('year', String(f.year));
  if (f.size) p.set('size', f.size);
  if (f.sort !== 'recent') p.set('sort', f.sort);
  if (page > 1) p.set('page', String(page));
  const s = p.toString();
  return s ? `/community?${s}` : '/community';
}

export default async function CommunityPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const filters = parseCommunityFilters(await searchParams);
  const { sets, total, pages, years, categories } = await listCommunitySets(filters);
  const filtered = Boolean(filters.q || filters.category || filters.year || filters.size);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-heading text-4xl font-bold text-primary">Pin Sets</h1>
        <p className="mt-2 text-muted-foreground">Every set collectors have catalogued, with all of its pins in order.</p>
      </div>

      <Card className="border-border bg-card">
        <CardContent>
          {/* Two dropdowns per row on phones, so results start sooner */}
          <form action="/community" method="get" className="grid grid-cols-2 gap-3 lg:grid-cols-[2fr_1fr_1fr_1fr_1fr_auto]">
            <div className="relative col-span-2 lg:col-span-1">
              <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
              <input
                type="search"
                name="q"
                defaultValue={filters.q}
                maxLength={100}
                placeholder="Set or pin name, e.g. Stitch"
                aria-label="Search sets"
                className={`${selectClass} pl-10 sm:pl-10`}
              />
            </div>
            {categories.length > 0 && (
              <select name="category" defaultValue={filters.category ?? ''} aria-label="Category" className={selectClass}>
                <option value="">All categories</option>
                {categories.map((c) => (
                  <option key={c} value={c}>
                    {SET_CATEGORIES[c]}
                  </option>
                ))}
              </select>
            )}
            {years.length > 0 && (
              <select name="year" defaultValue={filters.year ?? ''} aria-label="Release year" className={selectClass}>
                <option value="">Any year</option>
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            )}
            <select name="size" defaultValue={filters.size ?? ''} aria-label="Number of pins" className={selectClass}>
              <option value="">Any size</option>
              {Object.entries(COMMUNITY_SIZES).map(([key, s]) => (
                <option key={key} value={key}>
                  {s.label}
                </option>
              ))}
            </select>
            <select name="sort" defaultValue={filters.sort} aria-label="Sort" className={selectClass}>
              {Object.entries(COMMUNITY_SORTS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
            <Button type="submit" className="col-span-2 bg-secondary lg:col-span-1 font-bold text-secondary-foreground hover:bg-accent">
              Search
            </Button>
          </form>
          <p className="mt-3 text-sm text-muted-foreground">
            {total} set{total !== 1 ? 's' : ''}
            {filtered && (
              <>
                {' · '}
                <Link href="/community" className="text-primary underline">
                  Clear filters
                </Link>
              </>
            )}
          </p>
        </CardContent>
      </Card>

      {sets.length === 0 ? (
        <Card className="border-border bg-card">
          <CardContent className="py-12 text-center">
            <Layers className="mx-auto h-12 w-12 text-muted-foreground" />
            <h2 className="mt-4 text-lg font-semibold text-card-foreground">No sets found</h2>
            <p className="mt-2 text-sm text-muted-foreground">{filtered ? 'Try other search words or filters.' : 'No sets have been published yet.'}</p>
          </CardContent>
        </Card>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {sets.map((set) => (
            <li key={set.id}>
              <SetCard set={set} />
            </li>
          ))}
        </ul>
      )}

      {pages > 1 && (
        <nav className="flex items-center justify-center gap-3" aria-label="Pages">
          {filters.page > 1 ? (
            <Button asChild variant="outline" size="sm">
              <Link href={pageHref(filters, filters.page - 1)}>Previous</Link>
            </Button>
          ) : (
            <Button variant="outline" size="sm" disabled>
              Previous
            </Button>
          )}
          <span className="text-sm text-muted-foreground">
            Page {Math.min(filters.page, pages)} of {pages}
          </span>
          {filters.page < pages ? (
            <Button asChild variant="outline" size="sm">
              <Link href={pageHref(filters, filters.page + 1)}>Next</Link>
            </Button>
          ) : (
            <Button variant="outline" size="sm" disabled>
              Next
            </Button>
          )}
        </nav>
      )}
    </div>
  );
}
