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
import { ArrowLeft, Search, Plus, X, Calendar, Layers, Heart, Check, Pencil, Globe, MessageSquarePlus } from 'lucide-react';
import { SetProgress } from '@/components/sets/set-progress';
import { SetModerationActions } from '@/components/moderation/set-moderation-actions';
import { ShareButton } from '@/components/community/share-button';
import { MySetsButton } from '@/components/sets/my-sets-button';
import { collectPins, mergedNote } from '@/lib/collect-pins';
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
  status: 'PENDING' | 'APPROVED' | 'REJECTED' | 'NEEDS_REVISION' | 'ARCHIVED';
  contributor: string | null;
  moderationNotes?: string | null; // only for the contributor and staff
  canEdit: boolean;
  isMine: boolean;
  inMySets: boolean;
  myCorrection: { id: string; status: 'PENDING' | 'ACCEPTED' | 'REJECTED'; reviewNotes: string | null } | null;
}

// What a set that isn't published yet looks like to its contributor (and staff)
const STATUS_NOTE: Partial<Record<PinSet['status'], { title: string; body: string }>> = {
  PENDING: { title: 'Waiting for review', body: 'Only you and the moderators can see this set until it is approved. You can still edit it.' },
  NEEDS_REVISION: { title: 'Changes requested', body: 'A moderator asked for changes. Edit the set and send it back for review.' },
  REJECTED: { title: 'Not approved', body: 'This set was not approved, so only you and the moderators can see it.' },
  ARCHIVED: { title: 'Archived', body: 'This set is hidden from everyone.' },
};

