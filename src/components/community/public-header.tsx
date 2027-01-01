'use client';

// Header for the public set pages when no one is signed in (signed-in
// visitors get the usual app navbar instead)
import Link from 'next/link';
import { SignUpLink } from '@/components/navigation/sign-up-link';
import { useSession } from 'next-auth/react';
import { LogIn, UserPlus } from 'lucide-react';
import { Button } from '@/components/ui/button';

export function PublicHeader() {
  const { status } = useSession();
  if (status !== 'unauthenticated') return null;
  return (
    <header className="border-b border-border bg-primary">
      <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 px-4 py-3 sm:px-6 lg:px-8">
        <Link href="/" className="flex items-center gap-2 font-heading text-lg font-bold text-primary-foreground">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/Logo.png" alt="" className="h-10 w-10 object-contain" />
          <span className="hidden sm:inline">MagicPinTrader</span>
        </Link>
        <div className="flex items-center gap-2">
          <Button asChild size="sm" variant="outline" className="border-primary-foreground text-black hover:bg-white/90">
            <Link href="/auth/signin">
              <LogIn className="mr-1 h-4 w-4" />
              Sign In
            </Link>
          </Button>
          <Button asChild size="sm" className="bg-magic-gold text-primary hover:bg-magic-gold/90">
            <SignUpLink>
              <UserPlus className="mr-1 h-4 w-4" />
              Join
            </SignUpLink>
          </Button>
        </div>
      </div>
    </header>
  );
}
