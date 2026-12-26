// getClientIp: the address per-IP rate limits count against. Only Vercel's
// own X-Forwarded-For (one valid IP) is trusted, and only on Vercel; any
// other header, or any header anywhere else, is ignored, so a client can't
// choose the address it is counted under.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getClientIp, UNKNOWN_CLIENT } from '@/lib/rate-limit';

const ip = (headers: Record<string, string>) => getClientIp(new Headers(headers));

afterEach(() => {
  vi.unstubAllEnvs();
});

describe('on Vercel', () => {
  it("uses the client address Vercel puts in X-Forwarded-For", () => {
    vi.stubEnv('VERCEL', '1');
    expect(ip({ 'x-forwarded-for': '203.0.113.7' })).toBe('203.0.113.7');
    expect(ip({ 'x-forwarded-for': ' 2001:db8::1 ' })).toBe('2001:db8::1');
  });

  it('treats several values as untrusted (Vercel sends exactly one)', () => {
    vi.stubEnv('VERCEL', '1');
    expect(ip({ 'x-forwarded-for': '198.51.100.1, 203.0.113.7' })).toBe(UNKNOWN_CLIENT);
    expect(ip({ 'x-forwarded-for': '203.0.113.7,' })).toBe(UNKNOWN_CLIENT);
  });

  it('ignores x-real-ip and other headers a client could set', () => {
    vi.stubEnv('VERCEL', '1');
    expect(ip({ 'x-real-ip': '198.51.100.9' })).toBe(UNKNOWN_CLIENT);
    expect(ip({ 'x-forwarded-for': '203.0.113.7', 'x-real-ip': '198.51.100.9' })).toBe('203.0.113.7');
    expect(ip({ 'true-client-ip': '198.51.100.9', 'cf-connecting-ip': '198.51.100.9', 'x-vercel-forwarded-for': '198.51.100.9' })).toBe(UNKNOWN_CLIENT);
  });

  it('treats anything that is not an IP address as untrusted', () => {
    vi.stubEnv('VERCEL', '1');
    for (const bad of ['not-an-ip', '203.0.113.256', '203.0.113.7:443', 'unknown', '']) {
      expect(ip({ 'x-forwarded-for': bad }), bad).toBe(UNKNOWN_CLIENT);
    }
  });

  it('falls back to the shared bucket when no address is given', () => {
    vi.stubEnv('VERCEL', '1');
    expect(ip({})).toBe(UNKNOWN_CLIENT);
  });

  it("requires VERCEL to be exactly '1'", () => {
    vi.stubEnv('VERCEL', 'true');
    expect(ip({ 'x-forwarded-for': '203.0.113.7' })).toBe(UNKNOWN_CLIENT);
  });
});

describe('anywhere else (local development, tests, other hosts)', () => {
  it('ignores every forwarding header', () => {
    vi.stubEnv('VERCEL', '');
    expect(ip({ 'x-forwarded-for': '203.0.113.7' })).toBe(UNKNOWN_CLIENT);
    expect(ip({ 'x-real-ip': '203.0.113.7' })).toBe(UNKNOWN_CLIENT);
    expect(ip({})).toBe(UNKNOWN_CLIENT);
  });

  it('gives a client that rotates spoofed headers no fresh address', () => {
    vi.stubEnv('VERCEL', '');
    const keys = new Set(
      Array.from({ length: 50 }, (_, i) => ip({ 'x-forwarded-for': `198.51.100.${i}`, 'x-real-ip': `203.0.113.${i}` }))
    );
    expect([...keys]).toEqual([UNKNOWN_CLIENT]);
  });

  it('does the same in a production build that is not on Vercel, and warns once', () => {
    vi.stubEnv('VERCEL', '');
    vi.stubEnv('NODE_ENV', 'production');
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(ip({ 'x-forwarded-for': '203.0.113.7' })).toBe(UNKNOWN_CLIENT);
    expect(ip({ 'x-forwarded-for': '203.0.113.8' })).toBe(UNKNOWN_CLIENT);
    expect(warn).toHaveBeenCalledTimes(1);
    warn.mockRestore();
  });
});
