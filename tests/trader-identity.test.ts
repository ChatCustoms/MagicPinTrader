// Traders as other traders see them (F16). Display names aren't unique, so
// beside the name every trade screen gets the month the trader joined and
// how many trades they've completed, and nothing more about the account.
import { describe, expect, it } from 'vitest';
import { GET as listListings } from '@/app/api/trade/route';
import { GET as tradeMatches } from '@/app/api/trade/matches/route';
import { GET as getPin } from '@/app/api/pins/[id]/route';
import { getOffer, listOffers } from '@/lib/trade-offers';
import { presentTrader, traderSelect } from '@/lib/trader';
import { traderDetails } from '@/lib/trader-format';
import { prisma } from '@/lib/prisma';
import { give, makePin, makeUser, params, request, signInAs } from './helpers';

const TRADER_KEYS = ['completedTrades', 'id', 'memberSince', 'name'];
const keysOf = (o: object) => Object.keys(o).sort();
const offerBetween = (fromUserId: string, toUserId: string, status: 'COMPLETED' | 'PENDING' | 'CANCELLED' | 'DECLINED') =>
  prisma.tradeOffer.create({
    data: { fromUserId, toUserId, status, ...(status === 'COMPLETED' && { completedAt: new Date() }) },
  });

describe('a trader\'s public details', async () => {
  // Two accounts with the same display name: an established trader and a
  // brand-new look-alike
  const name = `Pat ${Math.random().toString(36).slice(2, 7)}`;
  const established = await prisma.user.update({
    where: { id: (await makeUser()).id },
    data: { name, createdAt: new Date('2025-03-31T23:30:00Z') },
  });
  const lookalike = await prisma.user.update({ where: { id: (await makeUser()).id }, data: { name } });
  const partner = await makeUser();
  const viewer = await makeUser();

  // established: 3 completed trades (sent and received); other outcomes don't count
  await offerBetween(established.id, partner.id, 'COMPLETED');
  await offerBetween(partner.id, established.id, 'COMPLETED');
  await offerBetween(established.id, viewer.id, 'COMPLETED');
  await offerBetween(established.id, partner.id, 'PENDING');
  await offerBetween(partner.id, established.id, 'CANCELLED');
  await offerBetween(established.id, partner.id, 'DECLINED');

  const pin = await makePin(partner.id);
  for (const lister of [established, lookalike]) {
    const item = await give(lister.id, pin.id);
    await prisma.tradeListing.create({ data: { collectionItemId: item.id } });
  }

  const asSeen = async (id: string) =>
    presentTrader(await prisma.user.findUniqueOrThrow({ where: { id }, select: traderSelect }));

  it('counts completed trades on both sides, and only completed ones', async () => {
    expect((await asSeen(established.id)).completedTrades).toBe(3);
    expect((await asSeen(lookalike.id)).completedTrades).toBe(0);
  });

  it('gives the month joined only (UTC), never the exact time', async () => {
    expect((await asSeen(established.id)).memberSince).toBe('2025-03');
  });

  it('tells two traders with the same name apart on the listings page', async () => {
    signInAs(viewer);
    const { listings } = await (await listListings(request(`/api/trade?status=LISTED`))).json();
    const byLister = (id: string) => listings.find((l: { user: { id: string } }) => l.user.id === id).user;
    const a = byLister(established.id);
    const b = byLister(lookalike.id);

    expect(keysOf(a)).toEqual(TRADER_KEYS);
    expect(a).toEqual({ id: established.id, name, memberSince: '2025-03', completedTrades: 3 });
    expect(b.name).toBe(name);
    expect(b.completedTrades).toBe(0);
    expect(b.memberSince).not.toBe(a.memberSince);
    // No email or exact sign-up time anywhere in the listings
    const text = JSON.stringify(listings);
    expect(text).not.toContain(established.email);
    expect(text).not.toContain(established.createdAt.toISOString());
  });

  it('shows the same details for the lister on a pin\'s page', async () => {
    signInAs(viewer);
    const json = await (await getPin(request('/x'), params(pin.id))).json();
    const users = json.tradeListings.map((l: { user: object }) => l.user);
    for (const u of users) expect(keysOf(u)).toEqual(TRADER_KEYS);
    expect(users).toContainEqual({ id: established.id, name, memberSince: '2025-03', completedTrades: 3 });
  });

  it('shows both sides of an offer with these details', async () => {
    const offer = await offerBetween(viewer.id, established.id, 'PENDING');
    const seen = await getOffer(viewer.id, offer.id);
    expect(keysOf(seen.fromUser)).toEqual(TRADER_KEYS);
    expect(seen.toUser).toEqual({ id: established.id, name, memberSince: '2025-03', completedTrades: 3 });
    const listed = (await listOffers(viewer.id)).find((o) => o.id === offer.id)!;
    expect(listed.toUser.completedTrades).toBe(3);
    expect(JSON.stringify(listed)).not.toContain(established.email);
  });

  it('shows who wants your listed pin with these details (wishlists they share)', async () => {
    await prisma.user.update({ where: { id: viewer.id }, data: { shareWishlist: true } });
    await prisma.collectionItem.create({ data: { userId: viewer.id, pinId: pin.id, kind: 'WISHLIST', quantity: 1 } });
    signInAs(established);
    const matches = await (await tradeMatches()).json();
    const wanted = matches.wantWhatYouHave.find((m: { pin: { id: string } }) => m.pin.id === pin.id);
    expect(wanted.wantedBy).toHaveLength(1);
    expect(keysOf(wanted.wantedBy[0])).toEqual(TRADER_KEYS);
    expect(wanted.wantedBy[0]).toMatchObject({ id: viewer.id, completedTrades: 1 });
  });
});

describe('how the details read', () => {
  it('names the month and counts trades in words', () => {
    expect(traderDetails({ memberSince: '2025-03', completedTrades: 0 })).toMatch(/^joined .*2025 · no completed trades yet$/);
    expect(traderDetails({ memberSince: '2025-03', completedTrades: 1 })).toMatch(/· 1 completed trade$/);
    expect(traderDetails({ memberSince: '2025-03', completedTrades: 7 })).toMatch(/· 7 completed trades$/);
  });
});
