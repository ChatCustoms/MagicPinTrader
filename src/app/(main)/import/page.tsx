'use client';

// Add many pins: pick up to 20 photos, one pin per photo. Each photo is
// checked against the catalog on this device (same model as /identify);
// nothing is uploaded until "Add all". Then, per row:
//   - an existing pin → added to the collection (or wishlist)
//   - a new pin      → photo uploaded, pending pin created (blank title →
//                      "Unnamed pin"), its fingerprint saved from step 1
//   - skip           → nothing

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Images, CheckCircle, XCircle, Loader2, RotateCcw, Plus, Ban } from 'lucide-react';
import { fingerprint, loadMatcher } from '@/lib/clip';
import { FINGERPRINT_MODEL } from '@/lib/fingerprint';
import { uploadPhoto, PhotoUploadError } from '@/lib/upload-photo';
import { UNNAMED_PIN_TITLE } from '@/lib/unnamed-pin';

const MAX_PHOTOS = 20;
// Matching only narrows the choices: the user picks by looking at the
// photos. Tested on real pins (2026-12-05), the same pin photographed
// differently scored 73-79% while different pins of one series scored up to
// 87%, so a suggestion is pre-selected only above that.
const CLOSE_MATCH = 0.9; // catalog pin pre-selected
const SAME_IN_BATCH = 0.92; // "same pin as photo N" pre-selected
const SHOW_MATCH = 0.6; // weaker suggestions are not shown at all

interface Match {
  similarity: number;
  pin: {
    id: string;
    title: string;
    status: string;
    photos: { url: string }[];
    myItems: { id: string; kind: 'OWNED' | 'WISHLIST' }[];
  };
}

// 'same': same pin as an earlier photo in this batch, so nothing to add
type Choice = 'existing' | 'new' | 'same' | 'skip';
type RowStatus = 'ready' | 'working' | 'done' | 'error';

interface Row {
  key: string;
  file: File;
  preview: string;
  embedding?: number[];
  matches: Match[];
  // The most similar earlier photo in the batch, if alike enough to mention
  nearest?: { index: number; similarity: number };
  choice: Choice;
  pinId?: string; // for 'existing'
  title: string; // for 'new'
  kind: 'OWNED' | 'WISHLIST';
  status: RowStatus;
  message?: string;
  // Progress kept across retries so nothing is done twice
  uploadedUrl?: string;
  createdPinId?: string;
}

function isOwned(row: Row) {
  const m = row.matches.find((x) => x.pin.id === row.pinId);
  return !!m?.pin.myItems.some((x) => x.kind === 'OWNED');
}

// Rows that "Add all" does something for
function needsSaving(row: Row) {
  if (row.choice === 'new') return true;
  return row.choice === 'existing' && !isOwned(row);
}

function cosine(a: number[], b: number[]) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s; // both are unit length
}

type Stage = 'pick' | 'checking' | 'review' | 'saving' | 'finished';

