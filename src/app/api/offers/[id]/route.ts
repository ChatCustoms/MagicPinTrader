// GET   /api/offers/[id] - one offer with its messages (the two traders only)
// PATCH /api/offers/[id] - { action: ACCEPT | DECLINE | CANCEL | CONFIRM }

import { NextRequest, NextResponse, after } from 'next/server';
import { auth } from '@/lib/auth';
import { logError } from '@/lib/log';
import { deleteFilesLater } from '@/lib/cloudinary-cleanup';
import { alertOfferAccepted } from '@/lib/trade-alerts';
import { actOnOffer, getOffer, offerActionSchema, OfferError } from '@/lib/trade-offers';

type RouteParams = { params: Promise<{ id: string }> };

export async function GET(_req: NextRequest, { params }: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await params;
    return NextResponse.json(await getOffer(session.user.id, id));
  } catch (error) {
    if (error instanceof OfferError) return NextResponse.json({ error: error.message }, { status: error.status });
    logError('Error fetching offer', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    const { id } = await params;
    const parsed = offerActionSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) return NextResponse.json({ error: 'Invalid action' }, { status: 400 });

    const { removedPhotos } = await actOnOffer(session.user.id, id, parsed.data.action);
    // Photos of copies that changed hands and are no longer used
    deleteFilesLater(removedPhotos);
    if (parsed.data.action === 'ACCEPT') after(() => alertOfferAccepted(id));
    return NextResponse.json({ ok: true });
  } catch (error) {
    if (error instanceof OfferError) return NextResponse.json({ error: error.message }, { status: error.status });
    logError('Error updating offer', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
