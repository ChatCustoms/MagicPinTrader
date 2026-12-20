'use client';

import Link from 'next/link';
import { useSession } from 'next-auth/react';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { EMPTY_SET_FORM, SetForm } from '@/components/sets/set-form';

export default function NewSetPage() {
  const { data: session, status } = useSession();
  const staff = session?.user?.role === 'MODERATOR' || session?.user?.role === 'ADMIN';

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <Button variant="ghost" asChild>
        <Link href="/sets">
          <ArrowLeft className="mr-2 h-4 w-4" />
          Back to Sets
        </Link>
      </Button>
      <div>
        <h1 className="font-heading text-4xl font-bold text-primary">Submit a Set</h1>
        <p className="mt-2 text-muted-foreground">Add a pin set so every collector can track it.</p>
      </div>
      {status === 'loading' ? <Skeleton className="h-96 w-full" /> : <SetForm initial={EMPTY_SET_FORM} staff={staff} />}
    </div>
  );
}
