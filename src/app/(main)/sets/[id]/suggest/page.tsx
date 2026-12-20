'use client';

// Suggest a fix to a published set. The form starts as the set is now
// (its approved pins); a moderator reviews the suggestion.
import { useMemo } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { useSession } from 'next-auth/react';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { SetForm, type SetFormValues } from '@/components/sets/set-form';
import type { SetCategoryKey } from '@/lib/set-categories';

interface PublishedSet {
  id: string;
  name: string;
  year: number | null;
  notes: string | null;
  category: SetCategoryKey | null;
  coverPinId: string | null;
  status: string;
  canEdit: boolean;
  myCorrection: { status: string } | null;
  pins: { id: string; title: string; status: string; photos: { url: string }[] }[];
}

export default function SuggestFixPage() {
  const setId = useParams().id as string;
  const { status: sessionStatus } = useSession();

  const { data: set, isLoading, isError } = useQuery<PublishedSet>({
    queryKey: ['set-suggest', setId],
    queryFn: async () => {
      const res = await fetch(`/api/sets/${setId}`);
      if (!res.ok) throw new Error('Failed to fetch set');
      return res.json();
    },
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  const initial = useMemo<SetFormValues | null>(() => {
    if (!set) return null;
    const pins = set.pins.filter((p) => p.status === 'APPROVED'); // fixes cover the public pins
    return {
      name: set.name,
      year: set.year ? String(set.year) : '',
      category: set.category ?? '',
      notes: set.notes ?? '',
      coverPinId: pins.some((p) => p.id === set.coverPinId) ? set.coverPinId : null,
      pins: pins.map((p) => ({ id: p.id, title: p.title, status: p.status, photoUrl: p.photos[0]?.url ?? null })),
    };
  }, [set]);

  const blocked =
    !set || !initial
      ? 'Set not found.'
      : set.status !== 'APPROVED'
        ? 'Fixes can be suggested for published sets only.'
        : set.canEdit
          ? null
          : set.myCorrection?.status === 'PENDING'
            ? 'You already have a suggestion waiting for this set. You can withdraw it on the set page.'
            : null;

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Button variant="ghost" asChild>
        <Link href={`/sets/${setId}`}>
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to the set
        </Link>
      </Button>
      {isLoading || sessionStatus === 'loading' ? (
        <Skeleton className="h-96 w-full" />
      ) : isError || blocked ? (
        <p className="py-12 text-center text-muted-foreground">{isError ? 'Set not found.' : blocked}</p>
      ) : set!.canEdit ? (
        // Moderators change published sets directly
        <p className="py-12 text-center text-muted-foreground">
          As a moderator you can{' '}
          <Link href={`/sets/${setId}/edit`} className="text-primary underline">
            edit this set
          </Link>{' '}
          directly.
        </p>
      ) : (
        <>
          <div>
            <h1 className="font-heading text-3xl font-bold text-primary">Suggest a fix</h1>
            <p className="mt-2 text-muted-foreground">{set!.name}</p>
          </div>
          <SetForm setId={setId} initial={initial!} staff={false} suggest />
        </>
      )}
    </div>
  );
}
