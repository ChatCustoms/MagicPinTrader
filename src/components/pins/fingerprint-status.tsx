'use client';

import { useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { ScanSearch } from 'lucide-react';
import { fingerprintPinPhotos } from '@/lib/clip';

// Shown to a pin's editors: makes its catalog photos findable by photo
// matching by fingerprinting any photo that doesn't have one yet.
interface Props {
  pinId: string;
  photos: { id: string; url: string }[];
  fingerprintedPhotoIds: string[];
  autoStart?: boolean; // right after the pin was created
  onDone: () => void;
}

export function FingerprintStatus({ pinId, photos, fingerprintedPhotoIds, autoStart, onDone }: Props) {
  const missing = photos.filter((p) => !fingerprintedPhotoIds.includes(p.id));
  const [running, setRunning] = useState(false);
  const [download, setDownload] = useState<number | null>(null);
  const started = useRef(false);

  const run = async () => {
    if (running || missing.length === 0) return;
    setRunning(true);
    try {
      const { saved, failed } = await fingerprintPinPhotos(pinId, missing, setDownload);
      if (failed > 0) toast.error(`${failed} photo(s) could not be prepared for matching. Try again later.`);
      if (saved > 0) toast.success(`${saved} photo(s) can now be found by photo matching`);
      onDone();
    } catch {
      toast.error('Photo matching is not available right now. Try again later.');
    } finally {
      setRunning(false);
    }
  };

  useEffect(() => {
    if (autoStart && !started.current && missing.length > 0) {
      started.current = true;
      run();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStart, missing.length]);

  if (photos.length === 0) return null;

  return (
    <Card className="border-border bg-card">
      <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
        <div className="flex items-center gap-2">
          <ScanSearch className="h-5 w-5 text-muted-foreground" />
          {missing.length === 0 ? (
            <span>All photos can be found by photo matching.</span>
          ) : running ? (
            <span>
              Preparing photos for matching…
              {download !== null && download < 1 && ` Downloading the model: ${Math.round(download * 100)}%`}
            </span>
          ) : (
            <span>{missing.length} photo(s) can&apos;t be found by photo matching yet.</span>
          )}
        </div>
        {missing.length > 0 && !running && (
          <Button size="sm" variant="outline" onClick={run}>Make matchable</Button>
        )}
      </CardContent>
    </Card>
  );
}
