-- Undoes prisma/migrations/20261230120000_photo_contributions.
-- DELETES every photo contribution record (pending, approved and rejected);
-- nothing else. Photos already approved stay in their pins' galleries (they
-- are ordinary Photo rows). Pending contributions' files stay in Cloudinary
-- until the admin "Clean up unused photos" sweep removes them.
-- Back up first. Run with psql against the database, then the migration
-- can be applied again with `npx prisma migrate deploy`.
BEGIN;
DROP TABLE "PhotoContribution";
DROP TYPE "PhotoContributionStatus";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261230120000_photo_contributions';
COMMIT;
