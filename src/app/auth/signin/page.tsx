'use client';

import { useState, Suspense } from 'react';
import { signIn } from 'next-auth/react';
import { useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { SignUpLink } from '@/components/navigation/sign-up-link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Pin } from 'lucide-react';
import { toast } from 'sonner';

function SignInForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [isLoading, setIsLoading] = useState(false);
  // Right password but the email isn't confirmed yet: offer a new link
  const [unverified, setUnverified] = useState(false);
  const [resending, setResending] = useState(false);
  const [formData, setFormData] = useState({
    email: '',
    password: '',
  });

  // Only return to a page on this site. "//evil.example" and "/\evil.example"
  // are treated by browsers as other sites, so they are rejected too.
  const requested = searchParams?.get('callbackUrl') ?? '';
  const callbackUrl =
    requested.startsWith('/') && !requested.startsWith('//') && !requested.startsWith('/\\')
      ? requested
      : '/dashboard';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsLoading(true);

    try {
      const result = await signIn('credentials', {
        email: formData.email,
        password: formData.password,
        redirect: false,
      });

      setUnverified(false);
      if (result?.code === 'email_unverified') {
        setUnverified(true);
      } else if (result?.code === 'rate_limited') {
        toast.error('Too many sign-in attempts. Please wait a few minutes and try again.');
      } else if (result?.error) {
        toast.error('Invalid email or password');
      } else {
        toast.success('Welcome back!');
        router.push(callbackUrl);
        router.refresh();
      }
    } catch (error) {
      toast.error('An error occurred. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
            <Pin className="h-6 w-6 text-primary" />
          </div>
          <CardTitle className="text-2xl font-bold">Welcome back</CardTitle>
          <CardDescription>
            Sign in to your MagicPinTrader account
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                placeholder="you@example.com"
                value={formData.email}
                onChange={(e) =>
                  setFormData({ ...formData, email: e.target.value })
                }
                required
                disabled={isLoading}
              />
            </div>
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="password">Password</Label>
                <Link
                  href="/auth/forgot-password"
                  className="text-xs text-primary hover:underline"
                >
                  Forgot password?
                </Link>
              </div>
              <Input
                id="password"
                type="password"
                placeholder="••••••••"
                value={formData.password}
                onChange={(e) =>
                  setFormData({ ...formData, password: e.target.value })
                }
                required
                disabled={isLoading}
              />
            </div>
            <Button type="submit" className="w-full" disabled={isLoading}>
              {isLoading ? 'Signing in...' : 'Sign in'}
            </Button>
          </form>
          {unverified && (
            <div className="mt-4 space-y-2 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              <p>Please confirm your email first: click the link we sent when you signed up.</p>
              <Button type="button" size="sm" variant="outline" disabled={resending}
                onClick={async () => {
                  setResending(true);
                  try {
                    const res = await fetch('/api/auth/resend-verification', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ email: formData.email }),
                    });
                    if (res.status === 429) toast.error('Too many requests. Please try again later.');
                    else toast.success('A new link is on its way. Check your email.');
                  } catch {
                    toast.error('An error occurred. Please try again.');
                  } finally {
                    setResending(false);
                  }
                }}>
                {resending ? 'Sending…' : 'Send a new link'}
              </Button>
            </div>
          )}
          <div className="mt-4 text-center text-sm text-muted-foreground">
            Don't have an account?{' '}
            <SignUpLink className="font-medium text-primary hover:underline">
              Sign up
            </SignUpLink>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export default function SignInPage() {
  return (
    <Suspense fallback={
      <div className="flex min-h-screen items-center justify-center bg-background">
        <div className="text-center">Loading...</div>
      </div>
    }>
      <SignInForm />
    </Suspense>
  );
}
