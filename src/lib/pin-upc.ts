// Server-only. A UPC/SKU belongs to at most one pin (a unique column).
//
// The answer to a taken UPC/SKU is the same whoever holds it: one message,
// with the existing pin attached only when the caller may see it. It never
// says whether the holder is pending, rejected, merged or someone else's
// submission. Because the column is unique, a 409 still shows that the code
// is in use; nothing else about the other pin is revealed.

import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { canSeePin, type Viewer } from '@/lib/pin-access';

export const UPC_TAKEN = 'This UPC/SKU is already used by another pin';

// The 409 for a taken UPC/SKU, or null when it is free (or belongs to
// exceptPinId, the pin being edited)
export async function upcConflict(upcSku: string | null | undefined, viewer: Viewer, exceptPinId?: string) {
  if (!upcSku) return null;
  const existing = await prisma.pin.findUnique({
    where: { upcSku },
    select: { id: true, title: true, manufacturer: true, status: true, createdById: true, duplicateOfId: true },
  });
  if (!existing || existing.id === exceptPinId) return null;
  return upcTakenResponse(canSeePin(existing, viewer) ? existing : null);
}

// Also used when two requests race for the same code and the database's
// unique check is the one that catches it (nothing is named then)
export function upcTakenResponse(visible: { id: string; title: string; manufacturer: string | null } | null = null) {
  return NextResponse.json(
    {
      error: UPC_TAKEN,
      ...(visible && { existingPin: { id: visible.id, title: visible.title, manufacturer: visible.manufacturer } }),
    },
    { status: 409 }
  );
}

// A failed write was the UPC/SKU's unique check
export function isUpcUniqueViolation(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const e = error as { code?: unknown; meta?: { target?: unknown } };
  if (e.code !== 'P2002') return false;
  const target = e.meta?.target;
  return Array.isArray(target) ? target.includes('upcSku') : typeof target === 'string' && target.includes('upcSku');
}
