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
}

export function PinCard({ pin }: PinCardProps) {
  return (
    <Link href={`/pins/${pin.id}`}>
      <Card className="group overflow-hidden transition-all hover:shadow-lg">
        <div className="relative aspect-square w-full overflow-hidden bg-muted">
          {pin.photos[0] ? (
            <img
              src={pin.photos[0].url}
              alt={pin.photos[0].alt || pin.title}
              className="h-full w-full object-cover transition-transform group-hover:scale-105"
            />
          ) : (
            <div className="flex h-full items-center justify-center">
              <Pin className="h-12 w-12 text-muted-foreground" />
            </div>
          )}
        </div>
        <CardHeader>
          <CardTitle className="line-clamp-2 text-base">{pin.title}</CardTitle>
          <div className="flex flex-wrap gap-1">
            {pin.isLimitedEdition && (
              <Badge variant="secondary" className="text-xs">
                LE {pin.editionSize || ''}
              </Badge>
            )}
            {pin.releaseYear && (
              <Badge variant="outline" className="text-xs">
                {pin.releaseYear}
              </Badge>
            )}
            {pin.franchise && (
              <Badge variant="outline" className="text-xs">
                {pin.franchise.name}
              </Badge>
            )}
          </div>
        </CardHeader>
      </Card>
    </Link>
  );
}
