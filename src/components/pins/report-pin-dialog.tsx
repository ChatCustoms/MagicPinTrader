'use client';

import { useState } from 'react';
import { toast } from 'sonner';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Flag } from 'lucide-react';

export const REPORT_REASONS = {
  DUPLICATE: 'Duplicate of another pin',
  WRONG_INFO: 'Wrong information',
  INAPPROPRIATE: 'Inappropriate',
  SPAM: 'Spam',
  OTHER: 'Other',
} as const;
export type ReportReason = keyof typeof REPORT_REASONS;

interface Props {
  pinId: string;
  myReport?: { reason: ReportReason; details: string | null; status: string } | null;
  onReported: () => void;
}

// "Report" button and form on a pin's page
export function ReportPinDialog({ pinId, myReport, onReported }: Props) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState<ReportReason | ''>('');
  const [details, setDetails] = useState('');
  const [busy, setBusy] = useState(false);

  const openForm = () => {
    setReason(myReport?.reason ?? '');
    setDetails(myReport?.details ?? '');
    setOpen(true);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reason) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/pins/${pinId}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason, details: details.trim() || null }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 429) throw new Error('Too many reports this hour. Try again later.');
      if (!res.ok) throw new Error(data.error || 'Could not send the report');
      toast.success('Thanks, the moderators will take a look');
      setOpen(false);
      onReported();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not send the report');
    } finally {
      setBusy(false);
    }
  };

  const open_ = myReport?.status === 'OPEN';

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <Button type="button" variant="outline" size="sm" onClick={openForm}>
          <Flag className="mr-1.5 h-4 w-4" /> {open_ ? 'Update report' : 'Report'}
        </Button>
        {open_ && (
          <span className="text-muted-foreground">
            You reported this pin ({REPORT_REASONS[myReport!.reason].toLowerCase()}). The moderators will review it.
          </span>
        )}
      </div>

      <Dialog open={open} onOpenChange={(o) => !busy && setOpen(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Report this pin</DialogTitle>
            <DialogDescription>Tell the moderators what&apos;s wrong. Other users don&apos;t see reports.</DialogDescription>
          </DialogHeader>
          <form onSubmit={submit} className="space-y-4">
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-medium">Reason</legend>
              {(Object.keys(REPORT_REASONS) as ReportReason[]).map((r) => (
                <label key={r} className="flex items-center gap-2 text-sm">
                  <input type="radio" name="reason" value={r} checked={reason === r}
                    onChange={() => setReason(r)} disabled={busy} />
                  {REPORT_REASONS[r]}
                </label>
              ))}
            </fieldset>
            <div className="space-y-1.5">
              <Label htmlFor="report-details">
                {reason === 'DUPLICATE' ? 'Which pin is it a duplicate of? (name or link)' : 'Details (optional)'}
              </Label>
              <Textarea id="report-details" value={details} maxLength={1000} rows={3}
                onChange={(e) => setDetails(e.target.value)} disabled={busy} />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={busy}>Cancel</Button>
              <Button type="submit" disabled={!reason || busy}>{busy ? 'Sending…' : 'Send report'}</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
