// Data for the public set pages (/community), which anyone can open without
// signing in. Everything here is public by construction:
// - approved sets only;
// - approved pins only, never merged duplicates or anyone's pending pins;
// - only catalog fields: no pin submitter, no collection, wishlist or
//   ownership data, no moderation details, no account details (a set's
//   contributor appears by display name only).

import type { Prisma, SetCategory } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { SET_CATEGORY_KEYS } from '@/lib/set-categories';

export const PUBLIC_PIN_WHERE = { status: 'APPROVED', duplicateOfId: null } satisfies Prisma.PinWhereInput;
const PAGE_SIZE = 24;

export const COMMUNITY_SORTS = {
  recent: 'Newest',
  popular: 'Popular',
  name: 'Name A–Z',
  year: 'Release year',
  size: 'Most pins',
} as const;
export type CommunitySort = keyof typeof COMMUNITY_SORTS;

// Set sizes to filter by: number of public pins, from..to (inclusive)
export const COMMUNITY_SIZES = {
  small: { label: '1–10 pins', min: 1, max: 10 },
  medium: { label: '11–25 pins', min: 11, max: 25 },
  large: { label: '26+ pins', min: 26, max: Infinity },
} as const;
export type CommunitySize = keyof typeof COMMUNITY_SIZES;

export interface CommunityFilters {
  q: string;
  category: SetCategory | null;
  year: number | null;
  size: CommunitySize | null;
  sort: CommunitySort;
  page: number;
}

// Reads the page's query string; anything unexpected falls back to the default
export function parseCommunityFilters(sp: Record<string, string | string[] | undefined>): CommunityFilters {
  const one = (k: string) => {
    const v = sp[k];
    return (Array.isArray(v) ? v[0] : v)?.trim() ?? '';
  };
  const category = one('category');
  const year = Number(one('year'));
  const sort = one('sort');
  const size = one('size');
  const page = Number(one('page'));
  return {
    q: one('q').slice(0, 100),
    category: (SET_CATEGORY_KEYS as readonly string[]).includes(category) ? (category as SetCategory) : null,
    year: Number.isInteger(year) && year >= 1955 && year <= 2100 ? year : null,
    size: size in COMMUNITY_SIZES ? (size as CommunitySize) : null,
    sort: sort in COMMUNITY_SORTS ? (sort as CommunitySort) : 'recent',
    page: Number.isInteger(page) && page >= 1 && page <= 1000 ? page : 1,
  };
}

const firstPhoto = { take: 1, orderBy: { createdAt: 'asc' as const }, select: { url: true } };

// The fields a set card or header needs, plus what picks its cover
const setCardSelect = {
  id: true,
  name: true,
  year: true,
  category: true,
  notes: true,
  createdBy: { select: { name: true } },
  coverPin: { select: { status: true, duplicateOfId: true, photos: firstPhoto } },
  pins: {
    where: { pin: { ...PUBLIC_PIN_WHERE, photos: { some: {} } } },
    orderBy: { position: 'asc' as const },
    take: 1,
    select: { pin: { select: { photos: firstPhoto } } },
  },
  // followers: how many collectors have the set in My Sets (a number only)
  _count: { select: { pins: { where: { pin: PUBLIC_PIN_WHERE } }, followers: true } },
} satisfies Prisma.SetSelect;

type CardRow = Prisma.SetGetPayload<{ select: typeof setCardSelect }>;

export interface CommunitySetCard {
  id: string;
  name: string;
  year: number | null;
  category: SetCategory | null;
  description: string | null;
  contributor: string | null;
  coverUrl: string | null;
  pinCount: number;
  collectors: number;
}

function toCard(row: CardRow): CommunitySetCard {
  // The chosen cover, if it's a public pin with a photo; else the first such pin
  const cover = row.coverPin && row.coverPin.status === 'APPROVED' && !row.coverPin.duplicateOfId ? row.coverPin.photos[0]?.url : undefined;
  return {
    id: row.id,
    name: row.name,
    year: row.year,
    category: row.category,
    description: row.notes,
    contributor: row.createdBy?.name ?? null,
    coverUrl: cover ?? row.pins[0]?.pin.photos[0]?.url ?? null,
    pinCount: row._count.pins,
    collectors: row._count.followers,
  };
}

const ORDER: Record<CommunitySort, Prisma.SetOrderByWithRelationInput[]> = {
  recent: [{ moderatedAt: { sort: 'desc', nulls: 'last' } }, { createdAt: 'desc' }],
  popular: [{ followers: { _count: 'desc' } }, { name: 'asc' }],
  name: [{ name: 'asc' }],
  year: [{ year: { sort: 'desc', nulls: 'last' } }, { name: 'asc' }],
  size: [{ pins: { _count: 'desc' } }, { name: 'asc' }],
};

