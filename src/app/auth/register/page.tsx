'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Pin, Mail } from 'lucide-react';
import { toast } from 'sonner';
import { HEARD_FROM, attributionFromSignUpPage } from '@/lib/attribution';

export default function RegisterPage() {
  const [isLoading, setIsLoading] = useState(false);
  // Set once the form is sent: the address that should get the link
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [formData, setFormData] = useState({
    name: '',
    email: '',
    password: '',
    confirmPassword: '',
    heardFrom: '', // optional; '' = not answered
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    if (formData.password !== formData.confirmPassword) {
      toast.error('Passwords do not match');
      return;
    }

    if (formData.password.length < 8) {
      toast.error('Password must be at least 8 characters');
      return;
    }

    setIsLoading(true);

    try {
      const response = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: formData.name,
          email: formData.email,
          password: formData.password,
          // Where this sign-up came from: this page's UTM tags, the
          // referring site's host and the optional answer (nothing is stored
          // in the browser; see src/lib/attribution.ts)
          attribution: attributionFromSignUpPage(window.location.href, document.referrer, formData.heardFrom),
        }),
      });

      const data = await response.json().catch(() => ({}));

      if (response.status === 429) {
        toast.error('Too many sign-ups from this network. Please try again later.');
        return;
      }
      if (!response.ok) {
        toast.error(data.error || 'Registration failed');
        return;
      }

      setSentTo(formData.email.trim());
    } catch {
      toast.error('An error occurred. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  if (sentTo) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background px-4">
        <Card className="w-full max-w-md">
          <CardHeader className="space-y-1 text-center">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
              <Mail className="h-6 w-6 text-primary" />
            </div>
            <CardTitle className="text-2xl font-bold">Check your email</CardTitle>
            <CardDescription>
              We&apos;ve sent a link to <strong>{sentTo}</strong>. Click it within 24 hours to finish creating
              your account, then sign in.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2 text-center text-sm text-muted-foreground">
            <p>Nothing arrived after a few minutes? Check your spam folder, or try signing in: it offers to send a new link.</p>
            <Link href="/auth/signin" className="font-medium text-primary hover:underline">Go to sign in</Link>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-1 text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
            <Pin className="h-6 w-6 text-primary" />
          </div>
          <CardTitle className="text-2xl font-bold">Create an account</CardTitle>
          <CardDescription>
            Join MagicPinTrader and start trading Disney pins today
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="name">Name</Label>
              <Input
                id="name"
                placeholder="John Doe"
                value={formData.name}
                onChange={(e) =>
                  setFormData({ ...formData, name: e.target.value })
                }
                required
                disabled={isLoading}
              />
            </div>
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
              <Label htmlFor="password">Password</Label>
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
              <p className="text-xs text-muted-foreground">
                Must be at least 8 characters
              </p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirmPassword">Confirm Password</Label>
              <Input
                id="confirmPassword"
                type="password"
                placeholder="••••••••"
                value={formData.confirmPassword}
                onChange={(e) =>
                  setFormData({ ...formData, confirmPassword: e.target.value })
                }
                required
                disabled={isLoading}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="heardFrom">
                How did you hear about MagicPinTrader? <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <select
                id="heardFrom"
                className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm"
                value={formData.heardFrom}
                onChange={(e) => setFormData({ ...formData, heardFrom: e.target.value })}
                disabled={isLoading}
              >
                <option value="">Choose one…</option>
                {Object.entries(HEARD_FROM).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
            <p className="text-xs text-muted-foreground">
              MagicPinTrader is for people aged 13 and older. We use your email to run your account. This answer,
              any campaign tags on the link you followed and the name of the site that sent you are saved with your
              account, to count how people find the site.{' '}
              <Link href="/privacy" className="font-medium text-primary hover:underline">
                Privacy notice
              </Link>
            </p>
            <Button type="submit" className="w-full" disabled={isLoading}>
              {isLoading ? 'Creating account...' : 'Create account'}
            </Button>
          </form>
          <div className="mt-4 text-center text-sm text-muted-foreground">
            Already have an account?{' '}
            <Link
              href="/auth/signin"
              className="font-medium text-primary hover:underline"
            >
              Sign in
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
