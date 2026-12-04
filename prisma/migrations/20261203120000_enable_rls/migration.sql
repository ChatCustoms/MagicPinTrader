-- Supabase serves every table in the "public" schema through its Data API
-- (PostgREST) to the "anon" and "authenticated" roles, which had full
-- read/write grants on all tables. Turning on row level security with no
-- policies denies those roles every row.
--
-- The app connects as "postgres", which owns these tables and has BYPASSRLS,
-- so Prisma queries are not affected.
ALTER TABLE "User" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PasswordResetToken" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Pin" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Photo" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Acquisition" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PricePoint" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TradeListing" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Set" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PinOnSet" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Character" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PinOnCharacter" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Franchise" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "Tag" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PinOnTag" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "_prisma_migrations" ENABLE ROW LEVEL SECURITY;
