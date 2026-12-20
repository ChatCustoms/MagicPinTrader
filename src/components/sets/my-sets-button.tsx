'use client';

// Adds a set to, or takes it off, the signed-in user's own list of sets.
// Doesn't touch their collection or wishlist.
import { useState } from 'react';
import { BookmarkCheck, BookmarkPlus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';

interface Props {
  setId: string;
  inMySets: boolean;
  onChange?: (inMySets: boolean) => void;
  size?: 'default' | 'sm';
}

export function MySetsButton({ setId, inMySets: initial, onChange, size = 'default' }: Props) {
  const [inMySets, setInMySets] = useState(initial);
  const [busy, setBusy] = useState(false);

  const toggle = async () => {
    const next = !inMySets;
    setBusy(true);
    try {
      const res = await fetch(`/api/sets/${setId}/mine`, { method: next ? 'PUT' : 'DELETE' });
      if (!res.ok) throw new Error();
      setInMySets(next);
      onChange?.(next);
      toast.success(next ? 'Added to My Sets' : 'Removed from My Sets');
    } catch {
      toast.error('Could not update My Sets. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Button
      type="button"
      size={size}
      variant={inMySets ? 'outline' : 'default'}
      aria-pressed={inMySets}
      disabled={busy}
      onClick={toggle}
      className={inMySets ? '' : 'bg-primary text-primary-foreground'}
      title={inMySets ? 'Remove from My Sets' : undefined}
    >
      {inMySets ? <BookmarkCheck className="mr-2 h-4 w-4" /> : <BookmarkPlus className="mr-2 h-4 w-4" />}
      {inMySets ? 'In My Sets' : 'Add to My Sets'}
    </Button>
  );
}
