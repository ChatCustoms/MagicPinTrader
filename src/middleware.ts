import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export function middleware(request: NextRequest) {
  // Public routes that don't require authentication:
  // - / (landing page)
  // - /auth/* (sign in, register)
  // - /api/pins/public (public pin browsing)
  // All other routes will handle auth in their page components
  return NextResponse.next();
}

export const config = {
  matcher: [
    '/dashboard/:path*',
    '/pins/:path*',
    '/sets/:path*',
    '/trade/:path*',
    '/import/:path*',
    '/profile/:path*',
    '/admin/:path*',
    '/moderation/:path*',
    '/users/:path*',
  ],
};
