'use client';

// A large pin photo (pin page, enlarged view) that is never blown up past
// MAX_UPSCALE times its own size: small photos stay sharp-ish and centred
// instead of turning blocky. The whole pin is shown (contain, not cropped).
import { useState } from 'react';
import { Pin as PinIcon } from 'lucide-react';
import { photoDisplayCap } from '@/lib/photo-size';

export function SizedPinPhoto({ url, alt, className = '' }: { url: string | null; alt: string; className?: string }) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [broken, setBroken] = useState(false);
  if (!url || broken) {
    return (
      <div className={`flex items-center justify-center bg-muted ${className}`} role="img" aria-label={`${alt} (no photo)`}>
        <PinIcon className="h-1/4 w-1/4 text-muted-foreground/50" />
      </div>
    );
  }
  const cap = photoDisplayCap(size.w, size.h);
  return (
    <div className={`flex items-center justify-center ${className}`}>
      {/* Photos are served by Cloudinary as uploaded (no Vercel image optimization) */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={url}
        alt={alt}
        onLoad={(e) => setSize({ w: e.currentTarget.naturalWidth, h: e.currentTarget.naturalHeight })}
        onError={() => setBroken(true)}
        className="h-full w-full object-contain"
        style={cap ?? undefined}
      />
    </div>
  );
}
