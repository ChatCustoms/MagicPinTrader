'use client';

// Bulk Pin Scanner: the cut pin images, one card each, to check before
// anything is added. Each card: the image (tap for a large view), a
// checkbox, how it was found, a detail rating, and turn / edit / remove.

import { useState } from 'react';
import { Pencil, RotateCw, Trash2 } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { detailOf, type Detail } from '@/lib/scanner/crop';
import type { BoxSource } from '@/lib/scanner/boxes';
import type { Rotation } from '@/lib/scanner/types';

export interface Crop {
  boxId: string;
  url: string; // object URL of blob, for showing it
  blob: Blob; // the full-resolution JPEG
  width: number;
  height: number;
  turn: Rotation;
  selected: boolean;
  sent: boolean; // already handed to Add many in an earlier round
  source: BoxSource;
  flagged: boolean;
}

const DETAIL_TEXT: Record<Detail, { label: string; style: string; hint: string }> = {
  good: { label: 'Good detail', style: 'bg-green-100 text-green-800', hint: '' },
  fair: { label: 'Fair detail', style: 'bg-amber-100 text-amber-800', hint: '' },
  low: {
    label: 'Low detail',
    style: 'bg-red-100 text-red-800',
    hint: 'Small in the photo: a closer photo of this pin will match better.',
  },
};

interface Props {
  crops: Crop[];
  disabled?: boolean;
  onToggle: (boxId: string) => void;
  onTurn: (boxId: string) => void;
  onEdit: (boxId: string) => void;
  onRemove: (boxId: string) => void;
}

export function CropGallery({ crops, disabled, onToggle, onTurn, onEdit, onRemove }: Props) {
  const [preview, setPreview] = useState<Crop | null>(null);

  return (
    <>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
        {crops.map((c, i) => {
          const detail = DETAIL_TEXT[detailOf(c.width, c.height)];
          return (
            <div
              key={c.boxId}
              className={`overflow-hidden rounded-lg border-2 bg-card ${c.selected ? 'border-primary' : 'border-border opacity-60'}`}
            >
              <button type="button" onClick={() => setPreview(c)} className="block w-full bg-muted"
                aria-label={`Show pin ${i + 1} larger`}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={c.url} alt={`Pin ${i + 1}`} className="aspect-square w-full object-contain" />
              </button>
              <div className="space-y-1.5 p-2 text-xs">
                <label className="flex items-center gap-2 text-sm font-medium">
                  <input type="checkbox" className="h-4 w-4" checked={c.selected} disabled={disabled}
                    onChange={() => onToggle(c.boxId)} />
                  Pin {i + 1}
                </label>
                <div className="flex flex-wrap gap-1">
                  <span className="rounded bg-muted px-1.5 py-0.5 text-muted-foreground">
                    {c.source === 'auto' ? 'Found' : 'Marked by you'}
                  </span>
                  {c.flagged && <span className="rounded bg-rose-100 px-1.5 py-0.5 text-rose-700">Check</span>}
                  {c.sent && <span className="rounded bg-sky-100 px-1.5 py-0.5 text-sky-800">Sent to Add many</span>}
                  <span className={`rounded px-1.5 py-0.5 ${detail.style}`} title={detail.hint}>{detail.label}</span>
                </div>
                <div className="flex justify-between">
                  <button type="button" disabled={disabled} onClick={() => onTurn(c.boxId)}
                    className="rounded p-1.5 hover:bg-muted" aria-label={`Turn pin ${i + 1}`} title="Turn">
                    <RotateCw className="h-4 w-4" />
                  </button>
                  <button type="button" disabled={disabled} onClick={() => onEdit(c.boxId)}
                    className="rounded p-1.5 hover:bg-muted" aria-label={`Edit the box of pin ${i + 1}`} title="Edit box">
                    <Pencil className="h-4 w-4" />
                  </button>
                  <button type="button" disabled={disabled} onClick={() => onRemove(c.boxId)}
                    className="rounded p-1.5 text-red-600 hover:bg-muted" aria-label={`Remove pin ${i + 1}`} title="Remove">
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <Dialog open={!!preview} onOpenChange={(open) => !open && setPreview(null)}>
        <DialogContent className="max-w-2xl">
          <DialogTitle>Pin image</DialogTitle>
          {preview && (
            <>
              <DialogDescription>
                {preview.width} × {preview.height} pixels, cut from your original photo.{' '}
                {DETAIL_TEXT[detailOf(preview.width, preview.height)].hint}
              </DialogDescription>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={preview.url} alt="Pin, large" className="max-h-[70vh] w-full rounded object-contain" />
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
