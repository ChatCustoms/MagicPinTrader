// Sign-up attribution: where a new account came from, recorded only when
// someone registers. Nothing is stored in the visitor's browser (no cookie,
// no localStorage) and there is no visitor id or fingerprinting; visitors
// who don't register leave nothing behind.
//
// At sign-up the register form sends:
//   - the UTM tags on the register page's address. The site's own sign-up
//     buttons copy the tags from the page the visitor is on (withUtm), so a
//     tagged link to the home page or a set page still counts;
//   - the referring site's host name, if this visit came from another site
//     (document.referrer; only the host is kept);
//   - the answer to the optional "How did you hear about MagicPinTrader?"
//     question (a fixed list, no free text).
// The server re-checks all of it (parseAttribution): it is the visitor's own
// claim, so it is cleaned, shortened, and dropped field by field if bad. It
// only ever describes the account being created.
//
// Plain code shared by the browser and the server.

export const UTM_PARAMS = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content'] as const;

// The optional question's answers, in the order shown. Stored as the key.
export const HEARD_FROM = {
  facebook: 'Facebook',
  reddit: 'Reddit',
  instagram: 'Instagram',
  tiktok: 'TikTok',
  youtube: 'YouTube',
  search: 'Search engine',
  friend: 'Friend or family',
  park: 'At a park or trading event',
  other: 'Other',
  prefer_not_to_say: 'Prefer not to say',
} as const;
export type HeardFrom = keyof typeof HEARD_FROM;

export type Attribution = {
  referrerHost: string | null;
  utmSource: string | null;
  utmMedium: string | null;
  utmCampaign: string | null;
  utmContent: string | null;
  heardFrom: HeardFrom | null;
};

export const NO_ATTRIBUTION: Attribution = {
  referrerHost: null,
  utmSource: null,
  utmMedium: null,
  utmCampaign: null,
  utmContent: null,
  heardFrom: null,
};

const MAX_TAG = 100;
const MAX_HOST = 253;

// A UTM value: printable text, lower case, spaces collapsed, at most 100
// characters. Anything that looks like an email address is dropped, so a
// badly tagged link can't put one in the database.
export function cleanTag(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!text || text.includes('@')) return null;
  return text.slice(0, MAX_TAG);
}

// Common short and mobile names of the same site, so they group together
const HOST_ALIASES: Record<string, string> = {
  'fb.com': 'facebook.com',
  'fb.me': 'facebook.com',
  't.co': 'x.com',
  'twitter.com': 'x.com',
  'youtu.be': 'youtube.com',
  'pin.it': 'pinterest.com',
  'lnkd.in': 'linkedin.com',
};
const HOST_PREFIXES = /^(www\d*|m|l|lm|mobile|old|out|new)\./;

// A referring host name: lower case, without "www."/"m."/"l." and the like
// (so l.facebook.com and m.facebook.com are both facebook.com), and every
// Google country site as google.com. Not a host name: null.
export function normalizeHost(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  let host = value.trim().toLowerCase().replace(/\.$/, '');
  if (!host || host.length > MAX_HOST || !/^[a-z0-9.-]+$/.test(host) || !host.includes('.')) return null;
  while (HOST_PREFIXES.test(host) && host.split('.').length > 2) host = host.replace(HOST_PREFIXES, '');
  if (/^google\.[a-z]{2,3}(\.[a-z]{2})?$/.test(host)) return 'google.com';
  if (host.endsWith('.facebook.com')) return 'facebook.com';
  if (host.endsWith('.reddit.com')) return 'reddit.com';
  if (/(^|\.)pinterest\.[a-z.]+$/.test(host)) return 'pinterest.com';
  return HOST_ALIASES[host] ?? host;
}

// The host of a referrer URL, or null when there is none or it is this site
export function referrerHostOf(referrer: unknown, ownHost: string): string | null {
  if (typeof referrer !== 'string' || !referrer) return null;
  try {
    const url = new URL(referrer);
    if (url.host.toLowerCase() === ownHost.toLowerCase()) return null;
    return normalizeHost(url.hostname);
  } catch {
    return null;
  }
}

export function cleanHeardFrom(value: unknown): HeardFrom | null {
  return typeof value === 'string' && Object.hasOwn(HEARD_FROM, value) ? (value as HeardFrom) : null;
}

// Only the UTM tags of a query string, cleaned ("" when there are none).
// Other parameters (click ids such as fbclid, tokens) are never copied.
export function utmQuery(search: string): string {
  const from = new URLSearchParams(search);
  const kept = new URLSearchParams();
  for (const name of UTM_PARAMS) {
    const value = cleanTag(from.get(name));
    if (value) kept.set(name, value);
  }
  return kept.toString();
}

// A link that carries the current page's UTM tags along, e.g.
// withUtm('/auth/register', '?utm_source=reddit&fbclid=x') ->
// '/auth/register?utm_source=reddit'
export function withUtm(href: string, search: string): string {
  const query = utmQuery(search);
  if (!query) return href;
  return `${href}${href.includes('?') ? '&' : '?'}${query}`;
}

// What the register page sends: its own address's UTM tags, the referring
// site's host (if this visit came from another site) and the answer
export function attributionFromSignUpPage(href: string, referrer: string, heardFrom: unknown): Attribution {
  let url: URL | null = null;
  try {
    url = new URL(href);
  } catch {
    // keep the answer even if the address can't be read
  }
  const q = url?.searchParams;
  return {
    referrerHost: url ? referrerHostOf(referrer, url.host) : null,
    utmSource: cleanTag(q?.get('utm_source')),
    utmMedium: cleanTag(q?.get('utm_medium')),
    utmCampaign: cleanTag(q?.get('utm_campaign')),
    utmContent: cleanTag(q?.get('utm_content')),
    heardFrom: cleanHeardFrom(heardFrom),
  };
}

// Reads what the browser sent. Not an object: null. Each field is cleaned on
// its own, and a bad one becomes null without discarding the rest.
export function parseAttribution(raw: unknown): Attribution | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const r = raw as Record<string, unknown>;
  return {
    referrerHost: normalizeHost(r.referrerHost),
    utmSource: cleanTag(r.utmSource),
    utmMedium: cleanTag(r.utmMedium),
    utmCampaign: cleanTag(r.utmCampaign),
    utmContent: cleanTag(r.utmContent),
    heardFrom: cleanHeardFrom(r.heardFrom),
  };
}

// ============================================
// CLASSIFYING AN ACCOUNT'S SOURCE
// ============================================

// campaign: the sign-up carried a utm_source (or utm_campaign) tag
// referral: no tags, but this visit came from another site
// none:     signed up after tracking began, with neither (typed the address,
//           a bookmark, browsed away from a tagged page first, or an app or
//           browser that hides the referrer). The optional answer may still
//           say where they heard of the site.
// unknown:  no record at all: accounts from before tracking began (or, rarely,
//           a sign-up whose record failed to save)
export type Channel = 'campaign' | 'referral' | 'none' | 'unknown';

export type SourceFields = Pick<Attribution, 'referrerHost' | 'utmSource' | 'utmCampaign'>;

export function classify(a: SourceFields | null): { channel: Channel; source: string } {
  if (!a) return { channel: 'unknown', source: '(before tracking)' };
  if (a.utmSource) return { channel: 'campaign', source: a.utmSource };
  if (a.utmCampaign) return { channel: 'campaign', source: a.referrerHost ?? '(no source tag)' };
  if (a.referrerHost) return { channel: 'referral', source: a.referrerHost };
  return { channel: 'none', source: '(no tag or referrer)' };
}
