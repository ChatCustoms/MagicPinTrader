import { randomUUID } from 'crypto';
import { NextRequest } from 'next/server';
import { vi } from 'vitest';
import type { CollectionItemKind, PinStatus, SetStatus, UserRole } from '@prisma/client';
import { auth } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

const tag = () => randomUUID().slice(0, 8);

export async function makeUser(role: UserRole = 'USER') {
  const t = tag();
  return prisma.user.create({
    data: { name: `Test ${role} ${t}`, email: `test-${t}@example.test`, hashedPassword: 'x', role, emailVerifiedAt: new Date() },
  });
}

export async function makePin(createdById: string, status: PinStatus = 'APPROVED') {
  return prisma.pin.create({ data: { title: `Test pin ${tag()}`, status, createdById } });
}

export async function makeSet(opts: { status?: SetStatus; createdById?: string | null; name?: string; pinIds?: string[] } = {}) {
  return prisma.set.create({
    data: {
      name: opts.name ?? `Test set ${tag()}`,
      status: opts.status ?? 'APPROVED',
      createdById: opts.createdById ?? null,
      pins: { create: (opts.pinIds ?? []).map((pinId, i) => ({ pinId, position: i + 1 })) },
    },
  });
}

export async function give(userId: string, pinId: string, kind: CollectionItemKind = 'OWNED') {
  return prisma.collectionItem.create({ data: { userId, pinId, kind } });
}

// Who auth() says is signed in (null = signed out)
export function signInAs(user: { id: string; role: UserRole; name: string } | null) {
  vi.mocked(auth).mockResolvedValue(
    (user ? { user: { id: user.id, role: user.role, name: user.name }, expires: '2999-01-01' } : null) as never
  );
}

export function request(url: string, init?: { method?: string; body?: unknown }) {
  return new NextRequest(new URL(url, 'http://localhost'), {
    method: init?.method ?? 'GET',
    ...(init?.body !== undefined && { body: JSON.stringify(init.body), headers: { 'content-type': 'application/json' } }),
  });
}

export const params = (id: string) => ({ params: Promise.resolve({ id }) });
