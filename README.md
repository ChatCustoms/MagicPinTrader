# Magic Pin Trader

A Disney pin collection tracker. The main use case: at a Disney park, on a phone, pull up your collection and check whether you already own a pin. Collections are private by default; pins are cataloged in a shared, moderated catalog.

Live at [magicpintrader.com](https://www.magicpintrader.com) (Vercel).

## Stack

| Area | Choice |
|---|---|
| Framework | Next.js 16 (App Router), React 19, TypeScript |
| Database | PostgreSQL on Supabase, Prisma 6 |
| Auth | NextAuth v5 (Credentials provider, JWT sessions) |
| Validation | Zod |
| UI | Tailwind CSS 4, shadcn/ui, React Query |
| Photos | Cloudinary (direct signed uploads from the browser) |
| Email | Resend (password reset) |
| Hosting | Vercel Hobby |

Everything runs on free tiers. Check a service's limits before adding load to it.

## Local setup

```bash
npm install
cp .env.example .env    # then fill in the values (see below)
npm run dev             # http://localhost:3000
```

Before calling a change done, run:

```bash
npx tsc --noEmit
npm run build
```

### Environment variables

Prisma's CLI reads `.env` only (not `.env.local`). `.env*` is gitignored; never commit real values.

| Variable | Local `.env` | Vercel |
|---|---|---|
| `DATABASE_URL` | Supabase **session pooler**, port **5432**, no `pgbouncer` params (migrations hang on 6543) | Supabase **transaction pooler**, port **6543**, with `?pgbouncer=true&connection_limit=1` |
| `AUTH_SECRET` | Any random value: `openssl rand -base64 32` | Its own random value (Secret) |
| `RESEND_API_KEY` | Needed only to test password reset | Secret |
| `EMAIL_FROM` | Optional | `Magic Pin Trader <no-reply@magicpintrader.com>` (Config). The domain must be verified in Resend; if unset, Resend's test sender is used, which only delivers to the Resend account owner |
| `NEXT_PUBLIC_APP_URL` | Leave unset (reset links then point to `http://localhost:3000`) | `https://www.magicpintrader.com` |
| `CLOUDINARY_CLOUD_NAME` | Needed for photo uploads | Config (not secret) |
| `CLOUDINARY_API_KEY` / `CLOUDINARY_API_SECRET` | Needed for photo uploads | Secret; never prefix with `NEXT_PUBLIC_` |

> **Caution:** there is currently no separate development database. A local `.env` normally points at the production database, so local testing reads and writes real data.

## Database and migrations

The schema is in `prisma/schema.prisma`; migrations are in `prisma/migrations/`.

- Apply migrations with `npx prisma migrate deploy`, using the 5432 URL in your local `.env`. Check with `npx prisma migrate status`.
- **Order matters:** the Vercel build only runs `prisma generate`; it does not migrate. Apply a migration to the database *before* pushing code that depends on it.
- **Row level security:** Supabase exposes every table in the `public` schema through its Data API. Every table has RLS enabled with no policies, which blocks that API; the app connects as `postgres`, which bypasses RLS. **Any migration that creates a table must also run `ALTER TABLE "<Name>" ENABLE ROW LEVEL SECURITY;`** (see `20261203120100_add_rate_limit`).
- Don't use `prisma db push` against production: the database was originally built that way, without migration history, and had to be baselined.

## How things fit together

- **Pages** live in `src/app/(main)/` (signed in) and `src/app/auth/` (sign in, register, password reset).
- **API routes** live in `src/app/api/`. Each route checks the session itself; this is the real security boundary.
- **`src/proxy.ts`** redirects signed-out visitors on app pages to sign-in. It only checks that a session cookie exists, which is a convenience, not a security check.
- **Sessions** (`src/lib/auth.ts`): the JWT callback re-reads the user's role and `passwordChangedAt` from the database on each session check. A password reset signs out every older session.
- **Rate limiting** (`src/lib/rate-limit.ts`): fixed-window counters in the `RateLimit` table, so they work across serverless instances. Applied to sign-in, register, forgot/reset password, upload signatures and CSV import.
- **Photos** (`src/lib/upload-photo.ts`, `src/lib/cloudinary.ts`): the browser resizes to 1024px, re-encodes to JPEG (which drops EXIF/GPS) and uploads straight to Cloudinary with a server signature. The server chooses the folder (`magicpintrader/users/<userId>`), allows JPEG only and caps size at 1600px. APIs accept only URLs from the uploader's own folder. Image bytes never pass through the server.
- **Logging** (`src/lib/log.ts`): use `logError(context, error)` in server code. It logs no request data, and for Prisma errors only the type and code (Prisma messages can contain query arguments).
- **Security headers**, including a production Content-Security-Policy, are set in `next.config.ts`. A new external host (scripts, images, fetch targets) must be added there or the browser will block it.

## Roles and moderation

Users are `USER`, `MODERATOR` or `ADMIN`. New pins start as `PENDING` and become visible to other users once a moderator approves them at `/moderation`. Admins manage roles at `/users`.

## Known gaps

- CSV import: the page sends a file but the API expects JSON rows, so importing from the UI does not work. It is planned to be rebuilt after the data model change below.
- Deleting a photo does not delete the file from Cloudinary.
- The `magic-*` theme colors in `globals.css` are defined in a format the browser can't use, so they don't render.

## Roadmap

See [PROJECT_SUMMARY.md](PROJECT_SUMMARY.md).

## License

Private project; all rights reserved.
