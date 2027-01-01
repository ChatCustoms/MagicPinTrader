// Acquisition and conversion analytics (admin only). See
// docs/acquisition-analytics.md for the definitions.
//
// Only where an account came from is stored (UserAttribution, saved once at
// sign-up). Every milestone is read from records the app keeps anyway, so
// using the site writes nothing extra:
//   account_created           User.createdAt
//   email_verified            User.emailVerifiedAt
//   first_pin_added           earliest CollectionItem.createdAt (owned or wishlist)
//   first_collection_created  same as first_pin_added: a collection is just
//                             the user's pins, there is no separate record
//   first_trade_initiated     earliest TradeOffer sent that isn't a counter-offer
// Each is one value per user (a minimum or a single column), so nothing can
// be counted twice.

import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { logError } from '@/lib/log';
import { HEARD_FROM, classify, cleanHeardFrom, type Attribution, type Channel, type HeardFrom } from '@/lib/attribution';

// ============================================
// SAVING AT SIGN-UP
// ============================================

// Saves where a new account came from. The first record saved is kept:
// signing up again with the same unconfirmed address doesn't replace it.
// Never throws, so a problem here can't break registration.
export async function recordAttribution(userId: string, attribution: Attribution): Promise<boolean> {
  try {
    const { count } = await prisma.userAttribution.createMany({
      data: [{ userId, ...attribution }],
      skipDuplicates: true,
    });
    return count === 1;
  } catch (error) {
    logError('[ANALYTICS] Could not save sign-up attribution', error);
    return false;
  }
}

// ============================================
// REPORTING
// ============================================

export const RANGES = { '7d': 7, '30d': 30, '90d': 90, all: null } as const;
export type Range = keyof typeof RANGES;

export function parseRange(value: string | null): Range | null {
  return value !== null && Object.hasOwn(RANGES, value) ? (value as Range) : null;
}

// One account, as the report sees it: dates and counts only, no name or email.
// attribution null = no record (an account from before tracking began).
export type UserFacts = {
  createdAt: Date;
  emailVerifiedAt: Date | null;
  firstPinAt: Date | null;
  pinDays: number; // distinct days (UTC) on which the user added pins
  firstOfferAt: Date | null;
  attribution: Attribution | null;
};

type Counts = {
  registered: number;
  verified: number;
  addedPin: number;
  returning: number; // added pins on two or more different days
  initiatedTrade: number;
};

const zero = (): Counts => ({ registered: 0, verified: 0, addedPin: 0, returning: 0, initiatedTrade: 0 });

function add(c: Counts, u: UserFacts) {
  c.registered++;
  if (u.emailVerifiedAt) c.verified++;
  if (u.firstPinAt) c.addedPin++;
  if (u.pinDays >= 2) c.returning++;
  if (u.firstOfferAt) c.initiatedTrade++;
}

export const NOT_ANSWERED = 'not_answered';

export type AnalyticsReport = {
  range: Range;
  since: string | null;
  generatedAt: string;
  trackingSince: string | null; // first saved record: older accounts are "before tracking"
  staffExcluded: number;
  totals: Counts & { unverified: number };
  funnel: { key: string; label: string; users: number; note?: string }[];
  channels: Record<Channel, Counts>;
  sources: (Counts & { channel: Channel; source: string })[];
  campaigns: (Counts & { source: string; medium: string; campaign: string; content: string })[];
  // Tracked accounts only, by their answer (NOT_ANSWERED when they skipped it)
  heardFrom: (Counts & { answer: HeardFrom | typeof NOT_ANSWERED; label: string })[];
};

