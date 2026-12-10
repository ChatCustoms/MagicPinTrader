/**
 * ONE COLLECTION ITEM
 * - PATCH  /api/collection/[id]  update quantity, condition, notes, acquisition details
 * - DELETE /api/collection/[id]  remove from my collection (its trade listings go too)
 *
 * Only the owner can touch an item; anyone else gets the same 404 as a
 * missing item, so item ids reveal nothing.
 */
import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { updateCollectionItemSchema } from '@/lib/validations';
import { isOwnCloudinaryUrl } from '@/lib/cloudinary';
import { logError } from '@/lib/log';
import { deleteFilesLater } from '@/lib/cloudinary-cleanup';

interface RouteParams {
  params: Promise<{ id: string }>;
}

async function findOwnItem(id: string, userId: string) {
  const item = await prisma.collectionItem.findUnique({ where: { id } });
  return item && item.userId === userId ? item : null;
}

export async function PATCH(req: NextRequest, context: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await context.params;
    const before = await findOwnItem(id, session.user.id);
    if (!before) {
      return NextResponse.json({ error: 'Item not found' }, { status: 404 });
    }

    const validated = updateCollectionItemSchema.safeParse(await req.json());
    if (!validated.success) {
      return NextResponse.json(
        { error: 'Validation failed', details: validated.error.issues },
        { status: 400 }
      );
    }
    const data = validated.data;
    if (data.photoUrl && !isOwnCloudinaryUrl(data.photoUrl, session.user.id)) {
      return NextResponse.json({ error: 'Invalid photo URL' }, { status: 400 });
    }

    const item = await prisma.collectionItem.update({
      where: { id },
      data: {
        ...(data.quantity !== undefined && { quantity: data.quantity }),
        ...(data.condition !== undefined && { condition: data.condition }),
        ...(data.notes !== undefined && { notes: data.notes || null }),
        ...(data.photoUrl !== undefined && { photoUrl: data.photoUrl || null }),
        ...(data.source !== undefined && { source: data.source || null }),
        ...(data.location !== undefined && { location: data.location || null }),
        ...(data.acquiredAt !== undefined && {
          acquiredAt: data.acquiredAt ? new Date(data.acquiredAt) : null,
        }),
        ...(data.pricePaid !== undefined && { pricePaid: data.pricePaid }),
      },
    });
    if (before.photoUrl && before.photoUrl !== item.photoUrl) deleteFilesLater([before.photoUrl]);
    return NextResponse.json(item);
  } catch (error) {
    logError('Error updating collection item', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, context: RouteParams) {
  try {
    const session = await auth();
    if (!session?.user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
    const { id } = await context.params;
    const item = await findOwnItem(id, session.user.id);
    if (!item) {
      return NextResponse.json({ error: 'Item not found' }, { status: 404 });
    }

    await prisma.collectionItem.delete({ where: { id } });
    deleteFilesLater([item.photoUrl]);
    return NextResponse.json({ message: 'Removed from your collection' });
  } catch (error) {
    logError('Error deleting collection item', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
