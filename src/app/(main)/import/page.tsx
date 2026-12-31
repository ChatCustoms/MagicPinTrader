'use client';

// Add many pins: pick up to 20 photos, one pin per photo. Each photo is
// checked against the catalog on this device (same model as /identify);
// nothing is uploaded until "Add all". Then, per row (src/lib/add-many-save.ts):
//   - an existing pin → added to the collection (or wishlist); optionally
//                      ("Contribute this photo to the catalog", off by
//                      default) its photo is uploaded and sent for staff
//                      review, as a separate step that can fail on its own
//   - a new pin      → photo uploaded, pending pin created (blank title →
//                      "Unnamed pin"), its fingerprint saved from step 1;
//                      added to the collection or wishlist, or neither
//                      ("Catalog only": a contribution to the catalog)
//   - skip           → nothing
// The Bulk Pin Scanner (one photo of a whole board) is the other mode here.

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Images, CheckCircle, XCircle, Loader2, RotateCcw, Plus, Ban } from 'lucide-react';
import { centreFingerprint, fingerprint, loadMatcher } from '@/lib/clip';
import { FINGERPRINT_MODEL } from '@/lib/fingerprint';
import { uploadPhoto } from '@/lib/upload-photo';
import {
  canContribute, contributionUnconfirmed, needsSaving as rowNeedsSaving, saveRow as saveRowWork, wantsContribution,
  type Choice, type Kind, type SaveDeps, type SaveRow,
} from '@/lib/add-many-save';
import { BulkPinScanner } from '@/components/scanner/bulk-pin-scanner';
import { CatalogSearch, type CatalogPin } from '@/components/pins/catalog-search';

const MAX_PHOTOS = 20;
// Matching only narrows the choices: the user picks by looking at the
// photos. Tested on real pins (2026-12-05), the same pin photographed
// differently scored 73-79% while different pins of one series scored up to
// 87%, so a suggestion is pre-selected only above that.
const CLOSE_MATCH = 0.9; // catalog pin pre-selected
const SAME_IN_BATCH = 0.92; // "same pin as photo N" pre-selected
const SHOW_MATCH = 0.6; // weaker suggestions are not shown at all
// The right pin is often not the top match (a 2026-12-20 check found real
// twins ranked 2nd-6th), so show a few; search by name covers the rest.
const MAX_SHOWN = 5;

interface Match {
  similarity: number | null; // null: picked by searching the catalog by name
  pin: CatalogPin;
}

type RowStatus = 'ready' | 'working' | 'done' | 'error';

const SAVE_DEPS: SaveDeps = {
  fetch: (...args) => fetch(...args),
  uploadPhoto,
  centreFingerprint: (file) => centreFingerprint(file),
};

const KIND_LABEL: Record<Kind, string> = {
  OWNED: 'I have it',
  WISHLIST: 'Wishlist',
  CATALOG: 'Catalog only',
};

interface Row {
  key: string;
  file: File;
  preview: string;
  label?: string; // e.g. "Board pin 3" for images from the Bulk Pin Scanner
  embedding?: number[];
  matches: Match[];
  // The most similar earlier photo in the batch, if alike enough to mention
  nearest?: { index: number; similarity: number };
  choice: Choice;
  pinId?: string; // for 'existing'
  title: string; // for 'new'
  kind: Kind;
  status: RowStatus;
  message?: string;
  // "Contribute this photo to the catalog" (existing pins only), and the
  // required "I took this photo myself or have permission" tick
  contribute: boolean;
  confirmedOwnPhoto: boolean;
  contribution?: 'submitted' | 'error';
  contributionMessage?: string;
  // Progress kept across retries so nothing is done twice
  collected?: string;
  uploadedUrl?: string;
  createdPinId?: string;
  contributionUrl?: string;
  contributionId?: string;
  searchOpen?: boolean;
}

function isOwned(row: Row) {
  const m = row.matches.find((x) => x.pin.id === row.pinId);
  return !!m?.pin.myItems.some((x) => x.kind === 'OWNED');
}

// The matched catalog pin is approved (matching also lists the user's own
// pins still waiting for review)
function isApproved(row: Row) {
  return row.matches.find((x) => x.pin.id === row.pinId)?.pin.status === 'APPROVED';
}

function toSave(row: Row): SaveRow {
  return { ...row, alreadyOwned: isOwned(row), pinApproved: isApproved(row) };
}

// Rows that "Add all" does something for
function needsSaving(row: Row) {
  return rowNeedsSaving(toSave(row));
}

function cosine(a: number[], b: number[]) {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s; // both are unit length
}

type Stage = 'pick' | 'checking' | 'review' | 'saving' | 'finished';
type Mode = 'photos' | 'scanner';