export default function AddManyPage() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [stage, setStage] = useState<Stage>('pick');
  const [rows, setRows] = useState<Row[]>([]);
  const [checked, setChecked] = useState(0);
  const [download, setDownload] = useState<number | null>(null);

  // Free the thumbnails when leaving the page
  const rowsRef = useRef<Row[]>([]);
  useEffect(() => {
    rowsRef.current = rows;
  }, [rows]);
  useEffect(() => () => rowsRef.current.forEach((r) => URL.revokeObjectURL(r.preview)), []);

  // Warn before leaving while work is in progress
  useEffect(() => {
    if (stage !== 'checking' && stage !== 'saving') return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [stage]);

  const update = (key: string, patch: Partial<Row>) =>
    setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const reset = () => {
    rows.forEach((r) => URL.revokeObjectURL(r.preview));
    setRows([]);
    setChecked(0);
    setStage('pick');
  };

  const handleFiles = async (list: FileList | null) => {
    const files = Array.from(list ?? []).filter((f) => f.type.startsWith('image/'));
    if (inputRef.current) inputRef.current.value = '';
    if (files.length === 0) return;
    if (files.length > MAX_PHOTOS) {
      toast.error(`Choose up to ${MAX_PHOTOS} photos at a time`);
      return;
    }

    const fresh: Row[] = files.map((file, i) => ({
      key: `${Date.now()}-${i}`,
      file,
      preview: URL.createObjectURL(file),
      matches: [],
      choice: 'new',
      title: '',
      kind: 'OWNED',
      status: 'ready',
    }));
    setRows(fresh);
    setChecked(0);
    setStage('checking');

    try {
      await loadMatcher((f) => setDownload(f));
    } catch {
      toast.error('Photo matching could not start. Check your connection and try again.');
      reset();
      return;
    }

    // One photo at a time keeps memory low on phones
    const done: Row[] = [];
    for (const row of fresh) {
      const next: Row = { ...row };
      try {
        const embedding = await fingerprint(row.file);
        next.embedding = embedding;
        const res = await fetch('/api/pins/match', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ embedding, model: FINGERPRINT_MODEL }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Matching failed');
        next.matches = ((data.matches || []) as Match[]).filter((m) => m.similarity >= SHOW_MATCH).slice(0, 3);

        const best = next.matches[0];
        done.forEach((d, index) => {
          if (!d.embedding) return;
          const similarity = cosine(d.embedding, embedding);
          if (similarity >= SHOW_MATCH && similarity > (next.nearest?.similarity ?? 0)) {
            next.nearest = { index, similarity };
          }
        });
        if (best && best.similarity >= CLOSE_MATCH) {
          next.pinId = best.pin.id;
          next.choice = 'existing';
        } else if (next.nearest && next.nearest.similarity >= SAME_IN_BATCH) {
          next.choice = 'same';
        }
      } catch {
        // Couldn't check it: it can still be added as a new pin
        next.message = 'Could not check this photo against the catalog';
      }
      done.push(next);
      setRows((rs) => rs.map((r) => (r.key === next.key ? next : r)));
      setChecked(done.length);
    }
    setStage('review');
  };

  // Does one row's work; safe to call again after an error
  const saveRow = async (row: Row) => {
    if (!needsSaving(row) || row.status === 'done') return;
    update(row.key, { status: 'working', message: undefined });

    try {
      if (row.choice === 'existing') {
        const res = await fetch('/api/collection', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pinId: row.pinId, kind: row.kind }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 409) {
          update(row.key, { status: 'done', message: 'Was already in your collection' });
          return;
        }
        if (!res.ok) throw new Error(data.error || 'Could not add it to your collection');
        update(row.key, { status: 'done', message: row.kind === 'OWNED' ? 'Added to your collection' : 'Added to your wishlist' });
        return;
      }

      // New pin: upload (once), create (once), then save its fingerprint
      let url = row.uploadedUrl;
      if (!url) {
        url = await uploadPhoto(row.file);
        update(row.key, { uploadedUrl: url });
      }

      let pinId = row.createdPinId;
      let photoId: string | undefined;
      if (!pinId) {
        const res = await fetch('/api/pins', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: row.title.trim() || UNNAMED_PIN_TITLE,
            photoUrls: [url],
            item: { kind: row.kind },
            confirmNotDuplicate: true,
          }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.status === 429) throw new Error('Too many pins added this hour. Try again later.');
        if (!res.ok || !data.pin?.id) throw new Error(data.error || 'Could not create the pin');
        pinId = data.pin.id as string;
        photoId = data.pin.photos?.[0]?.id;
        update(row.key, { createdPinId: pinId });
      }

      let matchable = false;
      if (row.embedding && photoId) {
        const res = await fetch(`/api/pins/${pinId}/fingerprints`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ photoId, embedding: row.embedding, model: FINGERPRINT_MODEL }),
        });
        matchable = res.ok;
      }
      update(row.key, {
        status: 'done',
        message: matchable
          ? 'New pin added for review'
          : "New pin added for review. Open it to make its photo matchable.",
      });
    } catch (error) {
      update(row.key, {
        status: 'error',
        message: error instanceof PhotoUploadError || error instanceof Error ? error.message : 'Something went wrong',
      });
    }
  };

  const addAll = async () => {
    setStage('saving');
    for (const row of rows) {
      // Read the latest copy: a retry may have changed it
      const current = rowsRef.current.find((r) => r.key === row.key) ?? row;
      await saveRow(current);
    }
    setStage('finished');
  };

  const toAdd = rows.filter(needsSaving).length;
  const failed = rows.filter((r) => r.status === 'error').length;
  const locked = stage === 'saving' || stage === 'finished';

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <h1 className="font-heading text-3xl md:text-4xl font-bold text-primary">Add many pins</h1>
        <p className="text-muted-foreground mt-2">
          Choose up to {MAX_PHOTOS} photos, one pin per photo. Each is checked against the catalog on
          this device first; nothing is uploaded until you tap Add all. New pins can be named later.
        </p>
      </div>

      <input ref={inputRef} type="file" accept="image/*" multiple className="hidden"
        onChange={(e) => handleFiles(e.target.files)} />

      {stage === 'pick' && (
        <Button onClick={() => inputRef.current?.click()}
          className="h-20 w-full text-base bg-secondary text-secondary-foreground hover:bg-accent">
          <Images className="mr-2 h-5 w-5" /> Choose photos
        </Button>
      )}

      {stage === 'checking' && (
        <Card className="border-border bg-card">
          <CardContent className="flex items-center gap-3 p-4 text-sm">
            <Loader2 className="h-5 w-5 animate-spin" />
            <span>
              {download !== null && download < 1
                ? `Downloading the matching model: ${Math.round(download * 100)}% (once per device, about 90 MB)`
                : `Checking photo ${Math.min(checked + 1, rows.length)} of ${rows.length}…`}
            </span>
          </CardContent>
        </Card>
      )}

      {rows.length > 0 && stage !== 'pick' && (
        <div className="space-y-3">
          {rows.map((row, i) => {
            const isChecked = i < checked || stage !== 'checking';
            return (
              <Card key={row.key} className="border-border bg-card">
                <CardContent className="flex gap-4 p-4">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={row.preview} alt={`Photo ${i + 1}`} className="h-20 w-20 shrink-0 rounded-md object-cover" />
                  <div className="min-w-0 flex-1 space-y-2 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">Photo {i + 1}</span>
                      {row.status === 'working' && <Loader2 className="h-4 w-4 animate-spin" />}
                      {row.status === 'done' && <CheckCircle className="h-4 w-4 text-green-600" />}
                      {row.status === 'error' && <XCircle className="h-4 w-4 text-red-600" />}
                    </div>

                    {!isChecked ? (
                      <p className="text-muted-foreground">Waiting…</p>
                    ) : (
                      <>
                        <p className="text-muted-foreground">Tap the one that matches your photo:</p>
                        <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
                          {row.matches.map((m) => {
                            const owned = m.pin.myItems.some((x) => x.kind === 'OWNED');
                            return (
                              <ChoiceTile key={m.pin.id} disabled={locked}
                                selected={row.choice === 'existing' && row.pinId === m.pin.id}
                                onClick={() => update(row.key, { choice: 'existing', pinId: m.pin.id })}
                                image={m.pin.photos[0]?.url}
                                label={m.pin.title}
                                note={`${Math.round(m.similarity * 100)}%${owned ? ' · you have it' : ''}`} />
                            );
                          })}
                          {row.nearest && (
                            <ChoiceTile disabled={locked}
                              selected={row.choice === 'same'}
                              onClick={() => update(row.key, { choice: 'same' })}
                              image={rows[row.nearest.index]?.preview}
                              label={`Same pin as photo ${row.nearest.index + 1}`}
                              note={`${Math.round(row.nearest.similarity * 100)}%`} />
                          )}
                          <ChoiceTile disabled={locked} selected={row.choice === 'new'}
                            onClick={() => update(row.key, { choice: 'new' })}
                            icon={<Plus className="h-6 w-6" />} label="New pin" />
                          <ChoiceTile disabled={locked} selected={row.choice === 'skip'}
                            onClick={() => update(row.key, { choice: 'skip' })}
                            icon={<Ban className="h-6 w-6" />} label="Skip" />
                        </div>

                        {row.choice === 'existing' && (
                          <p className="text-muted-foreground">
                            {isOwned(row) ? 'Already in your collection, nothing to add. ' : ''}
                            <Link href={`/pins/${row.pinId}`} target="_blank" className="underline">
                              Open the catalog pin
                            </Link>
                          </p>
                        )}
                        {row.choice === 'same' && row.nearest && (
                          <p className="text-muted-foreground">Nothing to add: photo {row.nearest.index + 1} covers it.</p>
                        )}

                        {row.choice === 'new' && (
                          <Input
                            placeholder="Name (optional, can be added later)"
                            value={row.title}
                            maxLength={200}
                            disabled={locked}
                            onChange={(e) => update(row.key, { title: e.target.value })}
                          />
                        )}

                        {needsSaving(row) && (
                          <div className="flex gap-4">
                            {(['OWNED', 'WISHLIST'] as const).map((k) => (
                              <label key={k} className="flex items-center gap-1.5">
                                <input type="radio" name={`kind-${row.key}`} checked={row.kind === k}
                                  disabled={locked} onChange={() => update(row.key, { kind: k })} />
                                {k === 'OWNED' ? 'I have it' : 'Wishlist'}
                              </label>
                            ))}
                          </div>
                        )}
                      </>
                    )}

                    {row.message && (
                      <p className={row.status === 'error' ? 'text-red-600' : 'text-muted-foreground'}>{row.message}</p>
                    )}
                    {row.status === 'error' && stage === 'finished' && (
                      <Button size="sm" variant="outline" onClick={() => saveRow(row)}>
                        <RotateCcw className="mr-1 h-4 w-4" /> Retry
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {stage === 'review' && (
        <div className="flex flex-wrap gap-3">
          <Button onClick={addAll} disabled={toAdd === 0}
            className="bg-secondary text-secondary-foreground hover:bg-accent">
            Add all ({toAdd})
          </Button>
          <Button variant="outline" onClick={reset}>Start over</Button>
        </div>
      )}

      {stage === 'finished' && (
        <Card className="border-border bg-card">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
            <span>{failed > 0 ? `Done, but ${failed} photo(s) failed. Use Retry on them.` : 'All done.'}</span>
            <div className="flex gap-2">
              <Button asChild size="sm" variant="outline"><Link href="/pins">My Collection</Link></Button>
              <Button size="sm" variant="outline" onClick={reset}>Add more</Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// One tappable option in a review row
function ChoiceTile(props: {
  selected: boolean;
  disabled?: boolean;
  onClick: () => void;
  image?: string;
  icon?: React.ReactNode;
  label: string;
  note?: string;
}) {
  return (
    <button
      type="button"
      onClick={props.onClick}
      disabled={props.disabled}
      aria-pressed={props.selected}
      className={`flex flex-col items-center gap-1 rounded-lg border-2 p-1.5 text-center text-xs disabled:opacity-60 ${
        props.selected ? 'border-primary bg-primary/10' : 'border-border'
      }`}
    >
      {props.image ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={props.image} alt="" className="aspect-square w-full rounded object-cover" />
      ) : (
        <div className="flex aspect-square w-full items-center justify-center rounded bg-muted text-muted-foreground">
          {props.icon}
        </div>
      )}
      <span className="line-clamp-2 font-medium">{props.label}</span>
      {props.note && <span className="text-muted-foreground">{props.note}</span>}
    </button>
  );
}
