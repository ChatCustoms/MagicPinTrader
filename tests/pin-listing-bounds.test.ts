// The public pin list (home page, no sign-in) and the signed-in pin search
// are bounded: capped page sizes, a 400 for bad numbers, no merged-away
// pins, and rate limits.
import { describe, expect, it, vi } from 'vitest';
import { randomUUID } from 'crypto';
import { NextRequest } from 'next/server';
import { GET as publicPins } from '@/app/api/pins/public/route';
import { GET as searchPins } from '@/app/api/pins/search/route';
import { prisma } from '@/lib/prisma';
import { rateLimit } from '@/lib/rate-limit';
import { makeUser, request, signInAs } from './helpers';

async function json(res: Response) {
  return { status: res.status, body: await res.json() };
}

describe('pin list and search bounds', async () => {
  const submitter = await makeUser();
  // 60 approved pins sharing a unique word, plus one merged into the first
  const t = `bnd${randomUUID().slice(0, 8)}`;
  await prisma.pin.createMany({
    data: Array.from({ length: 60 }, (_, i) => ({ title: `${t} pin ${i}`, status: 'APPROVED' as const, createdById: submitter.id })),
  });
  const keep = await prisma.pin.findFirstOrThrow({ where: { title: `${t} pin 0` } });
  const merged = await prisma.pin.create({
    data: { title: `${t} merged copy`, status: 'APPROVED', createdById: submitter.id, duplicateOfId: keep.id },
  });

  const pub = (query: string) => publicPins(request(`/api/pins/public?search=${t}${query}`)).then(json);

  describe('GET /api/pins/public', () => {
    it('defaults to 12 and caps a larger limit at 48', async () => {
      const def = await pub('');
      expect(def.status).toBe(200);
      expect(def.body.pins).toHaveLength(12);
      const big = await pub('&limit=100000');
      expect(big.status).toBe(200);
      expect(big.body.pins).toHaveLength(48);
      expect(big.body.pagination).toMatchObject({ limit: 48, total: 60, totalPages: 2 });
    });

    it('answers 400 to a page or limit that is not a positive whole number', async () => {
      for (const q of ['&page=abc', '&page=0', '&page=-1', '&page=1.5', '&page=1001', '&limit=abc', '&limit=0', '&limit=2e3']) {
        expect((await pub(q)).status, q).toBe(400);
      }
      expect((await pub(`&page=2&limit=48`)).body.pins).toHaveLength(12);
    });

    it('answers 400 to an overlong search', async () => {
      const res = await publicPins(request(`/api/pins/public?search=${'x'.repeat(101)}`));
      expect(res.status).toBe(400);
    });

    it('leaves out merged-away pins', async () => {
      const all = await pub('&limit=48&page=1');
      const next = await pub('&limit=48&page=2');
      const ids = [...all.body.pins, ...next.body.pins].map((p: { id: string }) => p.id);
      expect(ids).toHaveLength(60);
      expect(ids).not.toContain(merged.id);
    });

    it('is rate-limited per client address (on Vercel), and forged headers pick no other address', async () => {
      vi.stubEnv('VERCEL', '1');
      const hex = () => Math.floor(Math.random() * 0xffff).toString(16);
      const blocked = `2001:db8::${hex()}:${hex()}`;
      const other = `2001:db8::${hex()}:${hex()}`;
      const get = (headers: Record<string, string>) =>
        publicPins(new NextRequest(new URL('/api/pins/public', 'http://localhost'), { headers }));
      for (let i = 0; i < 300; i++) await rateLimit('public-pins-ip', blocked, 300, 10 * 60);

      const res = await get({ 'x-forwarded-for': blocked });
      expect(res.status).toBe(429);
      expect(res.headers.get('Retry-After')).toBeTruthy();
      // x-real-ip can't move the request to another address
      expect((await get({ 'x-forwarded-for': blocked, 'x-real-ip': other })).status).toBe(429);
      // A different client address is counted separately
      expect((await get({ 'x-forwarded-for': other })).status).toBe(200);
      vi.unstubAllEnvs();
    });
  });

  describe('GET /api/pins/search', () => {
    const search = (query: string) => searchPins(request(`/api/pins/search?q=${t}${query}`)).then(json);

    it('is for signed-in users only', async () => {
      signInAs(null);
      expect((await search('')).status).toBe(401);
    });

    it('defaults to 10 and caps a larger limit at 20', async () => {
      signInAs(submitter);
      expect((await search('')).body.suggestions).toHaveLength(10);
      expect((await search('&limit=5000')).body.suggestions).toHaveLength(20);
      expect((await search('&limit=5')).body.suggestions).toHaveLength(5);
    });

    it('answers 400 to a limit that is not a positive whole number', async () => {
      signInAs(submitter);
      for (const q of ['&limit=abc', '&limit=0', '&limit=-3', '&limit=1.5']) {
        expect((await search(q)).status, q).toBe(400);
      }
    });

    it('leaves out merged-away pins', async () => {
      signInAs(submitter);
      const res = await searchPins(request(`/api/pins/search?q=${encodeURIComponent(`${t} merged`)}`)).then(json);
      expect(res.status).toBe(200);
      expect(res.body.suggestions).toHaveLength(0);
    });

    it('is rate-limited per user, whatever forwarding headers are sent', async () => {
      const user = await makeUser();
      for (let i = 0; i < 600; i++) await rateLimit('pin-search-user', user.id, 600, 60 * 60);
      signInAs(user);
      expect((await search('')).status).toBe(429);
      vi.stubEnv('VERCEL', '1');
      const spoofed = new NextRequest(new URL(`/api/pins/search?q=${t}`, 'http://localhost'), {
        headers: { 'x-forwarded-for': '198.51.100.77', 'x-real-ip': '198.51.100.78' },
      });
      expect((await searchPins(spoofed)).status).toBe(429);
      vi.unstubAllEnvs();
    });
  });
});
