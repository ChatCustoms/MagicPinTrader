'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Camera, Images, Pin as PinIcon, Plus, Heart } from 'lucide-react';
import { fingerprint, loadMatcher } from '@/lib/clip';
import { FINGERPRINT_MODEL } from '@/lib/fingerprint';
import { setPendingPhoto } from '@/lib/pending-photo';

// Identify a pin: photograph it, see the closest catalog pins, confirm.
// The photo is analysed on this device and is not uploaded or stored.

interface Match {
  similarity: number;
  pin: {
    id: string;
    title: string;
    status: string;
    releaseYear?: number | null;
    isLimitedEdition: boolean;
    editionSize?: number | null;
    photos: { url: string; alt?: string | null }[];
    franchise?: { name: string } | null;
    myItems: { id: string; kind: 'OWNED' | 'WISHLIST'; quantity: number }[];
  };
}

type Stage = 'idle' | 'loading-model' | 'matching' | 'done';

export default function IdentifyPage() {
  const cameraRef = useRef<HTMLInputElement>(null);
  const libraryRef = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<Stage>('idle');
  const [download, setDownload] = useState<number | null>(null);
  const router = useRouter();
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [matches, setMatches] = useState<Match[]>([]);
  const [busyPin, setBusyPin] = useState<string | null>(null);

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      toast.error('Please choose a photo');
      return;
    }
    if (preview) URL.revokeObjectURL(preview);
    setPhoto(file);
    setPreview(URL.createObjectURL(file));
    setMatches([]);
    setDownload(null);

    try {
      setStage('loading-model');
      await loadMatcher((f) => setDownload(f));
      setStage('matching');
      const embedding = await fingerprint(file);
      const res = await fetch('/api/pins/match', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ embedding, model: FINGERPRINT_MODEL }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Matching failed');
      setMatches(data.matches || []);
      setStage('done');
    } catch (error) {
      setStage('idle');
      toast.error(
        error instanceof Error && error.message !== 'Failed to fetch'
          ? error.message
          : 'Could not run photo matching. Check your connection and try again.'
      );
    } finally {
      if (cameraRef.current) cameraRef.current.value = '';
      if (libraryRef.current) libraryRef.current.value = '';
    }
  };

  const add = async (pinId: string, kind: 'OWNED' | 'WISHLIST') => {
    setBusyPin(pinId);
    try {
      const res = await fetch('/api/collection', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pinId, kind }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not add the pin');
      const place = kind === 'OWNED' ? 'Added to your collection' : 'Added to your wishlist';
      toast.success(data.mergedFrom ? `${place}: this pin was merged into another, so that one was added` : place);
      setMatches((ms) =>
        ms.map((m) =>
          m.pin.id === data.pinId
            ? { ...m, pin: { ...m.pin, myItems: [...m.pin.myItems, { id: data.id, kind, quantity: 1 }] } }
            : m
        )
      );
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not add the pin');
    } finally {
      setBusyPin(null);
    }
  };

  const working = stage === 'loading-model' || stage === 'matching';

  return (
    <div className="max-w-2xl mx-auto space-y-6">
      <div>
        <h1 className="font-heading text-3xl md:text-4xl font-bold text-primary">Identify a Pin</h1>
        <p className="text-muted-foreground mt-2">
          Take a photo of a pin to see whether it&apos;s in the catalog and in your collection.
          The photo is checked on this device and isn&apos;t uploaded.
        </p>
      </div>

      {/* Photo inputs: capture="environment" opens the back camera on phones */}
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden"
        onChange={(e) => handleFile(e.target.files?.[0])} />
      <input ref={libraryRef} type="file" accept="image/*" className="hidden"
        onChange={(e) => handleFile(e.target.files?.[0])} />

      <div className="grid grid-cols-2 gap-3">
        <Button onClick={() => cameraRef.current?.click()} disabled={working}
          className="h-20 text-base bg-secondary text-secondary-foreground hover:bg-accent">
          <Camera className="mr-2 h-5 w-5" /> Take a photo
        </Button>
        <Button variant="outline" onClick={() => libraryRef.current?.click()} disabled={working}
          className="h-20 text-base">
          <Images className="mr-2 h-5 w-5" /> Choose a photo
        </Button>
      </div>

      {preview && (
        <Card className="border-border bg-card overflow-hidden">
          <CardContent className="flex items-center gap-4 p-4">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={preview} alt="Your photo" className="h-24 w-24 rounded-md object-cover" />
            <div className="text-sm">
              {stage === 'loading-model' && (
                <>
                  <p className="font-medium">Preparing photo matching…</p>
                  {download !== null && download < 1 && (
                    <p className="text-muted-foreground">
                      Downloading the matching model: {Math.round(download * 100)}%. This happens once per
                      device (about 90 MB), so Wi-Fi helps.
                    </p>
                  )}
                </>
              )}
              {stage === 'matching' && <p className="font-medium">Looking for matches…</p>}
              {stage === 'done' && (
                <p className="font-medium">
                  {matches.length > 0 ? 'Closest pins, best first. Pick the one that matches.' : 'No pins to compare against yet.'}
                </p>
              )}
            </div>
          </CardContent>
        </Card>
      )}

      {stage === 'done' && (
        <div className="space-y-3">
          {matches.map((m, i) => {
            const owned = m.pin.myItems.find((x) => x.kind === 'OWNED');
            const wished = m.pin.myItems.some((x) => x.kind === 'WISHLIST');
            return (
              <Card key={m.pin.id} className={`border-border bg-card ${i === 0 ? 'border-2 border-primary' : ''}`}>
                <CardHeader className="flex flex-row items-center gap-4 space-y-0 p-4">
                  <Link href={`/pins/${m.pin.id}`} className="shrink-0">
                    {m.pin.photos[0] ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={m.pin.photos[0].url} alt={m.pin.title} className="h-20 w-20 rounded-md object-cover" />
                    ) : (
                      <div className="flex h-20 w-20 items-center justify-center rounded-md bg-muted">
                        <PinIcon className="h-8 w-8 text-muted-foreground" />
                      </div>
                    )}
                  </Link>
                  <div className="min-w-0 flex-1 space-y-1">
                    <CardTitle className="text-base">
                      <Link href={`/pins/${m.pin.id}`} className="hover:underline">{m.pin.title}</Link>
                    </CardTitle>
                    <div className="flex flex-wrap gap-1.5">
                      {i === 0 && <Badge className="bg-primary text-primary-foreground text-xs">Best match</Badge>}
                      {m.pin.releaseYear && <Badge variant="outline" className="text-xs">{m.pin.releaseYear}</Badge>}
                      {m.pin.isLimitedEdition && <Badge variant="outline" className="text-xs">LE {m.pin.editionSize || ''}</Badge>}
                      {m.pin.status !== 'APPROVED' && <Badge variant="outline" className="text-xs">{m.pin.status === 'REJECTED' ? 'Rejected' : 'Pending review'}</Badge>}
                      {owned && (
                        <Badge className="bg-green-600 text-white text-xs">
                          You have this{owned.quantity > 1 ? ` (×${owned.quantity})` : ''}
                        </Badge>
                      )}
                      {wished && !owned && <Badge variant="outline" className="text-xs">On your wishlist</Badge>}
                    </div>
                    <p className="text-xs text-muted-foreground">Similarity {Math.round(m.similarity * 100)}%</p>
                  </div>
                </CardHeader>
                {!owned && (
                  <CardContent className="flex flex-wrap gap-2 px-4 pb-4 pt-0">
                    <Button size="sm" onClick={() => add(m.pin.id, 'OWNED')} disabled={busyPin === m.pin.id}
                      className="bg-secondary text-secondary-foreground hover:bg-accent">
                      <Plus className="mr-1 h-4 w-4" /> I have this one
                    </Button>
                    {!wished && (
                      <Button size="sm" variant="outline" onClick={() => add(m.pin.id, 'WISHLIST')} disabled={busyPin === m.pin.id}>
                        <Heart className="mr-1 h-4 w-4" /> Wishlist
                      </Button>
                    )}
                  </CardContent>
                )}
              </Card>
            );
          })}

          <Card className="border-dashed border-border bg-card">
            <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
              <span className="text-muted-foreground">
                None of these? Lookalikes (glitter, colorway, edition) count as different pins.
                Adding it uses your photo as the pin&apos;s first photo.
              </span>
              <Button size="sm" variant="outline"
                onClick={() => {
                  setPendingPhoto(photo);
                  router.push('/pins/new');
                }}>
                <Plus className="mr-1 h-4 w-4" /> Add a new pin
              </Button>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
