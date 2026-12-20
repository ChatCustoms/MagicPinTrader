'use client';

// Moderation page, Sets tab: submitted sets by state, with possible
// duplicates flagged, and the actions to decide on each.

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import Link from 'next/link';
import { AlertTriangle, Calendar, ExternalLink, Pin as PinIcon, User } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { SetModerationActions } from '@/components/moderation/set-moderation-actions';
import { CorrectionsQueue, correctionsQuery } from '@/components/moderation/corrections-queue';
import { SET_CATEGORIES, type SetCategoryKey } from '@/lib/set-categories';

type Status = 'PENDING' | 'APPROVED' | 'REJECTED' | 'NEEDS_REVISION' | 'ARCHIVED';

interface Match {
  id: string;
  name: string;
  status: Status;
  sameName: boolean;
  similarName: boolean;
  sharedPins: number;
  pinCount: number;
  likely: boolean;
}

interface QueuedSet {
  id: string;
  name: string;
  year: number | null;
  notes: string | null;
  category: SetCategoryKey | null;
  status: Status;
  createdAt: string;
  updatedAt: string;
  moderatedAt: string | null;
  moderationNotes: string | null;
  contributor: string | null;
  moderator: string | null;
  pinCount: number;
  notApprovedPins: number;
  preview: { id: string; title: string; status: string; photoUrl: string | null }[];
  matches: Match[];
}

const FILTERS: { status: Status; label: string }[] = [
  { status: 'PENDING', label: 'Waiting' },
  { status: 'NEEDS_REVISION', label: 'Changes asked' },
  { status: 'REJECTED', label: 'Rejected' },
  { status: 'APPROVED', label: 'Published' },
  { status: 'ARCHIVED', label: 'Archived' },
];

const STATUS_WORD: Record<Status, string> = {
  PENDING: 'waiting',
  NEEDS_REVISION: 'changes asked',
  REJECTED: 'rejected',
  APPROVED: 'published',
  ARCHIVED: 'archived',
};

const date = (iso: string) => new Date(iso).toLocaleDateString();

function matchText(m: Match) {
  const parts = [];
  if (m.sameName) parts.push('same name');
  else if (m.similarName) parts.push('similar name');
  if (m.sharedPins > 0) parts.push(`shares ${m.sharedPins} pin${m.sharedPins !== 1 ? 's' : ''} (of its ${m.pinCount})`);
  return parts.join(', ');
}

