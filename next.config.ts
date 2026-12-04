import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  images: {
    // Photos come from Cloudinary already sized, so skip Vercel's image
    // optimizer (it has a monthly quota on the Hobby plan).
    unoptimized: true,
  },
};

export default nextConfig;
