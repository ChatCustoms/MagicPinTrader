'use client';

// On a pending pin in the moderation queue: catalog pins it may duplicate
// (same or similar name, closest photos), each with a one-tap merge.

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Loader2 } from 'lucide-react';
import type { SimilarPin } from '@/lib/similar-pins';

interface Props {
  pinId: string;
  pinTitle: string;
  onMerged: () => void;
}

export function PossibleDuplicates({ pinId, pinTitle, onMerged }: Props) {
  const [similar, setSimilar] = useState<SimilarPin[] | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let stale = false;
    fetch(`/api/pins/${pinId}/similar`)
      .then((r) => (r.ok ? r.json() : { similar: [] }))
      .then((d) => !stale && setSimilar(d.similar ?? []))
      .catch(() => !stale && setSimilar([]));
    return () => {
      stale = true;
    };
  }, [pinId]);

  const merge = async (keep: SimilarPin['pin']) => {
    setBusy(true);
    try {
      const send = (confirmPhotosPublic: boolean) =>
        fetch(`/api/pins/${pinId}/merge`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ intoPinId: keep.id, ...(confirmPhotosPublic && { confirmPhotosPublic: true }) }),
        });
      let res = await send(false);
      let data = await res.json().catch(() => ({}));
      // The duplicate isn't approved: its photos would become public
      if (res.status === 409 && data.code === 'CONFIRM_PHOTOS') {
        if (!window.confirm(`${data.error}\n\nShow the photos publicly and merge?`)) {
          setBusy(false);
          setConfirming(null);
          return;
        }
        res = await send(true);
        data = await res.json().catch(() => ({}));
      }
      if (!res.ok) throw new Error(data.error || 'Could not merge');
      toast.success(`Merged “${pinTitle}” into “${keep.title}”`);
      onMerged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not merge');
      setBusy(false);
      setConfirming(null);
    }
  };

  if (similar === null) {
    return (
      <p className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Looking for possible duplicates…
      </p>
    );
  }
  if (similar.length === 0) return null;

  return (
    <div className="space-y-2">
      <h4 className="text-sm font-semibold">Already in the catalog?</h4>
      <p className="text-xs text-muted-foreground">
        Closest pins by name and photo. Photo scores are only a hint: compare the pictures.
      </p>
      <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {similar.map((s) => (
          <li key={s.pin.id} className="flex flex-col gap-1 rounded-md border p-2 text-xs">
            <Link href={`/pins/${s.pin.id}`} target="_blank" className="flex flex-col items-center gap-1 text-center">
              {s.pin.photo ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={s.pin.photo} alt="" className="h-20 w-20 rounded object-cover" />
              ) : (
                <span className="flex h-20 w-20 items-center justify-center rounded bg-muted text-muted-foreground">?</span>
              )}
              <span className="line-clamp-2 break-words font-medium">{s.pin.title}</span>
            </Link>
            <span className="text-center text-muted-foreground">
              {[
                s.byName && 'Same name',
                s.similarity != null && `${Math.round(s.similarity * 100)}% photo`,
                s.pin.status !== 'APPROVED' && s.pin.status.toLowerCase(),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            {confirming === s.pin.id ? (
              <div className="flex gap-1">
                <Button size="sm" variant="destructive" className="h-7 flex-1 px-1 text-xs" disabled={busy}
                  onClick={() => merge(s.pin)}>
                  {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Merge'}
                </Button>
                <Button size="sm" variant="outline" className="h-7 px-2 text-xs" disabled={busy}
                  onClick={() => setConfirming(null)}>
                  Cancel
                </Button>
              </div>
            ) : (
              <Button size="sm" variant="outline" className="h-7 px-1 text-xs" disabled={busy}
                onClick={() => setConfirming(s.pin.id)}>
                Merge into this
              </Button>
            )}
          </li>
        ))}
      </ul>
      {confirming && (
        <p className="text-xs text-muted-foreground">
          Merging moves this pin&apos;s photos and everyone&apos;s collection and wishlist entries to the pin you picked
          (quantities are added together). It can&apos;t be undone.
        </p>
      )}
    </div>
  );
}
