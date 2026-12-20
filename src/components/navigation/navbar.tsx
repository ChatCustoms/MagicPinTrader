/**
 * MAIN NAVIGATION BAR COMPONENT
 * ==============================
 * This is the primary navigation component displayed at the top of all
 * authenticated pages. It provides navigation links, user profile access,
 * and responsive mobile menu functionality.
 *
 * KEY FEATURES:
 * - Responsive design: Desktop horizontal nav, mobile hamburger menu
 * - Role-based navigation: Shows extra links for moderators/admins
 * - User dropdown: Profile access and sign-out functionality
 * - Active link highlighting: Visual indicator for current page
 *
 * VISIBILITY:
 * - Only renders for authenticated users (returns null otherwise)
 * - Shows loading state while session is being checked
 */

'use client'; // Required for React hooks and client-side interactivity

import { useState } from 'react';
import Link from 'next/link';
import Image from 'next/image';
import { usePathname } from 'next/navigation';
import { useSession, signOut } from 'next-auth/react';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import {
  LayoutDashboard,
  Pin,
  GitCompare,
  BookOpen,
  Camera,
  Images,
  Layers,
  LogOut,
  User,
  ShieldCheck,
  Users,
  Menu,
  X
} from 'lucide-react';
import { cn } from '@/lib/utils';

// ============================================
// NAVIGATION CONFIGURATION
// ============================================

/**
 * BASE NAVIGATION ITEMS
 * These links are shown to ALL authenticated users regardless of role.
 * Each item has: name (display text), href (route), icon (lucide icon component)
 */
