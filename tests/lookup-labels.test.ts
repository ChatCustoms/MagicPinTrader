// Characters, franchises and tags are shared catalog labels: only staff may
// add them, names are trimmed and bounded, and a name that exists (ignoring
// case) returns the existing entry.
import { describe, expect, it } from 'vitest';
import { randomUUID } from 'crypto';
import { NextRequest } from 'next/server';
import { POST as createCharacter } from '@/app/api/lookup/characters/route';
import { POST as createFranchise } from '@/app/api/lookup/franchises/route';
import { POST as createTag } from '@/app/api/lookup/tags/route';
import { prisma } from '@/lib/prisma';
import { makeUser, request, signInAs } from './helpers';

type Row = { id?: string; name: string; createdAt: Date };

const routes = [
  {
    kind: 'character',
    post: createCharacter,
    count: (name: string) => prisma.character.count({ where: { name: { equals: name, mode: 'insensitive' } } }),
    seed: (data: Row) => prisma.character.create({ data }),
  },
  {
    kind: 'franchise',
    post: createFranchise,
    count: (name: string) => prisma.franchise.count({ where: { name: { equals: name, mode: 'insensitive' } } }),
    seed: (data: Row) => prisma.franchise.create({ data }),
  },
  {
    kind: 'tag',
    post: createTag,
    count: (name: string) => prisma.tag.count({ where: { name: { equals: name, mode: 'insensitive' } } }),
    seed: (data: Row) => prisma.tag.create({ data }),
  },
] as const;

async function send(post: (req: NextRequest) => Promise<Response>, body: unknown) {
  const res = await post(request('/api/lookup/x', { method: 'POST', body }));
  return { status: res.status, json: await res.json() };
}

describe.each(routes)('POST /api/lookup ($kind)', async ({ post, count, seed }) => {
  const user = await makeUser();
  const moderator = await makeUser('MODERATOR');
  const name = () => `Label ${randomUUID().slice(0, 8)}`;

  it('refuses signed-out visitors and collectors, creating nothing', async () => {
    const n = name();
    signInAs(null);
    expect((await send(post, { name: n })).status).toBe(401);
    signInAs(user);
    expect((await send(post, { name: n })).status).toBe(403);
    expect(await count(n)).toBe(0);
  });

  it('lets staff add one, trimmed', async () => {
    const n = name();
    signInAs(moderator);
    const { status, json } = await send(post, { name: `  ${n}  ` });
    expect(status).toBe(201);
    expect(json.name).toBe(n);
  });

  it('returns the existing entry for the same name in another case', async () => {
    const n = name();
    signInAs(moderator);
    const first = await send(post, { name: n });
    const again = await send(post, { name: n.toUpperCase() });
    expect(again.status).toBe(200);
    expect(again.json.id).toBe(first.json.id);
    expect(await count(n)).toBe(1);
  });

  it('with case-only duplicates already there, always returns the oldest and adds none', async () => {
    const base = `Stitch${randomUUID().slice(0, 8)}`;
    // Inserted newest-first, so insertion order can't pass for "oldest"
    await seed({ name: base.toUpperCase(), createdAt: new Date('2020-01-03') });
    await seed({ name: base, createdAt: new Date('2020-01-02') });
    const oldest = await seed({ name: base.toLowerCase(), createdAt: new Date('2020-01-01') });
    signInAs(moderator);
    for (const asked of [base, base.toUpperCase(), base.toLowerCase(), `  ${base}  `]) {
      const { status, json } = await send(post, { name: asked });
      expect(status).toBe(200);
      expect(json.id).toBe(oldest.id);
    }
    expect(await count(base)).toBe(3);
  });

  it('breaks a tie on creation time by id', async () => {
    const t = randomUUID().slice(0, 8);
    const base = `Tie${t}`;
    const at = new Date('2020-02-01');
    await seed({ id: `zz-${t}`, name: base.toUpperCase(), createdAt: at });
    const first = await seed({ id: `aa-${t}`, name: base.toLowerCase(), createdAt: at });
    signInAs(moderator);
    const { status, json } = await send(post, { name: base });
    expect(status).toBe(200);
    expect(json.id).toBe(first.id);
    expect(await count(base)).toBe(2);
  });

  it('rejects empty, overlong and malformed names', async () => {
    signInAs(moderator);
    expect((await send(post, { name: '   ' })).status).toBe(400);
    expect((await send(post, { name: 'x'.repeat(101) })).status).toBe(400);
    expect((await send(post, {})).status).toBe(400);
    const res = await post(new NextRequest(new URL('/api/lookup/x', 'http://localhost'), { method: 'POST', body: '{not json' }));
    expect(res.status).toBe(400);
  });
});
