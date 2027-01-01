// One published set, open to everyone: its details and every pin in order.
// Unpublished, archived and missing sets are all a plain 404.
import { cache } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { SignUpLink } from '@/components/navigation/sign-up-link';
import { notFound } from 'next/navigation';
import { ArrowLeft, Calendar, Layers, User, Users } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { PinImage } from '@/components/community/pin-image';
import { PinGrid } from '@/components/community/pin-grid';
import { SetCard, collectorsLabel } from '@/components/community/set-card';
import { ShareButton } from '@/components/community/share-button';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { MySetsButton } from '@/components/sets/my-sets-button';
import { getCommunitySet, myPinKinds, relatedCommunitySets } from '@/lib/community-sets';
import { SET_CATEGORIES } from '@/lib/set-categories';
import { setHistory } from '@/lib/set-history';

// What each history entry says happened (public entries plus the staff-only ones)
const HISTORY_LABEL: Record<string, string> = {
  SUBMITTED: 'Submitted for review',
  EDITED: 'Edited',
  APPROVED: 'Published',
  REJECTED: 'Rejected',
  NEEDS_REVISION: 'Sent back for changes',
  ARCHIVED: 'Archived',
  RESTORED: 'Restored',
  CORRECTION_ACCEPTED: 'Suggested fix accepted',
};

type Props = { params: Promise<{ id: string }> };

// One query shared by the page and its metadata
const loadSet = cache(getCommunitySet);

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const set = await loadSet((await params).id);
  if (!set) return { title: 'Set not found | MagicPinTrader' };
  const title = `${set.name}${set.year ? ` (${set.year})` : ''} | MagicPinTrader`;
  const description = `${set.pinCount} pin${set.pinCount !== 1 ? 's' : ''} in this set. ${set.description ?? ''}`.trim().slice(0, 200);
  return {
    title,
    description,
    openGraph: { title, description, type: 'website', ...(set.coverUrl && { images: [{ url: set.coverUrl }] }) },
    twitter: { card: set.coverUrl ? 'summary_large_image' : 'summary', title, description, ...(set.coverUrl && { images: [set.coverUrl] }) },
  };
}

export default async function CommunitySetPage({ params }: Props) {
  const { id } = await params;
  const [set, session] = await Promise.all([loadSet(id), auth()]);
  if (!set) notFound();
  const signedIn = Boolean(session?.user);
  const pinIds = set.pins.map((p) => p.id);
  const staff = Boolean(session?.user && session.user.role !== 'USER');
  const [related, inMySets, mine, history] = await Promise.all([
    relatedCommunitySets(set.id, pinIds),
    session?.user ? prisma.userSet.count({ where: { userId: session.user.id, setId: set.id } }).then((n) => n > 0) : false,
    // the viewer's own collection and wishlist only; undefined when signed out
    session?.user ? myPinKinds(session.user.id, pinIds) : undefined,
    // who made a change is shown to staff only; everyone sees what changed
    setHistory(set.id, { withActors: staff }),
  ]);

  return (
    <div className="space-y-6">
      <Button variant="ghost" asChild>
        <Link href="/community">
          <ArrowLeft className="mr-2 h-4 w-4" />
          All sets
        </Link>
      </Button>

      <div className="flex flex-col gap-6 sm:flex-row">
        <PinImage url={set.coverUrl} alt={set.name} className="aspect-square w-full flex-shrink-0 rounded-lg border sm:w-56" />
        <div className="min-w-0 flex-1 space-y-3">
          <h1 className="font-heading text-3xl font-bold text-primary sm:text-4xl">{set.name}</h1>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm text-muted-foreground">
            {set.year && (
              <span className="flex items-center gap-1">
                <Calendar className="h-4 w-4" />
                {set.year}
              </span>
            )}
            <span className="flex items-center gap-1">
              <Layers className="h-4 w-4" />
              {set.pinCount} pin{set.pinCount !== 1 ? 's' : ''}
            </span>
            {set.collectors > 0 && (
              <span className="flex items-center gap-1">
                <Users className="h-4 w-4" />
                {collectorsLabel(set.collectors)}
              </span>
            )}
            {set.category && <Badge variant="outline">{SET_CATEGORIES[set.category]}</Badge>}
            {set.contributor && (
              <span className="flex items-center gap-1">
                <User className="h-4 w-4" />
                Added by {set.contributor}
              </span>
            )}
          </div>
          {set.description && <p className="whitespace-pre-line text-muted-foreground">{set.description}</p>}
          <p className="text-xs text-muted-foreground">
            Added {set.publishedAt.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}
          </p>
          <div className="flex flex-wrap gap-2">
            {signedIn && <MySetsButton setId={set.id} inMySets={inMySets} />}
            {signedIn && (
              <Button asChild variant="outline">
                <Link href={session?.user?.role === 'USER' ? `/sets/${set.id}/suggest` : `/sets/${set.id}/edit`}>
                  {session?.user?.role === 'USER' ? 'Suggest a fix' : 'Edit set'}
                </Link>
              </Button>
            )}
            <ShareButton path={`/community/${set.id}`} title={set.name} label="Share this set" />
          </div>
          {!signedIn && (
            <p className="text-sm text-muted-foreground">
              <Link href={`/auth/signin?callbackUrl=${encodeURIComponent(`/community/${set.id}`)}`} className="font-semibold text-primary underline">
                Sign in
              </Link>{' '}
              or{' '}
              <SignUpLink className="font-semibold text-primary underline">
                create a free account
              </SignUpLink>{' '}
              to track which pins in this set you have.
            </p>
          )}
        </div>
      </div>

      {set.pins.length === 0 ? (
        <Card className="border-border bg-card">
          <CardContent className="py-12 text-center text-muted-foreground">No pins in this set yet.</CardContent>
        </Card>
      ) : (
        <PinGrid pins={set.pins} mine={mine} />
      )}

      {related.length > 0 && (
        <section className="space-y-3" aria-labelledby="related-sets">
          <h2 id="related-sets" className="font-heading text-2xl font-bold text-primary">
            Other sets with these pins
          </h2>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {related.map((r) => (
              <li key={r.id}>
                <SetCard set={r} note={`Shares ${r.sharedPins} pin${r.sharedPins !== 1 ? 's' : ''}`} />
              </li>
            ))}
          </ul>
        </section>
      )}

      {history.length > 0 && (
        <section aria-labelledby="set-history">
          <details className="rounded-lg border bg-card p-4">
            <summary className="cursor-pointer">
              <h2 id="set-history" className="inline font-heading text-xl font-bold text-primary">
                History
              </h2>
              <span className="ml-2 text-sm text-muted-foreground">
                {history.length} change{history.length !== 1 ? 's' : ''}
              </span>
            </summary>
            <ol className="mt-4 space-y-3">
              {history.map((h) => (
                <li key={h.id} className="border-l-2 border-primary/30 pl-3 text-sm">
                  <p>
                    <span className="font-semibold">{HISTORY_LABEL[h.kind] ?? h.kind}</span>
                    <span className="text-muted-foreground">
                      {' · '}
                      {h.at.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}
                      {h.creditTo && ` · suggested by ${h.creditTo}`}
                      {staff && 'actor' in h && h.actor && ` · by ${h.actor}`}
                    </span>
                  </p>
                  {h.details.length > 0 && (
                    <ul className="mt-1 list-disc pl-5 text-muted-foreground">
                      {h.details.map((d, i) => (
                        <li key={i}>{d}</li>
                      ))}
                    </ul>
                  )}
                </li>
              ))}
            </ol>
          </details>
        </section>
      )}
    </div>
  );
}
