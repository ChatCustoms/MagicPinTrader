'use client';

import { useEffect, useRef, useState } from 'react';
import { CheckCircle, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';

type Action = 'APPROVE' | 'REJECT';

interface Props {
  shown: number; // pending pins loaded on the page
  total: number; // pending pins in the whole queue
  selected: number;
  needName: number; // selected pins that can't be approved until named
  busy: boolean;
  onSelectAll: () => void;
  onClear: () => void;
  onConfirm: (action: Action) => Promise<void>;
}

const pins = (n: number) => `${n} ${n === 1 ? 'pin' : 'pins'}`;

// "Select all" and the approve/reject buttons above the pending queue
export function BulkBar({ shown, total, selected, needName, busy, onSelectAll, onClear, onConfirm }: Props) {
  const [asking, setAsking] = useState<Action | null>(null);
  const box = useRef<HTMLInputElement>(null);
  const all = shown > 0 && selected === shown;
  const canApprove = selected - needName;

  // The "some selected" dash can only be set from code
  useEffect(() => {
    if (box.current) box.current.indeterminate = selected > 0 && !all;
  }, [selected, all]);

  const confirm = async () => {
    if (!asking) return;
    await onConfirm(asking);
    setAsking(null);
  };

  return (
    <div className="sticky top-2 z-20 rounded-lg border bg-card p-3 shadow-sm space-y-2">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <label className="flex min-h-9 cursor-pointer items-center gap-3 text-sm font-semibold">
          <input
            ref={box}
            type="checkbox"
            className="h-5 w-5"
            checked={all}
            disabled={busy}
            onChange={() => (all ? onClear() : onSelectAll())}
          />
          {selected > 0 ? `${selected} of ${shown} selected` : `Select all ${shown}`}
        </label>
        <div className="flex gap-2">
          <Button
            className="flex-1 font-bold sm:flex-none"
            disabled={busy || canApprove === 0}
            onClick={() => setAsking('APPROVE')}
          >
            <CheckCircle className="h-4 w-4 mr-2" />
            Approve{canApprove > 0 && ` ${canApprove}`}
          </Button>
          <Button
            variant="destructive"
            className="flex-1 font-bold sm:flex-none"
            disabled={busy || selected === 0}
            onClick={() => setAsking('REJECT')}
          >
            <XCircle className="h-4 w-4 mr-2" />
            Reject{selected > 0 && ` ${selected}`}
          </Button>
        </div>
      </div>
      {total > shown && (
        <p className="text-xs text-muted-foreground">
          Showing the oldest {shown} of {total} waiting. Load more at the bottom of the list to select them too.
        </p>
      )}
      {needName > 0 && (
        <p className="text-xs text-muted-foreground">
          {pins(needName)} selected without a name. Type a name on the card to approve {needName === 1 ? 'it' : 'them'}.
        </p>
      )}

      <Dialog open={asking !== null} onOpenChange={(open) => !open && !busy && setAsking(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {asking === 'APPROVE' ? `Approve ${pins(canApprove)}?` : `Reject ${pins(selected)}?`}
            </DialogTitle>
            <DialogDescription>
              {asking === 'APPROVE'
                ? 'They will be visible to everyone in the catalog.'
                : 'They move to the Rejected tab, where you can restore or delete them.'}
              {asking === 'APPROVE' && needName > 0 &&
                ` ${pins(needName)} without a name will stay in the queue.`}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" disabled={busy} onClick={() => setAsking(null)}>
              Cancel
            </Button>
            <Button
              variant={asking === 'REJECT' ? 'destructive' : 'default'}
              disabled={busy}
              onClick={confirm}
            >
              {busy ? 'Working...' : asking === 'APPROVE' ? 'Approve' : 'Reject'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
