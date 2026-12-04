import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

// Sends signed-out visitors on app pages to the sign-in page.
//
// This is a quick check that a session cookie exists; it doesn't verify it.
// It is not the security boundary: every API route checks the session
// itself, so a forged or stale cookie still gets no data. (A stale cookie
// is cleared by the first session check, after which this redirects.)
//
// NextAuth names the cookie "__Secure-authjs.session-token" on https and
// "authjs.session-token" on http, and splits large tokens into ".0", ".1"...
const SESSION_COOKIES = ['__Secure-authjs.session-token', 'authjs.session-token'];

function hasSessionCookie(request: NextRequest): boolean {
  return request.cookies
    .getAll()
    .some(({ name }) => SESSION_COOKIES.some((c) => name === c || name.startsWith(`${c}.`)));
}

export function proxy(request: NextRequest) {
  if (hasSessionCookie(request)) {
    return NextResponse.next();
  }
  const signIn = new URL('/auth/signin', request.url);
  signIn.searchParams.set('callbackUrl', request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.redirect(signIn);
}

export const config = {
  matcher: [
    '/dashboard/:path*',
    '/pins/:path*',
    '/catalog/:path*',
    '/identify/:path*',
    '/sets/:path*',
    '/trade/:path*',
    '/import/:path*',
    '/profile/:path*',
    '/moderation/:path*',
    '/users/:path*',
  ],
};
