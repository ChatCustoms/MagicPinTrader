'use client';

// Moderation page, Analytics tab (admins only): where sign-ups come from and
// how far they get. Counts from the database, for accounts registered in the
// chosen range; see docs/acquisition-analytics.md for the definitions.

import { useEffect, useState } from 'react';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { AnalyticsReport, Range } from '@/lib/acquisition-analytics';
import type { Channel } from '@/lib/attribution';

const RANGE_LABELS: Record<Range, string> = { '7d': 'Last 7 days', '30d': 'Last 30 days', '90d': 'Last 90 days', all: 'All time' };

const CHANNEL_LABELS: Record<Channel, string> = {
  campaign: 'Tagged links (UTM)',
  referral: 'Referred by another site',
  none: 'No tag or referrer',
  unknown: 'Before tracking (unknown)',
};

const pct = (n: number, of: number) => (of > 0 ? `${Math.round((n / of) * 100)}%` : '–');
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });

type Row = { registered: number; verified: number; addedPin: number; returning: number; initiatedTrade: number };

function CountCells({ row }: { row: Row }) {
  return (
    <>
      <TableCell className="text-right">{row.registered}</TableCell>
      <TableCell className="text-right">
        {row.verified} <span className="text-muted-foreground">({pct(row.verified, row.registered)})</span>
      </TableCell>
      <TableCell className="text-right">{row.addedPin}</TableCell>
      <TableCell className="text-right">{row.returning}</TableCell>
      <TableCell className="text-right">{row.initiatedTrade}</TableCell>
    </>
  );
}

function CountHeads() {
  return (
    <>
      <TableHead className="text-right">Registered</TableHead>
      <TableHead className="text-right">Verified</TableHead>
      <TableHead className="text-right">Added pins</TableHead>
      <TableHead className="text-right">Came back</TableHead>
      <TableHead className="text-right">Sent an offer</TableHead>
    </>
  );
}

export function AnalyticsTab() {
  const [range, setRange] = useState<Range>('30d');
  // The last answer, with the range it is for: another range shows as loading
  const [loaded, setLoaded] = useState<{ range: Range; report?: AnalyticsReport; error?: string } | null>(null);
  const report = loaded?.range === range ? (loaded.report ?? null) : null;
  const error = loaded?.range === range ? (loaded.error ?? null) : null;

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/admin/analytics?range=${range}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Could not load analytics');
        return data as AnalyticsReport;
      })
      .then((data) => !cancelled && setLoaded({ range, report: data }))
      .catch((e: Error) => !cancelled && setLoaded({ range, error: e.message }));
    return () => {
      cancelled = true;
    };
  }, [range]);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        {(Object.keys(RANGE_LABELS) as Range[]).map((r) => (
          <Button key={r} size="sm" variant={r === range ? 'default' : 'outline'} onClick={() => setRange(r)}>
            {RANGE_LABELS[r]}
          </Button>
        ))}
      </div>

      {error && <p className="text-sm text-red-600">{error}</p>}
      {!report && !error && <Skeleton className="h-64 w-full" />}

      {report && (
        <>
          <p className="text-sm text-muted-foreground">
            Accounts registered {report.since ? `since ${day(report.since)}` : 'at any time'}, regular users only
            {report.staffExcluded > 0 && ` (${report.staffExcluded} staff account${report.staffExcluded === 1 ? '' : 's'} left out)`}.{' '}
            {report.trackingSince
              ? `Sources are recorded for sign-ups since ${day(report.trackingSince)}; older accounts show as “Before tracking”.`
              : 'No sign-up has been recorded since tracking began, so every account shows as “Before tracking”.'}
          </p>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {[
              ['Registered', report.totals.registered],
              ['Verified', report.totals.verified],
              ['Unverified', report.totals.unverified],
              ['Added a pin', report.totals.addedPin],
              ['Sent a trade offer', report.totals.initiatedTrade],
            ].map(([label, value]) => (
              <Card key={label as string}>
                <CardContent className="p-4">
                  <div className="text-2xl font-bold">{value}</div>
                  <div className="text-sm text-muted-foreground">{label}</div>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card>
            <CardHeader>
              <CardTitle>Sign-up funnel</CardTitle>
              <CardDescription>Of the accounts registered in this range, how many reached each step (so far).</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {report.funnel.map((step) => (
                <div key={step.key}>
                  <div className="flex justify-between text-sm">
                    <span>{step.label}</span>
                    <span>
                      {step.users} <span className="text-muted-foreground">({pct(step.users, report.totals.registered)})</span>
                    </span>
                  </div>
                  <div className="mt-1 h-2 rounded bg-muted">
                    <div
                      className="h-2 rounded bg-magic-blue"
                      style={{ width: report.totals.registered ? `${(step.users / report.totals.registered) * 100}%` : 0 }}
                    />
                  </div>
                  {step.note && <p className="mt-1 text-xs text-muted-foreground">{step.note}</p>}
                </div>
              ))}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>How they found the site</CardTitle>
              <CardDescription>
                From the sign-up link and the referring site. “Came back” = added pins on two or more different days.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Channel</TableHead>
                    <CountHeads />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(Object.keys(CHANNEL_LABELS) as Channel[]).map((c) => (
                    <TableRow key={c}>
                      <TableCell>{CHANNEL_LABELS[c]}</TableCell>
                      <CountCells row={report.channels[c]} />
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>By source</CardTitle>
              <CardDescription>The utm_source tag if the sign-up link had one, otherwise the referring site.</CardDescription>
            </CardHeader>
            <CardContent>
              {report.sources.length === 0 ? (
                <p className="text-sm text-muted-foreground">No sign-ups in this range.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Source</TableHead>
                      <TableHead>Channel</TableHead>
                      <CountHeads />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.sources.map((s) => (
                      <TableRow key={`${s.channel}/${s.source}`}>
                        <TableCell className="font-medium break-all">{s.source}</TableCell>
                        <TableCell className="text-muted-foreground">{CHANNEL_LABELS[s.channel]}</TableCell>
                        <CountCells row={s} />
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>By campaign</CardTitle>
              <CardDescription>Sign-ups that came through a link with UTM tags.</CardDescription>
            </CardHeader>
            <CardContent>
              {report.campaigns.length === 0 ? (
                <p className="text-sm text-muted-foreground">No tagged links in this range.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Source</TableHead>
                      <TableHead>Medium</TableHead>
                      <TableHead>Campaign</TableHead>
                      <TableHead>Content</TableHead>
                      <CountHeads />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.campaigns.map((c) => (
                      <TableRow key={`${c.source}/${c.medium}/${c.campaign}/${c.content}`}>
                        <TableCell className="break-all">{c.source}</TableCell>
                        <TableCell className="break-all">{c.medium}</TableCell>
                        <TableCell className="break-all">{c.campaign}</TableCell>
                        <TableCell className="break-all">{c.content}</TableCell>
                        <CountCells row={c} />
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>How they heard about us</CardTitle>
              <CardDescription>
                The optional question on the sign-up form, for accounts registered since tracking began. Self-reported.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {report.heardFrom.length === 0 ? (
                <p className="text-sm text-muted-foreground">No tracked sign-ups in this range.</p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Answer</TableHead>
                      <CountHeads />
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.heardFrom.map((h) => (
                      <TableRow key={h.answer}>
                        <TableCell className={h.answer === 'not_answered' ? 'text-muted-foreground' : 'font-medium'}>{h.label}</TableCell>
                        <CountCells row={h} />
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  );
}
