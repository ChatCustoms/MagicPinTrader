// Sign-up attribution and the analytics summary: plain code, no database.
import { describe, expect, it } from 'vitest';
import {
  HEARD_FROM,
  attributionFromSignUpPage,
  classify,
  cleanHeardFrom,
  cleanTag,
  normalizeHost,
  parseAttribution,
  referrerHostOf,
  utmQuery,
  withUtm,
} from '@/lib/attribution';
import { NOT_ANSWERED, parseRange, summarize, type UserFacts } from '@/lib/acquisition-analytics';

const NOW = new Date('2026-12-31T12:00:00Z');
const SITE = 'https://magicpintrader.com';
const REGISTER = `${SITE}/auth/register`;

describe('UTM parameters on the sign-up page', () => {
  it('reads the four UTM tags from the register page address, lower case', () => {
    const a = attributionFromSignUpPage(
      `${REGISTER}?utm_source=Facebook&utm_medium=Social&utm_campaign=Dec%20Launch&utm_content=Group-A`,
      '',
      ''
    );
    expect(a).toEqual({
      referrerHost: null,
      utmSource: 'facebook',
      utmMedium: 'social',
      utmCampaign: 'dec launch',
      utmContent: 'group-a',
      heardFrom: null,
    });
  });

  it('ignores utm_term and everything else on the address', () => {
    const a = attributionFromSignUpPage(`${REGISTER}?utm_term=my+search&fbclid=abc123&token=secret`, '', '');
    expect(Object.values(a).every((v) => v === null)).toBe(true);
    expect(JSON.stringify(a)).not.toMatch(/search|abc123|secret/);
  });

  it('cleans tags: trims, collapses spaces, strips control characters, caps length', () => {
    expect(cleanTag('  a \n\t b  ')).toBe('a b');
    expect(cleanTag('x'.repeat(500))).toHaveLength(100);
    expect(cleanTag('')).toBeNull();
    expect(cleanTag('   ')).toBeNull();
    expect(cleanTag(42)).toBeNull();
    expect(cleanTag({ a: 1 })).toBeNull();
  });

  it('drops a tag that looks like an email address', () => {
    expect(cleanTag('someone@example.com')).toBeNull();
  });
});

describe('carrying UTM tags to the register page', () => {
  it('copies only the UTM tags of the current page onto the sign-up link', () => {
    expect(withUtm('/auth/register', '?utm_source=Reddit&utm_campaign=launch&fbclid=xyz&callbackUrl=%2Fpins')).toBe(
      '/auth/register?utm_source=reddit&utm_campaign=launch'
    );
  });

  it('leaves the link alone when the page has no tags', () => {
    expect(withUtm('/auth/register', '')).toBe('/auth/register');
    expect(withUtm('/auth/register', '?q=mickey')).toBe('/auth/register');
  });

  it('drops bad tag values instead of copying them', () => {
    expect(utmQuery('?utm_source=a%40b.com&utm_medium=%20%20')).toBe('');
  });

  it('keeps an existing query string on the link', () => {
    expect(withUtm('/auth/register?x=1', '?utm_source=a')).toBe('/auth/register?x=1&utm_source=a');
  });

  it('a tagged landing page survives the click to sign up', () => {
    const link = withUtm('/auth/register', '?utm_source=facebook-group&utm_content=post-3');
    const a = attributionFromSignUpPage(new URL(link, SITE).href, '', '');
    expect(a).toMatchObject({ utmSource: 'facebook-group', utmContent: 'post-3' });
  });
});

