-- Sign-up attribution: where each new account came from (UTM tags on the
-- sign-up link, referring site's host name, optional "How did you hear about
-- MagicPinTrader?" answer), saved once at sign-up. One row per account
-- created from now on; deleting the user deletes it. Nothing is stored in
-- visitors' browsers.
-- Adds one table; changes no existing table or row.
-- Rollback: prisma/rollback/20261231120000_user_attribution.sql
BEGIN;

-- CreateTable
CREATE TABLE "UserAttribution" (
    "userId" TEXT NOT NULL,
    "referrerHost" TEXT,
    "utmSource" TEXT,
    "utmMedium" TEXT,
    "utmCampaign" TEXT,
    "utmContent" TEXT,
    "heardFrom" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserAttribution_pkey" PRIMARY KEY ("userId")
);

-- CreateIndex
CREATE INDEX "UserAttribution_createdAt_idx" ON "UserAttribution"("createdAt");

-- AddForeignKey
ALTER TABLE "UserAttribution" ADD CONSTRAINT "UserAttribution_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Supabase exposes public tables through its Data API: block that, as
-- for every other table (the app connects as the owner, which bypasses RLS)
ALTER TABLE "UserAttribution" ENABLE ROW LEVEL SECURITY;

COMMIT;
