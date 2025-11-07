# MagicPinTrader

A full-stack web application for cataloging, valuing, and trading Disney pins. Connect with collectors worldwide, track your collection, and discover rare pins. Built with Next.js 15, TypeScript, Prisma, and PostgreSQL.

**Live at**: [magicpintrader.com](https://magicpintrader.com)

## Features

### MVP (Current)
- **Authentication**: Email/password with NextAuth, role-based access (USER/ADMIN)
- **Pin Management**: Full CRUD operations with photos, metadata, and rich filtering
- **Entity Management**: Sets, Characters, Franchises, Tags, and Acquisitions
- **Advanced Search**: Filter by LE status, year, franchise, character, set, tags, edition size
- **CSV Import/Export**: Bulk operations with auto-created lookups and idempotent updates
- **Trading Board**: List pins for trade, manage offers with status tracking
- **Mobile-Responsive**: Clean cards and grid layout

### Phase 2 (Ready for Implementation)
- Valuation engine with price points and trend analysis
- Public share links for pins and collections
- Email notifications for trades
- OAuth (Google/Apple) + 2FA
- Image EXIF data extraction
- Admin tools for data management

## Tech Stack

- **Framework**: Next.js 15 (App Router)
- **Language**: TypeScript
- **Database**: PostgreSQL
- **ORM**: Prisma
- **Authentication**: NextAuth v5
- **Styling**: Tailwind CSS + shadcn/ui
- **Forms**: React Hook Form + Zod
- **File Storage**: Cloudinary
- **CSV**: PapaParse
- **Charts**: Recharts (Phase 2)

## Project Structure

```
disney-pin-collection/
├── prisma/
│   └── schema.prisma          # Database schema
├── src/
│   ├── app/
│   │   ├── api/
│   │   │   ├── auth/          # Authentication endpoints
│   │   │   ├── pins/          # Pin CRUD + filters
│   │   │   ├── lookup/        # Autocomplete lookups
│   │   │   ├── trade/         # Trading board
│   │   │   ├── import/csv/    # Bulk CSV import
│   │   │   └── upload/        # Cloudinary signatures
│   │   ├── (pages)/           # UI pages (to be built)
│   │   └── layout.tsx
│   ├── lib/
│   │   ├── auth.ts            # NextAuth configuration
│   │   ├── prisma.ts          # Prisma client singleton
│   │   ├── cloudinary.ts      # Cloudinary utilities
│   │   └── validations.ts     # Zod schemas
│   └── types/
│       └── next-auth.d.ts     # NextAuth type extensions
├── .env                       # Environment variables
└── package.json
```

## Setup Instructions

### 1. Prerequisites

- Node.js 18+
- PostgreSQL 14+
- Cloudinary account (free tier works)

### 2. Installation

```bash
cd ~/projects/disney-pin-collection
npm install
```

### 3. Environment Setup

```bash
cp .env.example .env
```

Edit `.env` with your credentials:
- **DATABASE_URL**: Your PostgreSQL connection string
- **NEXTAUTH_SECRET**: Generate with `openssl rand -base64 32`
- **Cloudinary credentials**: From your Cloudinary dashboard

### 4. Database Migration

```bash
# Generate Prisma client
npx prisma generate

# Run migrations
npx prisma migrate dev --name init

# Optional: View database
npx prisma studio
```

### 5. Run Development Server

```bash
npm run dev
```

Visit [http://localhost:3000](http://localhost:3000)

## API Reference

### Authentication

**POST /api/auth/register** - Create account
**POST /api/auth/callback/credentials** - Sign in

### Pins

**GET /api/pins** - List with filters (search, year, LE, franchise, etc.)
**POST /api/pins** - Create pin
**GET /api/pins/[id]** - Get detailed pin
**PATCH /api/pins/[id]** - Update pin
**DELETE /api/pins/[id]** - Delete pin

### Lookups

**GET/POST /api/lookup/characters**
**GET/POST /api/lookup/franchises**
**GET/POST /api/lookup/sets**
**GET/POST /api/lookup/tags**

### Trading

**GET /api/trade** - List trade listings
**POST /api/trade** - Create trade listing
**PATCH /api/trade/[id]** - Update status
**DELETE /api/trade/[id]** - Remove listing

### Import

**POST /api/import/csv** - Bulk import pins from CSV

### Upload

**POST /api/upload/signature** - Get Cloudinary signature

## Database Schema

**User** - Authentication and ownership
**Pin** - Main entity with metadata, photos, relations
**Set, Character, Franchise, Tag** - Lookup tables
**Photo** - Cloudinary URLs linked to pins
**Acquisition** - Purchase/acquisition details
**TradeListing** - Trading board entries
**PricePoint** - Valuation data (Phase 2)

Many-to-many: PinOnSet, PinOnCharacter, PinOnTag

## CSV Import Format

Columns: title*, releaseYear, isLimitedEdition, editionSize, manufacturer, franchise, sets (comma-sep), characters (comma-sep), tags (comma-sep), source, pricePaid, photoUrl, upcSku

*Required

## Security Features

- bcryptjs password hashing (12 rounds)
- NextAuth JWT sessions
- Server-side authorization
- Zod input validation
- Prisma SQL injection protection
- Cloudinary signed uploads

## Next Steps

Backend API is complete! To finish:

1. Install shadcn/ui: `npx shadcn@latest init`
2. Build UI pages (dashboard, pins, trade, import)
3. Add components (forms, cards, tables)
4. Implement data fetching (React Query/SWR)

## Deployment

Deploy to Vercel:
```bash
vercel
```

Set environment variables in Vercel dashboard. Use hosted PostgreSQL (Supabase, Neon, or Render).

## License

Private project - all rights reserved.
