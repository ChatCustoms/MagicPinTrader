export { auth as middleware } from './lib/auth';

export const config = {
  matcher: [
    '/dashboard/:path*',
    '/pins/:path*',
    '/sets/:path*',
    '/trade/:path*',
    '/import/:path*',
    '/profile/:path*',
  ],
};