describe('referrer host names', () => {
  it('keeps only the host name of an outside referrer', () => {
    expect(referrerHostOf('https://www.reddit.com/r/DisneyPins/comments/abc?x=1', 'magicpintrader.com')).toBe('reddit.com');
    const a = attributionFromSignUpPage(REGISTER, 'https://www.reddit.com/r/DisneyPins/comments/abc', '');
    expect(a.referrerHost).toBe('reddit.com');
  });

  it('groups mobile and link-shim hosts with their site', () => {
    expect(normalizeHost('l.facebook.com')).toBe('facebook.com');
    expect(normalizeHost('m.facebook.com')).toBe('facebook.com');
    expect(normalizeHost('lm.facebook.com')).toBe('facebook.com');
    expect(normalizeHost('out.reddit.com')).toBe('reddit.com');
    expect(normalizeHost('www.google.co.uk')).toBe('google.com');
    expect(normalizeHost('google.de')).toBe('google.com');
    expect(normalizeHost('t.co')).toBe('x.com');
    expect(normalizeHost('WWW.Example.ORG.')).toBe('example.org');
    expect(normalizeHost('m.co')).toBe('m.co'); // a two-part name is kept whole
  });

  it('treats this site as no referrer', () => {
    expect(attributionFromSignUpPage(REGISTER, `${SITE}/community/abc`, '').referrerHost).toBeNull();
  });

  it('rejects things that are not host names', () => {
    expect(normalizeHost('not a host')).toBeNull();
    expect(normalizeHost('localhost')).toBeNull();
    expect(normalizeHost('<script>.com')).toBeNull();
    expect(referrerHostOf('garbage', 'magicpintrader.com')).toBeNull();
    expect(referrerHostOf(undefined, 'magicpintrader.com')).toBeNull();
  });
});

describe('the optional "How did you hear" answer', () => {
  it('accepts only the fixed choices', () => {
    for (const key of Object.keys(HEARD_FROM)) expect(cleanHeardFrom(key)).toBe(key);
    for (const bad of ['', 'Facebook', 'my friend Bob', 'constructor', '__proto__', 7, null, undefined, {}]) {
      expect(cleanHeardFrom(bad)).toBeNull();
    }
  });

  it('is sent with the rest of the sign-up attribution', () => {
    expect(attributionFromSignUpPage(REGISTER, '', 'park').heardFrom).toBe('park');
    expect(attributionFromSignUpPage('not a url', '', 'reddit')).toMatchObject({ heardFrom: 'reddit', utmSource: null });
  });
});

describe('legacy unknown, no tag or referrer, referral and campaign', () => {
  it('no record at all is an account from before tracking', () => {
    expect(classify(null)).toEqual({ channel: 'unknown', source: '(before tracking)' });
  });

  it('a record with no tag and no referrer is "none", not unknown', () => {
    expect(classify(attributionFromSignUpPage(REGISTER, '', ''))).toEqual({ channel: 'none', source: '(no tag or referrer)' });
    expect(classify(attributionFromSignUpPage(REGISTER, '', 'friend')).channel).toBe('none');
  });

  it('an outside referrer without tags is a referral', () => {
    expect(classify(attributionFromSignUpPage(REGISTER, 'https://l.facebook.com/l.php?u=x', ''))).toEqual({
      channel: 'referral',
      source: 'facebook.com',
    });
  });

  it('a utm_source wins over the referrer', () => {
    expect(classify(attributionFromSignUpPage(`${REGISTER}?utm_source=newsletter`, 'https://mail.google.com/', ''))).toEqual({
      channel: 'campaign',
      source: 'newsletter',
    });
  });

  it('a campaign tag without a source falls back to the referrer', () => {
    expect(classify({ referrerHost: 'reddit.com', utmSource: null, utmCampaign: 'launch' })).toEqual({
      channel: 'campaign',
      source: 'reddit.com',
    });
  });
});

describe('what the server accepts', () => {
  it('ignores anything that is not an object', () => {
    for (const raw of [undefined, null, 'x', 42, true, ['a']]) expect(parseAttribution(raw)).toBeNull();
  });

  it('cleans each field on its own and keeps only the known fields', () => {
    const a = parseAttribution({
      referrerHost: 'www.Reddit.com',
      utmSource: { evil: true },
      utmMedium: 'x'.repeat(1000),
      heardFrom: 'not-a-choice',
      landingPath: '/users/abc',
      firstVisitAt: '2026-12-30T00:00:00Z',
      utmTerm: 'search words',
      email: 'someone@example.com',
    });
    expect(a).toEqual({
      referrerHost: 'reddit.com',
      utmSource: null,
      utmMedium: 'x'.repeat(100),
      utmCampaign: null,
      utmContent: null,
      heardFrom: null,
    });
  });
});

