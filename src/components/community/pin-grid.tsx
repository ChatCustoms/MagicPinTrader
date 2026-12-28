'use client';

// A set's pins in order. Tapping one shows its photo large, with the
// previous and next pins a tap of the arrows away.
//
// Signed in (`mine` given: the viewer's own collection and wishlist for
// these pins, nobody else's), it also shows their progress, marks the pins
// they have or want, and lets them add pins to either.
import { useState } from 'react';
import Link from 'next/link';
import { Check, ChevronLeft, ChevronRight, Heart } from 'lucide-react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { PinImage } from '@/components/community/pin-image';
import { SizedPinPhoto } from '@/components/pins/sized-pin-photo';
import { SetProgress } from '@/components/sets/set-progress';
import { collectPins, mergedNote } from '@/lib/collect-pins';
import type { CommunityPin } from '@/lib/community-sets';

export type Kinds = Record<string, ('OWNED' | 'WISHLIST')[]>;
type Show = 'all' | 'missing' | 'owned';

function Badges({ pin, owned, wished }: { pin: CommunityPin; owned?: boolean; wished?: boolean }) {
  return (
    <div className="flex flex-wrap gap-1">
      {pin.releaseYear && <Badge variant="outline">{pin.releaseYear}</Badge>}
      {pin.isLimitedEdition && <Badge className="bg-magic-gold text-primary">LE{pin.editionSize ? ` ${pin.editionSize}` : ''}</Badge>}
      {owned && (
        <Badge className="bg-green-600 text-white">
          <Check className="mr-1 h-3 w-3" />
          Have it
        </Badge>
      )}
      {!owned && wished && (
        <Badge variant="outline">
          <Heart className="mr-1 h-3 w-3" />
          Wishlist
        </Badge>
      )}
    </div>
  );
}

