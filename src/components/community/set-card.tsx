import Link from 'next/link';
import { Calendar, Layers, User, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { PinImage } from '@/components/community/pin-image';
import type { CommunitySetCard } from '@/lib/community-sets';
import { SET_CATEGORIES } from '@/lib/set-categories';

export const collectorsLabel = (n: number) => `${n} collector${n !== 1 ? 's' : ''}`;

// A published set in a list: cover, name, year, size, category, contributor
export function SetCard({ set, note }: { set: CommunitySetCard; note?: string }) {
  return (
    <Link href={`/community/${set.id}`} className="group block h-full">
      <Card className="h-full overflow-hidden border-border bg-card p-0 transition-all group-hover:border-magic-gold group-hover:shadow-lg">
        <PinImage url={set.coverUrl} alt={set.name} className="aspect-[4/3] w-full" />
        <CardContent className="space-y-2 p-4">
          <h2 className="font-heading text-lg font-bold text-card-foreground group-hover:text-primary">{set.name}</h2>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
            {set.year && (
              <span className="flex items-center gap-1">
                <Calendar className="h-3 w-3" />
                {set.year}
              </span>
            )}
            <span className="flex items-center gap-1">
              <Layers className="h-3 w-3" />
              {set.pinCount} pin{set.pinCount !== 1 ? 's' : ''}
            </span>
            {set.collectors > 0 && (
              <span className="flex items-center gap-1">
                <Users className="h-3 w-3" />
                {collectorsLabel(set.collectors)}
              </span>
            )}
            {set.category && <Badge variant="outline">{SET_CATEGORIES[set.category]}</Badge>}
          </div>
          {set.contributor && (
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <User className="h-3 w-3" />
              Added by {set.contributor}
            </p>
          )}
          {note && <p className="text-xs font-semibold text-primary">{note}</p>}
        </CardContent>
      </Card>
    </Link>
  );
}
