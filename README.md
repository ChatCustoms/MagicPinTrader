# Magic Pin Trader

A Disney pin collection tracker. The main use case: at a Disney park, on a phone, photograph a pin and find out whether you already own it. Collections are private by default; pins live in one shared, moderated catalog, so a pin added by one collector can be matched by everyone.

Live at [magicpintrader.com](https://magicpintrader.com).

Contact: support@magicpintrader.com (help and technical problems), general@magicpintrader.com (general and business enquiries), privacy@magicpintrader.com (privacy only). These are email forwards set up at the domain registrar, not app features; the addresses live in `src/lib/contact.ts` and appear in the site footer (`src/components/navigation/site-footer.tsx`) on the home page and signed-in pages, and on `/privacy`.

## Features

- **Accounts:** register with email confirmation, sign in, password reset by email, roles (user, moderator, admin).
- **Catalog and collection:** a shared catalog of pins (up to 5 photos each) and, per user, a private collection and wishlist with condition, notes and acquisition details. Catalog pins can be added to a collection or wishlist in bulk.
- **Identify by photo** (`/identify`): photograph a pin and see the closest catalog matches. Matching runs on the phone (CLIP via transformers.js); fingerprints are stored with pgvector. The app always shows several matches and the user confirms; it never picks one on its own.
- **Add many** (`/import`): up to 20 photos at once, one pin each, each checked against the catalog on the device. Nothing is uploaded until the user taps Add all.
- **Bulk Pin Scanner** (in Add many): one photo of a whole pin board or printed sheet. Pins are detected on the device, the user corrects the boxes (move, resize, add by tap or drag, split, join, select several or drag a rectangle to remove many, hide removed, undo/redo, keyboard shortcuts, touch-sized handles), and each pin is cut out at full resolution and handed to Add many. The board photo itself is never uploaded.
- **Pin Sets** (`/sets`): personal sets with collecting progress; sets can be submitted for publication and are reviewed by moderators. Published sets are public at `/community` (browsable signed out) and collectors can suggest corrections, with a change history.
- **Trading** (`/trade`): list pins for trade, see matches with other collectors (wishlists are shared only if a user opts in), make offers with on-site messages, and collections update when both sides confirm the trade. Optional email alerts and a daily matches digest.
- **Moderation** (`/moderation`): new pins and sets start as pending; moderators approve or reject them (also in bulk), handle reports and merge duplicate pins. Admins manage roles and clean up unused photo files at `/users`.
- **Acquisition analytics** (Moderation → Analytics, admins only): where new accounts came from, recorded at sign-up only (UTM tags on the sign-up link, referring site, optional "How did you hear about MagicPinTrader?" answer), and how far they got (verified, added pins, came back, sent a trade offer), by 7/30/90 days or all time. Nothing stored in the browser; no cookie, visitor id or outside service. Privacy notice at `/privacy`. See [docs/acquisition-analytics.md](docs/acquisition-analytics.md).

## Stack

| Area | Choice |
|---|---|
| Framework | Next.js 16 (App Router, Turbopack), React 19, TypeScript |
| Database | PostgreSQL on Supabase with pgvector, Prisma 6 |
| Auth | NextAuth v5 (Credentials provider, JWT sessions) |
| Validation | Zod 4 |
| UI | Tailwind CSS 4, shadcn/ui, React Query |
| Photo matching | transformers.js in the browser (`Xenova/clip-vit-base-patch32`), self-hosted ONNX runtime in `public/ort` |
| Photos | Cloudinary (direct signed uploads from the browser) |
| Email | Resend |
| Tests | Vitest |
| Hosting | Vercel Hobby (with a daily cron), deploying `main`; see [Deployment](#deployment) |

Everything runs on free tiers. Check a service's limits before adding load to it.

## Local setup

```bash
npm install
cp .env.example .env    # then fill in the values (see below)
npm run dev             # http://localhost:3000
```

`npm run dev` and `npm run build` first copy the ONNX runtime files into `public/ort` (`scripts/copy-ort.mjs`); that folder is generated, not committed.

Before calling a change done, run:

```bash
npx tsc --noEmit
npx tsc --noEmit -p tsconfig.test.json
npm test
npm run build
```

### Testing on a phone

`npm run dev` only accepts requests from localhost. To try a change on a phone on the same Wi-Fi, build and serve it on your network address instead:

```bash
npm run build
npx next start -H 0.0.0.0 -p 3004   # then open http://<your-computer's-LAN-IP>:3004 on the phone
```

After every new build, stop and restart `next start` and open a fresh browser tab on the phone; otherwise the phone may keep running the old code.

### Deployment

Production runs only on **Vercel**, at [https://magicpintrader.com](https://magicpintrader.com). Every push to GitHub `main` deploys it; nothing else needs to be deployed.

A Render web service also used to deploy `main`. It was suspended in December 2026 (its database connection had stopped working) and is kept only in case it is ever needed for recovery. Don't resume it or deploy to it: the app's per-IP rate limits trust the client address only on Vercel (`getClientIp` in `src/lib/rate-limit.ts`), so on any other host every visitor would share one rate-limit bucket.

### Environment variables

Prisma's CLI reads `.env` only (not `.env.local`). `.env*` is gitignored; never commit real values.

| Variable | Local `.env` | Vercel |
|---|---|---|
| `DATABASE_URL` | Supabase **session pooler**, port **5432**, no `pgbouncer` params (migrations hang on 6543) | Supabase **transaction pooler**, port **6543**, with `?pgbouncer=true&connection_limit=1` |
| `AUTH_SECRET` | Any random value: `openssl rand -base64 32` | Its own random value (Secret) |
| `RESEND_API_KEY` | Needed only to test emails | Secret |
| `EMAIL_FROM` | Optional | `Magic Pin Trader <no-reply@magicpintrader.com>` (Config). The domain must be verified in Resend; if unset, Resend's test sender is used, which only delivers to the Resend account owner |
| `NEXT_PUBLIC_APP_URL` | Leave unset (email links then point to `http://localhost:3000`) | `https://www.magicpintrader.com` |
| `CLOUDINARY_CLOUD_NAME` | Needed for photo uploads | Config (not secret) |
| `CLOUDINARY_API_KEY` / `CLOUDINARY_API_SECRET` | Needed for photo uploads | Secret; never prefix with `NEXT_PUBLIC_` |
| `CLOUDINARY_FOLDER_ROOT` | Required for uploads and deletions; pick one explicitly (the same root as production only if you really mean to work on production's photos) | Production: `magicpintrader` (the default when unset; any other value is refused). Preview: `magicpintrader-preview`, set for Preview only (unset or `magicpintrader` is refused). See "Photo storage per environment" below |
| `CRON_SECRET` | Only to call the cron route by hand | Secret. Without it `/api/cron/daily` refuses every request |

> **Caution:** a local `.env` normally points at the production database, so local testing with `npm run dev` reads and writes real data. The automated tests never use it (see below).

## Tests

`npm test` runs Vitest against a throwaway local database, never the one in `.env`. Before each run, `tests/global-setup.ts` copies a template database (`mpt_test_template` by default, or `TEST_TEMPLATE_DB`) to `mpt_test` on a local PostgreSQL at port **5433**. The template needs the pgvector extension and every migration applied (`npx prisma migrate deploy` with `DATABASE_URL` pointing at it); the setup stops with a message if it is behind. Keep the template free of real data: schema only, no rows. `tests/sets-migration-history.test.ts` also needs `psql` on the PATH; it builds its own `mpt_test_sets_history` database on the same server, replays the migrations on made-up data and drops it afterwards. Connection details are in `vitest.config.mts` and `tests/global-setup.ts`.

Pure logic (for example the scanner editor in `src/lib/scanner/`) is tested without a database or browser; the tests run in a Node environment.

## Database and migrations

The schema is in `prisma/schema.prisma`; migrations are in `prisma/migrations/`.

- Apply migrations with `npx prisma migrate deploy`, using the 5432 URL in your local `.env`. Check with `npx prisma migrate status`.
- **Order matters:** the builds only run `prisma generate`; they don't migrate. Apply a migration to the database *before* pushing code that depends on it, and back the database up first.
- **Row level security:** Supabase exposes every table in the `public` schema through its Data API. Every table has RLS enabled with no policies, which blocks that API; the app connects as `postgres`, which bypasses RLS. **Any migration that creates a table must also run `ALTER TABLE "<Name>" ENABLE ROW LEVEL SECURITY;`** (see `20261203120100_add_rate_limit`).
- Don't use `prisma db push` against production: the database was originally built that way, without migration history, and had to be baselined.
- **Data model:** `Pin` is the shared catalog entry (name, photos, fingerprints, moderation status); `CollectionItem` is one user's copy or wishlist entry (condition, notes, acquisition details, their own photo). Sets, trade listings, offers and reports have their own tables.

### Photo storage per environment

Production and Preview share one Cloudinary account, each in its own folder root (`src/lib/cloudinary.ts`, `resolveFolderRoot`):

- Production: `magicpintrader/users/<userId>/<name>.jpg`. **Never change Production's root:** every existing photo URL is under it, and the app only recognises (and cleans up) files in its own root.
- Preview: `magicpintrader-preview/users/<userId>/<name>.jpg`. The roots are siblings, so neither environment's uploads, URL checks, listing or deletions can reach the other's files.
- Missing or invalid root: uploads answer 503, deletions do nothing and "Clean up unused photos" refuses to run.
- Every Cloudinary delete (`destroy`, `delete_resources`) re-checks the file name against the active root immediately before the call.
- "Clean up unused photos" refuses to delete anything (and says why) when more than 200 files look unused, or more than 20 and over 25% of the folder (`SWEEP_LIMITS` in `src/lib/cloudinary-cleanup.ts`): a sign the site is pointed at the wrong database or folder.
- Never copy production data into the preview database: its photo URLs would not be in the preview's root, so they would show but never be cleaned up.

## How things fit together

- **Pages** live in `src/app/(main)/` (signed in), `src/app/community/` (public set pages) and `src/app/auth/` (sign in, register, email confirmation, password reset).
- **API routes** live in `src/app/api/`. Each route checks the session itself; this is the real security boundary.
- **`src/proxy.ts`** redirects signed-out visitors on app pages to sign-in. It only checks that a session cookie exists, which is a convenience, not a security check.
- **Sessions** (`src/lib/auth.ts`): the JWT callback re-reads the user's role and `passwordChangedAt` from the database on each session check. A password reset signs out every older session.
- **Rate limiting** (`src/lib/rate-limit.ts`): fixed-window counters in the `RateLimit` table, so they work across serverless instances. Applied to sign-in, registration, email confirmation, password reset, upload signatures, new pins, photo matching and fingerprints, reports, sets and set corrections, profile changes, trade offers and messages.
- **Photos** (`src/lib/upload-photo.ts`, `src/lib/cloudinary.ts`): the browser resizes to 1024px, re-encodes to JPEG (which drops EXIF/GPS) and uploads straight to Cloudinary with a server signature. The server chooses the folder (`magicpintrader/users/<userId>`), allows JPEG only and caps size at 1600px. APIs accept only URLs from the uploader's own folder. Image bytes never pass through the server. Files no record uses any more are deleted (`src/lib/cloudinary-cleanup.ts`). Small photos are shown at most 1.5× their real size rather than stretched (`src/lib/photo-size.ts`).
- **Photo matching** (`src/lib/clip.ts`, `src/lib/fingerprint.ts`): fingerprints are made on the device and searched by cosine similarity in Postgres.
- **Bulk Pin Scanner** (`src/components/scanner/`, `src/lib/scanner/`): detection runs in a Web Worker on the device; the editor's logic (boxes, drag, undo history, touch layout, multi-select) is pure functions with unit tests.
- **Daily cron** (`src/app/api/cron/daily/route.ts`, scheduled in `vercel.json`): keeps the free Supabase project from pausing, removes expired rate-limit counters and links, and sends the opt-in matches digest.
- **Acquisition analytics** (`src/lib/attribution.ts`, `src/lib/acquisition-analytics.ts`, `src/components/navigation/sign-up-link.tsx`): sign-up links carry the page's UTM tags in their address; the register form sends those, the referring host and the optional answer; the server cleans them and saves one `UserAttribution` row per new account (empty rows included, so "no tag or referrer" differs from accounts older than tracking). Milestones (verified, first pin, first trade offer) come from existing tables, so nothing else is written. Details and limitations: [docs/acquisition-analytics.md](docs/acquisition-analytics.md).
- **Logging** (`src/lib/log.ts`): use `logError(context, error)` in server code. It logs no request data, and for Prisma errors only the type and code (Prisma messages can contain query arguments).
- **Security headers**, including a production Content-Security-Policy, are set in `next.config.ts`. A new external host (scripts, images, fetch targets) must be added there or the browser will block it.
- **Type checking:** tests and the Vitest config are excluded from `tsconfig.json` and type-checked with `tsconfig.test.json`. (This, and build tools being regular dependencies, dates from the suspended Render deployment, which installed production dependencies only. Vercel doesn't need it, but it does no harm.)

## Roles and moderation

Users are `USER`, `MODERATOR` or `ADMIN`. New pins and submitted sets start as `PENDING` and become visible to other users once a moderator approves them at `/moderation`. Admins manage roles at `/users`.

## Known gaps

- CSV import is turned off (`/api/import/csv` answers that it is being rebuilt); Add many replaces it for now.
- There is no separate development database for `npm run dev`.

## Roadmap

See [PROJECT_SUMMARY.md](PROJECT_SUMMARY.md).

## License

Private project; all rights reserved.
