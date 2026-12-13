'use client';

// Profile "Trading" card. Each switch saves as soon as it changes.
//   - Let traders see my wishlist (off by default)
//   - Email me about my trade offers (on by default)
//   - Daily email of new matches (off by default)

import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';

type Settings = { shareWishlist: boolean; emailAlerts: boolean; matchDigest: boolean };
type Key = keyof Settings;

const OPTIONS: { key: Key; label: string; help: string; on: string; off: string }[] = [
  {
    key: 'shareWishlist',
    label: 'Let traders see my wishlist',
    help: "When someone lists a pin you want, they'll see your name on their Matches tab, so they can offer it to you. Only your name and the matching pins are shown, never the rest of your collection or your email.",
    on: 'Traders can now see your wishlist matches',
    off: 'Your wishlist is private again',
  },
  {
    key: 'emailAlerts',
    label: 'Email me about my trade offers',
    help: 'New offers and counter-offers, accepted offers, and new messages (at most one email a day per offer).',
    on: 'Trade emails turned on',
    off: 'Trade emails turned off',
  },
  {
    key: 'matchDigest',
    label: 'Daily email of new matches',
    help: 'Once a day, if pins on your wishlist were newly listed for trade.',
    on: "Daily matches email turned on. You'll get one when there are new matches.",
    off: 'Daily matches email turned off',
  },
];

export function TradingSettings() {
  const queryClient = useQueryClient();
  const { data, isLoading } = useQuery<Settings>({
    queryKey: ['profile'],
    queryFn: async () => {
      const res = await fetch('/api/profile');
      if (!res.ok) throw new Error('Failed to load profile');
      return res.json();
    },
  });

  const save = useMutation({
    mutationFn: async (change: Partial<Settings>) => {
      const res = await fetch('/api/profile', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(change),
      });
      if (!res.ok) throw new Error('save failed');
      return { user: (await res.json()) as Settings, key: Object.keys(change)[0] as Key };
    },
    onSuccess: ({ user, key }) => {
      queryClient.setQueryData(['profile'], (old: object | undefined) => ({ ...old, ...user }));
      queryClient.invalidateQueries({ queryKey: ['trade-matches'] });
      const option = OPTIONS.find((o) => o.key === key)!;
      toast.success(user[key] ? option.on : option.off);
    },
    onError: () => toast.error('Could not save the setting'),
  });

  return (
    <Card className="border-border bg-card">
      <CardHeader>
        <CardTitle className="text-lg">Trading</CardTitle>
        <CardDescription>Your collection and wishlist are private unless you choose otherwise.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        {OPTIONS.map((o) => (
          <label key={o.key} className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              className="mt-1 h-4 w-4"
              checked={data?.[o.key] ?? false}
              disabled={isLoading || save.isPending}
              onChange={(e) => save.mutate({ [o.key]: e.target.checked })}
            />
            <span>
              <span className="font-medium text-card-foreground">{o.label}</span>
              <span className="mt-1 block text-sm text-muted-foreground">{o.help}</span>
            </span>
          </label>
        ))}
      </CardContent>
    </Card>
  );
}
