// Trade emails (server-only). Called with after() so the request isn't
// slowed down, and they never throw: failures are only logged.
//
//   - new offer or counter-offer   -> the person it was made to
//   - offer accepted               -> the person who made it
//   - new message on an offer      -> the other person, at most once a day
//                                     per offer (the site shows the rest)
//   - daily new matches (opt-in)   -> sendMatchDigests(), from the daily cron
//
// Only to confirmed addresses with "Email me about my trade offers" on
// (matches: "Daily email of new matches"). Emails show names and pin titles,
// never message text, emails or collection details.
//
// Resend's free plan allows 100 emails a day. Alerts are capped at 80 a day
// site-wide (leaving room for sign-up and password emails) and 20 a day to
// any one person; above that they are skipped (the site still shows them).

import { prisma } from '@/lib/prisma';
import { rateLimit } from '@/lib/rate-limit';
import { logError } from '@/lib/log';
import { appUrl, escapeHtml, sendTradeEmail } from '@/lib/email';

const DAY = 24 * 60 * 60;
const SITE_DAILY_CAP = 80;
const PER_PERSON_DAILY_CAP = 20;

type Recipient = { id: string; email: string; emailAlerts: boolean; emailVerifiedAt: Date | null };
const recipientSelect = { id: true, email: true, emailAlerts: true, emailVerifiedAt: true } as const;

async function withinCaps(userId: string) {
  if (!(await rateLimit('alert-to', userId, PER_PERSON_DAILY_CAP, DAY)).ok) return false;
  return (await rateLimit('alert-all', 'site', SITE_DAILY_CAP, DAY)).ok;
}

async function deliver(to: Recipient, ...email: Parameters<typeof sendTradeEmail> extends [string, ...infer R] ? R : never) {
  if (!to.emailVerifiedAt || !process.env.RESEND_API_KEY) return false;
  if (!(await withinCaps(to.id))) return false;
  await sendTradeEmail(to.email, ...email);
  return true;
}

const name = (n: string | null) => n?.trim() || 'A trader';
const list = (titles: string[]) => (titles.length ? titles.map((t) => `“${escapeHtml(t)}”`).join(', ') : 'nothing yet');

async function loadOffer(offerId: string) {
  return prisma.tradeOffer.findUnique({
    where: { id: offerId },
    select: {
      id: true,
      counterOfId: true,
      fromUser: { select: { ...recipientSelect, name: true } },
      toUser: { select: { ...recipientSelect, name: true } },
      items: { select: { side: true, pin: { select: { title: true } } } },
    },
  });
}

export async function alertNewOffer(offerId: string) {
  try {
    const offer = await loadOffer(offerId);
    if (!offer || !offer.toUser.emailAlerts) return;
    const from = name(offer.fromUser.name);
    const give = offer.items.filter((i) => i.side === 'GIVE').map((i) => i.pin.title);
    const get = offer.items.filter((i) => i.side === 'GET').map((i) => i.pin.title);
    const kind = offer.counterOfId ? 'counter-offer' : 'trade offer';
    await deliver(
      offer.toUser,
      `New ${kind} from ${from}`,
      `${escapeHtml(from)} sent you a ${kind}`,
      [`They'd give: ${list(give)}`, `They'd like: ${list(get)}`, 'Open the offer to accept, decline, counter or reply.'],
      { label: 'View offer', url: `${appUrl()}/trade/offers/${offer.id}` }
    );
  } catch (error) {
    logError('New offer email failed', error);
  }
}

export async function alertOfferAccepted(offerId: string) {
  try {
    const offer = await loadOffer(offerId);
    if (!offer || !offer.fromUser.emailAlerts) return;
    const to = name(offer.toUser.name);
    await deliver(
      offer.fromUser,
      `${to} accepted your offer`,
      `${escapeHtml(to)} accepted your offer`,
      [
        'Arrange the swap in the offer’s messages. Once you have each other’s pins, both tap “We traded” and your collections update.',
      ],
      { label: 'View offer', url: `${appUrl()}/trade/offers/${offer.id}` }
    );
  } catch (error) {
    logError('Offer accepted email failed', error);
  }
}

// At most one "new message" email per offer per person per day
export async function alertNewMessage(offerId: string, senderId: string) {
  try {
    const offer = await loadOffer(offerId);
    if (!offer) return;
    const toSender = offer.fromUser.id === senderId;
    const recipient = toSender ? offer.toUser : offer.fromUser;
    const sender = toSender ? offer.fromUser : offer.toUser;
    if (!recipient.emailAlerts) return;

    // Claim today's slot first, so two quick messages can't both email
    const field = toSender ? 'toMessageEmailAt' : 'fromMessageEmailAt';
    const cutoff = new Date(Date.now() - DAY * 1000);
    const claimed = await prisma.tradeOffer.updateMany({
      where: { id: offer.id, OR: [{ [field]: null }, { [field]: { lt: cutoff } }] },
      data: { [field]: new Date() },
    });
    if (claimed.count === 0) return;

    const from = name(sender.name);
    await deliver(
      recipient,
      `New message from ${from}`,
      `${escapeHtml(from)} sent you a message`,
      ['There’s a new message on your trade offer. Open it to read and reply.'],
      { label: 'Read message', url: `${appUrl()}/trade/offers/${offer.id}` }
    );
  } catch (error) {
    logError('New message email failed', error);
  }
}

// Daily: for each opted-in trader, listings posted since their last email
// of pins on their wishlist. Returns how many emails were sent.
export async function sendMatchDigests(): Promise<number> {
  let sent = 0;
  const now = new Date();
  const users = await prisma.user.findMany({
    where: { matchDigest: true, emailVerifiedAt: { not: null } },
    select: { ...recipientSelect, matchDigestSentAt: true },
    take: 500,
  });
  for (const user of users) {
    try {
      const since = user.matchDigestSentAt ?? new Date(now.getTime() - DAY * 1000);
      const listings = await prisma.tradeListing.findMany({
        where: {
          status: 'LISTED',
          createdAt: { gt: since },
          collectionItem: {
            userId: { not: user.id },
            pin: {
              status: 'APPROVED',
              duplicateOfId: null,
              collectionItems: { some: { userId: user.id, kind: 'WISHLIST' } },
            },
          },
        },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: { createdAt: true, collectionItem: { select: { pin: { select: { title: true } }, user: { select: { name: true } } } } },
      });
      // Next time, start after everything included here. (Not just "now":
      // the database rounds times to the millisecond, so a listing made as
      // this runs can be stamped a moment after `now`.)
      const nextSince = new Date(Math.max(now.getTime(), ...listings.map((l) => l.createdAt.getTime())));
      if (listings.length > 0) {
        const ok = await deliver(
          user,
          `${listings.length} new trade match${listings.length === 1 ? '' : 'es'}`,
          'New pins from your wishlist are up for trade',
          [
            listings
              .map((l) => `• “${escapeHtml(l.collectionItem.pin.title)}” listed by ${escapeHtml(name(l.collectionItem.user.name))}`)
              .join('<br>'),
          ],
          { label: 'See your matches', url: `${appUrl()}/trade` }
        );
        if (!ok) continue; // over today's cap: try again tomorrow from the same point
        sent++;
      }
      await prisma.user.update({ where: { id: user.id }, data: { matchDigestSentAt: nextSince } });
    } catch (error) {
      logError('Match digest email failed', error);
    }
  }
  return sent;
}
