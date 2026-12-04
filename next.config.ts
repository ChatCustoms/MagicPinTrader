import type { NextConfig } from "next";

// Content-Security-Policy, production only (Next.js dev mode needs eval).
// - Scripts: this site only. 'unsafe-inline' is required by Next.js's inline
//   bootstrap scripts without per-request nonces (which would make every page
//   dynamic); the policy still blocks scripts from any other site.
// - Images: this site, Cloudinary, and data:/blob: (in-browser previews).
// - connect-src: our API plus direct photo uploads to Cloudinary.
// - frame-ancestors 'none': the site can't be embedded (clickjacking).
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://res.cloudinary.com",
  "font-src 'self'",
  "connect-src 'self' https://api.cloudinary.com",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-Frame-Options", value: "DENY" },
  // Camera stays available to this site for future in-app photo capture
  { key: "Permissions-Policy", value: "camera=(self), microphone=(), geolocation=(), payment=()" },
  ...(process.env.NODE_ENV === "production"
    ? [{ key: "Content-Security-Policy", value: csp }]
    : []),
];
// HSTS is not set here: Vercel already sends Strict-Transport-Security.

const nextConfig: NextConfig = {
  images: {
    // Photos come from Cloudinary already sized, so skip Vercel's image
    // optimizer (it has a monthly quota on the Hobby plan).
    unoptimized: true,
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
