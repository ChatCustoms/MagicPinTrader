'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { ArrowLeft, Search, Plus, X, Calendar, Layers, Heart, Check } from 'lucide-react';
import { SetProgress } from '@/components/sets/set-progress';
import Link from 'next/link';
import { toast } from 'sonner';
import Image from 'next/image';

interface Pin {
  id: string;
  title: string;
  description: string | null;
  releaseYear: number | null;
  manufacturer: string | null;
  isLimitedEdition: boolean;
  editionSize: number | null;
  status: string;
  photos: Array<{ url: string; alt: string | null }>;
  franchise: { name: string } | null;
  characters: Array<{ character: { name: string } }>;
  myKinds?: Array<'OWNED' | 'WISHLIST'>; // the viewer's own copy / wish
}

type Show = 'all' | 'missing' | 'owned';
const owns = (pin: Pin) => pin.myKinds?.includes('OWNED') ?? false;
const wishes = (pin: Pin) => pin.myKinds?.includes('WISHLIST') ?? false;

interface PinSet {
  id: string;
  name: string;
  year: number | null;
  notes: string | null;
}

export default function SetDetailPage() {
  const params = useParams();
  const setId = params.id as string;
  const [searchQuery, setSearchQuery] = useState('');
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [selectedPins, setSelectedPins] = useState<Set<string>>(new Set());
  const [pinSearchQuery, setPinSearchQuery] = useState('');
  const [show, setShow] = useState<Show>('all');

  const queryClient = useQueryClient();

  // Set membership is catalog data: only staff change it for approved pins
  // (submitters add their own pending pins to sets from the pin's page)
  const { data: session } = useSession();
  const isStaff = session?.user?.role === 'MODERATOR' || session?.user?.role === 'ADMIN';

  // Fetch set details
  const { data: set, isLoading: setLoading } = useQuery<PinSet>({
    queryKey: ['set', setId],
    queryFn: async () => {
      const res = await fetch(`/api/lookup/sets`);
      if (!res.ok) throw new Error('Failed to fetch set');
      const sets = await res.json();
      const foundSet = sets.find((s: PinSet) => s.id === setId);
      if (!foundSet) throw new Error('Set not found');
      return foundSet;
    },
  });

  // Fetch pins in this set
  const { data: pins, isLoading: pinsLoading } = useQuery<Pin[]>({
    queryKey: ['set-pins', setId],
    queryFn: async () => {
      const res = await fetch(`/api/lookup/sets/${setId}/pins`);
      if (!res.ok) throw new Error('Failed to fetch pins');
      return res.json();
    },
  });

  // Fetch all available pins for adding
  const { data: availablePins } = useQuery<Pin[]>({
    queryKey: ['pins', 'approved'],
    queryFn: async () => {
      const res = await fetch('/api/pins?status=APPROVED&limit=1000');
      if (!res.ok) throw new Error('Failed to fetch pins');
      const data = await res.json();
      return data.pins || [];
    },
    enabled: isAddDialogOpen,
  });

  // Add pins mutation
  const addPinsMutation = useMutation({
    mutationFn: async (pinIds: string[]) => {
      const res = await fetch(`/api/lookup/sets/${setId}/pins`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pinIds }),
      });
      if (!res.ok) throw new Error('Failed to add pins');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['set-pins', setId] });
      setIsAddDialogOpen(false);
      setSelectedPins(new Set());
      setPinSearchQuery('');
      toast.success('Pins added to set successfully');
    },
    onError: () => {
      toast.error('Failed to add pins to set');
    },
  });

  // Remove pin mutation
  const removePinMutation = useMutation({
    mutationFn: async (pinId: string) => {
      const res = await fetch(`/api/lookup/sets/${setId}/pins`, {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pinIds: [pinId] }),
      });
      if (!res.ok) throw new Error('Failed to remove pin');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['set-pins', setId] });
      toast.success('Pin removed from set');
    },
    onError: () => {
      toast.error('Failed to remove pin');
    },
  });

  // Add pins to the viewer's wishlist, one request each. "Already there"
  // (409) counts as done.
  const wishlistMutation = useMutation({
    mutationFn: async (pinIds: string[]) => {
      let added = 0;
      let failed = 0;
      for (const pinId of pinIds) {
        const res = await fetch('/api/collection', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pinId, kind: 'WISHLIST' }),
        });
        if (res.ok) added++;
        else if (res.status !== 409) failed++;
      }
      return { added, failed };
    },
    onSuccess: ({ added, failed }) => {
      queryClient.invalidateQueries({ queryKey: ['set-pins', setId] });
      queryClient.invalidateQueries({ queryKey: ['collection'] });
      if (failed > 0) toast.error(`${failed} pin${failed !== 1 ? 's' : ''} couldn't be added. Please try again.`);
      else toast.success(added === 1 ? 'Added to your wishlist' : `Added ${added} pins to your wishlist`);
    },
    onError: () => {
      toast.error('Could not add to your wishlist');
    },
  });

  const handleAddPins = () => {
    if (selectedPins.size === 0) {
      toast.error('Please select at least one pin');
      return;
    }
    addPinsMutation.mutate(Array.from(selectedPins));
  };

  const togglePinSelection = (pinId: string) => {
    const newSelection = new Set(selectedPins);
    if (newSelection.has(pinId)) {
      newSelection.delete(pinId);
    } else {
      newSelection.add(pinId);
    }
    setSelectedPins(newSelection);
  };

  const ownedCount = pins?.filter(owns).length ?? 0;
  const missing = pins?.filter((p) => !owns(p)) ?? [];
  const missingNotWished = missing.filter((p) => !wishes(p));

  const filteredPins = pins?.filter((pin) =>
    pin.title.toLowerCase().includes(searchQuery.toLowerCase()) &&
    (show === 'all' || (show === 'owned' ? owns(pin) : !owns(pin)))
  );

  // Filter available pins to exclude already added pins
  const pinsInSet = new Set(pins?.map((p) => p.id) || []);
  const filteredAvailablePins = availablePins?.filter(
    (pin) =>
      !pinsInSet.has(pin.id) &&
      pin.title.toLowerCase().includes(pinSearchQuery.toLowerCase())
  );

  if (setLoading) {
    return (
      <div className="space-y-6">
        <Skeleton className="h-20 w-full" />
        <Skeleton className="h-96 w-full" />
      </div>
    );
  }

  if (!set) {
    return (
      <div className="text-center py-12">
        <h2 className="text-2xl font-bold text-card-foreground">Set not found</h2>
        <Button asChild className="mt-4">
          <Link href="/sets">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Sets
          </Link>
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="space-y-4">
        <Button variant="ghost" asChild>
          <Link href="/sets">
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Sets
          </Link>
        </Button>

        <div className="flex items-start justify-between">
          <div className="flex-1">
            <div className="flex items-center gap-3">
              <h1 className="font-heading text-4xl font-bold text-primary">{set.name}</h1>
              {set.year && (
                <Badge variant="outline" className="text-lg">
                  <Calendar className="mr-1 h-4 w-4" />
                  {set.year}
                </Badge>
              )}
            </div>
            {set.notes && (
              <p className="mt-2 text-muted-foreground">{set.notes}</p>
            )}
            <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
              <Layers className="h-4 w-4" />
              <span>{pins?.length || 0} pins in this set</span>
            </div>
            {pins && pins.length > 0 && (
              <div className="mt-3 max-w-md space-y-3">
                <SetProgress owned={ownedCount} total={pins.length} />
                {missingNotWished.length > 0 && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => wishlistMutation.mutate(missingNotWished.map((p) => p.id))}
                    disabled={wishlistMutation.isPending}
                  >
                    <Heart className="mr-2 h-4 w-4" />
                    {wishlistMutation.isPending
                      ? 'Adding...'
                      : `Add ${missingNotWished.length} missing pin${missingNotWished.length !== 1 ? 's' : ''} to my wishlist`}
                  </Button>
                )}
              </div>
            )}
          </div>

          {isStaff && (
          <Dialog open={isAddDialogOpen} onOpenChange={setIsAddDialogOpen}>
            <DialogTrigger asChild>
              <Button className="bg-secondary text-secondary-foreground hover:bg-accent">
                <Plus className="mr-2 h-4 w-4" />
                Add Pins
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-4xl max-h-[80vh] overflow-hidden flex flex-col">
              <DialogHeader>
                <DialogTitle>Add Pins to {set.name}</DialogTitle>
                <DialogDescription>
                  Select pins to add to this set. Pins can belong to multiple sets.
                </DialogDescription>
              </DialogHeader>

              <div className="flex-1 overflow-y-auto">
                <div className="space-y-4 py-4">
                  {/* Search */}
                  <div className="relative">
                    <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
                    <Input
                      placeholder="Search pins..."
                      value={pinSearchQuery}
                      onChange={(e) => setPinSearchQuery(e.target.value)}
                      className="pl-10"
                    />
                  </div>

                  {/* Selected count */}
                  {selectedPins.size > 0 && (
                    <div className="text-sm text-muted-foreground">
                      {selectedPins.size} pin(s) selected
                    </div>
                  )}

                  {/* Available pins grid */}
                  <div className="grid gap-3 max-h-96 overflow-y-auto">
                    {filteredAvailablePins?.map((pin) => (
                      <div
                        key={pin.id}
                        className={`flex items-center gap-3 p-3 border rounded-lg cursor-pointer transition-all ${
                          selectedPins.has(pin.id)
                            ? 'border-magic-gold bg-magic-gold/10'
                            : 'border-border hover:border-magic-gold/50'
                        }`}
                        onClick={() => togglePinSelection(pin.id)}
                      >
                        <input
                          type="checkbox"
                          checked={selectedPins.has(pin.id)}
                          onChange={() => {}}
                          className="h-4 w-4"
                        />
                        {pin.photos[0] && (
                          <Image
                            src={pin.photos[0].url}
                            alt={pin.photos[0].alt || pin.title}
                            width={48}
                            height={48}
                            className="rounded object-cover"
                          />
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="font-medium text-card-foreground truncate">
                            {pin.title}
                          </div>
                          <div className="text-xs text-muted-foreground">
                            {pin.franchise?.name}
                            {pin.releaseYear && ` • ${pin.releaseYear}`}
                          </div>
                        </div>
                      </div>
                    ))}
                    {filteredAvailablePins?.length === 0 && (
                      <div className="text-center py-8 text-muted-foreground">
                        {pinSearchQuery
                          ? 'No pins found matching your search'
                          : 'All pins have been added to this set'}
                      </div>
                    )}
                  </div>
                </div>
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setIsAddDialogOpen(false);
                    setSelectedPins(new Set());
                    setPinSearchQuery('');
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  onClick={handleAddPins}
                  disabled={selectedPins.size === 0 || addPinsMutation.isPending}
                >
                  {addPinsMutation.isPending
                    ? 'Adding...'
                    : `Add ${selectedPins.size} Pin${selectedPins.size !== 1 ? 's' : ''}`}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
          )}
        </div>
      </div>

      {/* Search */}
      <Card className="border-border bg-card">
        <CardContent className="pt-6">
          <div className="relative">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search pins in this set..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10"
            />
          </div>
          <div className="mt-3 flex flex-wrap gap-2" role="group" aria-label="Show">
            {([
              ['all', `All (${pins?.length ?? 0})`],
              ['missing', `Missing (${missing.length})`],
              ['owned', `Owned (${ownedCount})`],
            ] as const).map(([value, label]) => (
              <Button
                key={value}
                type="button"
                size="sm"
                variant={show === value ? 'default' : 'outline'}
                aria-pressed={show === value}
                onClick={() => setShow(value)}
              >
                {label}
              </Button>
            ))}
          </div>
        </CardContent>
      </Card>

      {/* Pins Grid */}
      {pinsLoading ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[...Array(6)].map((_, i) => (
            <Card key={i} className="border-border">
              <Skeleton className="h-48 w-full" />
              <CardHeader>
                <Skeleton className="h-6 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
              </CardHeader>
            </Card>
          ))}
        </div>
      ) : filteredPins && filteredPins.length > 0 ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filteredPins.map((pin) => (
            <Card
              key={pin.id}
              className="border-border bg-card hover:border-magic-gold hover:shadow-lg transition-all group relative"
            >
              {isStaff && (
              <Button
                variant="destructive"
                size="icon"
                className="absolute top-2 right-2 z-10 h-8 w-8 opacity-0 group-hover:opacity-100 transition-opacity"
                onClick={() => removePinMutation.mutate(pin.id)}
                disabled={removePinMutation.isPending}
              >
                <X className="h-4 w-4" />
              </Button>
              )}

              <Link href={`/pins/${pin.id}`}>
                {pin.photos[0] && (
                  <div className="relative w-full h-48">
                    <Image
                      src={pin.photos[0].url}
                      alt={pin.photos[0].alt || pin.title}
                      fill
                      className="object-cover rounded-t-lg"
                    />
                  </div>
                )}
                <CardHeader>
                  <CardTitle className="text-lg font-heading text-card-foreground group-hover:text-primary transition-colors">
                    {pin.title}
                  </CardTitle>
                  <CardDescription className="flex flex-wrap gap-2">
                    {pin.franchise && (
                      <Badge variant="secondary">{pin.franchise.name}</Badge>
                    )}
                    {pin.releaseYear && (
                      <Badge variant="outline">{pin.releaseYear}</Badge>
                    )}
                    {pin.isLimitedEdition && (
                      <Badge className="bg-magic-gold text-primary">LE</Badge>
                    )}
                    {owns(pin) && (
                      <Badge className="bg-green-600 text-white">
                        <Check className="mr-1 h-3 w-3" />
                        Owned
                      </Badge>
                    )}
                    {!owns(pin) && wishes(pin) && (
                      <Badge variant="outline">
                        <Heart className="mr-1 h-3 w-3" />
                        On wishlist
                      </Badge>
                    )}
                  </CardDescription>
                </CardHeader>
              </Link>
              {!owns(pin) && !wishes(pin) && (
                <CardContent className="pt-0">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => wishlistMutation.mutate([pin.id])}
                    disabled={wishlistMutation.isPending}
                  >
                    <Heart className="mr-2 h-4 w-4" />
                    Add to wishlist
                  </Button>
                </CardContent>
              )}
            </Card>
          ))}
        </div>
      ) : (
        <Card className="border-border bg-card">
          <CardContent className="py-12 text-center">
            <Layers className="mx-auto h-12 w-12 text-muted-foreground" />
            <h3 className="mt-4 text-lg font-semibold text-card-foreground">
              {pins && pins.length > 0 && show === 'missing' && !searchQuery
                ? 'You own every pin in this set'
                : pins && pins.length > 0
                  ? 'No pins to show'
                  : 'No pins in this set'}
            </h3>
            <p className="mt-2 text-sm text-muted-foreground">
              {searchQuery
                ? 'Try adjusting your search terms'
                : pins && pins.length > 0
                  ? show === 'owned' ? "You don't own any pins in this set yet" : ''
                  : 'Get started by adding pins to this set'}
            </p>
            {!searchQuery && isStaff && (!pins || pins.length === 0) && (
              <Button
                className="mt-4 bg-secondary text-secondary-foreground hover:bg-accent"
                onClick={() => setIsAddDialogOpen(true)}
              >
                <Plus className="mr-2 h-4 w-4" />
                Add Your First Pin
              </Button>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
