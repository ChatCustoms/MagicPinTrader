/**
 * PUBLIC LANDING PAGE
 * ===================
 * This is the main entry point for unauthenticated users visiting the site.
 * It displays a public view of all approved pins in the database, allowing
 * visitors to browse and search the collection before signing up.
 *
 * KEY BEHAVIORS:
 * - Authenticated users are automatically redirected to /dashboard
 * - Unauthenticated users can browse and search pins
 * - All interactive features (adding pins, trading) require sign-in
 *
 * ROUTES TO: /auth/signin, /auth/register, /dashboard (if logged in)
 */

'use client'; // Required for React hooks (useState, useEffect, useSession)

import { useState, useEffect } from 'react';
import { useSession } from 'next-auth/react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { SignUpLink } from '@/components/navigation/sign-up-link';
import Image from 'next/image';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Skeleton } from '@/components/ui/skeleton';
import { SiteFooter } from '@/components/navigation/site-footer';
import { Pin, Search, LogIn, UserPlus, Sparkles, ArrowRight } from 'lucide-react';

/**
 * Type definition for pins displayed on the public landing page.
 * This is a subset of the full Pin model - we only show what's needed
 * for the preview cards (no sensitive data like owner info).
 */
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
  // ============================================
  // AUTHENTICATION & ROUTING
  // ============================================

  /**
   * useSession() from NextAuth provides:
   * - data: The session object (contains user info if logged in)
   * - status: 'loading' | 'authenticated' | 'unauthenticated'
   */
  const { data: session, status } = useSession();
  const router = useRouter();

  // ============================================
  // STATE MANAGEMENT
  // ============================================

  const [pins, setPins] = useState<PublicPin[]>([]); // Array of pins to display
  const [loading, setLoading] = useState(true);       // Loading state for API calls
  const [search, setSearch] = useState('');           // Active search query (submitted)
  const [searchInput, setSearchInput] = useState(''); // Current input field value
  const [page, setPage] = useState(1);                // Current pagination page
  const [totalPages, setTotalPages] = useState(1);    // Total number of pages
  const [total, setTotal] = useState(0);              // Total pin count

  // ============================================
  // EFFECTS
  // ============================================

  /**
   * REDIRECT EFFECT
   * If user is already logged in, send them to the dashboard.
   * We don't want authenticated users seeing the marketing landing page.
   */
  useEffect(() => {
    if (status === 'authenticated' && session) {
      router.push('/dashboard');
    }
  }, [status, session, router]);

  /**
   * DATA FETCHING EFFECT
   * Fetches pins whenever the search query or page number changes.
   * This provides real-time search results without page reloads.
   */
  useEffect(() => {
    fetchPins();
  }, [search, page]);

  // ============================================
  // API FUNCTIONS
  // ============================================

  /**
   * Fetches approved pins from the public API endpoint.
   * This endpoint doesn't require authentication and only returns
   * pins with status='APPROVED' (moderated and approved).
   */
  const fetchPins = async () => {
    setLoading(true);
    try {
      // Build query parameters for pagination and search
      const params = new URLSearchParams({
        page: page.toString(),
        limit: '12', // Show 12 pins per page (fits nicely in 4-column grid)
      });

      // Only add search param if user entered a search term
      if (search) {
        params.append('search', search);
      }

      // Call the public pins API (no auth required)
      const res = await fetch(`/api/pins/public?${params}`);
      if (!res.ok) throw new Error('Failed to fetch pins');

      const data = await res.json();

      // Update all state with API response
      setPins(data.pins);
      setTotalPages(data.pagination.totalPages);
      setTotal(data.pagination.total);
    } catch (error) {
      console.error('Error fetching pins:', error);
    } finally {
      setLoading(false);
    }
  };

  // ============================================
  // EVENT HANDLERS
  // ============================================

  /**
   * Handles search form submission.
   * We use a separate searchInput state so typing doesn't trigger
   * API calls on every keystroke - only when user submits the form.
   */
  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();      // Prevent page reload
    setSearch(searchInput);  // Update active search query
    setPage(1);              // Reset to first page for new search
  };

  // ============================================
  // CONDITIONAL RENDERS
  // ============================================

  /**
   * LOADING STATE
   * While NextAuth is checking session status, show a spinner.
   * This prevents flash of wrong content.
   */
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

  /**
   * AUTHENTICATED USER GUARD
   * If user is logged in, return null while redirect happens.
   * This prevents any flash of landing page content.
   */
  if (status === 'authenticated') {
    return null;
  }

  // ============================================
  // MAIN RENDER - PUBLIC LANDING PAGE
  // ============================================

  return (
    <div className="min-h-screen bg-background">

      {/* ==========================================
          HERO SECTION
          Main banner with site title and CTA buttons.
          Uses the primary brand color as background.
          ========================================== */}
      <div className="border-b border-border bg-primary">
        <div className="container mx-auto px-4 py-12 md:py-20">
          <div className="max-w-4xl mx-auto text-center">
            {/* Logo */}
            <div className="flex justify-center mb-8">
              <Image
                src="/Logo.png"
                alt="MagicPinTrader Logo"
                width={300}
                height={300}
                loading="eager"
                fetchPriority="high"
                className="w-48 h-48 md:w-64 md:h-64 object-contain"
              />
            </div>

            <p className="text-lg md:text-xl text-primary-foreground/90 mb-8">
              Discover, collect, and trade Disney pins with collectors worldwide
            </p>

            {/* CTA BUTTONS - Stack vertically on mobile, horizontal on larger screens */}
            <div className="flex flex-col sm:flex-row gap-4 justify-center">
              {/* Primary CTA - Create Account (gold button) */}
              <Button asChild size="lg" className="bg-magic-gold text-primary hover:bg-magic-gold/90">
                <SignUpLink>
                  <UserPlus className="mr-2 h-5 w-5" />
                  Create Account
                </SignUpLink>
              </Button>

              {/* Secondary CTA - Sign In (outline button) */}
              <Button asChild size="lg" variant="outline" className="border-primary-foreground text-black hover:bg-white/90 hover:text-black">
                <Link href="/auth/signin">
                  <LogIn className="mr-2 h-5 w-5" />
                  Sign In
                </Link>
              </Button>
            </div>

            {/* Public set catalog, no account needed */}
            <p className="mt-6">
              <Link href="/community" className="font-semibold text-magic-gold underline underline-offset-4 hover:text-magic-gold/80">
                Browse pin sets without an account →
              </Link>
            </p>
          </div>
        </div>
      </div>

      {/* ==========================================
          SEARCH SECTION
          Allows public users to search pins by title/description.
          Search is submitted on form submit (not on keystroke).
          ========================================== */}
      <div className="container mx-auto px-4 py-8">
        <div className="max-w-2xl mx-auto">
          <form onSubmit={handleSearch} className="flex gap-2">
            {/* Search input with icon */}
            <div className="relative flex-1">
              <Search className="absolute left-3 top-3 h-5 w-5 text-muted-foreground" />
              <Input
                type="text"
                placeholder="Search pins by title or description..."
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                className="pl-10" // Padding for icon
              />
            </div>
            <Button type="submit">Search</Button>
          </form>

          {/* Pin count and sign-in prompt */}
          <p className="text-sm text-muted-foreground mt-2 text-center">
            {total} pin{total !== 1 ? 's' : ''} available • Sign in to add your collection
          </p>
        </div>
      </div>

      {/* ==========================================
          PINS GRID
          Displays pins in a responsive grid layout.
          Shows loading skeletons, empty state, or pin cards.
          ========================================== */}
      <div className="container mx-auto px-4 pb-12">

        {/* LOADING STATE - Show skeleton cards while fetching */}
        {loading ? (
          <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
            {/* Create 12 skeleton cards to match expected content */}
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

          /* EMPTY STATE - No pins found (either no results or empty database) */
          <Card className="border-border bg-card max-w-md mx-auto">
            <CardContent className="flex flex-col items-center justify-center py-12">
              <Pin className="mb-4 h-16 w-16 text-muted-foreground" />
              <h3 className="mb-2 text-xl font-heading font-bold text-card-foreground">
                No pins found
              </h3>
              <p className="mb-6 text-sm text-muted-foreground text-center">
                {/* Different message based on whether user searched or not */}
                {search
                  ? 'Try adjusting your search terms'
                  : 'Be the first to add pins to the collection!'}
              </p>
              <Button asChild className="bg-secondary text-secondary-foreground hover:bg-accent">
                <SignUpLink>
                  <UserPlus className="mr-2 h-4 w-4" />
                  Get Started
                </SignUpLink>
              </Button>
            </CardContent>
          </Card>
        ) : (

          /* PIN CARDS - Display the actual pins */
          <>
            <div className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
              {pins.map((pin) => (
                <Card
                  key={pin.id}
                  className="overflow-hidden border-border bg-card hover:border-magic-gold hover:shadow-lg transition-all group"
                >
                  {/* PIN IMAGE - Show first photo or placeholder */}
                  {pin.photos[0] ? (
                    <div className="relative h-48 w-full overflow-hidden bg-muted">
                      <img
                        src={pin.photos[0].url}
                        alt={pin.title}
                        className="h-full w-full object-cover transition-transform group-hover:scale-105"
                      />
                    </div>
                  ) : (
                    /* Placeholder if no photo */
                    <div className="flex h-48 items-center justify-center bg-muted">
                      <Pin className="h-12 w-12 text-muted-foreground" />
                    </div>
                  )}

                  <CardHeader>
                    {/* PIN TITLE - Truncate to 2 lines */}
                    <CardTitle className="line-clamp-2 text-base text-card-foreground">
                      {pin.title}
                    </CardTitle>

                    {/* BADGES - Limited Edition, Year, Manufacturer */}
                    <div className="flex flex-wrap gap-1 mt-2">
                      {/* Limited Edition badge (red) */}
                      {pin.isLimitedEdition && (
                        <Badge className="bg-magic-red text-white text-xs">
                          <Sparkles className="h-3 w-3 mr-1" />
                          LE {pin.editionSize || ''}
                        </Badge>
                      )}
                      {/* Release year badge (gold) */}
                      {pin.releaseYear && (
                        <Badge className="bg-magic-gold text-primary text-xs">
                          {pin.releaseYear}
                        </Badge>
                      )}
                      {/* Manufacturer badge (outline) */}
                      {pin.manufacturer && (
                        <Badge variant="outline" className="text-xs">
                          {pin.manufacturer}
                        </Badge>
                      )}
                    </div>
                  </CardHeader>

                  <CardContent>
                    {/* PIN DESCRIPTION - Truncate to 2 lines */}
                    {pin.description && (
                      <p className="text-sm text-muted-foreground line-clamp-2 mb-3">
                        {pin.description}
                      </p>
                    )}

                    {/* SIGN IN CTA - Users must sign in to see full details */}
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

            {/* ==========================================
                PAGINATION CONTROLS
                Only shown when there are multiple pages.
                ========================================== */}
            {totalPages > 1 && (
              <div className="flex items-center justify-center gap-4 pt-8">
                {/* Previous page button */}
                <Button
                  variant="outline"
                  disabled={page === 1} // Disable on first page
                  onClick={() => setPage(page - 1)}
                  className="border-primary text-primary hover:bg-primary hover:text-primary-foreground disabled:opacity-50"
                >
                  Previous
                </Button>

                {/* Page indicator */}
                <span className="text-sm font-medium text-card-foreground">
                  Page {page} of {totalPages}
                </span>

                {/* Next page button */}
                <Button
                  variant="outline"
                  disabled={page === totalPages} // Disable on last page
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

      {/* ==========================================
          BOTTOM CTA SECTION
          Final call-to-action encouraging sign-ups.
          ========================================== */}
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
              <SignUpLink>
                <UserPlus className="mr-2 h-5 w-5" />
                Create Free Account
              </SignUpLink>
            </Button>
          </div>
        </div>
      </div>
      <SiteFooter />
    </div>
  );
}
