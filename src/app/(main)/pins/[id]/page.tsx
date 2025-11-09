'use client';

import { use, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { ArrowLeft, Edit, Trash2, Pin as PinIcon, Calendar, Building2, Hash, Sparkles } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';

interface PinDetailProps {
  params: Promise<{
    id: string;
  }>;
}

export default function PinDetailPage({ params }: PinDetailProps) {
  const { id } = use(params);
  const router = useRouter();
  const [pin, setPin] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    const fetchPin = async () => {
      try {
        const res = await fetch(`/api/pins/${id}`);
        if (!res.ok) {
          throw new Error('Pin not found');
        }
        const data = await res.json();

        // Transform nested API response to match expected structure
        const transformedData = {
          ...data,
          sets: data.sets?.map((s: any) => s.set) || [],
          characters: data.characters?.map((c: any) => c.character) || [],
          tags: data.tags?.map((t: any) => t.tag) || [],
        };

        setPin(transformedData);
      } catch (error: any) {
        toast.error(error.message || 'Failed to load pin');
        router.push('/pins');
      } finally {
        setLoading(false);
      }
    };

    fetchPin();
  }, [id, router]);

  const handleDelete = async () => {
    if (!confirm('Are you sure you want to delete this pin? This action cannot be undone.')) {
      return;
    }

    setDeleting(true);
    try {
      const res = await fetch(`/api/pins/${id}`, {
        method: 'DELETE',
      });

      if (!res.ok) {
        throw new Error('Failed to delete pin');
      }

      toast.success('Pin deleted successfully');
      router.push('/pins');
    } catch (error: any) {
      toast.error(error.message || 'Failed to delete pin');
      setDeleting(false);
    }
  };

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto space-y-6">
        <Skeleton className="h-8 w-48" />
        <div className="grid md:grid-cols-2 gap-6">
          <Skeleton className="aspect-square w-full" />
          <div className="space-y-4">
            <Skeleton className="h-12 w-3/4" />
            <Skeleton className="h-24 w-full" />
            <Skeleton className="h-32 w-full" />
          </div>
        </div>
      </div>
    );
  }

  if (!pin) {
    return null;
  }

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <Button variant="ghost" asChild className="-ml-4">
          <Link href="/pins">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Pins
          </Link>
        </Button>
        <div className="flex gap-2">
          <Button variant="outline" asChild className="border-primary text-primary hover:bg-primary hover:text-primary-foreground">
            <Link href={`/pins/${id}/edit`}>
              <Edit className="mr-2 h-4 w-4" />
              Edit
            </Link>
          </Button>
          <Button
            variant="outline"
            onClick={handleDelete}
            disabled={deleting}
            className="border-magic-red text-magic-red hover:bg-magic-red hover:text-white"
          >
            <Trash2 className="mr-2 h-4 w-4" />
            {deleting ? 'Deleting...' : 'Delete'}
          </Button>
        </div>
      </div>

      {/* Main Content */}
      <div className="grid md:grid-cols-2 gap-6">
        {/* Image Gallery */}
        <Card className="border-border bg-card overflow-hidden">
          <div className="relative aspect-square w-full bg-gradient-to-br from-muted to-muted/50">
            {pin.photos && pin.photos.length > 0 ? (
              <img
                src={pin.photos[0].url}
                alt={pin.photos[0].alt || pin.title}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full items-center justify-center">
                <PinIcon className="h-24 w-24 text-muted-foreground/40" />
              </div>
            )}
          </div>
          {pin.photos && pin.photos.length > 1 && (
            <CardContent className="p-4">
              <div className="grid grid-cols-4 gap-2">
                {pin.photos.slice(1, 5).map((photo: any, index: number) => (
                  <div
                    key={index}
                    className="aspect-square rounded-md overflow-hidden bg-muted cursor-pointer hover:opacity-80 transition-opacity"
                  >
                    <img
                      src={photo.url}
                      alt={photo.alt || `${pin.title} ${index + 2}`}
                      className="h-full w-full object-cover"
                    />
                  </div>
                ))}
              </div>
            </CardContent>
          )}
        </Card>

        {/* Pin Details */}
        <div className="space-y-6">
          {/* Title & Badges */}
          <div>
            <h1 className="font-heading text-4xl font-bold text-primary mb-3">
              {pin.title}
            </h1>
            <div className="flex flex-wrap gap-2">
              {pin.isLimitedEdition && (
                <Badge className="bg-magic-red text-white text-sm font-semibold">
                  Limited Edition {pin.editionSize ? `(${pin.editionSize})` : ''}
                </Badge>
              )}
              {pin.releaseYear && (
                <Badge className="bg-magic-gold text-primary text-sm font-semibold">
                  {pin.releaseYear}
                </Badge>
              )}
              {pin.franchise && (
                <Badge className="bg-primary/10 text-primary border-primary/20 text-sm">
                  {pin.franchise.name}
                </Badge>
              )}
            </div>
          </div>

          {/* Description */}
          {pin.description && (
            <Card className="border-border bg-card">
              <CardHeader>
                <CardTitle className="text-lg text-card-foreground">Description</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-muted-foreground">{pin.description}</p>
              </CardContent>
            </Card>
          )}

          {/* Details Grid */}
          <Card className="border-border bg-card">
            <CardHeader>
              <CardTitle className="text-lg text-card-foreground flex items-center gap-2">
                <Sparkles className="h-5 w-5 text-magic-gold" />
                Pin Information
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {pin.manufacturer && (
                <div className="flex items-start gap-3">
                  <Building2 className="h-5 w-5 text-magic-gold mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-card-foreground">Manufacturer</p>
                    <p className="text-muted-foreground">{pin.manufacturer}</p>
                  </div>
                </div>
              )}

              {pin.releaseYear && (
                <div className="flex items-start gap-3">
                  <Calendar className="h-5 w-5 text-magic-gold mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-card-foreground">Release Year</p>
                    <p className="text-muted-foreground">{pin.releaseYear}</p>
                  </div>
                </div>
              )}

              {pin.isLimitedEdition && (
                <div className="flex items-start gap-3">
                  <Hash className="h-5 w-5 text-magic-gold mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-card-foreground">Edition Size</p>
                    <p className="text-muted-foreground">
                      {pin.editionSize ? `${pin.editionSize.toLocaleString()} pins` : 'Limited Edition'}
                    </p>
                  </div>
                </div>
              )}

              {pin.upcSku && (
                <div className="flex items-start gap-3">
                  <Hash className="h-5 w-5 text-magic-gold mt-0.5" />
                  <div>
                    <p className="text-sm font-semibold text-card-foreground">UPC/SKU</p>
                    <p className="text-muted-foreground font-mono text-sm">{pin.upcSku}</p>
                  </div>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Characters */}
          {pin.characters && pin.characters.length > 0 && (
            <Card className="border-border bg-card">
              <CardHeader>
                <CardTitle className="text-lg text-card-foreground">Characters</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-2">
                  {pin.characters.map((char: any) => (
                    <Badge
                      key={char.id}
                      variant="outline"
                      className="border-primary/20 text-primary bg-primary/5"
                    >
                      {char.name}
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Sets */}
          {pin.sets && pin.sets.length > 0 && (
            <Card className="border-border bg-card">
              <CardHeader>
                <CardTitle className="text-lg text-card-foreground">Sets & Collections</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-2">
                  {pin.sets.map((set: any) => (
                    <Badge
                      key={set.id}
                      variant="outline"
                      className="border-magic-gold/30 text-magic-gold bg-magic-gold/10"
                    >
                      {set.name}
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Tags */}
          {pin.tags && pin.tags.length > 0 && (
            <Card className="border-border bg-card">
              <CardHeader>
                <CardTitle className="text-lg text-card-foreground">Tags</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="flex flex-wrap gap-2">
                  {pin.tags.map((tag: any) => (
                    <Badge
                      key={tag.id}
                      variant="secondary"
                      className="bg-muted text-muted-foreground"
                    >
                      {tag.name}
                    </Badge>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {/* Purchase Info */}
          {pin.acquisition && (
            <Card className="border-border bg-card">
              <CardHeader>
                <CardTitle className="text-lg text-card-foreground">Purchase Information</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {pin.acquisition.source && (
                  <div>
                    <span className="font-semibold text-card-foreground">Source: </span>
                    <span className="text-muted-foreground">{pin.acquisition.source}</span>
                  </div>
                )}
                {pin.acquisition.pricePaid !== null && pin.acquisition.pricePaid !== undefined && (
                  <div>
                    <span className="font-semibold text-card-foreground">Price Paid: </span>
                    <span className="text-muted-foreground">${Number(pin.acquisition.pricePaid).toFixed(2)}</span>
                  </div>
                )}
                {pin.acquisition.purchaseDate && (
                  <div>
                    <span className="font-semibold text-card-foreground">Purchase Date: </span>
                    <span className="text-muted-foreground">
                      {new Date(pin.acquisition.purchaseDate).toLocaleDateString()}
                    </span>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
