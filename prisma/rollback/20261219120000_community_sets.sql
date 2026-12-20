-- Undoes migration 20261219120000_community_sets. Run only if that
-- migration must be reversed. One transaction: all or nothing.
--
-- What is lost: community-set data created after the migration (statuses,
-- contributors, categories, covers, pin order, My Sets links). Sets, the pins
-- in them, and all collection/wishlist records are kept.
--
-- It stops with an error (changing nothing) if two sets have exactly the
-- same name (e.g. two people's pending submissions), because the old
-- site-wide unique name can't come back then. Rename or remove one first.
--
-- It also removes the migration's entry from Prisma's history, so the
-- migration can be applied again later with `npx prisma migrate deploy`.

BEGIN;

DROP TABLE "UserSet";

ALTER TABLE "PinOnSet" DROP COLUMN "position";

DROP INDEX "Set_approved_name_key";
DROP INDEX "Set_createdById_name_key";
CREATE UNIQUE INDEX "Set_name_key" ON "Set"("name");

ALTER TABLE "Set" DROP CONSTRAINT "Set_createdById_fkey",
  DROP CONSTRAINT "Set_moderatedById_fkey",
  DROP CONSTRAINT "Set_coverPinId_fkey";
DROP INDEX "Set_status_idx";
DROP INDEX "Set_createdById_idx";
DROP INDEX "Set_coverPinId_idx";
ALTER TABLE "Set" DROP COLUMN "status",
  DROP COLUMN "category",
  DROP COLUMN "coverPinId",
  DROP COLUMN "createdById",
  DROP COLUMN "moderatedAt",
  DROP COLUMN "moderatedById",
  DROP COLUMN "moderationNotes";

DROP TYPE "SetStatus";
DROP TYPE "SetCategory";

DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261219120000_community_sets';

COMMIT;
