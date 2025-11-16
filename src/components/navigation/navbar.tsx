'use client';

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
  Upload,
  Layers,
  LogOut,
  User,
  ShieldCheck,
  Users,
  Menu,
  X
} from 'lucide-react';
import { cn } from '@/lib/utils';

const navigation = [
  { name: 'Dashboard', href: '/dashboard', icon: LayoutDashboard },
  { name: 'Pins', href: '/pins', icon: Pin },
  { name: 'Sets', href: '/sets', icon: Layers },
  { name: 'Trade', href: '/trade', icon: GitCompare },
  { name: 'Import', href: '/import', icon: Upload },
];

const moderatorNavigation = [
  { name: 'Moderation', href: '/moderation', icon: ShieldCheck },
  { name: 'Users', href: '/users', icon: Users },
];

export function Navbar() {
  const pathname = usePathname();
  const { data: session, status } = useSession();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Determine if user is moderator or admin
  const isModerator = session?.user?.role === 'MODERATOR' || session?.user?.role === 'ADMIN';

  // Combine navigation items based on user role
  const navItems = isModerator ? [...navigation, ...moderatorNavigation] : navigation;

  if (status === 'loading') {
    return null;
  }

  if (!session) {
    return null;
  }

  const initials = session.user?.name
    ?.split(' ')
    .map((n) => n[0])
    .join('')
    .toUpperCase() || 'U';

  return (
    <nav className="border-b border-border bg-primary shadow-md">
      <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
        <div className="flex h-16 sm:h-20 lg:h-24 justify-between items-center">
          <div className="flex items-center">
            <Link href="/dashboard" className="flex flex-shrink-0 items-center gap-2 sm:gap-3">
              <Image
                src="/Logo.png"
                alt="MagicPinTrader Logo"
                width={60}
                height={60}
                className="object-contain sm:w-20 sm:h-20 lg:w-[120px] lg:h-[120px]"
              />
              <span className="font-heading text-lg sm:text-xl lg:text-2xl font-bold text-primary-foreground hidden xs:block">
                MagicPinTrader
              </span>
            </Link>
            <div className="hidden lg:ml-8 lg:flex lg:space-x-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                const isActive = pathname?.startsWith(item.href);
                return (
                  <Link
                    key={item.name}
                    href={item.href}
                    className={cn(
                      'inline-flex items-center border-b-4 px-3 pt-1 text-sm font-medium transition-all',
                      isActive
                        ? 'border-magic-gold text-primary-foreground'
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
          <div className="flex items-center gap-2">
            {/* Mobile menu button */}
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

            {/* User dropdown */}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" className="relative h-10 w-10 rounded-full hover:bg-primary-foreground/10">
                  <Avatar className="border-2 border-magic-gold">
                    {session.user?.image && (
                      <img
                        src={session.user.image}
                        alt={session.user?.name || 'Profile'}
                        className="h-full w-full object-cover rounded-full"
                      />
                    )}
                    <AvatarFallback className="bg-magic-gold text-primary font-bold">
                      {initials}
                    </AvatarFallback>
                  </Avatar>
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56 border-border" style={{ backgroundColor: '#ffffff' }}>
                <div className="flex items-center justify-start gap-2 p-2">
                  <div className="flex flex-col space-y-1">
                    <p className="text-sm font-medium">{session.user?.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {session.user?.email}
                    </p>
                  </div>
                </div>
                <DropdownMenuSeparator />
                <DropdownMenuItem asChild>
                  <Link href="/profile" className="cursor-pointer">
                    <User className="mr-2 h-4 w-4" />
                    Profile
                  </Link>
                </DropdownMenuItem>
                <DropdownMenuSeparator />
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

      {/* Mobile navigation */}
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
                  onClick={() => setMobileMenuOpen(false)}
                  className={cn(
                    'block border-l-4 py-3 pl-4 pr-4 text-base font-medium',
                    isActive
                      ? 'border-magic-gold bg-primary-foreground/10 text-primary-foreground'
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
