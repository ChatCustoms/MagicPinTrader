'use client';

// Profile setting: "Let traders see my wishlist". Off by default. When on,
// traders who list a pin you want see your name on their Matches tab.
// Saves as soon as it is changed.

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

export function ShareWishlistSetting() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery<{ shareWishlist: boolean }>({
    queryKey: ['profile'],
    queryFn: async () => {
      const res = await fetch('/api/profile');
      if (!res.ok) throw new Error('Failed to load profile');
      return res.json();
    },
  });

  const save = useMutation({
    mutationFn: async (shareWishlist: boolean) => {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ shareWishlist }),
      });
      if (!res.ok) throw new Error('save failed');
      return res.json();
    },
    onSuccess: (user: { shareWishlist: boolean }) => {
      queryClient.setQueryData(['profile'], (old: object | undefined) => ({ ...old, shareWishlist: user.shareWishlist }));
      queryClient.invalidateQueries({ queryKey: ['trade-matches'] });
      toast.success(user.shareWishlist ? 'Traders can now see your wishlist matches' : 'Your wishlist is private again');
    },
    onError: () => toast.error('Could not save the setting'),
  });

  const on = data?.shareWishlist ?? false;

  return (
    <Card className="border-border bg-card">
      <CardHeader>
        <CardTitle className="text-lg">Trading</CardTitle>
        <CardDescription>Your collection and wishlist are private unless you choose otherwise.</CardDescription>
      </CardHeader>
      <CardContent>
        <label className="flex cursor-pointer items-start gap-3">
          <input
            type="checkbox"
            className="mt-1 h-4 w-4"
            checked={on}
            disabled={isLoading || save.isPending}
            onChange={(e) => save.mutate(e.target.checked)}
          />
          <span>
            <span className="font-medium text-card-foreground">Let traders see my wishlist</span>
            <span className="mt-1 block text-sm text-muted-foreground">
              When someone lists a pin you want, they&apos;ll see your name on their Matches tab, so they can offer it to
              you. Only your name and the matching pins are shown, never the rest of your collection or your email.
            </span>
          </span>
        </label>
      </CardContent>
    </Card>
  );
}
