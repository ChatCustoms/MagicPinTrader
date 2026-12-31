'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { Check, ExternalLink, XCircle } from 'lucide-react';

interface Contribution {
  id: string;
  url: string;
  createdAt: string;
  contributor: { id: string; name: string };
  pin: {
    id: string;
    title: string;
    status: string;
    duplicateOfId: string | null;
    photos: { id: string; url: string }[];
    photoCount: number;
    maxPhotos: number;
  };
}

// Moderation page, Photos tab: photos collectors offered for approved pins
// (Add many, "Contribute this photo to the catalog"). Approving adds the
// photo to the pin's gallery; rejecting keeps the record and deletes the file.
export function PhotoContributionsQueue() {
  const [items, setItems] = useState<Contribution[] | null>(null);
  const [total, setTotal] = useState(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [reasons, setReasons] = useState<Record<string, string>>({});

  const load = useCallback(
    () =>
      fetch('/api/photo-contributions')
        .then((res) => (res.ok ? res.json() : Promise.reject()))
        .then((data) => {
          setItems(data.contributions);
          setTotal(data.total);
        })
        .catch(() => {
          toast.error('Failed to load photo contributions');
          setItems([]);
        }),
    []
  );

  useEffect(() => {
    load();
  }, [load]);

  const review = async (c: Contribution, action: 'APPROVE' | 'REJECT') => {
    setBusy(c.id);
    try {
      const res = await fetch(`/api/photo-contributions/${c.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...(action === 'REJECT' && reasons[c.id]?.trim() && { reason: reasons[c.id].trim() }) }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || 'Could not review this photo');
        // Already reviewed by someone else: it no longer belongs in the list
        if (data.code === 'REVIEWED') load();
        return;
      }
      if (action === 'APPROVE') {
        // The contributor's fingerprint is never trusted for matching: the
        // pin page fingerprints the new photo in this (staff) browser
        toast.success('Photo added to the pin', {
          action: { label: 'Make it matchable', onClick: () => window.open(`/pins/${c.pin.id}?fingerprint=1`, '_blank') },
        });
      } else {
        toast.success('Photo rejected');
      }
      setItems((list) => list?.filter((x) => x.id !== c.id) ?? null);
      setTotal((t) => Math.max(0, t - 1));
    } catch {
      toast.error('Could not review this photo');
    } finally {
      setBusy(null);
    }
  };

  if (!items) {
    return <div className="space-y-3"><Skeleton className="h-40" /><Skeleton className="h-40" /></div>;
  }
  if (items.length === 0) {
    return <p className="py-12 text-center text-muted-foreground">No photo contributions waiting.</p>;
  }

  return (
    <div className="space-y-4">
      {total > items.length && (
        <p className="text-sm text-muted-foreground">Showing the oldest {items.length} of {total}.</p>
      )}
      {items.map((c) => {
        const full = c.pin.photoCount >= c.pin.maxPhotos;
        const unavailable = c.pin.duplicateOfId !== null || c.pin.status !== 'APPROVED';
        return (
          <Card key={c.id} className="border-border bg-card">
            <CardContent className="space-y-3 p-4">
              <div className="flex flex-col gap-4 sm:flex-row">
                <a href={c.url} target="_blank" rel="noopener noreferrer" className="shrink-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={c.url} alt="Submitted photo" className="h-48 w-48 rounded-md border object-contain" />
                </a>
                <div className="min-w-0 flex-1 space-y-2 text-sm">
                  <p className="text-base font-medium">{c.pin.title}</p>
                  <p className="text-muted-foreground">
                    From {c.contributor.name} · {new Date(c.createdAt).toLocaleString()}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <Badge variant="outline" className="text-xs">{c.pin.photoCount} of {c.pin.maxPhotos} photos</Badge>
                    {c.pin.duplicateOfId && <Badge variant="outline" className="text-xs">merged into another pin</Badge>}
                    {!c.pin.duplicateOfId && c.pin.status !== 'APPROVED' && (
                      <Badge variant="outline" className="text-xs">{c.pin.status.toLowerCase()}</Badge>
                    )}
                  </div>
                  {c.pin.photos.length > 0 && (
                    <div>
                      <p className="mb-1 text-xs text-muted-foreground">Photos the pin has now:</p>
                      <div className="flex flex-wrap gap-2">
                        {c.pin.photos.map((p) => (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img key={p.id} src={p.url} alt="" className="h-16 w-16 rounded object-cover" />
                        ))}
                      </div>
                    </div>
                  )}
                  {full && (
                    <p className="text-rose-600">
                      This pin already has {c.pin.maxPhotos} photos: delete one first to approve this, or reject it.
                    </p>
                  )}
                </div>
              </div>

              <Input
                placeholder="Reason for rejecting (optional, kept with the record)"
                value={reasons[c.id] ?? ''}
                maxLength={500}
                disabled={busy === c.id}
                onChange={(e) => setReasons((r) => ({ ...r, [c.id]: e.target.value }))}
              />
              <div className="flex flex-wrap gap-2">
                <Button asChild size="sm" variant="outline">
                  <Link href={`/pins/${c.pin.duplicateOfId ?? c.pin.id}`} target="_blank">
                    <ExternalLink className="mr-1.5 h-4 w-4" /> Open pin
                  </Link>
                </Button>
                <Button size="sm" disabled={busy === c.id || full || unavailable} onClick={() => review(c, 'APPROVE')}
                  className="bg-green-600 text-white hover:bg-green-700">
                  <Check className="mr-1.5 h-4 w-4" /> Approve
                </Button>
                <Button size="sm" variant="outline" disabled={busy === c.id} onClick={() => review(c, 'REJECT')}
                  className="border-red-600 text-red-600 hover:bg-red-600 hover:text-white">
                  <XCircle className="mr-1.5 h-4 w-4" /> Reject
                </Button>
              </div>
            </CardContent>
          </Card>
        );
      })}
    </div>
  );
}
