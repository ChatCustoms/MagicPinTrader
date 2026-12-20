'use client';

// A pin or set photo that falls back to a placeholder when there is no
// photo or it fails to load
import { useState } from 'react';
import { Pin as PinIcon } from 'lucide-react';

export function PinImage({ url, alt, className = '' }: { url: string | null; alt: string; className?: string }) {
  const [broken, setBroken] = useState(false);
  if (!url || broken) {
    return (
      <div className={`flex items-center justify-center bg-muted ${className}`} role="img" aria-label={`${alt} (no photo)`}>
        <PinIcon className="h-1/4 w-1/4 text-muted-foreground/50" />
      </div>
    );
  }
  // Photos are served by Cloudinary as uploaded; next/image would add
  // Vercel image optimization, which is limited on the free plan
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={url} alt={alt} loading="lazy" onError={() => setBroken(true)} className={`object-cover ${className}`} />;
}
