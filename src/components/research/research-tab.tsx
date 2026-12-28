'use client';

// Moderation page, Research tab (admins only; the API refuses everyone
// else): what the catalog is missing, the research runs, and proposed
// changes to single pin fields with the evidence behind them. Nothing
// changes a pin until an admin accepts a proposal here.
//
// Citations are typed in by admins and shown as plain text; a link is shown
// only for http(s) addresses, and the site never fetches them.

import { useState } from 'react';
import Link from 'next/link';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, CheckCircle, Clock, FlaskConical, Play, Plus, Search, XCircle } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { PinImage } from '@/components/community/pin-image';

type Status = 'PENDING' | 'ACCEPTED' | 'REJECTED' | 'DEFERRED' | 'NEEDS_RESEARCH' | 'STALE' | 'SUPERSEDED';
type Field = 'releaseDate' | 'releaseYear' | 'manufacturer' | 'backstampText' | 'description' | 'isLimitedEdition' | 'editionSize';
type Confidence = 'LOW' | 'MEDIUM' | 'HIGH';
type Value = string | number | boolean | null;

const STATUS_LABELS: Record<Status, string> = {
  PENDING: 'Waiting',
  DEFERRED: 'Deferred',
  NEEDS_RESEARCH: 'Needs research',
  ACCEPTED: 'Accepted',
  REJECTED: 'Rejected',
  STALE: 'Stale',
  SUPERSEDED: 'Superseded',
};
const FIELD_LABELS: Record<Field, string> = {
  releaseDate: 'Release date',
  releaseYear: 'Release year',
  manufacturer: 'Manufacturer',
  backstampText: 'Backstamp',
  description: 'Description',
  isLimitedEdition: 'Limited edition',
  editionSize: 'Edition size',
};
const FIELDS = Object.keys(FIELD_LABELS) as Field[];
const RULE_LABELS: Record<string, string> = {
  'release-year-from-date': 'Release year from the release date',
  'release-year-date-conflict': 'Release date and year disagree',
  'edition-size-from-text': 'Edition size stated in the pin’s text',
  'limited-edition-from-text': 'Limited edition stated in the pin’s text',
  'limited-edition-from-size': 'Has an edition size',
};
const selectClass = 'h-9 rounded-md border border-border bg-background px-2 text-sm';

interface Evidence {
  id: string;
  role: 'SUPPORTS' | 'CONFLICTS';
  type: 'CATALOG' | 'CITATION';
  title: string | null;
  url: string | null;
  excerpt: string | null;
  catalogRef: { fields?: Record<string, Value> } | null;
  publishedAt: string | null;
  accessedAt: string | null;
  confidence: Confidence;
  enteredBy: string | null;
}
interface Proposal {
  id: string;
  status: Status;
  field: Field | null;
  rule: string | null;
  reason: string;
  confidence: Confidence;
  conflict: boolean;
  baseValue: Value;
  proposedValue: Value;
  currentValue: Value;
  changedSinceProposed: boolean;
  deferUntil: string | null;
  createdAt: string;
  reviewedAt: string | null;
  reviewNotes: string | null;
  appliedBefore: Value;
  appliedAfter: Value;
  enteredBy: string | null;
  reviewedBy: string | null;
  pin: { id: string; title: string; status: string; merged: boolean; photoUrl: string | null } | null;
  evidence: Evidence[];
}
interface ProposalPage {
  counts: Record<Status, number>;
  nextCursor: string | null;
  proposals: Proposal[];
}
interface Summary {
  gaps: Record<string, number>;
  tasks: { id: string; label: string; status: string; pass: number | null; midPass: boolean; attempts: number; nextRunAt: string; lastError: string | null }[];
  runs: { id: string; trigger: string; startedAt: string; finishedAt: string | null; stepsDone: number; proposalsCreated: number; stoppedBecause: string | null; error: string | null }[];
}

function show(field: Field | null, v: Value): string {
  if (v === null || v === '') return 'empty';
  if (field === 'releaseDate' && typeof v === 'string') return v.slice(0, 10);
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  if (typeof v === 'number') return field === 'releaseYear' ? String(v) : v.toLocaleString('en-US');
  return v;
}

// An http(s) address, or null: nothing else is ever made a link
function safeHref(url: string | null): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

