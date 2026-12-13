// POST /api/offers/[id]/messages - { body } add a message to an offer's thread

import { NextRequest, NextResponse, after } from 'next/server';
import { auth } from '@/lib/auth';
import { logError } from '@/lib/log';
import { rateLimit, tooManyRequests } from '@/lib/rate-limit';
import { alertNewMessage } from '@/lib/trade-alerts';
import { addMessage, messageSchema, OfferError } from '@/lib/trade-offers';

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth();
    if (!session?.user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

    // 60 messages an hour
    const limited = await rateLimit('message-user', session.user.id, 60, 60 * 60);
    if (!limited.ok) return tooManyRequests(limited.retryAfterSeconds);

    const parsed = messageSchema.safeParse(await req.json().catch(() => ({})));
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? 'Invalid message' }, { status: 400 });
    }
    const { id } = await params;
    const message = await addMessage(session.user.id, id, parsed.data.body);
    const me = session.user.id;
    after(() => alertNewMessage(id, me));
    return NextResponse.json(message, { status: 201 });
  } catch (error) {
    if (error instanceof OfferError) return NextResponse.json({ error: error.message }, { status: error.status });
    logError('Error sending offer message', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
