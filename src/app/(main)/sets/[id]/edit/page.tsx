'use client';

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

interface EditableSet {
  id: string;
  name: string;
  year: number | null;
  notes: string | null;
  category: SetCategoryKey | null;
  coverPinId: string | null;
  status: string;
  canEdit: boolean;
  pins: { id: string; title: string; status: string; photos: { url: string }[] }[];
}

export default function EditSetPage() {
  const setId = useParams().id as string;
  const { data: session, status: sessionStatus } = useSession();
  const staff = session?.user?.role === 'MODERATOR' || session?.user?.role === 'ADMIN';

  const { data: set, isLoading, isError } = useQuery<EditableSet>({
    queryKey: ['set-edit', setId],
    queryFn: async () => {
      const res = await fetch(`/api/sets/${setId}`);
      if (!res.ok) throw new Error('Failed to fetch set');
      return res.json();
    },
    // Don't refetch over the form while someone is editing
    staleTime: Infinity,
    refetchOnWindowFocus: false,
  });

  const initial = useMemo<SetFormValues | null>(
    () =>
      set
        ? {
            name: set.name,
            year: set.year ? String(set.year) : '',
            category: set.category ?? '',
            notes: set.notes ?? '',
            coverPinId: set.coverPinId,
            pins: set.pins.map((p) => ({ id: p.id, title: p.title, status: p.status, photoUrl: p.photos[0]?.url ?? null })),
          }
        : null,
    [set]
  );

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
      ) : isError || !set || !initial ? (
        <p className="py-12 text-center text-muted-foreground">Set not found.</p>
      ) : !set.canEdit ? (
        <p className="py-12 text-center text-muted-foreground">
          {set.status === 'APPROVED' ? 'This set is published, so it can no longer be edited here.' : 'You can’t edit this set.'}
        </p>
      ) : (
        <>
          <div>
            <h1 className="font-heading text-4xl font-bold text-primary">Edit {set.name}</h1>
          </div>
          <SetForm setId={set.id} initial={initial} staff={staff} needsRevision={set.status === 'NEEDS_REVISION'} />
        </>
      )}
    </div>
  );
}
