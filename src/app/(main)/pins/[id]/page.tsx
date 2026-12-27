'use client';

import { use, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { useSession } from 'next-auth/react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { ArrowLeft, Edit, Trash2, Pin as PinIcon, Calendar, Building2, Hash, Sparkles, Layers, Merge, MessageSquareWarning, Send, Clock } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { YourCopyPanel } from '@/components/pins/your-copy-panel';
import { FingerprintStatus } from '@/components/pins/fingerprint-status';
import { ReportPinDialog } from '@/components/pins/report-pin-dialog';
import { MergePinDialog } from '@/components/pins/merge-pin-dialog';
import { SizedPinPhoto } from '@/components/pins/sized-pin-photo';
import { TraderDetails } from '@/components/trade/trader-details';

interface PinDetailProps {
  params: Promise<{
    id: string;
  }>;
}

export default function PinDetailPage({ params }: PinDetailProps) {
  const { id } = use(params);
  const router = useRouter();
  const { data: session } = useSession();
  // ?fingerprint=1: just created with photos, so prepare them for matching now
  const autoFingerprint = useSearchParams()?.get('fingerprint') === '1';
  const [pin, setPin] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [deleting, setDeleting] = useState(false);
  const [isAddToSetDialogOpen, setIsAddToSetDialogOpen] = useState(false);
  const [availableSets, setAvailableSets] = useState<any[]>([]);
  const [selectedSets, setSelectedSets] = useState<Set<string>>(new Set());
  const [addingToSets, setAddingToSets] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [resubmitting, setResubmitting] = useState(false);

  // Loads the catalog pin plus the caller's own copy of it (myItems)
  const loadPin = useCallback(async () => {
    try {
      const res = await fetch(`/api/pins/${id}`);
      if (!res.ok) {
        throw new Error('Pin not found');
      }
      const data = await res.json();

      // Merged into another pin: go there instead
      if (data.mergedInto) {
        toast.info(`This pin was merged into “${data.mergedInto.title}”`);
        router.replace(`/pins/${data.mergedInto.id}`);
        return;
      }

      // Transform nested API response to match expected structure
      setPin({
        ...data,
        sets: data.sets?.map((s: any) => s.set) || [],
        characters: data.characters?.map((c: any) => c.character) || [],
        tags: data.tags?.map((t: any) => t.tag) || [],
      });
    } catch (error: any) {
      toast.error(error.message || 'Failed to load pin');
      router.push('/pins');
    } finally {
      setLoading(false);
    }
  }, [id, router]);

  useEffect(() => {
    loadPin();
  }, [loadPin]);

  // Rejected pin: send it back for review (the button goes away once it's
  // pending again, so it can't be sent twice)
  const handleResubmit = async () => {
    setResubmitting(true);
    try {
      const res = await fetch(`/api/pins/${id}/resubmit`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not resubmit this pin');
      toast.success('Sent back for review. It stays private to you until a moderator approves it.');
      await loadPin();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not resubmit this pin');
      await loadPin();
    } finally {
      setResubmitting(false);
    }
  };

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
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to delete pin');
      }

      toast.success('Pin deleted successfully');
      router.push('/pins');
    } catch (error: any) {
      toast.error(error.message || 'Failed to delete pin');
      setDeleting(false);
    }
  };

  const fetchAvailableSets = async () => {
    try {
      const res = await fetch('/api/lookup/sets');
      if (!res.ok) throw new Error('Failed to fetch sets');
      const sets: { status: string; createdById?: string | null }[] = await res.json();
      // Staff may add pins to any set; anyone else only to their own set
      // while it is pending or needs revision (published sets change
      // through a suggested change on the set's page)
      setAvailableSets(
        pin?.isStaff
          ? sets
          : sets.filter(
              (s) => s.createdById === session?.user?.id && (s.status === 'PENDING' || s.status === 'NEEDS_REVISION')
            )
      );
    } catch (error) {
      toast.error('Failed to load sets');
    }
  };

  const handleAddToSets = async () => {
    if (selectedSets.size === 0) {
      toast.error('Please select at least one set');
      return;
    }

    setAddingToSets(true);
    try {
      // Add pin to each selected set
      const promises = Array.from(selectedSets).map((setId) =>
        fetch(`/api/lookup/sets/${setId}/pins`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pinIds: [id] }),
        })
      );

      const results = await Promise.all(promises);
      const failed = results.find((r) => !r.ok);
      if (failed) {
        const data = await failed.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to add pin to sets');
      }

      toast.success(`Pin added to ${selectedSets.size} set(s) successfully`);
      setIsAddToSetDialogOpen(false);
      setSelectedSets(new Set());

      // Refresh pin data to show updated sets
      await loadPin();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to add pin to sets');
      // Some sets may have been added before the failure
      await loadPin();
    } finally {
      setAddingToSets(false);
    }
  };

  const toggleSetSelection = (setId: string) => {
    const newSelection = new Set(selectedSets);
    if (newSelection.has(setId)) {
      newSelection.delete(setId);
    } else {
      newSelection.add(setId);
    }
    setSelectedSets(newSelection);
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
            My Collection
          </Link>
        </Button>
        {/* Catalog edits: staff, or the submitter until the pin is approved */}
        {pin.canEdit && (
        <div className="flex gap-2">
          <Dialog open={isAddToSetDialogOpen} onOpenChange={(open) => {
            setIsAddToSetDialogOpen(open);
            if (open) fetchAvailableSets();
          }}>
            <DialogTrigger asChild>
              <Button variant="outline" className="border-magic-gold text-magic-gold hover:bg-magic-gold hover:text-primary">
                <Layers className="mr-2 h-4 w-4" />
                Add to Set
              </Button>
            </DialogTrigger>
            <DialogContent className="max-w-2xl max-h-[80vh] overflow-hidden flex flex-col">
              <DialogHeader>
                <DialogTitle>Add Pin to Sets</DialogTitle>
                <DialogDescription>
                  Select one or more sets to add this pin to. Pins can belong to multiple sets.
                </DialogDescription>
              </DialogHeader>

              <div className="flex-1 overflow-y-auto">
                <div className="space-y-3 py-4">
                  {selectedSets.size > 0 && (
                    <div className="text-sm text-muted-foreground mb-2">
                      {selectedSets.size} set(s) selected
                    </div>
                  )}

                  {availableSets.length === 0 ? (
                    <div className="text-center py-8 text-muted-foreground">
                      <Layers className="mx-auto h-12 w-12 mb-2 opacity-50" />
                      {pin.isStaff ? (
                        <p>No sets available. Create a set first.</p>
                      ) : (
                        <p>
                          You have no sets waiting for review. To add this pin to a published set, open the set and
                          suggest a change.
                        </p>
                      )}
                    </div>
                  ) : (
                    availableSets
                      .filter((set) => !pin?.sets?.some((ps: any) => ps.id === set.id))
                      .map((set) => (
                        <div
                          key={set.id}
                          className={`flex items-center gap-3 p-3 border rounded-lg cursor-pointer transition-all ${
                            selectedSets.has(set.id)
                              ? 'border-magic-gold bg-magic-gold/10'
                              : 'border-border hover:border-magic-gold/50'
                          }`}
                          onClick={() => toggleSetSelection(set.id)}
                        >
                          <input
                            type="checkbox"
                            checked={selectedSets.has(set.id)}
                            onChange={() => {}}
                            className="h-4 w-4"
                          />
                          <div className="flex-1">
                            <div className="font-medium text-card-foreground">
                              {set.name}
                            </div>
                            {set.year && (
                              <div className="text-xs text-muted-foreground">
                                {set.year}
                              </div>
                            )}
                          </div>
                          {set._count?.pins !== undefined && (
                            <Badge variant="secondary">
                              {set._count.pins} pins
                            </Badge>
                          )}
                        </div>
                      ))
                  )}

                  {pin?.sets?.length > 0 && availableSets.length > pin.sets.length && (
                    <div className="pt-4 border-t">
                      <p className="text-sm text-muted-foreground mb-2">Already in these sets:</p>
                      <div className="flex flex-wrap gap-2">
                        {pin.sets.map((set: any) => (
                          <Badge key={set.id} variant="outline" className="border-magic-gold/30 text-magic-gold">
                            {set.name}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => {
                    setIsAddToSetDialogOpen(false);
                    setSelectedSets(new Set());
                  }}
                >
                  Cancel
                </Button>
                <Button
                  type="button"
                  onClick={handleAddToSets}
                  disabled={selectedSets.size === 0 || addingToSets}
                >
                  {addingToSets
                    ? 'Adding...'
                    : `Add to ${selectedSets.size} Set${selectedSets.size !== 1 ? 's' : ''}`}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>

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
        )}
      </div>

      {/* Main Content */}
      <div className="grid md:grid-cols-2 gap-6">
        {/* Image Gallery */}
        <Card className="border-border bg-card overflow-hidden">
          <div className="relative aspect-square w-full bg-gradient-to-br from-muted to-muted/50">
            {pin.photos && pin.photos.length > 0 ? (
              <SizedPinPhoto
                url={pin.photos[0].url}
                alt={pin.photos[0].alt || pin.title}
                className="h-full w-full"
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
              {pin.status !== 'APPROVED' && (
                <Badge variant="outline" className="text-sm">
                  {pin.status === 'PENDING' ? 'Pending review' : pin.status === 'REJECTED' ? 'Rejected' : pin.status}
                </Badge>
              )}
            </div>
          </div>

          {/* The moderator's feedback, for this pin's contributor only */}
          {pin.myFeedback && (
            <Card className={pin.status === 'REJECTED' ? 'border-rose-300 bg-rose-50 dark:bg-rose-950/20' : 'border-border bg-card'}>
              <CardContent className="space-y-3 p-4 text-sm">
                {pin.status === 'REJECTED' ? (
                  <p className="flex items-center gap-2 text-base font-semibold">
                    <MessageSquareWarning className="h-5 w-5 text-rose-600" /> A moderator rejected this pin
                  </p>
                ) : (
                  <p className="flex items-center gap-2 text-base font-semibold">
                    <Clock className="h-5 w-5 text-primary" /> Resubmitted: waiting for a moderator
                  </p>
                )}
                <div>
                  <p className="font-medium">{pin.myFeedback.earlier ? 'Feedback on your earlier submission' : 'Moderator\'s feedback'}</p>
                  <p className="mt-1 whitespace-pre-line text-muted-foreground">
                    {pin.myFeedback.notes || 'The moderator didn\'t leave a note.'}
                  </p>
                </div>
                {pin.status === 'REJECTED' ? (
                  <>
                    <p className="text-muted-foreground">
                      Fix what&apos;s needed with Edit (name, details and photos), then resubmit it. It stays private to
                      you until a moderator approves it.
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {pin.canEdit && (
                        <Button variant="outline" size="sm" asChild>
                          <Link href={`/pins/${id}/edit`}><Edit className="mr-1.5 h-4 w-4" /> Edit</Link>
                        </Button>
                      )}
                      {pin.canResubmit && (
                        <Button size="sm" onClick={handleResubmit} disabled={resubmitting}>
                          <Send className="mr-1.5 h-4 w-4" /> {resubmitting ? 'Resubmitting…' : 'Resubmit for review'}
                        </Button>
                      )}
                    </div>
                    {pin.resubmitAfter && (
                      <p className="text-muted-foreground">
                        You can resubmit it from{' '}
                        {new Date(pin.resubmitAfter).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-muted-foreground">
                    It isn&apos;t approved yet and stays private to you until a moderator approves it.
                  </p>
                )}
              </CardContent>
            </Card>
          )}

          {pin.canEdit && (
            <FingerprintStatus
              pinId={pin.id}
              photos={pin.photos || []}
              fingerprintedPhotoIds={pin.fingerprintedPhotoIds || []}
              autoStart={autoFingerprint}
              onDone={loadPin}
            />
          )}

          {/* Report (everyone) and merge (staff) */}
          <div className="flex flex-wrap items-start gap-2">
            <ReportPinDialog pinId={pin.id} myReport={pin.myReport} onReported={loadPin} />
            {pin.isStaff && (
              <>
                <Button type="button" variant="outline" size="sm" onClick={() => setMergeOpen(true)}>
                  <Merge className="mr-1.5 h-4 w-4" /> Merge into another pin
                </Button>
                <MergePinDialog open={mergeOpen} onOpenChange={setMergeOpen}
                  pin={{ id: pin.id, title: pin.title }}
                  onMerged={(keep) => router.replace(`/pins/${keep.id}`)} />
              </>
            )}
          </div>

          <YourCopyPanel
            pinId={pin.id}
            pinApproved={pin.status === 'APPROVED'}
            items={pin.myItems || []}
            onChanged={loadPin}
          />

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

          {/* Who offers this pin for trade (names only) */}
          {pin.tradeListings?.length > 0 && (
            <Card className="border-border bg-card">
              <CardHeader>
                <CardTitle className="text-lg text-card-foreground">Available for trade</CardTitle>
              </CardHeader>
              <CardContent className="space-y-2 text-sm">
                {pin.tradeListings.map((listing: any) => (
                  <div key={listing.id}>
                    <span className="font-semibold text-card-foreground">{listing.user?.name || 'A collector'}</span>
                    {listing.note && <span className="text-muted-foreground">: {listing.note}</span>}
                    {listing.user?.memberSince && <TraderDetails trader={listing.user} className="block" />}
                  </div>
                ))}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