export default function SetDetailPage() {
  const params = useParams();
  const setId = params.id as string;
  const [searchQuery, setSearchQuery] = useState('');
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
      const res = await fetch(`/api/sets/${setId}`);
      if (res.status === 404) throw new Error('not found');
      if (!res.ok) throw new Error('Failed to fetch set');
      return res.json();
    },
    // a missing (or hidden) set won't appear by asking again
    retry: (count, error) => error.message !== 'not found' && count < 3,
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

  // Add pins to the viewer's wishlist or collection (I have it). Owning a
  // pin takes it off the wishlist.
  const collectMutation = useMutation({
    mutationFn: ({ kind, pinIds }: { kind: 'OWNED' | 'WISHLIST'; pinIds: string[] }) => collectPins(kind, pinIds),
    onSuccess: (r, { kind, pinIds }) => {
      queryClient.invalidateQueries({ queryKey: ['set-pins', setId] });
      queryClient.invalidateQueries({ queryKey: ['sets'] });
      queryClient.invalidateQueries({ queryKey: ['collection'] });
      if (r.unavailable > 0) toast.error(`${r.unavailable} pin${r.unavailable !== 1 ? 's' : ''} couldn't be added.`);
      else if (r.merged > 0) toast.success(mergedNote(r.merged)); // the list reloads above
      else if (kind === 'OWNED') toast.success(pinIds.length === 1 ? 'Added to your collection' : `Added ${pinIds.length} pins to your collection`);
      else toast.success(pinIds.length === 1 ? 'Added to your wishlist' : `Added ${r.added} pins to your wishlist`);
    },
    onError: (error) => toast.error(error instanceof Error ? error.message : 'Something went wrong'),
  });

  const ownedCount = pins?.filter(owns).length ?? 0;
  const missing = pins?.filter((p) => !owns(p)) ?? [];
  const missingNotWished = missing.filter((p) => !wishes(p));

  const filteredPins = pins?.filter((pin) =>
    pin.title.toLowerCase().includes(searchQuery.toLowerCase()) &&
    (show === 'all' || (show === 'owned' ? owns(pin) : !owns(pin)))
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

        {STATUS_NOTE[set.status] && (
          <div role="status" className={`rounded-lg border p-4 text-sm ${set.status === 'NEEDS_REVISION' ? 'border-magic-gold bg-magic-gold/10' : set.status === 'REJECTED' ? 'border-magic-red bg-magic-red/10' : 'border-border bg-muted/50'}`}>
            <p className="font-semibold text-foreground">{STATUS_NOTE[set.status]!.title}</p>
            <p className="mt-1 text-muted-foreground">
              {set.isMine || set.status === 'ARCHIVED' ? STATUS_NOTE[set.status]!.body : 'Only the contributor and moderators can see this set.'}
            </p>
            {set.moderationNotes && (
              <p className="mt-2 whitespace-pre-line text-foreground"><span className="font-semibold">Moderator note:</span> {set.moderationNotes}</p>
            )}
          </div>
        )}

        {set.myCorrection && (
          <div role="status" className={`rounded-lg border p-4 text-sm ${set.myCorrection.status === 'REJECTED' ? 'border-border bg-muted/50' : 'border-magic-gold bg-magic-gold/10'}`}>
            <p className="font-semibold text-foreground">
              {set.myCorrection.status === 'PENDING'
                ? 'Your suggested fix is waiting for review'
                : set.myCorrection.status === 'ACCEPTED'
                  ? 'Your suggested fix was accepted. Thank you!'
                  : 'Your suggested fix wasn\u2019t accepted'}
            </p>
            {set.myCorrection.reviewNotes && <p className="mt-1 whitespace-pre-line text-muted-foreground">Moderator note: {set.myCorrection.reviewNotes}</p>}
            {set.myCorrection.status === 'PENDING' && (
              <Button
                variant="ghost"
                size="sm"
                className="mt-2"
                onClick={async () => {
                  const res = await fetch(`/api/corrections/${set.myCorrection!.id}`, { method: 'DELETE' });
                  if (res.ok) {
                    toast.success('Suggestion withdrawn');
                    queryClient.invalidateQueries({ queryKey: ['set', setId] });
                  } else toast.error('Could not withdraw the suggestion');
                }}
              >
                Withdraw it
              </Button>
            )}
          </div>
        )}

        {isStaff && (
          <Card className="border-border bg-card">
            <CardHeader className="pb-2">
              <CardTitle className="text-base text-card-foreground">Moderation</CardTitle>
            </CardHeader>
            <CardContent>
              <SetModerationActions
                setId={set.id}
                status={set.status}
                notApprovedPins={pins?.filter((p) => p.status !== 'APPROVED').length ?? 0}
                onDone={() => {
                  queryClient.invalidateQueries({ queryKey: ['set', setId] });
                  queryClient.invalidateQueries({ queryKey: ['sets'] });
                }}
              />
            </CardContent>
          </Card>
        )}

        <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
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
            {set.contributor && (
              <p className="mt-1 text-sm text-muted-foreground">Submitted by {set.contributor}</p>
            )}
            {set.notes && (
              <p className="mt-2 whitespace-pre-line text-muted-foreground">{set.notes}</p>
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
                    onClick={() => collectMutation.mutate({ kind: 'WISHLIST', pinIds: missingNotWished.map((p) => p.id) })}
                    disabled={collectMutation.isPending}
                  >
                    <Heart className="mr-2 h-4 w-4" />
                    {collectMutation.isPending
                      ? 'Adding...'
                      : `Add ${missingNotWished.length} missing pin${missingNotWished.length !== 1 ? 's' : ''} to my wishlist`}
                  </Button>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-col gap-2">
            {set.status !== 'ARCHIVED' && (
              <MySetsButton
                key={String(set.inMySets)}
                setId={set.id}
                inMySets={set.inMySets}
                onChange={() => queryClient.invalidateQueries({ queryKey: ['sets'] })}
              />
            )}
            {set.canEdit && (
              <Button asChild className="bg-secondary text-secondary-foreground hover:bg-accent">
                <Link href={`/sets/${set.id}/edit`}>
                  <Pencil className="mr-2 h-4 w-4" />
                  {set.isMine && set.status !== 'APPROVED' ? 'Edit submission' : 'Edit set'}
                </Link>
              </Button>
            )}
            {set.status === 'APPROVED' && !set.canEdit && set.myCorrection?.status !== 'PENDING' && (
              <Button asChild variant="outline">
                <Link href={`/sets/${set.id}/suggest`}>
                  <MessageSquarePlus className="mr-2 h-4 w-4" />
                  Suggest a fix
                </Link>
              </Button>
            )}
            {/* Published sets have a public page anyone can open */}
            {set.status === 'APPROVED' && (
              <>
                <ShareButton path={`/community/${set.id}`} title={set.name} />
                <Button asChild variant="ghost" size="sm">
                  <Link href={`/community/${set.id}`}>
                    <Globe className="mr-2 h-4 w-4" />
                    Public page
                  </Link>
                </Button>
              </>
            )}
          </div>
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
              {!owns(pin) && (
                <CardContent className="flex flex-wrap gap-2 pt-0">
                  <Button
                    size="sm"
                    className="bg-green-600 text-white hover:bg-green-700"
                    onClick={() => collectMutation.mutate({ kind: 'OWNED', pinIds: [pin.id] })}
                    disabled={collectMutation.isPending}
                  >
                    <Check className="mr-2 h-4 w-4" />
                    I have it
                  </Button>
                  {!wishes(pin) && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => collectMutation.mutate({ kind: 'WISHLIST', pinIds: [pin.id] })}
                      disabled={collectMutation.isPending}
                    >
                      <Heart className="mr-2 h-4 w-4" />
                      Add to wishlist
                    </Button>
                  )}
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
                  : ''}
            </p>
            {!searchQuery && set.canEdit && (!pins || pins.length === 0) && (
              <Button asChild className="mt-4 bg-secondary text-secondary-foreground hover:bg-accent">
                <Link href={`/sets/${set.id}/edit`}>
                  <Plus className="mr-2 h-4 w-4" />
                  Add pins
                </Link>
              </Button>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