// Pure: turns per-user facts into the report (tested without a database)
export function summarize(
  users: UserFacts[],
  meta: { range: Range; since: Date | null; now: Date; trackingSince: Date | null; staffExcluded: number }
): AnalyticsReport {
  const totals = zero();
  const channels: Record<Channel, Counts> = { campaign: zero(), referral: zero(), none: zero(), unknown: zero() };
  const sources = new Map<string, Counts & { channel: Channel; source: string }>();
  const campaigns = new Map<string, Counts & { source: string; medium: string; campaign: string; content: string }>();
  const answers = new Map<string, Counts & { answer: HeardFrom | typeof NOT_ANSWERED; label: string }>();

  for (const u of users) {
    add(totals, u);
    const { channel, source } = classify(u.attribution);
    add(channels[channel], u);

    const sourceKey = `${channel}\u0000${source}`;
    if (!sources.has(sourceKey)) sources.set(sourceKey, { channel, source, ...zero() });
    add(sources.get(sourceKey)!, u);

    if (!u.attribution) continue;

    if (channel === 'campaign') {
      const row = {
        source,
        medium: u.attribution.utmMedium ?? '(none)',
        campaign: u.attribution.utmCampaign ?? '(none)',
        content: u.attribution.utmContent ?? '(none)',
      };
      const key = `${row.source}\u0000${row.medium}\u0000${row.campaign}\u0000${row.content}`;
      if (!campaigns.has(key)) campaigns.set(key, { ...row, ...zero() });
      add(campaigns.get(key)!, u);
    }

    const answer = u.attribution.heardFrom ?? NOT_ANSWERED;
    if (!answers.has(answer)) {
      answers.set(answer, { answer, label: answer === NOT_ANSWERED ? 'Didn’t answer' : HEARD_FROM[answer], ...zero() });
    }
    add(answers.get(answer)!, u);
  }

  const byRegistered = <T extends Counts>(name: (row: T) => string) => (a: T, b: T) =>
    b.registered - a.registered || b.verified - a.verified || name(a).localeCompare(name(b));

  return {
    range: meta.range,
    since: meta.since?.toISOString() ?? null,
    generatedAt: meta.now.toISOString(),
    trackingSince: meta.trackingSince?.toISOString() ?? null,
    staffExcluded: meta.staffExcluded,
    totals: { ...totals, unverified: totals.registered - totals.verified },
    funnel: [
      { key: 'account_created', label: 'Registered', users: totals.registered },
      { key: 'email_verified', label: 'Verified email', users: totals.verified },
      { key: 'first_pin_added', label: 'Added a first pin', users: totals.addedPin },
      {
        key: 'first_collection_created',
        label: 'Started a collection',
        users: totals.addedPin,
        note: 'Same as "Added a first pin": a collection is a user’s pins, with no separate record.',
      },
      { key: 'first_trade_initiated', label: 'Sent a first trade offer', users: totals.initiatedTrade },
    ],
    channels,
    sources: [...sources.values()].sort(byRegistered((r) => r.source)),
    campaigns: [...campaigns.values()].sort(byRegistered((r) => `${r.source} ${r.campaign} ${r.content}`)),
    heardFrom: [...answers.values()].sort(byRegistered((r) => r.label)),
  };
}

type FactRow = {
  createdAt: Date;
  emailVerifiedAt: Date | null;
  firstPinAt: Date | null;
  pinDays: number;
  firstOfferAt: Date | null;
  hasAttribution: boolean;
  referrerHost: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  heardFrom: string | null;
};

// The report for accounts registered in the range (a cohort: "of the people
// who signed up in the last 30 days, how many went on to..."). Regular users
// only: admin and moderator accounts would skew a small site's numbers.
export async function buildReport(range: Range, now = new Date()): Promise<AnalyticsReport> {
  const days = RANGES[range];
  const since = days === null ? null : new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  const inRange = since ? Prisma.sql`AND u."createdAt" >= ${since}` : Prisma.empty;

  const rows = await prisma.$queryRaw<FactRow[]>`
    SELECT
      u."createdAt",
      u."emailVerifiedAt",
      ci."firstPinAt",
      COALESCE(ci."pinDays", 0)::int AS "pinDays",
      o."firstOfferAt",
      (a."userId" IS NOT NULL) AS "hasAttribution",
      a."referrerHost", a."utmSource", a."utmMedium", a."utmCampaign", a."utmContent", a."heardFrom"
    FROM "User" u
    LEFT JOIN LATERAL (
      SELECT min(c."createdAt") AS "firstPinAt",
             count(DISTINCT c."createdAt"::date) AS "pinDays" -- stored as UTC
      FROM "CollectionItem" c WHERE c."userId" = u."id"
    ) ci ON true
    LEFT JOIN LATERAL (
      SELECT min(t."createdAt") AS "firstOfferAt"
      FROM "TradeOffer" t WHERE t."fromUserId" = u."id" AND t."counterOfId" IS NULL
    ) o ON true
    LEFT JOIN "UserAttribution" a ON a."userId" = u."id"
    WHERE u."role" = 'USER' ${inRange}`;

  const [staffExcluded, first] = await Promise.all([
    prisma.user.count({ where: { role: { not: 'USER' }, ...(since && { createdAt: { gte: since } }) } }),
    prisma.userAttribution.findFirst({ orderBy: { createdAt: 'asc' }, select: { createdAt: true } }),
  ]);

  const users: UserFacts[] = rows.map((r) => ({
    createdAt: r.createdAt,
    emailVerifiedAt: r.emailVerifiedAt,
    firstPinAt: r.firstPinAt,
    pinDays: Number(r.pinDays),
    firstOfferAt: r.firstOfferAt,
    attribution: r.hasAttribution
      ? {
          referrerHost: r.referrerHost,
          utmSource: r.utmSource,
          utmMedium: r.utmMedium,
          utmCampaign: r.utmCampaign,
          utmContent: r.utmContent,
          // A value no longer on the list reads as not answered
          heardFrom: cleanHeardFrom(r.heardFrom),
        }
      : null,
  }));

  return summarize(users, { range, since, now, trackingSince: first?.createdAt ?? null, staffExcluded });
}
