// GET  /api/offers  - my trade offers (sent and received) + how many need me
// POST /api/offers  - make an offer (or counter-offer). Rules: src/lib/trade-offers.ts

import { NextRequest, NextResponse, after } from 'next/server';
import { auth } from '@/lib/auth';
import { logError } from '@/lib/log';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { alertNewOffer } from '@/lib/trade-alerts';
import { createOffer, createOfferSchema, listOffers, offersNeedingMe, OfferError } from '@/lib/trade-offers';

export async function GET() {
  try {
    const session = await auth();
    if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const [offers, needingMe] = await Promise.all([listOffers(session.user.id), offersNeedingMe(session.user.id)]);
    return NextResponse.json({ offers, needingMe });
  } catch (error) {
    logError('Error listing offers', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const session = await auth();
    if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    // 20 new offers a day
    const limited = await rateLimit('offer-user', session.user.id, 20, 24 * 60 * 60);
    if (!limited.ok) return tooManyRequests(limited.retryAfterSeconds);

    const parsed = createOfferSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid offer' }, { status: 400 });
    }
    const offer = await createOffer(session.user.id, parsed.data);
    after(() => alertNewOffer(offer.id));
    return NextResponse.json(offer, { status: 201 });
  } catch (error) {
    if (error instanceof OfferError) return NextResponse.json({ error: error.message }, { status: error.status });
    logError('Error creating offer', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
