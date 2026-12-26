// GET /api/users: staff only; emails and sign-up verification for admins
// only; 50 per page; search by name (and by email for admins).
import { describe, expect, it } from 'vitest';
import { randomUUID } from 'crypto';
import { GET as listUsers } from '@/app/api/users/route';
import { prisma } from '@/lib/prisma';
import { makeUser, request, signInAs } from './helpers';

async function get(query = '') {
  const res = await listUsers(request(`/api/users${query}`));
  return { status: res.status, json: await res.json() };
}

describe('GET /api/users', async () => {
  const admin = await makeUser('ADMIN');
  const moderator = await makeUser('MODERATOR');
  const user = await makeUser();
  // 55 users sharing a unique name tag, to test search and pages
  const t = `pg${randomUUID().slice(0, 8)}`;
  await prisma.user.createMany({
    data: Array.from({ length: 55 }, (_, i) => ({
      name: `Paged ${t} ${i}`,
      email: `paged-${t}-${i}@example.test`,
      hashedPassword: 'x',
    })),
  });

  it('is closed to signed-out visitors and collectors', async () => {
    signInAs(null);
    expect((await get()).status).toBe(401);
    signInAs(user);
    expect((await get()).status).toBe(403);
  });

  it('never gives moderators emails or verification status', async () => {
    signInAs(moderator);
    const { status, json } = await get();
    expect(status).toBe(200);
    expect(json.users.length).toBeGreaterThan(0);
    const raw = JSON.stringify(json);
    expect(raw).not.toContain('@example.test');
    for (const u of json.users) {
      expect(u).not.toHaveProperty('email');
      expect(u).not.toHaveProperty('emailVerifiedAt');
      expect(u).toHaveProperty('name');
      expect(u).toHaveProperty('role');
    }
  });

  it('gives admins emails and verification status', async () => {
    signInAs(admin);
    const { json } = await get(`?q=${t}`);
    expect(json.users[0]).toHaveProperty('email');
    expect(json.users[0]).toHaveProperty('emailVerifiedAt');
  });

  it('returns 50 per page with the total', async () => {
    signInAs(moderator);
    const first = await get(`?q=${t}`);
    expect(first.json.users).toHaveLength(50);
    expect(first.json.pagination).toEqual({ page: 1, limit: 50, total: 55, totalPages: 2 });
    const second = await get(`?q=${t}&page=2`);
    expect(second.json.users).toHaveLength(5);
    const ids = new Set([...first.json.users, ...second.json.users].map((u: { id: string }) => u.id));
    expect(ids.size).toBe(55);
  });

  it('treats a bad page number as page 1', async () => {
    signInAs(moderator);
    const { status, json } = await get(`?q=${t}&page=abc`);
    expect(status).toBe(200);
    expect(json.pagination.page).toBe(1);
  });

  it('searches emails for admins only', async () => {
    const byEmail = `?q=paged-${t}-7@`;
    signInAs(admin);
    expect((await get(byEmail)).json.pagination.total).toBe(1);
    signInAs(moderator);
    expect((await get(byEmail)).json.pagination.total).toBe(0);
  });
});
