'use client';

import { useState } from 'react';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';

// Confirms deleting an account by typing something (the email, or the
// user's password). onConfirm should throw an Error with a message to show.
interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: React.ReactNode;
  inputLabel: string;
  inputType?: 'text' | 'password' | 'email';
  // When set, the button stays disabled until the input matches it
  mustMatch?: string;
  onConfirm: (value: string) => Promise<void>;
}

export function ConfirmDeleteDialog({
  open, onOpenChange, title, description, inputLabel, inputType = 'text', mustMatch, onConfirm,
}: Props) {
  const [value, setValue] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = (o: boolean) => {
    if (busy) return;
    if (!o) {
      setValue('');
      setError(null);
    }
    onOpenChange(o);
  };

  const ready = value.length > 0 && (!mustMatch || value.trim().toLowerCase() === mustMatch.toLowerCase());

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription asChild>
            <div className="space-y-2 text-sm text-muted-foreground">{description}</div>
          </DialogDescription>
        </DialogHeader>
        <form
          className="space-y-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!ready) return;
            setBusy(true);
            setError(null);
            try {
              await onConfirm(value);
              setValue('');
            } catch (err) {
              setError(err instanceof Error ? err.message : 'Something went wrong');
            } finally {
              setBusy(false);
            }
          }}
        >
          <Label htmlFor="confirm-delete">{inputLabel}</Label>
          <Input id="confirm-delete" type={inputType} value={value} autoComplete="off"
            onChange={(e) => setValue(e.target.value)} disabled={busy} />
          {error && <p className="text-sm text-red-600">{error}</p>}
          <DialogFooter className="pt-2">
            <Button type="button" variant="outline" onClick={() => close(false)} disabled={busy}>Cancel</Button>
            <Button type="submit" disabled={!ready || busy} className="bg-red-600 text-white hover:bg-red-700">
              {busy ? 'Deleting…' : 'Delete account'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