export function SetsQueue() {
  const [status, setStatus] = useState<Status>('PENDING');
  const [fixes, setFixes] = useState(false); // showing suggested fixes instead
  const queryClient = useQueryClient();
  const waitingFixes = useQuery(correctionsQuery('PENDING')).data?.counts.PENDING;
  const { data, isError } = useQuery<{ sets: QueuedSet[]; counts: Record<Status, number> }>({
    queryKey: ['set-queue', status],
    queryFn: async () => {
      const res = await fetch(`/api/sets/moderate?status=${status}`);
      if (!res.ok) throw new Error('Failed to load sets');
      return res.json();
    },
  });
  const sets = isError ? [] : data?.sets ?? null;
  const counts = data?.counts ?? null;

  // A decided set leaves this list; the other lists reload when opened
  const decided = (set: QueuedSet) => {
    queryClient.setQueryData<{ sets: QueuedSet[]; counts: Record<Status, number> }>(['set-queue', status], (d) =>
      d && { sets: d.sets.filter((s) => s.id !== set.id), counts: { ...d.counts, [status]: d.counts[status] - 1 } }
    );
    queryClient.invalidateQueries({ queryKey: ['set-queue'], refetchType: 'none' });
    queryClient.invalidateQueries({ queryKey: ['sets'] });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2" role="group" aria-label="Which sets">
        {FILTERS.map((f) => (
          <Button
            key={f.status}
            size="sm"
            variant={!fixes && status === f.status ? 'default' : 'outline'}
            onClick={() => {
              setFixes(false);
              setStatus(f.status);
            }}
            aria-pressed={!fixes && status === f.status}
          >
            {f.label}
            {counts && <span className="ml-1 opacity-70">({counts[f.status]})</span>}
          </Button>
        ))}
        <Button size="sm" variant={fixes ? 'default' : 'outline'} onClick={() => setFixes(true)} aria-pressed={fixes}>
          Suggested fixes
          {waitingFixes !== undefined && <span className="ml-1 opacity-70">({waitingFixes})</span>}
        </Button>
      </div>

      {fixes ? (
        <CorrectionsQueue />
      ) : (
      <>

      {isError && <p className="text-sm text-magic-red">Could not load sets. Reload the page to try again.</p>}
      {sets === null ? (
        <div className="space-y-4">
          {[0, 1].map((i) => (
            <Skeleton key={i} className="h-48 w-full" />
          ))}
        </div>
      ) : sets.length === 0 ? (
        isError ? null : (
        <Card>
          <CardContent className="py-12 text-center text-muted-foreground">No {STATUS_WORD[status]} sets.</CardContent>
        </Card>
        )
      ) : (
        sets.map((set) => (
          <Card key={set.id}>
            <CardContent className="space-y-4 pt-6">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <Link href={`/sets/${set.id}`} className="font-heading text-xl font-bold text-primary hover:underline">
                    {set.name}
                  </Link>
                  <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted-foreground">
                    {set.year && (
                      <span className="flex items-center gap-1">
                        <Calendar className="h-3 w-3" />
                        {set.year}
                      </span>
                    )}
                    {set.category && <Badge variant="outline">{SET_CATEGORIES[set.category]}</Badge>}
                    <span className="flex items-center gap-1">
                      <User className="h-3 w-3" />
                      {set.contributor ?? 'No contributor recorded'}
                    </span>
                    <span>
                      {set.status === 'PENDING' ? 'Waiting since' : 'Updated'} {date(set.updatedAt)}
                    </span>
                  </div>
                </div>
                <Button asChild size="sm" variant="ghost">
                  <Link href={`/sets/${set.id}`}>
                    Open <ExternalLink className="ml-1 h-3 w-3" />
                  </Link>
                </Button>
              </div>

              {set.notes && <p className="line-clamp-3 whitespace-pre-line text-sm text-muted-foreground">{set.notes}</p>}

              <div>
                <p className="mb-2 text-sm font-medium">
                  {set.pinCount} pin{set.pinCount !== 1 ? 's' : ''}
                </p>
                <div className="flex gap-2 overflow-x-auto pb-1">
                  {set.preview.map((pin) => (
                    <div key={pin.id} className="w-16 flex-shrink-0" title={pin.title}>
                      {pin.photoUrl ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={pin.photoUrl} alt={pin.title} loading="lazy" className="h-16 w-16 rounded-md border object-cover" />
                      ) : (
                        <div className="flex h-16 w-16 items-center justify-center rounded-md border bg-muted">
                          <PinIcon className="h-5 w-5 text-muted-foreground/60" />
                        </div>
                      )}
                      {pin.status !== 'APPROVED' && <p className="mt-0.5 text-center text-[10px] text-muted-foreground">{pin.status.toLowerCase()}</p>}
                    </div>
                  ))}
                  {set.pinCount > set.preview.length && (
                    <div className="flex h-16 w-16 flex-shrink-0 items-center justify-center rounded-md border text-sm text-muted-foreground">
                      +{set.pinCount - set.preview.length}
                    </div>
                  )}
                </div>
              </div>

              {set.matches.length > 0 && (
                <div className={`rounded-md border p-3 text-sm ${set.matches.some((m) => m.likely) ? 'border-magic-gold bg-magic-gold/10' : ''}`}>
                  <p className="flex items-center gap-1 font-semibold">
                    {set.matches.some((m) => m.likely) && <AlertTriangle className="h-4 w-4 text-magic-gold" />}
                    {set.matches.some((m) => m.likely) ? 'Possible duplicate' : 'Related sets'}
                  </p>
                  <ul className="mt-1 space-y-1">
                    {set.matches.map((m) => (
                      <li key={m.id}>
                        <Link href={`/sets/${m.id}`} className="underline">
                          {m.name}
                        </Link>{' '}
                        <span className="text-muted-foreground">
                          ({STATUS_WORD[m.status]}; {matchText(m)})
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {set.moderationNotes && (
                <p className="text-sm">
                  <span className="font-semibold">Last note{set.moderator ? ` from ${set.moderator}` : ''}:</span> {set.moderationNotes}
                </p>
              )}

              <SetModerationActions setId={set.id} status={set.status} notApprovedPins={set.notApprovedPins} onDone={() => decided(set)} />
            </CardContent>
          </Card>
        ))
      )}
      </>
      )}
    </div>
  );
}
