-- Pin / CollectionItem split, step 2 of 2 (contract).
-- NOT a migration yet: move it into prisma/migrations/<timestamp>_split_contract/migration.sql
-- only after the new code is live and checked (see the migration plan doc).

-- Safety check: stop, changing nothing, if dropping the old columns would lose data
-- that step 1 has not copied (e.g. written by the old app version in between).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "TradeListing" WHERE "collectionItemId" IS NULL) THEN
    RAISE EXCEPTION 'split_contract: trade listings without a collection item; rerun the copy statements from split_expand first';
  END IF;
  IF EXISTS (
    SELECT 1 FROM "Pin" p JOIN "Acquisition" a ON a."id" = p."acquisitionId"
    WHERE NOT EXISTS (SELECT 1 FROM "CollectionItem" ci WHERE ci."pinId" = p."id" AND ci."userId" = p."createdById")
  ) THEN
    RAISE EXCEPTION 'split_contract: acquisition details not copied to a collection item; rerun the copy statements from split_expand first';
  END IF;
END $$;

-- DropForeignKey
ALTER TABLE "Pin" DROP CONSTRAINT "Pin_acquisitionId_fkey";
ALTER TABLE "PricePoint" DROP CONSTRAINT "PricePoint_pinId_fkey";
ALTER TABLE "TradeListing" DROP CONSTRAINT "TradeListing_pinId_fkey";
ALTER TABLE "TradeListing" DROP CONSTRAINT "TradeListing_userId_fkey";

-- DropIndex
DROP INDEX "Pin_acquisitionId_key";
DROP INDEX "TradeListing_pinId_idx";
DROP INDEX "TradeListing_userId_idx";

-- AlterTable
ALTER TABLE "Pin" DROP COLUMN "acquisitionId";
ALTER TABLE "TradeListing" DROP COLUMN "pinId", DROP COLUMN "userId";
ALTER TABLE "TradeListing" ALTER COLUMN "collectionItemId" SET NOT NULL;

-- DropTable
DROP TABLE "Acquisition";
DROP TABLE "PricePoint";
