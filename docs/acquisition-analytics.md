# Acquisition and conversion analytics

This tracks where new accounts come from and how far they get, without paying for an analytics service. It is deliberately small, and it is recorded **only at sign-up**. It answers these questions:

- Which links, posts and places bring sign-ups?
- How many of those sign-ups confirm their email, add pins, come back and trade?

Admins see it at **Moderation → Analytics**.

Nothing is stored in a visitor's browser for this: no cookie, no localStorage, no visitor ID, no fingerprinting. Visitors who don't register leave nothing behind.

## Database change

Migration `20261231120000_user_attribution` adds one table, `UserAttribution`, with one row per account created after the feature is deployed. Deleting the user deletes the row, and row-level security is on, as for every other table. The migration changes no existing table or row.

To undo it, run `prisma/rollback/20261231120000_user_attribution.sql`. This deletes only these records.

| Column | Meaning |
|---|---|
| `userId` | The account (primary key) |
| `referrerHost` | The referring site's host name, grouped (see below); null if the visit didn't come from another site |
| `utmSource`, `utmMedium`, `utmCampaign`, `utmContent` | UTM tags on the sign-up link, in lower case |
| `heardFrom` | The answer to the optional question: a key of `HEARD_FROM` in `src/lib/attribution.ts`; null if skipped |
| `createdAt` | When the row was saved (at sign-up) |

`utm_term`, landing pages and visit times are deliberately not collected.

## How the source is captured

1. **Sign-up buttons carry the tags along.**
   - The site's sign-up links (home page ×3, the public set page, the public header, the sign-in page) use `SignUpLink`.
   - `SignUpLink` copies the current page's `utm_source`, `utm_medium`, `utm_campaign` and `utm_content` onto the link to `/auth/register`.
   - Nothing else is copied: no click IDs such as `fbclid`, and no tokens.
   - The tags travel only in the address.
2. **The register page reads, when the form is sent:**
   - the UTM tags on its own address;
   - the referring site's host name from `document.referrer`. In-site navigation doesn't change `document.referrer`, so this is the site the visit started from. Visits from this site count as no referrer.
   - the optional "How did you hear about MagicPinTrader?" answer.
3. **The server cleans it and saves it** (`parseAttribution`, then `recordAttribution`).
   - This happens after the reply has been sent, the same way the verification email is sent, so it can't change the response time or fail the sign-up.
   - **Every new account gets a row.** It is empty when nothing usable was sent, so "no tag or referrer" is recorded as a fact, distinct from accounts older than tracking.

Rules:

- **UTM tags:**
  - Printable text only, in lower case, with spaces collapsed, up to 100 characters.
  - A value containing `@` is dropped.
- **Referrer:**
  - Only the host name is kept, never the page address.
  - Common variants are grouped: `www.`, `m.`, `l.`, `lm.`, `old.` and `out.` prefixes are removed; every Google country site becomes `google.com`; `t.co` and `twitter.com` become `x.com`, and so on.
- **Answer:** only one of the fixed choices is accepted. There is no free text, so no personal details can be entered.
- **Bad input:**
  - Each field is checked on its own. A bad value becomes null, and the other fields are still saved.
  - Anything that isn't an object at all is saved as an empty row.
- **Repeat sign-ups:**
  - If an unconfirmed address signs up again, the first saved row is kept.
  - If the address is already confirmed, nothing is saved.

### Channels

| Channel (dashboard label) | Rule |
|---|---|
| Tagged links (UTM) | The sign-up carried `utm_source` (or only `utm_campaign`) |
| Referred by another site | No tags, but the visit came from another site |
| No tag or referrer | Signed up since tracking began, with neither. For example: a typed address, a bookmark, an app that hides the referrer, or a visitor who went from the tagged page to pages without tags before signing up. The answer to the question may still say where they heard of the site |
| Before tracking (unknown) | No row at all: accounts created before this was deployed, or, rarely, a sign-up whose row failed to save |

The "source" shown is `utm_source` when there is one, otherwise the referring host.

### Tagging your own links

Add UTM tags to every link you post. Use `utm_content` to tell apart several posts in the same campaign:

```
https://magicpintrader.com/?utm_source=reddit&utm_medium=social&utm_campaign=launch&utm_content=r-disneypins
https://magicpintrader.com/community/<set-id>?utm_source=facebook&utm_medium=social&utm_campaign=launch&utm_content=group-name
```

The tags survive a click on any sign-up button on the page the visitor lands on. They are lost if the visitor first moves to another page without tags; the answer to the question covers those cases.

## Milestones

Every milestone is worked out from records the app already keeps. Using the site writes nothing extra, no event can be recorded twice, and no extra endpoint exists for anyone to send fake events to.

