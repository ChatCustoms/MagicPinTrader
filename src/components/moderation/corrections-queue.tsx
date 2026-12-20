'use client';

// Moderation page, Sets tab, "Suggested fixes": collectors' suggested
// changes to published sets, with what accepting would change.

import { useState } from 'react';
import Link from 'next/link';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle, User, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { PinImage } from '@/components/community/pin-image';

type Status = 'PENDING' | 'ACCEPTED' | 'REJECTED';
interface PinInfo {
  id: string;
  title: string;
  photoUrl: string | null;
  public: boolean;
}
interface Correction {
  id: string;
  status: Status;
  message: string;
  createdAt: string;
  reviewedAt: string | null;
  reviewNotes: string | null;
  suggester: string | null;
  reviewer: string | null;
  set: { id: string; name: string; status: string };
  changes: string[];
  added: PinInfo[];
  removed: PinInfo[];
  overridden: string[];
}
export interface CorrectionsData {
  counts: Record<Status, number>;
  corrections: Correction[];
}

const FIELD: Record<string, string> = { name: 'name', year: 'year', category: 'category', notes: 'description', coverPinId: 'cover', pinIds: 'pins' };

export const correctionsQuery = (status: Status) => ({
  queryKey: ['corrections', status],
  queryFn: async (): Promise<CorrectionsData> => {
    const res = await fetch(`/api/corrections?status=${status}`);
    if (!res.ok) throw new Error('Failed to load suggested fixes');
    return res.json();
  },
});

function Pins({ label, pins }: { label: string; pins: PinInfo[] }) {
  if (pins.length === 0) return null;
  return (
    <div>
      <p className="mb-1 text-sm font-medium">{label}</p>
      <div className="flex gap-2 overflow-x-auto pb-1">
        {pins.map((p) => (
          <Link key={p.id} href={`/pins/${p.id}`} className="w-20 flex-shrink-0" title={p.title}>
            <PinImage url={p.photoUrl} alt={p.title} className="h-20 w-20 rounded-md border" />
            <p className="mt-0.5 line-clamp-2 text-[11px] leading-tight">{p.title}</p>
            {!p.public && <p className="text-[10px] font-semibold text-magic-red">not approved</p>}
          </Link>
        ))}
      </div>
    </div>
  );
}

function Review({ c, onDone }: { c: Correction; onDone: () => void }) {
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (action: 'ACCEPT' | 'REJECT') => {
    setBusy(action);
    try {
      const res = await fetch(`/api/corrections/${c.id}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, notes: notes.trim() || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not save the decision');
      toast.success(action === 'ACCEPT' ? 'Fix applied to the set' : 'Suggestion declined');
      onDone();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save the decision');
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor={`fix-notes-${c.id}`} className="text-xs">
          Note to the suggester (optional)
        </Label>
        <Textarea id={`fix-notes-${c.id}`} rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Thanks! Confirmed on the official listing." />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" className="bg-green-600 text-white hover:bg-green-700" disabled={busy !== null} onClick={() => act('ACCEPT')}>
          <CheckCircle className="mr-1 h-4 w-4" />
          {busy === 'ACCEPT' ? 'Saving…' : 'Accept and apply'}
        </Button>
        <Button size="sm" variant="outline" className="text-magic-red" disabled={busy !== null} onClick={() => act('REJECT')}>
          <XCircle className="mr-1 h-4 w-4" />
          {busy === 'REJECT' ? 'Saving…' : 'Decline'}
        </Button>
      </div>
    </div>
  );
}

export function CorrectionsQueue() {
  const [status, setStatus] = useState<Status>('PENDING');
  const queryClient = useQueryClient();
  const { data, isError } = useQuery(correctionsQuery(status));
  const list = isError ? [] : data?.corrections ?? null;

  const decided = () => {
    queryClient.invalidateQueries({ queryKey: ['corrections'] });
    queryClient.invalidateQueries({ queryKey: ['sets'] });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Which suggestions">
        {(['PENDING', 'ACCEPTED', 'REJECTED'] as const).map((s) => (
          <Button key={s} size="sm" variant={status === s ? 'secondary' : 'ghost'} aria-pressed={status === s} onClick={() => setStatus(s)}>
            {s === 'PENDING' ? 'Waiting' : s === 'ACCEPTED' ? 'Accepted' : 'Declined'}
            {data && <span className="ml-1 opacity-70">({data.counts[s]})</span>}
          </Button>
        ))}
      </div>
      {isError && <p className="text-sm text-magic-red">Could not load suggested fixes. Reload the page to try again.</p>}
      {list === null ? (
        <Skeleton className="h-48 w-full" />
      ) : list.length === 0 ? (
        !isError && (
          <Card>
            <CardContent className="py-12 text-center text-muted-foreground">No {status === 'PENDING' ? 'waiting' : status === 'ACCEPTED' ? 'accepted' : 'declined'} suggestions.</CardContent>
          </Card>
        )
      ) : (
        list.map((c) => (
          <Card key={c.id}>
            <CardContent className="space-y-4 pt-6">
              <div>
                <Link href={`/sets/${c.set.id}`} className="font-heading text-xl font-bold text-primary hover:underline">
                  {c.set.name}
                </Link>
                <p className="mt-1 flex flex-wrap items-center gap-x-3 text-sm text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <User className="h-3 w-3" />
                    {c.suggester ?? 'Deleted account'}
                  </span>
                  <span>Suggested {new Date(c.createdAt).toLocaleDateString()}</span>
                  {c.reviewedAt && (
                    <span>
                      {c.status === 'ACCEPTED' ? 'Accepted' : 'Declined'} {new Date(c.reviewedAt).toLocaleDateString()}
                      {c.reviewer ? ` by ${c.reviewer}` : ''}
                    </span>
                  )}
                </p>
              </div>
              <blockquote className="whitespace-pre-line border-l-4 border-magic-gold pl-3 text-sm">{c.message}</blockquote>
              <div>
                <p className="text-sm font-medium">{c.status === 'PENDING' ? 'Accepting will:' : 'Suggested changes:'}</p>
                {c.changes.length > 0 ? (
                  <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">
                    {c.changes.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-sm text-muted-foreground">Nothing: the set already matches this suggestion.</p>
                )}
              </div>
              <Pins label="Pins added" pins={c.added} />
              <Pins label="Pins removed" pins={c.removed} />
              {c.overridden.length > 0 && (
                <p className="flex items-start gap-1 rounded-md border border-magic-gold bg-magic-gold/10 p-2 text-sm">
                  <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-magic-gold" />
                  The set&apos;s {c.overridden.map((f) => FIELD[f] ?? f).join(', ')} changed after this was suggested. Accepting replaces that with the suggestion.
                </p>
              )}
              {c.reviewNotes && <p className="text-sm"><span className="font-semibold">Note:</span> {c.reviewNotes}</p>}
              {c.status === 'PENDING' && <Review c={c} onDone={decided} />}
            </CardContent>
          </Card>
        ))
      )}
    </div>
  );
}
