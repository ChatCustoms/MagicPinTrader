-- Undoes prisma/migrations/20261220120000_set_corrections.
-- DELETES every suggested fix and all set history recorded since the
-- migration; nothing else (no existing table or row is touched).
-- Back up first. Run with psql against the database, then the migration
-- can be applied again with `npx prisma migrate deploy`.
BEGIN;
DROP TABLE "SetChange";
DROP TABLE "SetCorrection";
DROP TYPE "SetChangeKind";
DROP TYPE "CorrectionStatus";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261220120000_set_corrections';
COMMIT;
