'use client';

// Landing page for the sign-up confirmation link (?token=...)

import { Suspense, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { CheckCircle, XCircle, Loader2 } from 'lucide-react';

function Verify() {
  const token = useSearchParams()?.get('token') ?? '';
  const [state, setState] = useState<'working' | 'ok' | 'failed'>('working');
  const [message, setMessage] = useState('');
  const sent = useRef(false);

  useEffect(() => {
    if (sent.current) return; // links work once: don't send twice in dev
    sent.current = true;
    fetch('/api/auth/verify-email', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
    })
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        setState(res.ok ? 'ok' : 'failed');
        setMessage(res.ok ? '' : data.error || 'This link is invalid or has expired.');
      })
      .catch(() => {
        setState('failed');
        setMessage('Could not reach the server. Check your connection and open the link again.');
      });
  }, [token]);

  return (
    <Card className="w-full max-w-md">
      <CardHeader className="space-y-1 text-center">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-primary/10">
          {state === 'working' && <Loader2 className="h-6 w-6 animate-spin text-primary" />}
          {state === 'ok' && <CheckCircle className="h-6 w-6 text-green-600" />}
          {state === 'failed' && <XCircle className="h-6 w-6 text-red-600" />}
        </div>
        <CardTitle className="text-2xl font-bold">
          {state === 'working' ? 'Confirming your email…' : state === 'ok' ? 'Email confirmed' : 'Link not valid'}
        </CardTitle>
        <CardDescription>
          {state === 'ok' ? 'Your account is ready. Sign in to start your collection.' : message}
        </CardDescription>
      </CardHeader>
      {state !== 'working' && (
        <CardContent className="text-center">
          <Button asChild>
            <Link href="/auth/signin">Go to sign in</Link>
          </Button>
        </CardContent>
      )}
    </Card>
  );
}

export default function VerifyEmailPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <Suspense fallback={<Loader2 className="h-6 w-6 animate-spin text-primary" />}>
        <Verify />
      </Suspense>
    </div>
  );
}
