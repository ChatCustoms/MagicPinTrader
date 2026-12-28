'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Pin as PinIcon } from 'lucide-react';

interface Candidate {
  id: string;
  title: string;
  status: string;
  releaseYear?: number | null;
  photos: { url: string }[];
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pin: { id: string; title: string };
  initialSearch?: string;
  onMerged: (keep: { id: string; title: string }) => void;
}

// Staff: merge `pin` (the duplicate) into a pin picked by searching
export function MergePinDialog({ open, onOpenChange, pin, initialSearch, onMerged }: Props) {
  const [query, setQuery] = useState(initialSearch ?? '');
  const [results, setResults] = useState<Candidate[]>([]);
  const [searching, setSearching] = useState(false);
  const [keep, setKeep] = useState<Candidate | null>(null);
  const [busy, setBusy] = useState(false);
  // The server asked to confirm that the duplicate's photos may become public
  const [photoQuestion, setPhotoQuestion] = useState<string | null>(null);
  const [photosConfirmed, setPhotosConfirmed] = useState(false);

  const pickKeep = (c: Candidate | null) => {
    setKeep(c);
    setPhotoQuestion(null);
    setPhotosConfirmed(false);
  };

  useEffect(() => {
    if (!open) return;
    const q = query.trim();
    if (q.length < 2) return;
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/pins?search=${encodeURIComponent(q)}&limit=8`);
        const data = await res.json().catch(() => ({}));
        setResults(((data.pins || []) as Candidate[]).filter((c) => c.id !== pin.id));
      } finally {
        setSearching(false);
      }
    }, 300);
    return () => clearTimeout(t);
  }, [query, open, pin.id]);

  // Results only count for a search of 2+ characters
  const shown = query.trim().length >= 2 ? results : [];

  const close = (o: boolean) => {
    if (busy) return;
    if (!o) pickKeep(null);
    onOpenChange(o);
  };

  const merge = async () => {
    if (!keep) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/pins/${pin.id}/merge`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ intoPinId: keep.id, ...(photosConfirmed && { confirmPhotosPublic: true }) }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 409 && data.code === 'CONFIRM_PHOTOS') {
        setPhotoQuestion(data.error);
        return;
      }
      if (!res.ok) throw new Error(data.error || 'Could not merge the pins');
      toast.success(
        `Merged into ${data.keep.title}: ${data.movedItems} collection entr${data.movedItems === 1 ? 'y' : 'ies'} and ${data.movedPhotos} photo(s) moved`
      );
      pickKeep(null);
      onOpenChange(false);
      onMerged(data.keep);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not merge the pins');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Merge “{pin.title}” into another pin</DialogTitle>
          <DialogDescription>
            Use this when “{pin.title}” is a duplicate. Find the pin to keep.
          </DialogDescription>
        </DialogHeader>

        {!keep ? (
          <div className="space-y-3">
            <Input autoFocus placeholder="Search the catalog by name" value={query}
              onChange={(e) => setQuery(e.target.value)} />
            <div className="max-h-72 space-y-2 overflow-y-auto">
              {searching && <p className="text-sm text-muted-foreground">Searching…</p>}
              {!searching && query.trim().length >= 2 && shown.length === 0 && (
                <p className="text-sm text-muted-foreground">No pins found.</p>
              )}
              {shown.map((c) => (
                <button key={c.id} type="button" onClick={() => pickKeep(c)}
                  className="flex w-full items-center gap-3 rounded-md border border-border p-2 text-left text-sm hover:bg-muted">
                  {c.photos[0] ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={c.photos[0].url} alt="" className="h-12 w-12 rounded object-cover" />
                  ) : (
                    <div className="flex h-12 w-12 items-center justify-center rounded bg-muted">
                      <PinIcon className="h-5 w-5 text-muted-foreground" />
                    </div>
                  )}
                  <span className="flex-1">
                    <span className="font-medium">{c.title}</span>
                    <span className="block text-xs text-muted-foreground">
                      {[c.releaseYear, c.status !== 'APPROVED' ? 'pending review' : null].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-3 text-sm">
            <p>
              Keep <strong>{keep.title}</strong> and merge <strong>{pin.title}</strong> into it:
            </p>
            <ul className="list-disc space-y-1 pl-5 text-muted-foreground">
              <li>Everyone&apos;s copies and wishlist entries move to the kept pin; doubles are combined.</li>
              <li>Photos, matching fingerprints and set links move to it too.</li>
              <li>“{pin.title}” is hidden; old links lead to the kept pin. Its open reports are resolved.</li>
            </ul>
            {photoQuestion && (
              <label className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900">
                <input type="checkbox" className="mt-1" checked={photosConfirmed}
                  onChange={(e) => setPhotosConfirmed(e.target.checked)} />
                <span>{photoQuestion} Tick to confirm the photos may be shown publicly.</span>
              </label>
            )}
            <p className="font-medium text-red-600">This can&apos;t be undone.</p>
          </div>
        )}

        <DialogFooter>
          {keep ? (
            <>
              <Button type="button" variant="outline" onClick={() => pickKeep(null)} disabled={busy}>Back</Button>
              <Button type="button" onClick={merge} disabled={busy || (photoQuestion !== null && !photosConfirmed)} className="bg-red-600 text-white hover:bg-red-700">
                {busy ? 'Merging…' : 'Merge'}
              </Button>
            </>
          ) : (
            <Button type="button" variant="outline" onClick={() => close(false)}>Cancel</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