| Event | Taken from |
|---|---|
| `account_created` | `User.createdAt` |
| `email_verified` | `User.emailVerifiedAt` (set when the sign-up link is used) |
| `first_pin_added` | The earliest `CollectionItem.createdAt` for the user, owned or wishlist |
| `first_collection_created` | Same as `first_pin_added`: a collection is simply a user's pins, with no separate record |
| `first_trade_initiated` | The earliest `TradeOffer` the user sent, not counting counter-offers |
| "Came back" | Added pins on two or more different days (UTC) |

## How the dashboard calculates

`GET /api/admin/analytics?range=7d|30d|90d|all` returns the report. Only admins can call it: signed-out visitors get 401, and users and moderators get 403. It returns counts only, never names, emails or user IDs, and browsers are told not to cache it.

- **Cohort:**
  - The range selects accounts by **when they registered**.
  - "Last 30 days" means "of the people who signed up in the last 30 days, how many have, so far, verified, added a pin, and so on".
- **Who's counted:** regular users only. Admin and moderator accounts are left out, and the dashboard says how many.
- **Tables:**
  - totals;
  - the funnel;
  - channels;
  - sources;
  - campaigns (source, medium, campaign, content);
  - **How they heard about us**: tracked accounts only, by answer, with "Didn't answer" for those who skipped it.
  - Each table shows registered, verified, added pins, came back and sent an offer.
- **How it's computed:** one SQL query (`buildReport`) reads each account's dates and counts, and `summarize` adds them up.

## Privacy

- **No browser storage, cookie, visitor ID, fingerprinting or IP address** for analytics.
  - The tags ride in the sign-up link's address.
  - The referrer host and the answer are read only when the form is sent.
- **Only admins see this data**, and only in aggregate. A user's own record is never shown to anyone.
- **Data minimisation:** four UTM tags, one host name and one fixed-choice answer. No search terms, page addresses, times or free text.
- **Retention:** the row lives as long as the account and is deleted with it.
- **Privacy notice:**
  - `/privacy` (`src/app/privacy/page.tsx`) is linked from the register form, next to the question.
  - It describes this feature and the site's other data handling.
  - Privacy contact: `privacy@magicpintrader.com` (`PRIVACY_EMAIL` in `src/lib/contact.ts`; delivered by the domain's email forwarding, not by the app). Support and general addresses are in the same file.
  - Keep it in step with the code: the comment at the top of the page lists the files its statements depend on.
  - Backups: the notice says copies are kept privately and that deleting an account doesn't remove it from copies already made. There is no automatic deletion schedule for backups.

## Testing locally

- `tests/attribution.test.ts` covers the plain logic:
  - UTM tags on the sign-up page;
  - passing tags along on sign-up links, with `fbclid` and tokens never copied;
  - referrer grouping;
  - the answer's fixed choices;
  - the four channels, including before tracking versus no tag or referrer;
  - the server's field-by-field checks;
  - the summary.
- `tests/acquisition-analytics.test.ts` covers the database side:
  - saving at sign-up, including empty rows and repeat sign-ups;
  - bad input, and a database failure that must not block sign-up;
  - email verification through the real link;
  - first pin, came back and first trade, with no double counting;
  - ranges, the before-tracking versus no-tag distinction, the answers, staff exclusion and admin-only access.
- Both run with `npm test`. This needs the local test template to have this migration applied (see README → Tests).

By hand, against a non-production database:

1. Open `/?utm_source=test&utm_content=local` in a private window.
2. Click **Create Account**. The register page address carries the tags.
3. Pick an answer and register.
4. Sign in as an admin and open Moderation → Analytics.

## Limitations

- **Registrations only, not visitors.** There are no visit counts or conversion rates from visit to sign-up.
- **Tags last one hop.** They survive a click on a sign-up button on the landing page, not browsing to other pages first, and not a return visit later.
- **The referrer is often missing.** Facebook, Instagram, many Reddit apps and email clients hide it. Use UTM tags and read the answers.
- **The answer is self-reported** and optional.
- **Existing accounts have no record.** They show as "Before tracking (unknown)".
- **Older unconfirmed accounts:** an account created before deployment but never confirmed gets a row if its owner signs up again afterwards.
- **Pins that were added and then removed aren't seen.**
  - Milestones come from current records.
  - Deleted accounts vanish from every count.
- **"Came back" is based on pin activity only.** There is no record of sign-ins or page views.
- **Small numbers can point to one person.** The dashboard shows totals only, but with a short range and very few sign-ups an admin could work out one person's answer or source. Don't combine the dashboard with other knowledge to single people out.
