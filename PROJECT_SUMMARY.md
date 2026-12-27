# Magic Pin Trader: Project Summary

Last updated: 26 December 2026. Setup, architecture and the feature list are in the [README](README.md).

## Goal

At a Disney park, on an iPhone or Samsung phone, photograph a pin and find out whether you already own it. Users share one catalog of pins, so a pin photographed by one user can be matched by everyone; each user's collection stays private.

## Constraints

- **Zero cost:** free tiers only. Avoid anything that could bill, has terms that don't fit (Vercel Hobby is for non-commercial use), or pauses when idle (a free Supabase project pauses after 7 days without database activity; the daily cron prevents this).
- **Private by default:** a user's collection details are visible only to that user. Wishlists are shared with trade partners only if the user opts in.
- **No scraping** of sites against their terms. Catalog photos come only from users' own photos, written permission or open licences; otherwise a pin is added by name only.
- **On-device processing:** board photos and pin matching stay on the phone; only the single-pin images a user chooses to add are uploaded.
- **Estimated pin value** is out of scope for now.

## Current state

Working and deployed on Vercel from `main` (the only production host; a former Render deployment is suspended, see the README's Deployment section):

- **Accounts:** registration with email confirmation, sign in, password reset by email, roles (user, moderator, admin).
- **Data model split:** `Pin` is the shared catalog entry; `CollectionItem` is one user's copy or wishlist entry. This fixed the earlier privacy problems that came from mixing the two.
- **Catalog and collection:** up to 5 photos per pin, catalog filters, bulk add to collection or wishlist.
- **Photo matching** (`/identify`) and **Add many** (`/import`, up to 20 photos at a time), both matching on the device.
- **Bulk Pin Scanner** in Add many: detects pins on a board photo on the device; the box editor (P1–P4) is live.
- **Pin Sets:** personal sets with progress, submission and moderation, public set pages at `/community`, suggested corrections with history. Several hundred catalog pins were imported from collector tracker sheets, with permission.
- **Trading:** listings, matches, offers with messages, automatic collection updates on completed trades, email alerts and an opt-in daily digest.
- **Moderation:** pending pins and sets, bulk approve/reject, reports, duplicate merging; admin role management and cleanup of unused Cloudinary files.
- **Photo quality:** tracker photos are stored at their true size, and small photos are shown at most 1.5× their real size instead of being stretched.

Built and tested, on the `bulkPinScanner` branch, not yet merged to `main`:

- Scanner editor P5: Select several (tap or drag a rectangle to pick boxes, then remove or restore them as one undo step) and Hide removed.

Security work completed in late 2026:

- Other users' acquisition details are hidden; unapproved pins are hidden from non-owners.
- Reset and confirmation tokens stored hashed; a password reset signs out older sessions.
- Rate limits on authentication, uploads, matching, sets, reports and trading.
- Row level security on all tables (they were readable and writable through Supabase's Data API).
- Photos moved from base64 in the database to Cloudinary, with server-signed, per-user upload folders; unused files are deleted.
- No emails, tokens or query arguments in logs or error responses.
- Sign-in required on app pages, security headers and a Content-Security-Policy, open redirect fixed.
- Secrets rotated (database password, Cloudinary, Resend, `AUTH_SECRET`).
- zod upgraded to 4.

## Still open

- **`npm audit`** reports 4 high findings, all one chain inside the Prisma CLI: `prisma` → `@prisma/config` → `deepmerge-ts` and `effect`. They are accepted for now; the fix is the Prisma 7 major upgrade, which is deferred as its own project (new config, client and generator changes) rather than done to clear warnings. Reviewed against the full advisories (Dec 2026):
  - `deepmerge-ts` < 8.0.0, [GHSA-ggr8-5vv4-36mx](https://github.com/advisories/GHSA-ggr8-5vv4-36mx): merging two objects that both refer back to themselves overflows the stack. `@prisma/config` uses it only to merge a `prisma.config.ts` file when the CLI loads one. This project has no active config file (only `prisma.config.ts.disabled`), and a config file is written by us, never by users.
  - `effect` ≤ 3.22.0, [GHSA-7589-6fvf-x4pw](https://github.com/advisories/GHSA-7589-6fvf-x4pw): slow regex in `Schema.TemplateLiteral` on untrusted input. `@prisma/config` doesn't use `TemplateLiteral`, and it only reads that config file.
  - Neither package is loaded by the running app: `@prisma/client` doesn't depend on `@prisma/config`, and the built server code doesn't contain them. They run only in `prisma generate`, migrations and the builds.
  - Revisit with the Prisma 7 upgrade, or sooner if an advisory turns up in `@prisma/client` or anything the app loads at runtime.
- **Dependency clean-up (F7, Dec 2026):** removed `papaparse`, `@types/papaparse`, `recharts` and `@hookform/resolvers`, which nothing imported. This cleared the `papaparse` and `es-toolkit` (via `recharts`) advisories. `npm audit fix` raised `semver` within its allowed ranges, in lint tooling only. A rebuilt CSV import would need a CSV parser added back at a fixed version (`papaparse` ≥ 5.7.1).
- **CSV import** is turned off; Add many replaces it for now.
- **Pin labels:** there is no UI to assign franchises, characters or tags to pins. Proposed: fields on the edit page and bulk labelling for moderators.
- **No separate development database:** a local `.env` points at production.

## Photo matching

- Runs in the browser with transformers.js (`Xenova/clip-vit-base-patch32`, q8). Fingerprints are stored in Postgres with pgvector and searched by cosine similarity.
- The app always shows several matches and asks the user to confirm. It never creates or picks a pin automatically.
- **Feasibility test (passed):** about 1.2 s per photo on iPhone and 0.9 s on Samsung, with no crashes.
- **Raw scores are not comparable across devices,** so matching relies on ranking plus user confirmation, not a fixed threshold.
- **Lookalikes:** a test on real photos showed no model tried (CLIP, DINOv2 variants) separates the same pin from lookalike pins in a series by score alone. Matching narrows the choices; the user confirms by eye.

## Later

- Phone-first PWA with an offline cache of the user's own collection. The server stays the source of truth, because iOS can clear stored data.
- CSV export, and CSV import rebuilt as "add these pins to my collection".
- Pin labelling (franchises, characters, tags), see above.
