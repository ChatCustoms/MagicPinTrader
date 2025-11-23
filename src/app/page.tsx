'use client';

import { useState, useEffect } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { Pin, Search, LogIn, UserPlus, Sparkles, ArrowRight } from 'lucide-react';

interface PublicPin {
  id: string;
  title: string;
  description: string | null;
  releaseYear: number | null;
  isLimitedEdition: boolean;
  editionSize: number | null;
  manufacturer: string | null;
  photos: { id: string; url: string; alt: string | null; order: number }[];
  franchise: { id: string; name: string } | null;
  sets: { set: { id: string; name: string; year: number | null } }[];
  tags: { tag: { id: string; name: string } }[];
}

export default function LandingPage() {
  const { data: session, status } = useSession();
  const router = useRouter();
  const [pins, setPins] = useState<PublicPin[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);

  // Redirect authenticated users to dashboard
  useEffect(() => {
    if (status === 'authenticated' && session) {
      router.push('/dashboard');
    }
  }, [status, session, router]);

  useEffect(() => {
    fetchPins();
  }, [search, page]);

  const fetchPins = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: page.toString(),
        limit: '12',
      });

      if (search) {
        params.append('search', search);
      }

      const res = await fetch(`/api/pins/public?${params}`);
      if (!res.ok) throw new Error('Failed to fetch pins');

      const data = await res.json();
      setPins(data.pins);
      setTotalPages(data.pagination.totalPages);
      setTotal(data.pagination.total);
    } catch (error) {
      console.error('Error fetching pins:', error);
    } finally {
      setLoading(false);
    }
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    setSearch(searchInput);
    setPage(1);
  };

  if (status === 'loading') {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="text-center">
          <div className="h-12 w-12 animate-spin rounded-full border-4 border-primary border-t-transparent mx-auto"></div>
          <p className="mt-4 text-muted-foreground">Loading...</p>
        </div>
      </div>
    );
  }

  // Don't show landing page to authenticated users
  if (status === 'authenticated') {
    return null;
  }

  return (
    <div className="min-h-screen bg-background">
      {/* Hero Section */}
      <div className="border-b border-border bg-primary">
        <div className="container mx-auto px-4 py-12 md:py-20">
          <div className="max-w-4xl mx-auto text-center">
            <h1 className="font-heading text-4xl md:text-6xl font-bold text-primary-foreground mb-4">
              MagicPinTrader
            </h1>
            <p className="text-lg md:text-xl text-primary-foreground/90 mb-8">
              Discover, collect, and trade Disney pins with collectors worldwide
            </p>
            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              <Button asChild size="lg" className="bg-magic-gold text-primary hover:bg-magic-gold/90">
                <Link href="/auth/register">
                  <UserPlus className="mr-2 h-5 w-5" />
                  Create Account
                </Link>
              </Button>
              <Button asChild size="lg" variant="outline" className="border-primary-foreground text-primary-foreground hover:bg-primary-foreground/10">
                <Link href="/auth/signin">
                  <LogIn className="mr-2 h-5 w-5" />
                  Sign In
                </Link>
              </Button>
            </div>
          </div>
        </div>
      </div>

      {/* Search Section */}
      <div className="container mx-auto px-4 py-8">
        <div className="max-w-2xl mx-auto">
          <form onSubmit={handleSearch} className="flex gap-2">
            <div className="relative flex-1">
              <Search className="absolute left-3 top-3 h-5 w-5 text-muted-foreground" />
              <Input
                type="text"
                placeholder="Search pins by title or description..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="pl-10"
              />
            </div>
            <Button type="submit">Search</Button>
          </form>
          <p className="text-sm text-muted-foreground mt-2 text-center">
            {total} pin{total !== 1 ? 's' : ''} available • Sign in to add your collection
          </p>
        </div>
      </div>

      {/* Pins Grid */}
      <div className="container mx-auto px-4 pb-12">
        {loading ? (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {[...Array(12)].map((_, i) => (
              <Card key={i} className="border-border">
                <CardHeader>
                  <Skeleton className="h-48 w-full" />
                </CardHeader>
                <CardContent>
                  <Skeleton className="mb-2 h-4 w-3/4" />
                  <Skeleton className="h-3 w-1/2" />
                </CardContent>
              </Card>
            ))}
          </div>
        ) : pins.length === 0 ? (
          <Card className="border-border bg-card max-w-md mx-auto">
            <CardContent className="flex flex-col items-center justify-center py-12">
              <Pin className="mb-4 h-16 w-16 text-muted-foreground" />
              <h3 className="mb-2 text-xl font-heading font-bold text-card-foreground">
                No pins found
              </h3>
              <p className="mb-6 text-sm text-muted-foreground text-center">
                {search
                  ? 'Try adjusting your search terms'
                  : 'Be the first to add pins to the collection!'}
              </p>
              <Button asChild className="bg-secondary text-secondary-foreground hover:bg-accent">
                <Link href="/auth/register">
                  <UserPlus className="mr-2 h-4 w-4" />
                  Get Started
                </Link>
              </Button>
            </CardContent>
          </Card>
        ) : (
          <>
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {pins.map((pin) => (
                <Card
                  key={pin.id}
                  className="overflow-hidden border-border bg-card hover:border-magic-gold hover:shadow-lg transition-all group"
                >
                  {pin.photos[0] ? (
                    <div className="relative h-48 w-full overflow-hidden bg-muted">
                      <img
                        src={pin.photos[0].url}
                        alt={pin.title}
                        className="h-full w-full object-cover transition-transform group-hover:scale-105"
                      />
                    </div>
                  ) : (
                    <div className="flex h-48 items-center justify-center bg-muted">
                      <Pin className="h-12 w-12 text-muted-foreground" />
                    </div>
                  )}
                  <CardHeader>
                    <CardTitle className="line-clamp-2 text-base text-card-foreground">
                      {pin.title}
                    </CardTitle>
                    <div className="flex flex-wrap gap-1 mt-2">
                      {pin.isLimitedEdition && (
                        <Badge className="bg-magic-red text-white text-xs">
                          <Sparkles className="h-3 w-3 mr-1" />
                          LE {pin.editionSize || ''}
                        </Badge>
                      )}
                      {pin.releaseYear && (
                        <Badge className="bg-magic-gold text-primary text-xs">
                          {pin.releaseYear}
                        </Badge>
                      )}
                      {pin.manufacturer && (
                        <Badge variant="outline" className="text-xs">
                          {pin.manufacturer}
                        </Badge>
                      )}
                    </div>
                  </CardHeader>
                  <CardContent>
                    {pin.description && (
                      <p className="text-sm text-muted-foreground line-clamp-2 mb-3">
                        {pin.description}
                      </p>
                    )}
                    <Button asChild variant="outline" size="sm" className="w-full">
                      <Link href="/auth/signin">
                        Sign in to view details
                        <ArrowRight className="ml-2 h-4 w-4" />
                      </Link>
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>

            {/* Pagination */}
            {totalPages > 1 && (
              <div className="flex items-center justify-center gap-4 pt-8">
                <Button
                  variant="outline"
                  disabled={page === 1}
                  onClick={() => setPage(page - 1)}
                  className="border-primary text-primary hover:bg-primary hover:text-primary-foreground disabled:opacity-50"
                >
                  Previous
                </Button>
                <span className="text-sm font-medium text-card-foreground">
                  Page {page} of {totalPages}
                </span>
                <Button
                  variant="outline"
                  disabled={page === totalPages}
                  onClick={() => setPage(page + 1)}
                  className="border-primary text-primary hover:bg-primary hover:text-primary-foreground disabled:opacity-50"
                >
                  Next
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      {/* CTA Section */}
      <div className="border-t border-border bg-muted/30">
        <div className="container mx-auto px-4 py-12">
          <div className="max-w-2xl mx-auto text-center">
            <h2 className="font-heading text-3xl font-bold text-foreground mb-4">
              Ready to start your collection?
            </h2>
            <p className="text-muted-foreground mb-6">
              Create a free account to add your pins, trade with others, and manage your collection
            </p>
            <Button asChild size="lg" className="bg-secondary text-secondary-foreground hover:bg-accent">
              <Link href="/auth/register">
                <UserPlus className="mr-2 h-5 w-5" />
                Create Free Account
              </Link>
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
