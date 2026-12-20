'use client';

// The set form: name, year, category, description and the set's pins (search
// the catalog, add, remove, reorder, pick a cover). Used to submit a new set
// and to edit a submission.
//
// Unsaved work is kept on this device (localStorage) as you type, so leaving
// the page by accident loses nothing; it is restored next time the form opens
// and cleared once saved. Closing or reloading the tab with unsaved changes
// also asks first.

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, Loader2, Pin as PinIcon, Plus, Search, Star, X } from 'lucide-react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { SET_CATEGORIES, type SetCategoryKey } from '@/lib/set-categories';

export interface FormPin {
  id: string;
  title: string;
  status: string;
  photoUrl: string | null;
}

export interface SetFormValues {
  name: string;
  year: string;
  category: SetCategoryKey | '';
  notes: string;
  coverPinId: string | null;
  pins: FormPin[];
}

interface Props {
  setId?: string; // editing this set; absent for a new one
  initial: SetFormValues;
  staff: boolean; // staff sets are published straight away
  needsRevision?: boolean;
  // Suggesting a fix to a published set (setId required): sent to the
  // moderators with a note instead of saved
  suggest?: boolean;
}

export const EMPTY_SET_FORM: SetFormValues = { name: '', year: '', category: '', notes: '', coverPinId: null, pins: [] };

const MAX_YEAR = new Date().getFullYear() + 1;

function Thumb({ url, title }: { url: string | null; title: string }) {
  const [broken, setBroken] = useState(false);
  return url && !broken ? (
    // Cloudinary photos are already sized; next/image adds nothing here
    // eslint-disable-next-line @next/next/no-img-element
    <img src={url} alt={title} loading="lazy" onError={() => setBroken(true)} className="h-12 w-12 flex-shrink-0 rounded-md border object-cover" />
  ) : (
    <div className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-md border bg-muted" aria-hidden>
      <PinIcon className="h-5 w-5 text-muted-foreground/60" />
    </div>
  );
}

const same = (a: SetFormValues, b: SetFormValues) => JSON.stringify(a) === JSON.stringify(b);

