import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

export function middleware(request: NextRequest) {
  // Let NextAuth handle authentication via API routes
  // We'll handle auth checks in individual pages instead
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
  ],
};
