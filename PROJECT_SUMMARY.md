# Magic Pin Trader: Project Summary

Last updated: December 2026. Setup and architecture are in the [README](README.md).

## Goal

At a Disney park, on an iPhone or Samsung phone, photograph a pin and find out whether you already own it. Users share one catalog of pins, so a pin photographed by one user can be matched by everyone; each user's collection stays private.

## Constraints

- **Zero cost:** free tiers only. Avoid anything that could bill, has terms that don't fit (Vercel Hobby is for non-commercial use), or pauses when idle (a free Supabase project pauses after a period of inactivity).
- **Private by default:** a user's collection details are visible only to that user.
- **No scraping** of sites against their terms.
- **Estimated pin value** is out of scope for now.

## Current state

Working and deployed:

- Accounts: register, sign in, password reset by email, roles (user, moderator, admin).
- Pins: create, edit, delete, up to 5 photos each, sets, characters, franchises, tags.
- Moderation: new pins start as pending; moderators approve or reject them.
- Trade board: list pins for trade (other users are shown by name, never email).

Security work completed in late 2026:

- Other users' acquisition details (price paid, where, notes) are hidden; unapproved pins are hidden from non-owners.
- Reset tokens stored hashed; a password reset signs out older sessions.
- Rate limits on authentication, uploads and CSV import.
- Row level security on all tables (they were readable and writable through Supabase's Data API).
- Photos moved from base64 in the database to Cloudinary, with server-signed, per-user upload folders.
- CSV import can no longer overwrite other users' pins; capped at 500 rows.
- No emails, tokens or query arguments in logs or error responses.
- Sign-in required on app pages, security headers and a Content-Security-Policy, open redirect fixed.
- Secrets rotated (database password, Cloudinary, Resend, `AUTH_SECRET`).
- Dependencies updated: next-auth 5.0.0-beta.32 (pinned), resend 6.42, Prisma 6.19.3; unused `next-cloudinary` removed. `npm audit` went from 15 findings (2 critical) to 5 high.

Still open:

- Verify a sending domain in Resend (reset emails currently reach only the account owner), then add email verification at sign-up. Until then, registering with an existing email returns a 409, which reveals that the account exists (rate limited).
- Remaining `npm audit` findings (5 high), deferred on purpose:
  - **zod 3 to 4** (memory exhaustion on huge arrays; Vercel's 4.5 MB request limit bounds it to one failed request). Planned as its own small change.
  - **Prisma 6 to 7** (the vulnerable code is in the Prisma CLI's config loader, which only runs on a developer machine and in the Vercel build, never on user input). Planned alongside the data model change.
- Theme colors (`magic-*`) don't render; fixing them changes the app's look, so it needs a visual review.
- Delete Cloudinary files when photos are deleted.

## Next: data model split

Today a single `Pin` table holds both the shared catalog entry and one user's copy of it. That mix caused the privacy issues above. The plan:

- **Pin** (shared catalog): name, photos, image fingerprint, moderation status, creator.
- **CollectionItem** (per user): condition, notes, acquisition details, trade status, the user's own photo.

The change needs a migration that moves existing rows into the new shape. It will be designed and reviewed before anything is applied.

## Photo matching

- Runs in the browser with transformers.js (`Xenova/clip-vit-base-patch32`, q8). Fingerprints are stored in Postgres with pgvector and searched by cosine similarity.
- The app always shows the top 3 to 5 matches and asks the user to confirm. It never creates a pin automatically.
- **Feasibility test (passed):** about 1.2 s per photo on iPhone and 0.9 s on Samsung, with no crashes. A pin in the reference set scored 0.858 (iPhone) and 0.779 (Samsung). The best score for a pin not in the set was 0.683 and 0.623.
- **Raw scores are not comparable across devices,** so matching relies on ranking plus user confirmation, not a fixed threshold.
- **Untested:** only 4 reference pins were used. Lookalike pins (editions, glitter, colorways) and a large catalog are the expected weak spots.

## Later

- Phone-first PWA with an offline cache of the user's own collection. The server stays the source of truth, because iOS can clear stored data.
- Report button, upload limits and other moderation tools.
- Wishlist, duplicates and trade list, set completion tracker, CSV export.
- Rebuild CSV import as "add to my collection" on the new data model.
