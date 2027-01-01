-- Undoes prisma/migrations/20261231120000_user_attribution.
-- DELETES every saved sign-up attribution record (where accounts came from);
-- nothing else. Accounts, collections and trades are untouched.
-- Back up first. Run with psql against the database, then the migration
-- can be applied again with `npx prisma migrate deploy`.
BEGIN;
DROP TABLE "UserAttribution";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261231120000_user_attribution';
COMMIT;
