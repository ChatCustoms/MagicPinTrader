'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Heart, Plus, Check, Repeat } from 'lucide-react';

// "Your copy" on a pin's page: the signed-in user's own collection item(s)
// for this pin. Everything here is private to that user.

const CONDITIONS = ['NEW', 'EXCELLENT', 'GOOD', 'FAIR', 'POOR'] as const;
const conditionLabel = (c: string) => c.charAt(0) + c.slice(1).toLowerCase();

interface Item {
  id: string;
  kind: 'OWNED' | 'WISHLIST';
  quantity: number;
  condition: string | null;
  notes: string | null;
  source: string | null;
  location: string | null;
  acquiredAt: string | null;
  pricePaid: number | null;
  tradeListings?: { id: string; status: string }[];
}

interface Props {
  pinId: string;
  pinApproved: boolean;
  items: Item[];
  onChanged: () => void; // reload the pin after any change
}

async function send(url: string, method: string, body?: unknown) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

export function YourCopyPanel({ pinId, pinApproved, items, onChanged }: Props) {
  const owned = items.find((i) => i.kind === 'OWNED');
  const wished = items.find((i) => i.kind === 'WISHLIST');
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({
    quantity: '1', condition: '', source: '', location: '', acquiredAt: '', pricePaid: '', notes: '',
  });

  const run = async (action: () => Promise<unknown>, success: string) => {
    setBusy(true);
    try {
      const result = await action();
      // The pin had just been merged into another: that one was added instead
      const merged = (result as { mergedFrom?: string } | undefined)?.mergedFrom;
      toast.success(merged ? `${success}: this pin was merged into another, so that one was added` : success);
      onChanged();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  const add = (kind: 'OWNED' | 'WISHLIST') =>
    run(() => send('/api/collection', 'POST', { pinId, kind }),
      kind === 'OWNED' ? 'Added to your collection' : 'Added to your wishlist');

  // Wishlist -> owned: add the owned copy, then drop the wish
  const gotIt = () =>
    run(async () => {
      const added = await send('/api/collection', 'POST', { pinId, kind: 'OWNED' });
      if (wished) await send(`/api/collection/${wished.id}`, 'DELETE');
      return added;
    }, 'Moved to your collection');

  const remove = (item: Item, label: string) => {
    if (!confirm(`Remove this pin from your ${label}?`)) return;
    run(() => send(`/api/collection/${item.id}`, 'DELETE'), `Removed from your ${label}`);
  };

  const startEdit = (item: Item) => {
    setForm({
      quantity: String(item.quantity),
      condition: item.condition ?? '',
      source: item.source ?? '',
      location: item.location ?? '',
      acquiredAt: item.acquiredAt ? item.acquiredAt.slice(0, 10) : '',
      pricePaid: item.pricePaid != null ? String(item.pricePaid) : '',
      notes: item.notes ?? '',
    });
    setEditing(true);
  };

  const save = (item: Item) =>
    run(async () => {
      const quantity = parseInt(form.quantity, 10);
      const price = form.pricePaid.trim() === '' ? null : Number(form.pricePaid);
      if (!Number.isInteger(quantity) || quantity < 1) throw new Error('Quantity must be 1 or more');
      if (price !== null && (Number.isNaN(price) || price < 0)) throw new Error('Price must be a number');
      await send(`/api/collection/${item.id}`, 'PATCH', {
        quantity,
        condition: form.condition || null,
        source: form.source || null,
        location: form.location || null,
        acquiredAt: form.acquiredAt || null,
        pricePaid: price,
        notes: form.notes || null,
      });
      setEditing(false);
    }, 'Saved');

  const listForTrade = (item: Item) =>
    run(() => send('/api/trade', 'POST', { collectionItemId: item.id }), 'Listed for trade');

  const activeListing = owned?.tradeListings?.find((l) => l.status === 'LISTED' || l.status === 'PENDING');

  return (
    <Card className="border-border bg-card">
      <CardHeader>
        <CardTitle className="text-lg text-card-foreground">Your copy</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {!owned && !wished && (
          <>
            <p className="text-muted-foreground">You don&apos;t have this pin yet.</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => add('OWNED')} disabled={busy} className="bg-secondary text-secondary-foreground hover:bg-accent">
                <Plus className="mr-2 h-4 w-4" /> I have this pin
              </Button>
              <Button variant="outline" onClick={() => add('WISHLIST')} disabled={busy}>
                <Heart className="mr-2 h-4 w-4" /> Add to wishlist
              </Button>
            </div>
          </>
        )}

        {wished && !owned && (
          <>
            <p className="text-muted-foreground">This pin is on your wishlist.</p>
            <div className="flex flex-wrap gap-2">
              <Button onClick={gotIt} disabled={busy} className="bg-secondary text-secondary-foreground hover:bg-accent">
                <Check className="mr-2 h-4 w-4" /> I got it!
              </Button>
              <Button variant="outline" onClick={() => remove(wished, 'wishlist')} disabled={busy}>
                Remove from wishlist
              </Button>
            </div>
          </>
        )}

        {owned && !editing && (
          <>
            <div className="flex flex-wrap gap-2">
              <Badge className="bg-green-600 text-white">In your collection</Badge>
              {owned.quantity > 1 && <Badge variant="outline">×{owned.quantity}</Badge>}
              {activeListing && <Badge variant="outline">Listed for trade</Badge>}
            </div>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              {owned.condition && (<><dt className="font-semibold">Condition</dt><dd className="text-muted-foreground">{conditionLabel(owned.condition)}</dd></>)}
              {owned.source && (<><dt className="font-semibold">Source</dt><dd className="text-muted-foreground">{owned.source}</dd></>)}
              {owned.location && (<><dt className="font-semibold">Where</dt><dd className="text-muted-foreground">{owned.location}</dd></>)}
              {owned.acquiredAt && (<><dt className="font-semibold">Acquired</dt><dd className="text-muted-foreground">{new Date(owned.acquiredAt).toLocaleDateString()}</dd></>)}
              {owned.pricePaid != null && (<><dt className="font-semibold">Price paid</dt><dd className="text-muted-foreground">${Number(owned.pricePaid).toFixed(2)}</dd></>)}
              {owned.notes && (<><dt className="font-semibold">Notes</dt><dd className="text-muted-foreground whitespace-pre-wrap">{owned.notes}</dd></>)}
            </dl>
            <p className="text-xs text-muted-foreground">Only you can see these details.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => startEdit(owned)} disabled={busy}>Edit details</Button>
              {pinApproved && !activeListing && (
                <Button variant="outline" onClick={() => listForTrade(owned)} disabled={busy}>
                  <Repeat className="mr-2 h-4 w-4" /> List for trade
                </Button>
              )}
              <Button variant="outline" onClick={() => remove(owned, 'collection')} disabled={busy} className="text-red-600 border-red-300 hover:bg-red-50">
                Remove
              </Button>
            </div>
          </>
        )}

        {owned && editing && (
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              save(owned);
            }}
          >
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label htmlFor="quantity">How many</Label>
                <Input id="quantity" type="number" min="1" value={form.quantity} onChange={(e) => setForm({ ...form, quantity: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="condition">Condition</Label>
                <select
                  id="condition"
                  value={form.condition}
                  onChange={(e) => setForm({ ...form, condition: e.target.value })}
                  className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm"
                >
                  <option value="">Not set</option>
                  {CONDITIONS.map((c) => <option key={c} value={c}>{conditionLabel(c)}</option>)}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="source">Source</Label>
                <Input id="source" value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} placeholder="Trade, Disney Store..." />
              </div>
              <div className="space-y-1">
                <Label htmlFor="location">Where</Label>
                <Input id="location" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="Magic Kingdom" />
              </div>
              <div className="space-y-1">
                <Label htmlFor="acquiredAt">Acquired on</Label>
                <Input id="acquiredAt" type="date" value={form.acquiredAt} onChange={(e) => setForm({ ...form, acquiredAt: e.target.value })} />
              </div>
              <div className="space-y-1">
                <Label htmlFor="pricePaid">Price paid ($)</Label>
                <Input id="pricePaid" type="number" min="0" step="0.01" value={form.pricePaid} onChange={(e) => setForm({ ...form, pricePaid: e.target.value })} />
              </div>
            </div>
            <div className="space-y-1">
              <Label htmlFor="notes">Notes</Label>
              <textarea
                id="notes"
                rows={3}
                value={form.notes}
                onChange={(e) => setForm({ ...form, notes: e.target.value })}
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm"
              />
            </div>
            <div className="flex gap-2">
              <Button type="submit" disabled={busy} className="bg-secondary text-secondary-foreground hover:bg-accent">Save</Button>
              <Button type="button" variant="outline" onClick={() => setEditing(false)} disabled={busy}>Cancel</Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
