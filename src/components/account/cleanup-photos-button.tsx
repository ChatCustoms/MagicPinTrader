'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { ImageOff, Loader2 } from 'lucide-react';

interface Sweep {
  totalFiles: number;
  usedFiles: number;
  recentUnused: number;
  unused: { publicId: string; bytes: number; createdAt: string }[];
  unusedBytes: number;
  refusal?: string | null; // the safety limit blocks deletion (see SWEEP_LIMITS)
  deleted?: number;
}

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toFixed(1)} MB`;

// Users page (admins): find and delete photo files nothing uses any more
export function CleanupPhotosButton() {
  const [open, setOpen] = useState(false);
  const [sweep, setSweep] = useState<Sweep | null>(null);
  const [busy, setBusy] = useState(false);

  const call = async (method: 'GET' | 'POST') => {
    setBusy(true);
    try {
      const res = await fetch('/api/admin/cleanup-photos', { method });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429) throw new Error('Too many cleanup runs this hour. Try again later.');
      if (!res.ok) throw new Error(data.error || 'Photo cleanup failed');
      return data as Sweep;
    } finally {
      setBusy(false);
    }
  };

  const check = async () => {
    setSweep(null);
    setOpen(true);
    try {
      setSweep(await call('GET'));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Photo cleanup failed');
      setOpen(false);
    }
  };

  const remove = async () => {
    try {
      const result = await call('POST');
      toast.success(`Deleted ${result.deleted ?? 0} unused photo file(s)`);
      setOpen(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Photo cleanup failed');
    }
  };

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={check}>
        <ImageOff className="mr-1.5 h-4 w-4" /> Clean up unused photos
      </Button>
      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Clean up unused photos</DialogTitle>
            <DialogDescription>
              Photo files in Cloudinary that no pin, profile or collection entry uses, uploaded more than
              24 hours ago.
            </DialogDescription>
          </DialogHeader>
          {!sweep ? (
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Checking Cloudinary…
            </p>
          ) : (
            <ul className="space-y-1 text-sm">
              <li>Files in the site&apos;s folder: <strong>{sweep.totalFiles}</strong></li>
              <li>In use: <strong>{sweep.usedFiles}</strong></li>
              <li>Unused but recent (kept for now): <strong>{sweep.recentUnused}</strong></li>
              <li>
                Unused, to delete: <strong>{sweep.unused.length}</strong> ({mb(sweep.unusedBytes)})
              </li>
              {sweep.refusal && <li className="text-red-600">{sweep.refusal}</li>}
            </ul>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={busy}>Close</Button>
            {sweep && sweep.unused.length > 0 && !sweep.refusal && (
              <Button type="button" onClick={remove} disabled={busy} className="bg-red-600 text-white hover:bg-red-700">
                {busy ? 'Deleting…' : `Delete ${sweep.unused.length} file(s)`}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