// Ids of the published sets with this many public pins
async function setsSized(size: CommunitySize) {
  const { min, max } = COMMUNITY_SIZES[size];
  const groups = await prisma.pinOnSet.groupBy({
    by: ['setId'],
    where: { set: { status: 'APPROVED' }, pin: PUBLIC_PIN_WHERE },
    _count: { pinId: true },
    having: { pinId: { _count: { gte: min, ...(Number.isFinite(max) && { lte: max }) } } },
  });
  return groups.map((g) => g.setId);
}

export async function listCommunitySets(f: CommunityFilters) {
  const where: Prisma.SetWhereInput = {
    status: 'APPROVED',
    ...(f.size && { id: { in: await setsSized(f.size) } }),
    ...(f.category && { category: f.category }),
    ...(f.year && { year: f.year }),
    // Search the set's name and description, and the names of its pins
    // (how a collector finds the sets with a given character)
    ...(f.q && {
      OR: [
        { name: { contains: f.q, mode: 'insensitive' } },
        { notes: { contains: f.q, mode: 'insensitive' } },
        { pins: { some: { pin: { ...PUBLIC_PIN_WHERE, title: { contains: f.q, mode: 'insensitive' } } } } },
      ],
    }),
  };

  const [rows, total, years, categories] = await Promise.all([
    prisma.set.findMany({ where, orderBy: ORDER[f.sort], skip: (f.page - 1) * PAGE_SIZE, take: PAGE_SIZE, select: setCardSelect }),
    prisma.set.count({ where }),
    prisma.set.findMany({ where: { status: 'APPROVED', year: { not: null } }, distinct: ['year'], orderBy: { year: 'desc' }, select: { year: true } }),
    prisma.set.findMany({ where: { status: 'APPROVED', category: { not: null } }, distinct: ['category'], select: { category: true } }),
  ]);

  return {
    sets: rows.map(toCard),
    total,
    pages: Math.max(1, Math.ceil(total / PAGE_SIZE)),
    // Only the options that would find something
    years: years.map((y) => y.year!),
    categories: categories.map((c) => c.category!),
  };
}

export interface CommunityPin {
  id: string;
  title: string;
  releaseYear: number | null;
  isLimitedEdition: boolean;
  editionSize: number | null;
  photoUrl: string | null;
}

// One approved set with its public pins in order; null if there is no such
// approved set (pending, rejected, archived and missing sets look the same)
export async function getCommunitySet(id: string) {
  const row = await prisma.set.findFirst({
    where: { id, status: 'APPROVED' },
    select: {
      ...setCardSelect,
      moderatedAt: true,
      createdAt: true,
    },
  });
  if (!row) return null;
  const links = await prisma.pinOnSet.findMany({
    where: { setId: id, pin: PUBLIC_PIN_WHERE },
    orderBy: [{ position: 'asc' }, { pin: { title: 'asc' } }],
    select: {
      pin: {
        select: { id: true, title: true, releaseYear: true, isLimitedEdition: true, editionSize: true, photos: firstPhoto },
      },
    },
  });
  return {
    ...toCard(row),
    publishedAt: row.moderatedAt ?? row.createdAt,
    pins: links.map(({ pin }): CommunityPin => ({
      id: pin.id,
      title: pin.title,
      releaseYear: pin.releaseYear,
      isLimitedEdition: pin.isLimitedEdition,
      editionSize: pin.editionSize,
      photoUrl: pin.photos[0]?.url ?? null,
    })),
  };
}

// Other published sets that share pins with this one, most shared first
// (at most 4): how a collector finds the related sets a pin belongs to
export async function relatedCommunitySets(setId: string, pinIds: string[]) {
  if (pinIds.length === 0) return [];
  const shared = await prisma.pinOnSet.groupBy({
    by: ['setId'],
    where: { pinId: { in: pinIds }, setId: { not: setId }, set: { status: 'APPROVED' } },
    _count: { _all: true },
    orderBy: [{ _count: { pinId: 'desc' } }, { setId: 'asc' }],
    take: 4,
  });
  if (shared.length === 0) return [];
  const rows = await prisma.set.findMany({ where: { id: { in: shared.map((s) => s.setId) }, status: 'APPROVED' }, select: setCardSelect });
  const byId = new Map(rows.map((r) => [r.id, r]));
  return shared.flatMap((s) => {
    const row = byId.get(s.setId);
    return row ? [{ ...toCard(row), sharedPins: s._count._all }] : [];
  });
}

// One signed-in viewer's own collection and wishlist for these pins (never
// anyone else's): pin id -> the kinds they hold
export async function myPinKinds(userId: string, pinIds: string[]) {
  const items = await prisma.collectionItem.findMany({
    where: { userId, pinId: { in: pinIds } },
    select: { pinId: true, kind: true },
  });
  const kinds: Record<string, ('OWNED' | 'WISHLIST')[]> = {};
  for (const i of items) (kinds[i.pinId] ??= []).push(i.kind);
  return kinds;
}