async function send(url: string, body: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong');
  return data;
}

function SummaryCard({ onRan }: { onRan: () => void }) {
  const queryClient = useQueryClient();
  const { data, isError } = useQuery<Summary>({
    queryKey: ['research', 'summary'],
    queryFn: async () => {
      const res = await fetch('/api/research/summary');
      if (!res.ok) throw new Error('Failed to load the research summary');
      return res.json();
    },
  });
  const [running, setRunning] = useState(false);
  const runOne = async () => {
    setRunning(true);
    try {
      const r = await send('/api/research/run', {});
      toast.success(r.stepsDone > 0 ? `Ran one step: ${r.proposalsCreated} new proposal${r.proposalsCreated === 1 ? '' : 's'}` : 'Nothing was due');
      onRan();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not run research');
    } finally {
      setRunning(false);
      queryClient.invalidateQueries({ queryKey: ['research'] });
    }
  };
  const requeue = async (id: string) => {
    try {
      await send(`/api/research/tasks/${id}/requeue`, {});
      toast.success('Task queued again');
      queryClient.invalidateQueries({ queryKey: ['research', 'summary'] });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not requeue the task');
    }
  };

  const g = data?.gaps;
  const gapRows: [string, number | undefined][] = [
    ['No release year', g?.missingReleaseYear],
    ['No release date', g?.missingReleaseDate],
    ['No manufacturer', g?.missingManufacturer],
    ['No backstamp', g?.missingBackstamp],
    ['No description', g?.missingDescription],
    ['Limited edition, no size', g?.limitedWithoutSize],
    ['Size, not marked limited', g?.sizeWithoutLimited],
    ['Date and year disagree', g?.yearDateConflicts],
  ];
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <FlaskConical className="h-5 w-5" /> Catalog research
        </CardTitle>
        <CardDescription>
          Runs daily at 11:00 UTC and checks every approved pin. Proposals only change a pin when you accept them.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {isError && <p className="text-sm text-magic-red">Could not load the summary.</p>}
        {!data ? (
          !isError && <Skeleton className="h-24 w-full" />
        ) : (
          <>
            <div>
              <p className="mb-1 text-sm font-medium">Gaps among {g?.pins ?? 0} approved pins</p>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm sm:grid-cols-4">
                {gapRows.map(([label, n]) => (
                  <div key={label} className="flex justify-between gap-2 border-b border-border/50 py-0.5">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd className="font-medium">{n ?? 0}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="space-y-1 text-sm">
              {data.tasks.map((t) => (
                <p key={t.id} className="flex flex-wrap items-center gap-x-2">
                  <span className="font-medium">{t.label}</span>
                  <span className="text-muted-foreground">
                    {t.status === 'PARKED'
                      ? 'stopped after repeated failures'
                      : t.midPass
                        ? `pass ${t.pass} in progress`
                        : `pass ${t.pass ?? 1} due ${new Date(t.nextRunAt).toLocaleString()}`}
                  </span>
                  {t.lastError && <span className="text-magic-red">Last error: {t.lastError}</span>}
                  {t.status === 'PARKED' && (
                    <Button size="sm" variant="outline" onClick={() => requeue(t.id)}>
                      Try again
                    </Button>
                  )}
                </p>
              ))}
              {data.runs[0] ? (
                <p className="text-muted-foreground">
                  Last run {new Date(data.runs[0].startedAt).toLocaleString()} ({data.runs[0].trigger === 'CRON' ? 'daily' : 'manual'}):{' '}
                  {data.runs[0].stepsDone} step{data.runs[0].stepsDone === 1 ? '' : 's'}, {data.runs[0].proposalsCreated} new proposal
                  {data.runs[0].proposalsCreated === 1 ? '' : 's'}
                  {data.runs[0].stoppedBecause ? ` (${data.runs[0].stoppedBecause.toLowerCase().replace('_', ' ')})` : ' (still running)'}
                  {data.runs[0].error ? `. Error: ${data.runs[0].error}` : ''}
                </p>
              ) : (
                <p className="text-muted-foreground">No research has run yet.</p>
              )}
            </div>
          </>
        )}
        <Button size="sm" variant="outline" disabled={running} onClick={runOne}>
          <Play className="mr-1 h-4 w-4" />
          {running ? 'Running…' : 'Run one step now'}
        </Button>
      </CardContent>
    </Card>
  );
}

function EvidenceList({ items }: { items: Evidence[] }) {
  return (
    <ul className="space-y-2">
      {items.map((e) => {
        const href = safeHref(e.url);
        return (
          <li key={e.id} className="rounded-md border border-border p-2 text-sm">
            <p className="text-xs font-semibold uppercase text-muted-foreground">
              {e.role === 'CONFLICTS' ? 'Conflicting · ' : ''}
              {e.type === 'CATALOG' ? 'From the catalog' : 'Citation'} · {e.confidence.toLowerCase()} confidence
            </p>
            {e.type === 'CATALOG' && e.catalogRef?.fields && (
              <ul className="mt-1 space-y-0.5">
                {Object.entries(e.catalogRef.fields).map(([k, v]) => (
                  <li key={k}>
                    <span className="text-muted-foreground">{FIELD_LABELS[k as Field] ?? k}:</span>{' '}
                    <span className="whitespace-pre-line break-words">{show(k as Field, v)}</span>
                  </li>
                ))}
              </ul>
            )}
            {e.type === 'CITATION' && (
              <div className="mt-1 space-y-1">
                <p className="font-medium">{e.title}</p>
                {e.url && (
                  <p className="break-all text-xs">
                    {href ? (
                      <a href={href} target="_blank" rel="noopener noreferrer nofollow" className="text-primary underline">
                        {e.url}
                      </a>
                    ) : (
                      e.url
                    )}
                  </p>
                )}
                {e.excerpt && <blockquote className="whitespace-pre-line break-words border-l-4 border-magic-gold pl-2">{e.excerpt}</blockquote>}
                <p className="text-xs text-muted-foreground">
                  {e.publishedAt && `Published ${e.publishedAt.slice(0, 10)} · `}
                  {e.accessedAt && `Accessed ${e.accessedAt.slice(0, 10)}`}
                  {e.enteredBy && ` · entered by ${e.enteredBy}`}
                </p>
                <p className="text-xs text-muted-foreground">A citation is what an admin entered; check it before relying on it.</p>
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function Decide({ p, onDone }: { p: Proposal; onDone: () => void }) {
  const [notes, setNotes] = useState('');
  const [deferUntil, setDeferUntil] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const act = async (action: 'ACCEPT' | 'REJECT' | 'DEFER' | 'NEEDS_RESEARCH') => {
    if (action === 'NEEDS_RESEARCH' && !notes.trim()) return toast.error('Say what needs researching in the note');
    if (action === 'DEFER' && !deferUntil) return toast.error('Choose a date to come back to it');
    setBusy(action);
    try {
      await send(`/api/research/proposals/${p.id}/decide`, {
        action,
        notes: notes.trim() || undefined,
        ...(action === 'DEFER' && { deferUntil: new Date(`${deferUntil}T00:00:00Z`).toISOString() }),
      });
      toast.success(
        action === 'ACCEPT' ? 'Applied to the pin' : action === 'REJECT' ? 'Rejected' : action === 'DEFER' ? 'Deferred' : 'Marked as needing research'
      );
      onDone();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not save the decision');
      onDone(); // e.g. it went stale: show it as it is now
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-3">
      <div className="space-y-1">
        <Label htmlFor={`research-notes-${p.id}`} className="text-xs">
          Note (optional; required for “Needs research”)
        </Label>
        <Textarea id={`research-notes-${p.id}`} rows={2} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <Button size="sm" className="bg-green-600 text-white hover:bg-green-700" disabled={busy !== null} onClick={() => act('ACCEPT')}>
          <CheckCircle className="mr-1 h-4 w-4" />
          {busy === 'ACCEPT' ? 'Saving…' : `Accept: set ${p.field ? FIELD_LABELS[p.field].toLowerCase() : 'field'} to ${show(p.field, p.proposedValue)}`}
        </Button>
        <Button size="sm" variant="outline" className="text-magic-red" disabled={busy !== null} onClick={() => act('REJECT')}>
          <XCircle className="mr-1 h-4 w-4" />
          Reject
        </Button>
        <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => act('NEEDS_RESEARCH')}>
          <Search className="mr-1 h-4 w-4" />
          Needs research
        </Button>
        <div className="flex items-end gap-1">
          <div className="space-y-1">
            <Label htmlFor={`research-defer-${p.id}`} className="text-xs">
              Come back on
            </Label>
            <Input id={`research-defer-${p.id}`} type="date" className="h-9 w-40" value={deferUntil} onChange={(e) => setDeferUntil(e.target.value)} />
          </div>
          <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => act('DEFER')}>
            <Clock className="mr-1 h-4 w-4" />
            Defer
          </Button>
        </div>
      </div>
    </div>
  );
}

function ProposalCard({ p, onDone }: { p: Proposal; onDone: () => void }) {
  const open = p.status === 'PENDING' || p.status === 'DEFERRED' || p.status === 'NEEDS_RESEARCH';
  const field = p.field;
  return (
    <Card>
      <CardContent className="space-y-3 pt-6">
        <div className="flex gap-3">
          {p.pin && <PinImage url={p.pin.photoUrl} alt={p.pin.title} className="h-16 w-16 flex-shrink-0 rounded-md border" />}
          <div className="min-w-0">
            {p.pin ? (
              <Link href={`/pins/${p.pin.id}`} className="font-heading text-lg font-bold text-primary hover:underline">
                {p.pin.title}
              </Link>
            ) : (
              <p className="font-heading text-lg font-bold">Pin no longer exists</p>
            )}
            <p className="text-sm text-muted-foreground">
              {field ? FIELD_LABELS[field] : 'Field'} · {p.rule ? RULE_LABELS[p.rule] ?? p.rule : `Entered by ${p.enteredBy ?? 'an admin'}`} ·{' '}
              {p.confidence.toLowerCase()} confidence · {new Date(p.createdAt).toLocaleDateString()}
            </p>
            {p.pin && (p.pin.merged || p.pin.status !== 'APPROVED') && (
              <p className="text-sm font-semibold text-magic-red">This pin is no longer in the catalog.</p>
            )}
          </div>
        </div>

        <div className="grid gap-2 text-sm sm:grid-cols-3">
          <div className="rounded-md bg-muted p-2">
            <p className="text-xs text-muted-foreground">Current value</p>
            <p className="whitespace-pre-line break-words font-medium">{show(field, p.currentValue)}</p>
          </div>
          <div className="rounded-md bg-muted p-2">
            <p className="text-xs text-muted-foreground">When proposed</p>
            <p className="whitespace-pre-line break-words font-medium">{show(field, p.baseValue)}</p>
          </div>
          <div className="rounded-md border border-green-600/50 bg-green-600/10 p-2">
            <p className="text-xs text-muted-foreground">Proposed value</p>
            <p className="whitespace-pre-line break-words font-medium">{show(field, p.proposedValue)}</p>
          </div>
        </div>

        {p.conflict && (
          <p className="flex items-start gap-1 rounded-md border border-magic-gold bg-magic-gold/10 p-2 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-magic-gold" />
            Two catalog values disagree. Nothing has been chosen.
          </p>
        )}
        {open && p.changedSinceProposed && (
          <p className="flex items-start gap-1 rounded-md border border-magic-red bg-magic-red/10 p-2 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 flex-shrink-0 text-magic-red" />
            The pin changed since this was proposed: accepting will be refused.
          </p>
        )}
        <p className="text-sm">{p.reason}</p>
        <EvidenceList items={p.evidence} />

        {p.deferUntil && p.status === 'DEFERRED' && <p className="text-sm text-muted-foreground">Deferred until {p.deferUntil.slice(0, 10)}</p>}
        {p.reviewedAt && (
          <p className="text-sm text-muted-foreground">
            {STATUS_LABELS[p.status]} {new Date(p.reviewedAt).toLocaleString()}
            {p.reviewedBy ? ` by ${p.reviewedBy}` : ''}
            {p.status === 'ACCEPTED' && ` (was ${show(field, p.appliedBefore)}, now ${show(field, p.appliedAfter)})`}
          </p>
        )}
        {p.reviewNotes && (
          <p className="whitespace-pre-line break-words text-sm">
            <span className="font-semibold">Note:</span> {p.reviewNotes}
          </p>
        )}
        {open && p.pin && <Decide p={p} onDone={onDone} />}
      </CardContent>
    </Card>
  );
}

const today = () => new Date().toISOString().slice(0, 10);

function ManualProposalForm({ onDone }: { onDone: () => void }) {
  const [form, setForm] = useState({
    pinId: '',
    field: 'releaseYear' as Field,
    value: '',
    confidence: 'MEDIUM' as Confidence,
    title: '',
    url: '',
    excerpt: '',
    publishedAt: '',
    accessedAt: today(),
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const value = (): Value => {
    if (form.field === 'releaseYear' || form.field === 'editionSize') return Number(form.value);
    if (form.field === 'isLimitedEdition') return form.value === 'true';
    if (form.field === 'releaseDate') return form.value ? new Date(`${form.value}T00:00:00Z`).toISOString() : '';
    return form.value;
  };
  const submit = async () => {
    setBusy(true);
    try {
      await send('/api/research/proposals', {
        pinId: form.pinId.trim(),
        field: form.field,
        value: value(),
        confidence: form.confidence,
        citation: {
          title: form.title,
          url: form.url,
          excerpt: form.excerpt,
          publishedAt: form.publishedAt ? new Date(`${form.publishedAt}T00:00:00Z`).toISOString() : null,
          accessedAt: new Date(`${form.accessedAt}T00:00:00Z`).toISOString(),
        },
      });
      toast.success('Proposal added to the queue');
      onDone();
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Could not add the proposal');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-lg">Propose a value with a citation</CardTitle>
        <CardDescription>The citation is stored as you type it; the site never opens the link. It goes into the queue like any other proposal.</CardDescription>
      </CardHeader>
      <CardContent className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="rp-pin">Pin id</Label>
          <Input id="rp-pin" value={form.pinId} onChange={(e) => set('pinId', e.target.value)} placeholder="From the pin's address: /pins/<id>" />
        </div>
        <div className="space-y-1">
          <Label htmlFor="rp-field">Field</Label>
          <select id="rp-field" className={`${selectClass} w-full`} value={form.field} onChange={(e) => setForm((f) => ({ ...f, field: e.target.value as Field, value: '' }))}>
            {FIELDS.map((f) => (
              <option key={f} value={f}>
                {FIELD_LABELS[f]}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="rp-value">Proposed value</Label>
          {form.field === 'isLimitedEdition' ? (
            <select id="rp-value" className={`${selectClass} w-full`} value={form.value} onChange={(e) => set('value', e.target.value)}>
              <option value="">Choose…</option>
              <option value="true">Yes</option>
              <option value="false">No</option>
            </select>
          ) : form.field === 'description' || form.field === 'backstampText' ? (
            <Textarea id="rp-value" rows={3} value={form.value} onChange={(e) => set('value', e.target.value)} />
          ) : (
            <Input
              id="rp-value"
              type={form.field === 'releaseDate' ? 'date' : form.field === 'manufacturer' ? 'text' : 'number'}
              value={form.value}
              onChange={(e) => set('value', e.target.value)}
            />
          )}
        </div>
        <div className="space-y-1">
          <Label htmlFor="rp-title">Source title</Label>
          <Input id="rp-title" maxLength={300} value={form.title} onChange={(e) => set('title', e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="rp-url">Source URL</Label>
          <Input id="rp-url" type="url" maxLength={2000} value={form.url} onChange={(e) => set('url', e.target.value)} placeholder="https://…" />
        </div>
        <div className="space-y-1 sm:col-span-2">
          <Label htmlFor="rp-excerpt">What the source says (up to 1,000 characters)</Label>
          <Textarea id="rp-excerpt" rows={3} maxLength={1000} value={form.excerpt} onChange={(e) => set('excerpt', e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="rp-published">Published (if known)</Label>
          <Input id="rp-published" type="date" value={form.publishedAt} onChange={(e) => set('publishedAt', e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="rp-accessed">Accessed</Label>
          <Input id="rp-accessed" type="date" value={form.accessedAt} onChange={(e) => set('accessedAt', e.target.value)} />
        </div>
        <div className="space-y-1">
          <Label htmlFor="rp-confidence">Confidence</Label>
          <select id="rp-confidence" className={`${selectClass} w-full`} value={form.confidence} onChange={(e) => set('confidence', e.target.value)}>
            <option value="LOW">Low</option>
            <option value="MEDIUM">Medium</option>
            <option value="HIGH">High</option>
          </select>
        </div>
        <div className="flex items-end">
          <Button disabled={busy} onClick={submit}>
            {busy ? 'Saving…' : 'Add proposal'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

export function ResearchTab() {
  const queryClient = useQueryClient();
  const [status, setStatus] = useState<Status>('PENDING');
  const [field, setField] = useState<Field | ''>('');
  const [confidence, setConfidence] = useState<Confidence | ''>('');
  const [pinId, setPinId] = useState('');
  const [adding, setAdding] = useState(false);

  const filters = { status, field, confidence, pinId: pinId.trim() };
  const { data, isError, fetchNextPage, hasNextPage, isFetchingNextPage } = useInfiniteQuery<ProposalPage>({
    queryKey: ['research', 'proposals', filters],
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam }) => {
      const qs = new URLSearchParams({ status });
      if (field) qs.set('field', field);
      if (confidence) qs.set('confidence', confidence);
      if (filters.pinId) qs.set('pinId', filters.pinId);
      if (pageParam) qs.set('cursor', pageParam as string);
      const res = await fetch(`/api/research/proposals?${qs}`);
      if (!res.ok) throw new Error('Failed to load proposals');
      return res.json();
    },
    getNextPageParam: (last) => last.nextCursor,
  });
  const refresh = () => queryClient.invalidateQueries({ queryKey: ['research'] });
  const counts = data?.pages[0]?.counts;
  const list = isError ? [] : data ? data.pages.flatMap((p) => p.proposals) : null;

  return (
    <div className="space-y-4">
      <SummaryCard onRan={refresh} />

      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-wrap gap-1" role="group" aria-label="Which proposals">
          {(Object.keys(STATUS_LABELS) as Status[]).map((s) => (
            <Button key={s} size="sm" variant={status === s ? 'secondary' : 'ghost'} aria-pressed={status === s} onClick={() => setStatus(s)}>
              {STATUS_LABELS[s]}
              {counts && <span className="ml-1 opacity-70">({counts[s]})</span>}
            </Button>
          ))}
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-2">
        <select aria-label="Field" className={selectClass} value={field} onChange={(e) => setField(e.target.value as Field | '')}>
          <option value="">All fields</option>
          {FIELDS.map((f) => (
            <option key={f} value={f}>
              {FIELD_LABELS[f]}
            </option>
          ))}
        </select>
        <select aria-label="Confidence" className={selectClass} value={confidence} onChange={(e) => setConfidence(e.target.value as Confidence | '')}>
          <option value="">Any confidence</option>
          <option value="HIGH">High</option>
          <option value="MEDIUM">Medium</option>
          <option value="LOW">Low</option>
        </select>
        <Input aria-label="Pin id" className="h-9 w-56" placeholder="Pin id" value={pinId} onChange={(e) => setPinId(e.target.value)} />
        <Button size="sm" variant="outline" onClick={() => setAdding((a) => !a)}>
          <Plus className="mr-1 h-4 w-4" />
          {adding ? 'Close' : 'Propose with a citation'}
        </Button>
      </div>
      {adding && (
        <ManualProposalForm
          onDone={() => {
            setAdding(false);
            refresh();
          }}
        />
      )}

      {isError && <p className="text-sm text-magic-red">Could not load proposals. Reload the page to try again.</p>}
      {list === null ? (
        <Skeleton className="h-48 w-full" />
      ) : list.length === 0 ? (
        !isError && (
          <Card>
            <CardContent className="py-12 text-center text-muted-foreground">No {STATUS_LABELS[status].toLowerCase()} proposals.</CardContent>
          </Card>
        )
      ) : (
        <>
          {list.map((p) => (
            <ProposalCard key={p.id} p={p} onDone={refresh} />
          ))}
          {hasNextPage && (
            <Button variant="outline" disabled={isFetchingNextPage} onClick={() => fetchNextPage()}>
              {isFetchingNextPage ? 'Loading…' : 'Show more'}
            </Button>
          )}
        </>
      )}
    </div>
  );
}
