import type { ReactNode } from 'react';
import Link from 'next/link';
import { Card, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Pin } from 'lucide-react';

interface PinCardProps {
  pin: {
    id: string;
    title: string;
    releaseYear?: number | null;
    isLimitedEdition: boolean;
    editionSize?: number | null;
    photos: Array<{ url: string; alt?: string | null }>;
    franchise?: { name: string } | null;
  };
  // Extra badges, e.g. "In your collection" or a quantity
  badges?: ReactNode;
  // While picking pins: a tap selects the card instead of opening the pin
  select?: { checked: boolean; disabled?: boolean; onToggle: () => void };
}

export function PinCard({ pin, badges, select }: PinCardProps) {
  const card = (
      <Card className={`group overflow-hidden border-border bg-card hover:border-magic-gold hover:shadow-xl hover:shadow-primary/10 transition-all duration-300 hover:-translate-y-1 ${select?.checked ? 'ring-4 ring-primary' : ''}`}>
        <div className="relative aspect-square w-full overflow-hidden bg-muted">
          {pin.photos[0] ? (
            <img
              src={pin.photos[0].url}
              alt={pin.photos[0].alt || pin.title}
              className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-110"
            />
          ) : (
            <div className="flex h-full items-center justify-center bg-gradient-to-br from-muted to-muted/50">
              <Pin className="h-16 w-16 text-muted-foreground/40" />
            </div>
          )}
          {/* Overlay on hover */}
          <div className="absolute inset-0 bg-primary/0 group-hover:bg-primary/5 transition-colors duration-300"></div>
        </div>
        <CardHeader>
          <CardTitle className="line-clamp-2 text-base text-card-foreground group-hover:text-primary transition-colors">
            {pin.title}
          </CardTitle>
          <div className="flex flex-wrap gap-1.5 mt-2">
            {pin.isLimitedEdition && (
              <Badge className="bg-magic-red text-white text-xs font-semibold">
                LE {pin.editionSize || ''}
              </Badge>
            )}
            {pin.releaseYear && (
              <Badge className="bg-magic-gold text-primary text-xs font-semibold">
                {pin.releaseYear}
              </Badge>
            )}
            {pin.franchise && (
              <Badge className="bg-primary/10 text-primary border-primary/20 text-xs">
                {pin.franchise.name}
              </Badge>
            )}
            {badges}
          </div>
        </CardHeader>
      </Card>
  );

  if (!select) return <Link href={`/pins/${pin.id}`}>{card}</Link>;
  return (
    <label className="relative block cursor-pointer">
      <input
        type="checkbox"
        className="absolute left-3 top-3 z-10 h-6 w-6"
        aria-label={`Select ${pin.title}`}
        checked={select.checked}
        disabled={select.disabled}
        onChange={select.onToggle}
      />
      {card}
    </label>
  );
}