const navigation = [
  { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
  { name: 'My Collection', href: '/pins', icon: Pin },
  { name: 'Catalog', href: '/catalog', icon: BookOpen },
  { name: 'Identify', href: '/identify', icon: Camera },
  { name: 'Sets', href: '/sets', icon: Layers },
  { name: 'Trade', href: '/trade', icon: GitCompare },
  { name: 'Add many', href: '/import', icon: Images },
];

/**
 * MODERATOR/ADMIN NAVIGATION ITEMS
 * These additional links are ONLY shown to users with MODERATOR or ADMIN roles.
 * Provides access to content moderation and user management features.
 */
const moderatorNavigation = [
  { name: 'Moderation', href: '/moderation', icon: ShieldCheck },
  { name: 'Users', href: '/users', icon: Users },
];

// ============================================
// NAVBAR COMPONENT
// ============================================

export function Navbar() {
  // ============================================
  // HOOKS & STATE
  // ============================================

  /**
   * usePathname() - Next.js hook to get current route
   * Used to highlight the active navigation link
   */
  const pathname = usePathname();

  /**
   * useSession() - NextAuth hook for authentication state
   * - data (session): Contains user info if authenticated
   * - status: 'loading' | 'authenticated' | 'unauthenticated'
   */
  const { data: session, status } = useSession();

  /**
   * Mobile menu toggle state
   * Controls visibility of the collapsible mobile navigation
   */
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // ============================================
  // ROLE-BASED NAVIGATION SETUP
  // ============================================

  /**
   * Check if user has elevated privileges (moderator or admin)
   * Used to conditionally show moderation/user management links
   */
  const isModerator = session?.user?.role === 'MODERATOR' || session?.user?.role === 'ADMIN';

  /**
   * Combine navigation items based on user role
   * Regular users: base navigation only
   * Moderators/Admins: base navigation + moderator navigation
   */
  const navItems = isModerator ? [...navigation, ...moderatorNavigation] : navigation;

  // ============================================
  // CONDITIONAL RENDERS
  // ============================================

  /**
   * LOADING STATE
   * Return nothing while session status is being determined.
   * This prevents flash of incorrect content.
   */
  if (status === 'loading') {
    return null;
  }

  /**
   * UNAUTHENTICATED STATE
   * Don't show navbar for users who aren't logged in.
   * The landing page handles its own navigation.
   */
  if (!session) {
    return null;
  }

  // ============================================
  // HELPER COMPUTATIONS
  // ============================================

  /**
   * Generate user initials for avatar fallback
   * Takes the first letter of each word in the user's name
   * Example: "John Doe" => "JD"
   */
  const initials = session.user?.name
    ?.split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase() || 'U';

  // ============================================
  // MAIN RENDER
  // ============================================

  return (
    <nav className="border-b border-border bg-primary shadow-md">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 sm:h-20 lg:h-24 justify-between items-center">

          {/* ==========================================
              LEFT SECTION: Logo + Desktop Navigation
              ========================================== */}
          <div className="flex items-center">

            {/* LOGO & BRAND NAME
                Links back to dashboard (home for logged-in users)
                Logo scales responsively across breakpoints */}
            <Link href="/dashboard" className="flex flex-shrink-0 items-center gap-2 sm:gap-3">
              <Image
                src="/Logo.png"
                alt="MagicPinTrader Logo"
                width={60}
                height={60}
                loading="eager"
                className="object-contain sm:w-20 sm:h-20 lg:w-[120px] lg:h-[120px]"
              />
              {/* Brand name hidden on very small screens (xs:block) */}
              <span className="font-heading text-lg sm:text-xl lg:text-2xl font-bold text-primary-foreground hidden xs:block">
                MagicPinTrader
              </span>
            </Link>

            {/* DESKTOP NAVIGATION LINKS
                Only visible on large screens (lg:flex)
                Uses horizontal layout with bottom border for active state */}
            <div className="hidden lg:ml-8 lg:flex lg:space-x-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                // Check if current route starts with this nav item's href
                const isActive = pathname?.startsWith(item.href);
                return (
                  <Link
                    key={item.name}
                    href={item.href}
                    className={cn(
                      'inline-flex items-center border-b-4 px-3 pt-1 text-sm font-medium transition-all',
                      isActive
                        ? 'border-magic-gold text-primary-foreground' // Active: gold underline
                        : 'border-transparent text-primary-foreground/80 hover:border-primary-foreground/30 hover:text-primary-foreground'
                    )}
                  >
                    <Icon className="mr-2 h-4 w-4" />
                    {item.name}
                  </Link>
                );
              })}
            </div>
          </div>

          {/* ==========================================
              RIGHT SECTION: Mobile Menu Toggle + User Dropdown
              ========================================== */}
          <div className="flex items-center gap-2">

            {/* MOBILE MENU TOGGLE BUTTON
                Only visible on screens smaller than lg
                Toggles between hamburger (Menu) and close (X) icons */}
            <Button
              variant="ghost"
              size="icon"
              className="lg:hidden text-primary-foreground hover:bg-primary-foreground/10"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              aria-label="Toggle menu"
            >
              {mobileMenuOpen ? (
                <X className="h-6 w-6" />
              ) : (
                <Menu className="h-6 w-6" />
              )}
            </Button>

            {/* USER PROFILE DROPDOWN MENU
                Shows user avatar, clicking reveals profile options
                Available on all screen sizes */}
            <DropdownMenu>
              {/* Avatar button that triggers the dropdown */}
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="relative h-10 w-10 rounded-full hover:bg-primary-foreground/10">
                  <Avatar className="border-2 border-magic-gold">
                    {/* Show profile image if available */}
                    {session.user?.image && (
                      <img
                        src={session.user.image}
                        alt={session.user?.name || 'Profile'}
                        className="h-full w-full object-cover rounded-full"
                      />
                    )}
                    {/* Fallback: show initials if no image */}
                    <AvatarFallback className="bg-magic-gold text-primary font-bold">
                      {initials}
                    </AvatarFallback>
                  </Avatar>
                </Button>
              </DropdownMenuTrigger>

              {/* Dropdown menu content */}
              <DropdownMenuContent align="end" className="w-56 border-border" style={{ backgroundColor: '#ffffff' }}>
                {/* User info header (non-clickable) */}
                <div className="flex items-center justify-start gap-2 p-2">
                  <div className="flex flex-col space-y-1">
                    <p className="text-sm font-medium">{session.user?.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {session.user?.email}
                    </p>
                  </div>
                </div>
                <DropdownMenuSeparator />

                {/* Profile link */}
                <DropdownMenuItem asChild>
                  <Link href="/profile" className="cursor-pointer">
                    <User className="mr-2 h-4 w-4" />
                    Profile
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />

                {/* Sign out button
                    Uses NextAuth signOut function with redirect to sign-in page */}
                <DropdownMenuItem
                  className="cursor-pointer text-destructive focus:text-destructive"
                  onClick={() => signOut({ redirect: true, callbackUrl: window.location.origin + '/auth/signin' })}
                >
                  <LogOut className="mr-2 h-4 w-4" />
                  Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>

      {/* ==========================================
          MOBILE NAVIGATION MENU
          Collapsible menu shown only when hamburger is clicked.
          Uses vertical layout with left border for active state.
          ========================================== */}
      {mobileMenuOpen && (
        <div className="lg:hidden border-t border-primary-foreground/10">
          <div className="space-y-1 pb-3 pt-2 bg-primary/95">
            {navItems.map((item) => {
              const Icon = item.icon;
              const isActive = pathname?.startsWith(item.href);
              return (
                <Link
                  key={item.name}
                  href={item.href}
                  onClick={() => setMobileMenuOpen(false)} // Close menu on navigation
                  className={cn(
                    'block border-l-4 py-3 pl-4 pr-4 text-base font-medium',
                    isActive
                      ? 'border-magic-gold bg-primary-foreground/10 text-primary-foreground' // Active: gold left border
                      : 'border-transparent text-primary-foreground/80 hover:border-primary-foreground/30 hover:bg-primary-foreground/5'
                  )}
                >
                  <div className="flex items-center">
                    <Icon className="mr-3 h-5 w-5" />
                    {item.name}
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      )}
    </nav>
  );
}
