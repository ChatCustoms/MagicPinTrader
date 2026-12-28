-- Undoes prisma/migrations/20261228120000_research_enrichment.
-- DELETES every research task, run, piece of evidence, proposal and
-- provenance link; nothing else. Changes a proposal already applied to a pin
-- are NOT undone (the pin keeps the accepted value).
-- Back up first. Run with psql against the database, then the migration
-- can be applied again with `npx prisma migrate deploy`.
BEGIN;
DROP TABLE "PinEvidenceLink";
DROP TABLE "ResearchProposalEvidence";
DROP TABLE "ResearchProposal";
DROP TABLE "ResearchEvidence";
DROP TABLE "ResearchRun";
DROP TABLE "ResearchRunner";
DROP TABLE "ResearchTask";
DROP TYPE "ResearchEvidenceRole";
DROP TYPE "ResearchProposalStatus";
DROP TYPE "ResearchProposalKind";
DROP TYPE "ResearchConfidence";
DROP TYPE "ResearchEvidenceType";
DROP TYPE "ResearchRunStop";
DROP TYPE "ResearchRunTrigger";
DROP TYPE "ResearchTaskStatus";
DROP TYPE "ResearchTaskKind";
DELETE FROM "_prisma_migrations" WHERE "migration_name" = '20261228120000_research_enrichment';
COMMIT;
