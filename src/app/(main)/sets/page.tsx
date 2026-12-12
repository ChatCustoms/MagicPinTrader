'use client';

import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Layers, Search, Plus, Calendar, CheckCircle2 } from 'lucide-react';
import Link from 'next/link';
import { toast } from 'sonner';
import { SetProgress } from '@/components/sets/set-progress';

interface Set {
  id: string;
  name: string;
  year: number | null;
  notes: string | null;
  _count: {
    pins: number; // pins you can see in this set
  };
  ownedCount: number; // of those, how many you own
}

export default function SetsPage() {
  const [searchQuery, setSearchQuery] = useState('');
  const [onlyStarted, setOnlyStarted] = useState(false);
  const [isDialogOpen, setIsDialogOpen] = useState(false);
  const [formData, setFormData] = useState({
    name: '',
    year: '',
    notes: '',
  });

  const queryClient = useQueryClient();

  const { data: sets, isLoading } = useQuery<Set[]>({
    queryKey: ['sets'],
    queryFn: async () => {
      const res = await fetch('/api/lookup/sets');
      if (!res.ok) throw new Error('Failed to fetch sets');
      return res.json();
    },
  });

  const createSetMutation = useMutation({
    mutationFn: async (data: { name: string; year: number | null; notes: string | null }) => {
      const res = await fetch('/api/lookup/sets', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      if (!res.ok) throw new Error('Failed to create set');
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['sets'] });
      setIsDialogOpen(false);
      setFormData({ name: '', year: '', notes: '' });
      toast.success('Set created successfully');
    },
    onError: () => {
      toast.error('Failed to create set');
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    createSetMutation.mutate({
      name: formData.name,
      year: formData.year ? parseInt(formData.year) : null,
      notes: formData.notes || null,
    });
  };

  const filteredSets = sets?.filter((set) =>
    set.name.toLowerCase().includes(searchQuery.toLowerCase()) &&
    (!onlyStarted || set.ownedCount > 0)
  );
  const completeSets = sets?.filter((s) => s._count.pins > 0 && s.ownedCount >= s._count.pins).length ?? 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-heading text-4xl font-bold text-primary">Pin Sets</h1>
          <p className="mt-2 text-muted-foreground">
            Browse and manage your pin set collections
          </p>
        </div>
        <Dialog open={isDialogOpen} onOpenChange={setIsDialogOpen}>
          <DialogTrigger asChild>
            <Button className="bg-secondary text-secondary-foreground hover:bg-accent">
              <Plus className="mr-2 h-4 w-4" />
              Create Set
            </Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>Create New Set</DialogTitle>
              <DialogDescription>
                Add a new pin set to your collection
              </DialogDescription>
            </DialogHeader>
            <form onSubmit={handleSubmit}>
              <div className="space-y-4 py-4">
                <div className="space-y-2">
                  <Label htmlFor="name">Set Name *</Label>
                  <Input
                    id="name"
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    placeholder="e.g., Disney Princesses Collection"
                    required
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="year">Year (Optional)</Label>
                  <Input
                    id="year"
                    type="number"
                    value={formData.year}
                    onChange={(e) => setFormData({ ...formData, year: e.target.value })}
                    placeholder="e.g., 2023"
                    min="1900"
                    max={new Date().getFullYear() + 1}
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="notes">Notes (Optional)</Label>
                  <Textarea
                    id="notes"
                    value={formData.notes}
                    onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
                    placeholder="Add any additional information about this set"
                    rows={3}
                  />
                </div>
              </div>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => setIsDialogOpen(false)}
                >
                  Cancel
                </Button>
                <Button
                  type="submit"
                  disabled={!formData.name || createSetMutation.isPending}
                >
                  {createSetMutation.isPending ? 'Creating...' : 'Create Set'}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </div>

      {/* Search */}
      <Card className="border-border bg-card">
        <CardContent className="pt-6">
          <div className="relative">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Search sets..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10"
            />
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={onlyStarted}
              onChange={(e) => setOnlyStarted(e.target.checked)}
              className="h-4 w-4"
            />
            Only sets I&apos;ve started
          </label>
        </CardContent>
      </Card>

      {/* Stats */}
      <div className="grid gap-4 md:grid-cols-3">
        <Card className="border-border bg-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-card-foreground">Total Sets</CardTitle>
            <Layers className="h-4 w-4 text-magic-gold" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-primary">{sets?.length || 0}</div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-card-foreground">Total Pins</CardTitle>
            <Layers className="h-4 w-4 text-magic-gold" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-primary">
              {sets?.reduce((acc, set) => acc + set._count.pins, 0) || 0}
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-2">
            <CardTitle className="text-sm font-medium text-card-foreground">Sets You&apos;ve Completed</CardTitle>
            <CheckCircle2 className="h-4 w-4 text-magic-gold" />
          </CardHeader>
          <CardContent>
            <div className="text-3xl font-bold text-primary">{completeSets}</div>
          </CardContent>
        </Card>
      </div>

      {/* Sets Grid */}
      {isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {[...Array(6)].map((_, i) => (
            <Card key={i} className="border-border">
              <CardHeader>
                <Skeleton className="h-6 w-3/4" />
                <Skeleton className="h-4 w-1/2" />
              </CardHeader>
              <CardContent>
                <Skeleton className="h-4 w-full" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : filteredSets && filteredSets.length > 0 ? (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {filteredSets.map((set) => (
            <Link href={`/sets/${set.id}`} key={set.id}>
              <Card className="border-border bg-card hover:border-magic-gold hover:shadow-lg transition-all cursor-pointer group">
                <CardHeader>
                  <div className="flex items-start justify-between">
                    <div className="flex-1">
                      <CardTitle className="text-lg font-heading text-card-foreground group-hover:text-primary transition-colors">
                        {set.name}
                      </CardTitle>
                      {set.year && (
                        <CardDescription className="mt-1 flex items-center gap-1">
                          <Calendar className="h-3 w-3" />
                          {set.year}
                        </CardDescription>
                      )}
                    </div>
                    <Badge className="bg-magic-gold text-primary font-semibold">
                      {set._count.pins}
                    </Badge>
                  </div>
                  {set._count.pins > 0 && (
                    <SetProgress owned={set.ownedCount} total={set._count.pins} className="mt-3" />
                  )}
                </CardHeader>
                {set.notes && (
                  <CardContent>
                    <p className="text-sm text-muted-foreground line-clamp-2">
                      {set.notes}
                    </p>
                  </CardContent>
                )}
              </Card>
            </Link>
          ))}
        </div>
      ) : (
        <Card className="border-border bg-card">
          <CardContent className="py-12 text-center">
            <Layers className="mx-auto h-12 w-12 text-muted-foreground" />
            <h3 className="mt-4 text-lg font-semibold text-card-foreground">No sets found</h3>
            <p className="mt-2 text-sm text-muted-foreground">
              {searchQuery
                ? 'Try adjusting your search terms'
                : 'Get started by creating your first set'}
            </p>
            {!searchQuery && (
              <Button
                className="mt-4 bg-secondary text-secondary-foreground hover:bg-accent"
                onClick={() => setIsDialogOpen(true)}
              >
                <Plus className="mr-2 h-4 w-4" />
                Create Your First Set
              </Button>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
