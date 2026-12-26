'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Pin as PinIcon, ExternalLink, Merge, XCircle, Check, X } from 'lucide-react';
import { MergePinDialog } from '@/components/pins/merge-pin-dialog';
import { REPORT_REASONS, type ReportReason } from '@/components/pins/report-pin-dialog';

interface Group {
  pin: { id: string; title: string; status: string; photos: { url: string }[] };
  reports: {
    id: string;
    reason: ReportReason;
    details: string | null;
    createdAt: string;
    reporter: { id: string; name: string };
  }[];
}

// Moderation page, Reports tab: open reports grouped by pin
export function ReportsQueue() {
  const [groups, setGroups] = useState<Group[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [merging, setMerging] = useState<Group['pin'] | null>(null);

  const load = useCallback(
    () =>
      fetch('/api/reports')
        .then((res) => (res.ok ? res.json() : Promise.reject()))
        .then((data) => setGroups(data.groups))
        .catch(() => {
          toast.error('Failed to load reports');
          setGroups([]);
        }),
    []
  );

  useEffect(() => {
    load();
  }, [load]);

  const drop = (pinId: string) => setGroups((gs) => gs?.filter((g) => g.pin.id !== pinId) ?? null);

  const close = async (pinId: string, action: 'RESOLVE' | 'DISMISS') => {
    const res = await fetch('/api/reports', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pinId, action }),
    });
    if (!res.ok) throw new Error('Could not update the reports');
  };

  const act = async (pinId: string, fn: () => Promise<void>, done: string) => {
    setBusy(pinId);
    try {
      await fn();
      toast.success(done);
      drop(pinId);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong');
    } finally {
      setBusy(null);
    }
  };

  // An approved pin is taken down; one still waiting is simply rejected
  const reject = (pin: Group['pin']) =>
    act(pin.id, async () => {
      const res = await fetch('/api/pins/moderate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pinId: pin.id,
          action: pin.status === 'APPROVED' ? 'TAKE_DOWN' : 'REJECT',
          notes: 'Rejected after a report',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not reject the pin');
      await close(pin.id, 'RESOLVE');
    }, 'Pin rejected and reports resolved');

  if (!groups) {
    return <div className="space-y-3"><Skeleton className="h-32" /><Skeleton className="h-32" /></div>;
  }
  if (groups.length === 0) {
    return <p className="py-12 text-center text-muted-foreground">No open reports.</p>;
  }

  return (
    <div className="space-y-4">
      {groups.map(({ pin, reports }) => (
        <Card key={pin.id} className="border-border bg-card">
          <CardContent className="space-y-3 p-4">
            <div className="flex items-center gap-3">
              {pin.photos[0] ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={pin.photos[0].url} alt="" className="h-16 w-16 rounded object-cover" />
              ) : (
                <div className="flex h-16 w-16 items-center justify-center rounded bg-muted">
                  <PinIcon className="h-6 w-6 text-muted-foreground" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="font-medium">{pin.title}</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <Badge variant="outline" className="text-xs">
                    {reports.length} report{reports.length === 1 ? '' : 's'}
                  </Badge>
                  {pin.status !== 'APPROVED' && (
                    <Badge variant="outline" className="text-xs">{pin.status.toLowerCase()}</Badge>
                  )}
                </div>
              </div>
            </div>

            <ul className="space-y-2 text-sm">
              {reports.map((r) => (
                <li key={r.id} className="rounded-md bg-muted/50 p-2">
                  <span className="font-medium">{REPORT_REASONS[r.reason]}</span>
                  <span className="text-muted-foreground"> · {r.reporter.name} · {new Date(r.createdAt).toLocaleDateString()}</span>
                  {r.details && <p className="mt-1 whitespace-pre-wrap break-words">{r.details}</p>}
                </li>
              ))}
            </ul>

            <div className="flex flex-wrap gap-2">
              <Button asChild size="sm" variant="outline">
                <Link href={`/pins/${pin.id}`} target="_blank"><ExternalLink className="mr-1.5 h-4 w-4" /> Open pin</Link>
              </Button>
              <Button size="sm" variant="outline" disabled={busy === pin.id} onClick={() => setMerging(pin)}>
                <Merge className="mr-1.5 h-4 w-4" /> Merge into…
              </Button>
              {pin.status !== 'REJECTED' && (
                <Button size="sm" variant="outline" disabled={busy === pin.id} onClick={() => reject(pin)}
                  className="border-red-600 text-red-600 hover:bg-red-600 hover:text-white">
                  <XCircle className="mr-1.5 h-4 w-4" /> Reject pin
                </Button>
              )}
              <Button size="sm" variant="outline" disabled={busy === pin.id}
                onClick={() => act(pin.id, () => close(pin.id, 'RESOLVE'), 'Reports resolved')}>
                <Check className="mr-1.5 h-4 w-4" /> Resolve
              </Button>
              <Button size="sm" variant="outline" disabled={busy === pin.id}
                onClick={() => act(pin.id, () => close(pin.id, 'DISMISS'), 'Reports dismissed')}>
                <X className="mr-1.5 h-4 w-4" /> Dismiss
              </Button>
            </div>
          </CardContent>
        </Card>
      ))}

      {merging && (
        <MergePinDialog open onOpenChange={(o) => !o && setMerging(null)} pin={merging}
          onMerged={() => {
            drop(merging.id);
            setMerging(null);
          }} />
      )}
    </div>
  );
}
