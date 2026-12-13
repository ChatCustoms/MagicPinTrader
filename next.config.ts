import type { NextConfig } from "next";

// Content-Security-Policy, production only (Next.js dev mode needs eval).
// - Scripts: this site only. 'unsafe-inline' is required by Next.js's inline
//   bootstrap scripts without per-request nonces (which would make every page
//   dynamic); the policy still blocks scripts from any other site.
// - Images: this site, Cloudinary, and data:/blob: (in-browser previews).
// - connect-src: our API, direct photo uploads to Cloudinary, Cloudinary
//   images (fingerprinting catalog photos), and the photo-matching model's
//   files on Hugging Face (huggingface.co redirects to a regional *.hf.co CDN).
// - 'wasm-unsafe-eval': lets the browser compile WebAssembly (the matching
//   model's runtime, served from this site under /ort/); it does not allow eval().
// - frame-ancestors 'none': the site can't be embedded (clickjacking).
const csp = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https://res.cloudinary.com",
  "font-src 'self'",
  "connect-src 'self' https://api.cloudinary.com https://res.cloudinary.com https://huggingface.co https://*.hf.co",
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
    return [
      { source: "/:path*", headers: securityHeaders },
      // Bulk Pin Scanner worker files (public/scanner/). OpenCV.js uses
      // new Function() when it starts, so its worker needs 'unsafe-eval'.
      // A worker started from a URL gets the policy of its own response,
      // so this applies only inside the worker, never to pages, and the
      // worker may load scripts from this site only and make no network
      // requests. connect-src data: only lets OpenCV read the WebAssembly
      // embedded in its own file (otherwise it logs errors and falls back to
      // a slower load). Later rules override earlier ones per header.
      {
        source: "/scanner/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: "default-src 'none'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; connect-src data:",
          },
        ],
      },
      // The OpenCV file name carries its version, so browsers may keep it
      // for a year instead of re-checking it on every scan
      {
        source: "/scanner/opencv-4.12.0.js",
        headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }],
      },
    ];
  },
};

export default nextConfig;
