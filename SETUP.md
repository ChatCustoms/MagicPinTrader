# Quick Setup Guide

## Initial Setup (First Time)

### 1. Install Dependencies
```bash
npm install
```

### 2. Set Up PostgreSQL Database

**Option A: Use Local PostgreSQL**
```bash
# macOS with Homebrew
brew install postgresql@14
brew services start postgresql@14

# Create database
createdb disney_pins

# Update .env
DATABASE_URL="postgresql://$(whoami)@localhost:5432/disney_pins?schema=public"
```

**Option B: Use Supabase (Recommended for Quick Start)**
1. Go to [supabase.com](https://supabase.com) and create a free account
2. Create a new project
3. Go to Settings > Database
4. Copy the connection string (use "Transaction" mode)
5. Update `.env` with the connection string

**Option C: Use Neon**
1. Go to [neon.tech](https://neon.tech)
2. Create project
3. Copy connection string
4. Update `.env`

### 3. Configure Environment Variables
```bash
# Copy example
cp .env.example .env

# Edit .env and add:
# - Your DATABASE_URL
# - Generate NEXTAUTH_SECRET: openssl rand -base64 32
# - Cloudinary credentials (get free account at cloudinary.com)
```

### 4. Run Database Migrations
```bash
# Generate Prisma client
npx prisma generate

# Create database tables
npx prisma migrate dev --name init
```

### 5. Start Development Server
```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000)

## Creating Your First User

Use the registration API:

```bash
curl -X POST http://localhost:3000/api/auth/register \
  -H "Content-Type: application/json" \
  -d '{
    "name": "Your Name",
    "email": "your@email.com",
    "password": "securepassword123"
  }'
```

Or build the registration UI page first!

## Testing the API

### 1. Register a user (see above)

### 2. Sign in and get session
Use NextAuth sign-in flow or build the UI

### 3. Create your first pin
```bash
curl -X POST http://localhost:3000/api/pins \
  -H "Content-Type: application/json" \
  -H "Cookie: your-session-cookie" \
  -d '{
    "title": "Mickey Mouse 50th Anniversary",
    "releaseYear": 2021,
    "isLimitedEdition": true,
    "editionSize": 500
  }'
```

## Viewing the Database

```bash
# Open Prisma Studio (database GUI)
npx prisma studio
```

This opens at [http://localhost:5555](http://localhost:5555)

## Common Issues

### "Can't reach database server"
- Check DATABASE_URL in `.env`
- Ensure PostgreSQL is running: `brew services list`
- Test connection: `psql $DATABASE_URL`

### "Module not found" errors
```bash
npm install
npx prisma generate
```

### Migration errors
```bash
# Reset database (WARNING: deletes all data)
npx prisma migrate reset

# Or drop and recreate
dropdb disney_pins && createdb disney_pins
npx prisma migrate dev --name init
```

## Next: Building the UI

With the backend complete, you can now:

1. **Install shadcn/ui**
   ```bash
   npx shadcn@latest init
   ```

2. **Create page structure**
   ```
   src/app/
   ├── (auth)/
   │   ├── signin/page.tsx
   │   └── register/page.tsx
   ├── dashboard/page.tsx
   ├── pins/
   │   ├── page.tsx          # List
   │   ├── [id]/page.tsx     # Detail
   │   └── new/page.tsx      # Create
   ├── trade/page.tsx
   ├── import/page.tsx
   └── sets/page.tsx
   ```

3. **Add shadcn components**
   ```bash
   npx shadcn@latest add button card input form select table
   ```

4. **Install data fetching library**
   ```bash
   npm install @tanstack/react-query
   # or
   npm install swr
   ```

## Deployment Checklist

- [ ] Set up production PostgreSQL database
- [ ] Set environment variables in Vercel
- [ ] Generate secure NEXTAUTH_SECRET
- [ ] Configure Cloudinary for production
- [ ] Run `npm run build` to test
- [ ] Deploy to Vercel: `vercel`
- [ ] Run migrations on production DB
- [ ] Create first admin user

## Need Help?

- Check [README.md](README.md) for full documentation
- Review API routes in `src/app/api/`
- Inspect Prisma schema in `prisma/schema.prisma`
- Use Prisma Studio to explore data