export function PinGrid({ pins, mine }: { pins: CommunityPin[]; mine?: Kinds }) {
  const signedIn = mine !== undefined;
  const [kinds, setKinds] = useState<Kinds>(mine ?? {});
  const [show, setShow] = useState<Show>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const owns = (id: string) => kinds[id]?.includes('OWNED') ?? false;
  const wishes = (id: string) => kinds[id]?.includes('WISHLIST') ?? false;
  const ownedCount = pins.filter((p) => owns(p.id)).length;
  const missingNotWished = pins.filter((p) => !owns(p.id) && !wishes(p.id));
  // The pin open in the viewer stays listed until it's closed, so marking it
  // "I have it" under Missing doesn't snatch it away
  const shown = pins.filter((p) => show === 'all' || (show === 'owned') === owns(p.id) || p.id === openId);

  // The viewer steps through the pins currently shown
  const openIndex = openId === null ? -1 : shown.findIndex((p) => p.id === openId);
  const pin = openIndex >= 0 ? shown[openIndex] : null;
  const step = (by: -1 | 1) => shown.length > 0 && setOpenId(shown[(openIndex + by + shown.length) % shown.length].id);

  const collect = async (kind: 'OWNED' | 'WISHLIST', ids: string[]) => {
    setBusy(true);
    try {
      const r = await collectPins(kind, ids);
      // Mark the pins actually added: a merged pin went to the pin kept
      const keptFor = new Map(r.redirects.map((x) => [x.from, x.to]));
      setKinds((k) => {
        const next = { ...k };
        for (const id of ids.map((i) => keptFor.get(i) ?? i)) {
          if (kind === 'OWNED') next[id] = ['OWNED']; // owning takes it off the wishlist
          else if (!next[id]?.includes('OWNED')) next[id] = ['WISHLIST'];
        }
        return next;
      });
      if (r.unavailable > 0) toast.error(`${r.unavailable} pin${r.unavailable !== 1 ? 's' : ''} couldn't be added.`);
      else if (r.merged > 0) toast.success(mergedNote(r.merged));
      else if (kind === 'OWNED') toast.success('Added to your collection');
      else toast.success(ids.length === 1 ? 'Added to your wishlist' : `Added ${r.added} pins to your wishlist`);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const actions = (p: CommunityPin) =>
    !owns(p.id) && (
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="bg-green-600 text-white hover:bg-green-700" disabled={busy} onClick={() => collect('OWNED', [p.id])}>
          <Check className="mr-1 h-4 w-4" />I have it
        </Button>
        {!wishes(p.id) && (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => collect('WISHLIST', [p.id])}>
            <Heart className="mr-1 h-4 w-4" />
            Wishlist
          </Button>
        )}
      </div>
    );

  return (
    <div className="space-y-4">
      {signedIn && pins.length > 0 && (
        <Card className="border-border bg-card">
          <CardContent className="space-y-3 pt-6">
            <SetProgress owned={ownedCount} total={pins.length} />
            <div className="flex flex-wrap items-center gap-2">
              {(['all', 'missing', 'owned'] as const).map((s) => (
                <Button key={s} size="sm" variant={show === s ? 'default' : 'outline'} aria-pressed={show === s} onClick={() => setShow(s)}>
                  {s === 'all' ? `All (${pins.length})` : s === 'missing' ? `Missing (${pins.length - ownedCount})` : `Have (${ownedCount})`}
                </Button>
              ))}
              {missingNotWished.length > 0 && (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => collect('WISHLIST', missingNotWished.map((p) => p.id))}>
                  <Heart className="mr-1 h-4 w-4" />
                  Wishlist {missingNotWished.length} missing
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {shown.length === 0 ? (
        <p className="py-8 text-center text-muted-foreground">{show === 'missing' ? 'You have every pin in this set!' : 'You don’t have any of these pins yet.'}</p>
      ) : (
        <ol className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          {shown.map((p) => (
            <li key={p.id}>
              <Card className="flex h-full flex-col overflow-hidden border-border bg-card p-0">
                <button type="button" onClick={() => setOpenId(p.id)} className="block w-full text-left hover:opacity-90" aria-label={`Show ${p.title}`}>
                  <PinImage url={p.photoUrl} alt={p.title} className="aspect-square w-full" />
                  <div className="space-y-1 p-3 pb-2">
                    <p className="text-xs text-muted-foreground">#{pins.indexOf(p) + 1}</p>
                    <h2 className="line-clamp-3 text-sm font-semibold text-card-foreground">{p.title}</h2>
                    <Badges pin={p} owned={owns(p.id)} wished={wishes(p.id)} />
                  </div>
                </button>
                {signedIn && <div className="mt-auto px-3 pb-3">{actions(p)}</div>}
              </Card>
            </li>
          ))}
        </ol>
      )}

      <Dialog open={pin !== null} onOpenChange={(o) => !o && setOpenId(null)}>
        {pin && (
          <DialogContent
            className="max-h-[95vh] overflow-y-auto"
            onKeyDown={(e) => {
              if (e.key === 'ArrowLeft') step(-1);
              if (e.key === 'ArrowRight') step(1);
            }}
          >
            <SizedPinPhoto url={pin.photoUrl} alt={pin.title} className="mx-auto aspect-square w-full max-w-md rounded-md" />
            <DialogTitle className="pr-6">{pin.title}</DialogTitle>
            <DialogDescription>
              Pin {pins.indexOf(pin) + 1} of {pins.length}
            </DialogDescription>
            <Badges pin={pin} owned={owns(pin.id)} wished={wishes(pin.id)} />
            {signedIn && actions(pin)}
            <div className="flex items-center justify-between gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => step(-1)} disabled={shown.length < 2} aria-label="Previous pin">
                <ChevronLeft className="h-4 w-4" />
              </Button>
              {signedIn && (
                <Button asChild size="sm" variant="ghost">
                  <Link href={`/pins/${pin.id}`}>Open pin page</Link>
                </Button>
              )}
              <Button type="button" variant="outline" size="sm" onClick={() => step(1)} disabled={shown.length < 2} aria-label="Next pin">
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}