export default function AddManyPage() {
  const inputRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<Mode>('photos');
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

  // Photos from the file picker, or pin images handed over by the Bulk Pin
  // Scanner (with labels saying which pin of the board each one is)
  const handleFiles = async (list: FileList | File[] | null, labels?: string[]) => {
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
      label: labels?.[i],
      matches: [],
      choice: 'new',
      title: '',
      kind: 'OWNED',
      status: 'ready',
      contribute: false,
      confirmedOwnPhoto: false,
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
        next.matches = ((data.matches || []) as Match[]).filter((m) => (m.similarity ?? 0) >= SHOW_MATCH).slice(0, MAX_SHOWN);

        const best = next.matches[0];
        done.forEach((d, index) => {
          if (!d.embedding) return;
          const similarity = cosine(d.embedding, embedding);
          if (similarity >= SHOW_MATCH && similarity > (next.nearest?.similarity ?? 0)) {
            next.nearest = { index, similarity };
          }
        });
        if (best && (best.similarity ?? 0) >= CLOSE_MATCH) {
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

  // Does one row's work; safe to call again after an error (steps already
  // done are skipped: see src/lib/add-many-save.ts)
  const saveRow = async (row: Row) => {
    if (!needsSaving(row) || row.status === 'done') return;
    update(row.key, { status: 'working', message: undefined, contribution: undefined, contributionMessage: undefined });
    const result = await saveRowWork(toSave(row), SAVE_DEPS, (progress) => update(row.key, progress));
    update(row.key, result);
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

  const nameOf = (i: number) => rows[i]?.label ?? `Photo ${i + 1}`;
  const toAdd = rows.filter(needsSaving).length;
  const unconfirmed = rows.filter((r) => contributionUnconfirmed(toSave(r))).length;
  const failed = rows.filter((r) => r.status === 'error').length;
  const locked = stage === 'saving' || stage === 'finished';

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <div>
        <h1 className="font-heading text-3xl md:text-4xl font-bold text-primary">Add many pins</h1>
        {mode === 'photos' && <p className="text-muted-foreground mt-2">
          Choose up to {MAX_PHOTOS} photos, one pin per photo. Each is checked against the catalog on
          this device first; nothing is uploaded until you tap Add all. New pins can be named later.
        </p>}
      </div>

      {stage === 'pick' && (
        <div className="grid grid-cols-2 gap-1 rounded-lg border border-border bg-card p-1" role="tablist">
          {([['photos', 'One pin per photo'], ['scanner', 'Bulk Pin Scanner']] as const).map(([m, label]) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)}
              className={`rounded-md px-3 py-2 text-sm font-medium ${
                mode === m ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-muted'
              }`}>
              {label}
            </button>
          ))}
        </div>
      )}

      {/* Kept mounted (only hidden) while its pins go through the steps
          below, so the board, boxes and pin images are still there for the
          next round */}
      <div className={stage === 'pick' && mode === 'scanner' ? '' : 'hidden'}>
        <BulkPinScanner
          active={stage === 'pick' && mode === 'scanner'}
          maxPerRound={MAX_PHOTOS}
          onContinue={(files, labels) => handleFiles(files, labels)}
        />
      </div>

      <input ref={inputRef} type="file" accept="image/*" multiple className="hidden"
        onChange={(e) => handleFiles(e.target.files)} />

      {stage === 'pick' && mode === 'photos' && (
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
                  <img src={row.preview} alt={nameOf(i)} className="h-20 w-20 shrink-0 rounded-md object-cover" />
                  <div className="min-w-0 flex-1 space-y-2 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium">{nameOf(i)}</span>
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
                                onClick={() => update(row.key, {
                                  choice: 'existing',
                                  pinId: m.pin.id,
                                  ...(row.kind === 'CATALOG' && { kind: 'OWNED' as const }),
                                })}
                                image={m.pin.photos[0]?.url}
                                label={m.pin.title}
                                note={`${m.similarity == null ? 'by name' : `${Math.round(m.similarity * 100)}%`}${owned ? ' · you have it' : ''}`} />
                            );
                          })}
                          {row.nearest && (
                            <ChoiceTile disabled={locked}
                              selected={row.choice === 'same'}
                              onClick={() => update(row.key, { choice: 'same' })}
                              image={rows[row.nearest.index]?.preview}
                              label={`Same pin as ${nameOf(row.nearest.index).toLowerCase()}`}
                              note={`${Math.round(row.nearest.similarity * 100)}%`} />
                          )}
                          <ChoiceTile disabled={locked} selected={row.choice === 'new'}
                            onClick={() => update(row.key, { choice: 'new' })}
                            icon={<Plus className="h-6 w-6" />} label="New pin" />
                          <ChoiceTile disabled={locked} selected={row.choice === 'skip'}
                            onClick={() => update(row.key, { choice: 'skip' })}
                            icon={<Ban className="h-6 w-6" />} label="Skip" />
                        </div>

                        {!locked && (row.searchOpen ? (
                          <CatalogSearch
                            excludeIds={row.matches.map((m) => m.pin.id)}
                            onPick={(pin) => update(row.key, {
                              matches: [...row.matches, { similarity: null, pin }],
                              choice: 'existing',
                              pinId: pin.id,
                              searchOpen: false,
                              ...(row.kind === 'CATALOG' && { kind: 'OWNED' as const }),
                            })}
                          />
                        ) : (
                          <button type="button" className="text-primary underline"
                            onClick={() => update(row.key, { searchOpen: true })}>
                            Not listed? Search the catalog by name
                          </button>
                        ))}

                        {row.choice === 'existing' && (
                          <p className="text-muted-foreground">
                            {isOwned(row) ? 'Already in your collection, nothing to add. ' : ''}
                            <Link href={`/pins/${row.pinId}`} target="_blank" className="underline">
                              Open the catalog pin
                            </Link>
                          </p>
                        )}
                        {row.choice === 'same' && row.nearest && (
                          <p className="text-muted-foreground">Nothing to add: {nameOf(row.nearest.index).toLowerCase()} covers it.</p>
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

                        {needsSaving(row) && (row.choice === 'new' || !isOwned(row)) && (
                          <div className="flex flex-wrap gap-x-4 gap-y-1">
                            {(row.choice === 'new' ? (['OWNED', 'WISHLIST', 'CATALOG'] as const) : (['OWNED', 'WISHLIST'] as const)).map((k) => (
                              <label key={k} className="flex items-center gap-1.5">
                                <input type="radio" name={`kind-${row.key}`} checked={row.kind === k}
                                  disabled={locked} onChange={() => update(row.key, { kind: k })} />
                                {KIND_LABEL[k]}
                              </label>
                            ))}
                          </div>
                        )}

                        {canContribute(toSave(row)) && (
                          <ContributeOption row={row} disabled={locked} onChange={(patch) => update(row.key, patch)} />
                        )}
                      </>
                    )}

                    {row.message && (
                      <p className={row.status === 'error' && !row.collected ? 'text-red-600' : 'text-muted-foreground'}>{row.message}</p>
                    )}
                    {row.contributionMessage && (
                      <p className={row.contribution === 'error' ? 'text-red-600' : 'text-muted-foreground'}>{row.contributionMessage}</p>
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
          <Button onClick={addAll} disabled={toAdd === 0 || unconfirmed > 0}
            className="bg-secondary text-secondary-foreground hover:bg-accent">
            Add all ({toAdd})
          </Button>
          <Button variant="outline" onClick={reset}>Start over</Button>
          {unconfirmed > 0 && (
            <p className="w-full text-sm text-red-600">
              {unconfirmed === 1 ? 'One photo is' : `${unconfirmed} photos are`} ticked to contribute without the
              confirmation. Tick &ldquo;I took this photo myself or have permission to contribute it&rdquo;, or untick
              &ldquo;Contribute this photo to the catalog&rdquo;.
            </p>
          )}
        </div>
      )}

      {stage === 'finished' && (
        <Card className="border-border bg-card">
          <CardContent className="flex flex-wrap items-center justify-between gap-3 p-4 text-sm">
            <span>{failed > 0 ? `Done, but ${failed} photo(s) failed. Use Retry on them.` : 'All done.'}</span>
            <div className="flex gap-2">
              <Button asChild size="sm" variant="outline"><Link href="/pins">My Collection</Link></Button>
              <Button size="sm" variant="outline" onClick={reset}>
                {mode === 'scanner' ? 'Back to the board' : 'Add more'}
              </Button>
            </div>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

// "Contribute this photo to the catalog": off by default, for rows matched
// to an existing catalog pin (owned or not). Ticking it asks for the
// ownership confirmation; nothing is uploaded until Add all.
function ContributeOption({ row, disabled, onChange }: {
  row: Row;
  disabled: boolean;
  onChange: (patch: Partial<Row>) => void;
}) {
  return (
    <div className="space-y-1 rounded-md border border-border p-2">
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5" checked={row.contribute} disabled={disabled}
          onChange={(e) => onChange({ contribute: e.target.checked, ...(!e.target.checked && { confirmedOwnPhoto: false }) })} />
        <span>
          <span className="font-medium">Contribute this photo to the catalog</span>
          <span className="block text-xs text-muted-foreground">
            The image shown for this row is uploaded, resized and stripped of location data, and offered for the
            shared catalog pin&apos;s photo gallery. From the Bulk Pin Scanner that image is this pin&apos;s cut-out;
            your board photo itself is never uploaded. Staff review it first; it appears in the public gallery only if
            a moderator approves it.
          </span>
        </span>
      </label>
      {wantsContribution(toSave(row)) && (
        <label className="ml-6 flex items-start gap-2">
          <input type="checkbox" className="mt-0.5" checked={row.confirmedOwnPhoto} disabled={disabled}
            onChange={(e) => onChange({ confirmedOwnPhoto: e.target.checked })} />
          <span>I took this photo myself or have permission to contribute it.</span>
        </label>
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