describe('summary', () => {
  const none = { referrerHost: null, utmSource: null, utmMedium: null, utmCampaign: null, utmContent: null, heardFrom: null };
  const user = (over: Partial<UserFacts> = {}): UserFacts => ({
    createdAt: NOW,
    emailVerifiedAt: null,
    firstPinAt: null,
    pinDays: 0,
    firstOfferAt: null,
    attribution: null,
    ...over,
  });
  const meta = { range: 'all' as const, since: null, now: NOW, trackingSince: null, staffExcluded: 0 };
  const reddit = { ...none, referrerHost: 'reddit.com', heardFrom: 'reddit' as const };

  it('counts each user once per step, source, campaign and answer', () => {
    const r = summarize(
      [
        user({ attribution: reddit, emailVerifiedAt: NOW, firstPinAt: NOW, pinDays: 3, firstOfferAt: NOW }),
        user({ attribution: reddit, emailVerifiedAt: NOW }),
        user({
          attribution: { ...none, utmSource: 'fb-group', utmMedium: 'social', utmCampaign: 'launch', utmContent: 'post-1', heardFrom: 'facebook' },
          emailVerifiedAt: NOW,
          firstPinAt: NOW,
          pinDays: 1,
        }),
        user({ attribution: { ...none, heardFrom: 'friend' } }),
        user({ attribution: none }),
        user(), // before tracking
      ],
      meta
    );
    expect(r.totals).toEqual({ registered: 6, verified: 3, unverified: 3, addedPin: 2, returning: 1, initiatedTrade: 1 });
    expect(r.funnel.map((s) => [s.key, s.users])).toEqual([
      ['account_created', 6],
      ['email_verified', 3],
      ['first_pin_added', 2],
      ['first_collection_created', 2],
      ['first_trade_initiated', 1],
    ]);
    expect(r.channels.referral).toMatchObject({ registered: 2, verified: 2, addedPin: 1 });
    expect(r.channels.campaign).toMatchObject({ registered: 1, verified: 1 });
    expect(r.channels.none.registered).toBe(2);
    expect(r.channels.unknown.registered).toBe(1);
    expect(r.sources[0]).toMatchObject({ channel: 'referral', source: 'reddit.com', registered: 2, verified: 2 });
    expect(r.campaigns).toEqual([
      { source: 'fb-group', medium: 'social', campaign: 'launch', content: 'post-1', registered: 1, verified: 1, addedPin: 1, returning: 0, initiatedTrade: 0 },
    ]);
    // Answers: tracked accounts only (the legacy account isn't "didn't answer")
    expect(r.heardFrom.map((h) => [h.answer, h.registered])).toEqual([
      ['reddit', 2],
      ['facebook', 1], // ties: more verified first, then by label
      [NOT_ANSWERED, 1],
      ['friend', 1],
    ]);
    expect(r.heardFrom.find((h) => h.answer === 'reddit')?.label).toBe('Reddit');
  });

  it('is empty, not invented, when there are no users', () => {
    const r = summarize([], meta);
    expect(r.totals.registered).toBe(0);
    expect(r.sources).toEqual([]);
    expect(r.campaigns).toEqual([]);
    expect(r.heardFrom).toEqual([]);
  });

  it('accepts only the four ranges', () => {
    expect(['7d', '30d', '90d', 'all'].map(parseRange)).toEqual(['7d', '30d', '90d', 'all']);
    expect(parseRange('365d')).toBeNull();
    expect(parseRange('constructor')).toBeNull();
    expect(parseRange(null)).toBeNull();
  });
});
