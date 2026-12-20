import Link from 'next/link';
import { Layers } from 'lucide-react';
import { Button } from '@/components/ui/button';

// Shown for sets that don't exist or aren't published (the same page for
// both, so it says nothing about unpublished sets)
export default function CommunityNotFound() {
  return (
    <div className="py-16 text-center">
      <Layers className="mx-auto h-12 w-12 text-muted-foreground" />
      <h1 className="mt-4 font-heading text-2xl font-bold text-primary">This set isn&apos;t available</h1>
      <p className="mt-2 text-muted-foreground">It may have been removed, or the link may be wrong.</p>
      <Button asChild className="mt-6 bg-secondary font-bold text-secondary-foreground hover:bg-accent">
        <Link href="/community">Browse all sets</Link>
      </Button>
    </div>
  );
}
