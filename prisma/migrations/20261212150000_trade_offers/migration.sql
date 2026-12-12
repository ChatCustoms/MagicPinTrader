-- Trade offers, offer pins and offer messages (additive only).
-- Row-level security is enabled on all three new tables (no policies:
-- only the server's own database role can read or write them).

-- CreateEnum
CREATE TYPE "TradeOfferStatus" AS ENUM ('PENDING', 'ACCEPTED', 'DECLINED', 'COUNTERED', 'CANCELLED', 'COMPLETED');

-- CreateEnum
CREATE TYPE "TradeOfferSide" AS ENUM ('GIVE', 'GET');

-- CreateTable
CREATE TABLE "TradeOffer" (
    "id" TEXT NOT NULL,
    "fromUserId" TEXT NOT NULL,
    "toUserId" TEXT NOT NULL,
    "status" "TradeOfferStatus" NOT NULL DEFAULT 'PENDING',
    "counterOfId" TEXT,
    "respondedAt" TIMESTAMP(3),
    "fromConfirmedAt" TIMESTAMP(3),
    "toConfirmedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "TradeOffer_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TradeOfferItem" (
    "id" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "side" "TradeOfferSide" NOT NULL,
    "pinId" TEXT NOT NULL,

    CONSTRAINT "TradeOfferItem_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TradeMessage" (
    "id" TEXT NOT NULL,
    "offerId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TradeMessage_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "TradeOffer_fromUserId_status_idx" ON "TradeOffer"("fromUserId", "status");

-- CreateIndex
CREATE INDEX "TradeOffer_toUserId_status_idx" ON "TradeOffer"("toUserId", "status");

-- CreateIndex
CREATE INDEX "TradeOffer_counterOfId_idx" ON "TradeOffer"("counterOfId");

-- CreateIndex
CREATE INDEX "TradeOfferItem_pinId_idx" ON "TradeOfferItem"("pinId");

-- CreateIndex
CREATE UNIQUE INDEX "TradeOfferItem_offerId_side_pinId_key" ON "TradeOfferItem"("offerId", "side", "pinId");

-- CreateIndex
CREATE INDEX "TradeMessage_offerId_createdAt_idx" ON "TradeMessage"("offerId", "createdAt");

-- CreateIndex
CREATE INDEX "TradeMessage_senderId_idx" ON "TradeMessage"("senderId");

-- AddForeignKey
ALTER TABLE "TradeOffer" ADD CONSTRAINT "TradeOffer_fromUserId_fkey" FOREIGN KEY ("fromUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeOffer" ADD CONSTRAINT "TradeOffer_toUserId_fkey" FOREIGN KEY ("toUserId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeOffer" ADD CONSTRAINT "TradeOffer_counterOfId_fkey" FOREIGN KEY ("counterOfId") REFERENCES "TradeOffer"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeOfferItem" ADD CONSTRAINT "TradeOfferItem_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "TradeOffer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeOfferItem" ADD CONSTRAINT "TradeOfferItem_pinId_fkey" FOREIGN KEY ("pinId") REFERENCES "Pin"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeMessage" ADD CONSTRAINT "TradeMessage_offerId_fkey" FOREIGN KEY ("offerId") REFERENCES "TradeOffer"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TradeMessage" ADD CONSTRAINT "TradeMessage_senderId_fkey" FOREIGN KEY ("senderId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Row-level security
ALTER TABLE "TradeOffer" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TradeOfferItem" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "TradeMessage" ENABLE ROW LEVEL SECURITY;
