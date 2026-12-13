-- Email alert settings (additive only).
--   emailAlerts: trade offer emails, on by default (users can turn them off)
--   matchDigest: daily new-matches email, off unless the user turns it on
-- "User" and "TradeOffer" already have row-level security enabled.

-- AlterTable
ALTER TABLE "TradeOffer" ADD COLUMN     "fromMessageEmailAt" TIMESTAMP(3),
ADD COLUMN     "toMessageEmailAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "User" ADD COLUMN     "emailAlerts" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "matchDigest" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "matchDigestSentAt" TIMESTAMP(3);

