'use client';

// A moderator's decision on one set: approve, ask for changes, reject,
// archive or restore, with a note the contributor sees. Used in the Sets
// queue and on the set's own page.

import { useState } from 'react';
import { toast } from 'sonner';
import { Archive, CheckCircle, MessageSquareWarning, RotateCcw, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';

type Status = 'PENDING' | 'APPROVED' | 'REJECTED' | 'NEEDS_REVISION' | 'ARCHIVED';
type Action = 'APPROVE' | 'REJECT' | 'NEEDS_REVISION' | 'ARCHIVE' | 'RESTORE';

const OFFERED: Record<Status, Action[]> = {
  PENDING: ['APPROVE', 'NEEDS_REVISION', 'REJECT', 'ARCHIVE'],
  NEEDS_REVISION: ['APPROVE', 'REJECT', 'ARCHIVE'],
  REJECTED: ['APPROVE', 'NEEDS_REVISION', 'ARCHIVE'],
  APPROVED: ['ARCHIVE'],
  ARCHIVED: ['RESTORE'],
};

const LABEL: Record<Action, string> = {
  APPROVE: 'Approve',
  NEEDS_REVISION: 'Ask for changes',
  REJECT: 'Reject',
  ARCHIVE: 'Archive',
  RESTORE: 'Restore',
};

const DONE: Record<Action, string> = {
  APPROVE: 'Set approved',
  NEEDS_REVISION: 'Changes requested',
  REJECT: 'Set rejected',
  ARCHIVE: 'Set archived',
  RESTORE: 'Set restored',
};

const ICON = { APPROVE: CheckCircle, NEEDS_REVISION: MessageSquareWarning, REJECT: XCircle, ARCHIVE: Archive, RESTORE: RotateCcw };

// Archiving a published set hides it from everyone, so ask first
const CONFIRM: Partial<Record<Action, string>> = {
  ARCHIVE: 'Archive this set? It disappears for everyone, including people tracking it. Pins and collections are not affected, and you can restore it from Moderation → Sets → Archived.',
};

interface Props {
  setId: string;
  status: Status;
  notApprovedPins?: number;
  onDone: (status: Status) => void;
}

export function SetModerationActions({ setId, status, notApprovedPins = 0, onDone }: Props) {
  const [notes, setNotes] = useState('');
  const [busy, setBusy] = useState<Action | null>(null);
  const offered = OFFERED[status];

  const act = async (action: Action) => {
    if (action === 'NEEDS_REVISION' && !notes.trim()) {
      toast.error('Write what needs to change in the note first');
      return;
    }
    if (CONFIRM[action] && !window.confirm(CONFIRM[action])) return;
    setBusy(action);
    try {
      const res = await fetch(`/api/sets/${setId}/moderate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, notes: notes.trim() || undefined }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not update the set');
      toast.success(DONE[action]);
      setNotes('');
      onDone(data.status);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not update the set');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3">
      {notApprovedPins > 0 && offered.includes('APPROVE') && (
        <p className="text-sm text-muted-foreground">
          {notApprovedPins} pin{notApprovedPins !== 1 ? 's' : ''} in this set {notApprovedPins !== 1 ? 'are' : 'is'} not approved yet. Collectors
          won&apos;t see {notApprovedPins !== 1 ? 'them' : 'it'} in the set until approved in the Pins queue.
        </p>
      )}
      {offered.some((a) => a !== 'ARCHIVE' && a !== 'RESTORE') && (
        <div className="space-y-1">
          <Label htmlFor={`set-notes-${setId}`} className="text-xs">
            Note to the contributor{offered.includes('NEEDS_REVISION') ? ' (needed when asking for changes)' : ''}
          </Label>
          <Textarea id={`set-notes-${setId}`} rows={2} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. Please add the remaining 4 pins" />
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {offered.map((action) => {
          const Icon = ICON[action];
          return (
            <Button
              key={action}
              type="button"
              size="sm"
              disabled={busy !== null}
              variant={action === 'APPROVE' || action === 'RESTORE' ? 'default' : 'outline'}
              className={action === 'APPROVE' || action === 'RESTORE' ? 'bg-green-600 text-white hover:bg-green-700' : action === 'REJECT' ? 'text-magic-red' : ''}
              onClick={() => act(action)}
            >
              <Icon className="mr-1 h-4 w-4" />
              {busy === action ? 'Saving…' : LABEL[action]}
            </Button>
          );
        })}
      </div>
    </div>
  );
}