export function SetForm({ setId, initial, staff, needsRevision, suggest = false }: Props) {
  const router = useRouter();
  const storageKey = `mpt:set-form:${suggest ? 'suggest:' : ''}${setId ?? 'new'}`;
  const [values, setValues] = useState<SetFormValues>(initial);
  const [message, setMessage] = useState('');
  const [restored, setRestored] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<{ message: string; existingSetId?: string } | null>(null);
  const saved = useRef(false); // stops autosave from re-creating the draft after submitting

  // Catalog search
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<FormPin[]>([]);
  const [searching, setSearching] = useState(false);

  const searchable = query.trim().length >= 2;
  const shown = searchable ? results : [];
  const dirty = !same(values, initial) || message.trim() !== '';
  const chosen = useMemo(() => new Set(values.pins.map((p) => p.id)), [values.pins]);

  // Restore unsaved work from this device
  useEffect(() => {
    try {
      const raw = localStorage.getItem(storageKey);
      if (!raw) return;
      const { message: savedMessage, ...draft } = JSON.parse(raw) as SetFormValues & { message?: string };
      if (draft && Array.isArray(draft.pins) && (!same(draft, initial) || savedMessage)) {
        // localStorage only exists in the browser, so this can't be the
        // initial state without a server/client mismatch
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setValues(draft);
        if (savedMessage) setMessage(savedMessage);
        setRestored(true);
      }
    } catch {
      localStorage.removeItem(storageKey);
    }
  }, [storageKey, initial]);

  // Keep unsaved work as it changes
  useEffect(() => {
    if (saved.current) return;
    const t = setTimeout(() => {
      if (dirty) localStorage.setItem(storageKey, JSON.stringify(suggest ? { ...values, message } : values));
      else localStorage.removeItem(storageKey);
    }, 400);
    return () => clearTimeout(t);
  }, [values, message, suggest, dirty, storageKey]);

  // Ask before closing or reloading the tab with unsaved changes
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  // Search the catalog after a pause in typing
  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) return; // results are hidden below two letters
    const controller = new AbortController();
    const t = setTimeout(async () => {
      setSearching(true);
      try {
        const res = await fetch(`/api/pins?search=${encodeURIComponent(q)}&limit=20&sortBy=title&sortOrder=asc`, { signal: controller.signal });
        if (!res.ok) throw new Error();
        const data = await res.json();
        setResults(
          (data.pins as { id: string; title: string; status: string; photos: { url: string }[] }[])
            // a published set holds approved pins only
            .filter((p) => p.status === 'APPROVED' || (p.status === 'PENDING' && !suggest))
            .map((p) => ({ id: p.id, title: p.title, status: p.status, photoUrl: p.photos[0]?.url ?? null }))
        );
      } catch {
        if (!controller.signal.aborted) toast.error('Search failed. Please try again.');
      } finally {
        if (!controller.signal.aborted) setSearching(false);
      }
    }, 300);
    return () => {
      clearTimeout(t);
      controller.abort();
    };
  }, [query, suggest]);

  const set = <K extends keyof SetFormValues>(key: K, value: SetFormValues[K]) =>
    setValues((v) => ({ ...v, [key]: value }));

  const addPin = (pin: FormPin) => setValues((v) => (v.pins.some((p) => p.id === pin.id) ? v : { ...v, pins: [...v.pins, pin] }));

  const removePin = (id: string) =>
    setValues((v) => ({ ...v, pins: v.pins.filter((p) => p.id !== id), coverPinId: v.coverPinId === id ? null : v.coverPinId }));

  const move = (index: number, by: -1 | 1) =>
    setValues((v) => {
      const pins = [...v.pins];
      const to = index + by;
      if (to < 0 || to >= pins.length) return v;
      [pins[index], pins[to]] = [pins[to], pins[index]];
      return { ...v, pins };
    });

  const discardRestored = () => {
    localStorage.removeItem(storageKey);
    setValues(initial);
    setMessage('');
    setRestored(false);
  };

  const year = Number(values.year);
  const problems = [
    values.name.trim().length < 2 && 'a name',
    !(Number.isInteger(year) && year >= 1955 && year <= MAX_YEAR) && 'a release year',
    values.pins.length === 0 && 'at least one pin',
    suggest && message.trim().length < 10 && 'what is wrong (a sentence or two)',
    suggest && same(values, initial) && 'a change to the set',
  ].filter(Boolean) as string[];

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (problems.length > 0) return;
    setSaving(true);
    setError(null);
    try {
      const res = await fetch(suggest ? `/api/sets/${setId}/corrections` : setId ? `/api/sets/${setId}` : '/api/sets', {
        method: setId && !suggest ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: values.name.trim(),
          year,
          notes: values.notes.trim() || null,
          category: values.category || null,
          coverPinId: values.coverPinId,
          pinIds: values.pins.map((p) => p.id),
          ...(suggest && { message: message.trim() }),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError({ message: data.error || 'Could not save the set', existingSetId: data.existingSetId });
        return;
      }
      saved.current = true;
      localStorage.removeItem(storageKey);
      if (suggest) {
        toast.success('Thanks! A moderator will review your suggestion.');
        router.push(`/sets/${setId}`);
        return;
      }
      toast.success(
        data.status === 'APPROVED'
          ? setId ? 'Set saved' : 'Set published'
          : setId ? 'Changes saved. The set is waiting for review.' : 'Set submitted for review'
      );
      router.push(`/sets/${data.id}`);
    } catch {
      setError({ message: 'Could not reach the server. Your changes are kept on this device; try again.' });
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-6">
      {restored && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-magic-gold bg-magic-gold/10 p-3 text-sm">
          <span>We restored the changes you hadn&apos;t saved yet.</span>
          <Button type="button" variant="ghost" size="sm" onClick={discardRestored}>
            Discard them
          </Button>
        </div>
      )}

      {suggest && (
        <Card className="border-magic-gold bg-card">
          <CardHeader>
            <CardTitle className="text-card-foreground">What needs fixing?</CardTitle>
            <CardDescription>Tell the moderators what is wrong and how you know (for example, the official listing or the backstamp).</CardDescription>
          </CardHeader>
          <CardContent>
            <Textarea
              aria-label="What needs fixing"
              rows={3}
              maxLength={2000}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="e.g. The set has 6 pins, not 5: the Grand Floridian sleigh is missing."
            />
          </CardContent>
        </Card>
      )}

      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle className="text-card-foreground">About the set</CardTitle>
          <CardDescription>
            {suggest
              ? 'Change the set the way it should be. A moderator reviews your suggestion before anything changes.'
              : staff
              ? 'Sets you create are published straight away.'
              : needsRevision
                ? 'Make the changes the moderator asked for, then send the set back for review.'
                : 'A moderator checks each set before it appears for everyone. Until then only you can see it.'}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="set-name">Set name *</Label>
            <Input id="set-name" value={values.name} maxLength={120} onChange={(e) => set('name', e.target.value)} placeholder="e.g. 2026 Resort Christmas Sleighs" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="set-year">Release year *</Label>
              <Input id="set-year" type="number" inputMode="numeric" min={1955} max={MAX_YEAR} value={values.year} onChange={(e) => set('year', e.target.value)} placeholder={String(MAX_YEAR - 1)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="set-category">Category</Label>
              <Select value={values.category || 'none'} onValueChange={(v) => set('category', v === 'none' ? '' : (v as SetCategoryKey))}>
                <SelectTrigger id="set-category" className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="none">No category</SelectItem>
                  {(Object.entries(SET_CATEGORIES) as [SetCategoryKey, string][]).map(([key, label]) => (
                    <SelectItem key={key} value={key}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="set-notes">Description</Label>
            <Textarea id="set-notes" rows={3} maxLength={2000} value={values.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Where and when it was released, edition sizes, set number…" />
          </div>
        </CardContent>
      </Card>

      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle className="text-card-foreground">Pins in the set ({values.pins.length})</CardTitle>
          <CardDescription>Find each pin in the catalog. If a pin isn&apos;t there yet, add it to the catalog first.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="relative">
            <Search className="absolute left-3 top-3 h-4 w-4 text-muted-foreground" />
            <Input aria-label="Search the catalog" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search the catalog…" className="pl-10" />
            {searching && <Loader2 className="absolute right-3 top-3 h-4 w-4 animate-spin text-muted-foreground" />}
          </div>

          {searchable && !searching && shown.length === 0 && (
            <p className="text-sm text-muted-foreground">
              No pins match. <Link href="/pins/new" className="text-primary underline">Add a pin to the catalog</Link>
            </p>
          )}
          {shown.length > 0 && (
            <ul className="max-h-72 divide-y overflow-y-auto rounded-md border" aria-label="Search results">
              {shown.map((pin) => (
                <li key={pin.id} className="flex items-center gap-3 p-2">
                  <Thumb url={pin.photoUrl} title={pin.title} />
                  <span className="min-w-0 flex-1 text-sm">
                    <span className="line-clamp-2">{pin.title}</span>
                    {pin.status === 'PENDING' && <span className="text-xs text-muted-foreground">Your pin, waiting for review</span>}
                  </span>
                  <Button type="button" size="sm" variant={chosen.has(pin.id) ? 'ghost' : 'outline'} disabled={chosen.has(pin.id)} onClick={() => addPin(pin)}>
                    {chosen.has(pin.id) ? 'Added' : <><Plus className="mr-1 h-4 w-4" />Add</>}
                  </Button>
                </li>
              ))}
            </ul>
          )}

          {values.pins.length === 0 ? (
            <p className="rounded-md border-2 border-dashed p-6 text-center text-sm text-muted-foreground">No pins yet. Search above to add them.</p>
          ) : (
            <ol className="divide-y rounded-md border" aria-label="Pins in the set">
              {values.pins.map((pin, i) => {
                const cover = values.coverPinId === pin.id;
                return (
                  <li key={pin.id} className="flex flex-wrap items-center gap-2 p-2 sm:flex-nowrap">
                    <span className="w-6 text-right text-xs text-muted-foreground">{i + 1}</span>
                    <Thumb url={pin.photoUrl} title={pin.title} />
                    <span className="min-w-0 flex-1 text-sm">
                      <span className="line-clamp-2">{pin.title}</span>
                      {cover && <span className="text-xs font-semibold text-magic-gold">Cover picture</span>}
                    </span>
                    {/* own row on phones so the title keeps its width */}
                    <div className="flex w-full flex-shrink-0 items-center justify-end sm:w-auto">
                      <Button type="button" size="icon" variant="ghost" className="h-9 w-9" aria-label={cover ? `Stop using ${pin.title} as the cover` : `Use ${pin.title} as the cover`} aria-pressed={cover} disabled={!pin.photoUrl} onClick={() => set('coverPinId', cover ? null : pin.id)}>
                        <Star className={`h-4 w-4 ${cover ? 'fill-magic-gold text-magic-gold' : ''}`} />
                      </Button>
                      <Button type="button" size="icon" variant="ghost" className="h-9 w-9" aria-label={`Move ${pin.title} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                        <ArrowUp className="h-4 w-4" />
                      </Button>
                      <Button type="button" size="icon" variant="ghost" className="h-9 w-9" aria-label={`Move ${pin.title} down`} disabled={i === values.pins.length - 1} onClick={() => move(i, 1)}>
                        <ArrowDown className="h-4 w-4" />
                      </Button>
                      <Button type="button" size="icon" variant="ghost" className="h-9 w-9 text-magic-red" aria-label={`Remove ${pin.title}`} onClick={() => removePin(pin.id)}>
                        <X className="h-4 w-4" />
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
          {values.pins.length > 0 && !values.coverPinId && (
            <p className="text-xs text-muted-foreground">Tap the star on a pin to make it the cover. Otherwise the first pin with a photo is used.</p>
          )}
        </CardContent>
      </Card>

      {error && (
        <p role="alert" className="rounded-md border border-magic-red bg-magic-red/10 p-3 text-sm text-magic-red">
          {error.message}{' '}
          {error.existingSetId && <Link href={`/sets/${error.existingSetId}`} className="font-semibold underline">Open that set</Link>}
        </p>
      )}

      <div className="flex flex-col-reverse gap-2 sm:flex-row sm:items-center sm:justify-end">
        <Button type="button" variant="outline" onClick={() => router.back()} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving || problems.length > 0} className="bg-secondary font-bold text-secondary-foreground hover:bg-accent">
          {saving ? 'Saving…' : suggest ? 'Send suggestion' : setId ? (needsRevision ? 'Send back for review' : 'Save changes') : staff ? 'Publish set' : 'Submit for review'}
        </Button>
      </div>
      {problems.length > 0 && (
        <p className="text-right text-xs text-muted-foreground">Still needed: {problems.join(', ')}.</p>
      )}
    </form>
  );
}
