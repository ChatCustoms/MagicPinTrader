-- Historical Pin Discovery Engine, Phase 1 (catalog enrichment): the
-- research task queue, runner lease, run log, evidence, field proposals and
-- accepted-change provenance. Adds seven tables and nine enums; changes no
-- existing table or row.
-- Rollback: prisma/rollback/20261228120000_research_enrichment.sql
BEGIN;

-- CreateEnum
CREATE TYPE "ResearchTaskKind" AS ENUM ('GAP_SCAN');

-- CreateEnum
CREATE TYPE "ResearchTaskStatus" AS ENUM ('QUEUED', 'LEASED', 'PARKED');

-- CreateEnum
CREATE TYPE "ResearchRunTrigger" AS ENUM ('CRON', 'MANUAL');

-- CreateEnum
CREATE TYPE "ResearchRunStop" AS ENUM ('BUDGET', 'EMPTY', 'STEP_LIMIT', 'BUSY', 'LEASE_LOST', 'ERROR');

-- CreateEnum
CREATE TYPE "ResearchEvidenceType" AS ENUM ('CATALOG', 'CITATION');

-- CreateEnum
CREATE TYPE "ResearchConfidence" AS ENUM ('LOW', 'MEDIUM', 'HIGH');

-- CreateEnum
CREATE TYPE "ResearchProposalKind" AS ENUM ('PIN_FIELD', 'NEW_PIN');

-- CreateEnum
CREATE TYPE "ResearchProposalStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'DEFERRED', 'NEEDS_RESEARCH', 'STALE', 'SUPERSEDED');

-- CreateEnum
CREATE TYPE "ResearchEvidenceRole" AS ENUM ('SUPPORTS', 'CONFLICTS');

-- CreateTable
CREATE TABLE "ResearchTask" (
    "id" TEXT NOT NULL,
    "kind" "ResearchTaskKind" NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "status" "ResearchTaskStatus" NOT NULL DEFAULT 'QUEUED',
    "priority" INTEGER NOT NULL DEFAULT 0,
    "cursor" JSONB NOT NULL DEFAULT '{}',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextRunAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "generation" INTEGER NOT NULL DEFAULT 0,
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ResearchTask_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResearchRunner" (
    "id" TEXT NOT NULL,
    "generation" INTEGER NOT NULL DEFAULT 0,
    "leaseToken" TEXT,
    "leaseUntil" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ResearchRunner_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResearchRun" (
    "id" TEXT NOT NULL,
    "trigger" "ResearchRunTrigger" NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "stepsDone" INTEGER NOT NULL DEFAULT 0,
    "proposalsCreated" INTEGER NOT NULL DEFAULT 0,
    "stoppedBecause" "ResearchRunStop",
    "error" TEXT,

    CONSTRAINT "ResearchRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResearchEvidence" (
    "id" TEXT NOT NULL,
    "type" "ResearchEvidenceType" NOT NULL,
    "pinId" TEXT,
    "catalogRef" JSONB,
    "title" TEXT,
    "url" TEXT,
    "excerpt" TEXT,
    "publishedAt" TIMESTAMP(3),
    "accessedAt" TIMESTAMP(3),
    "confidence" "ResearchConfidence" NOT NULL,
    "enteredById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ResearchEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResearchProposal" (
    "id" TEXT NOT NULL,
    "kind" "ResearchProposalKind" NOT NULL,
    "pinId" TEXT,
    "field" TEXT,
    "baseValue" JSONB NOT NULL,
    "proposedValue" JSONB NOT NULL,
    "conflict" BOOLEAN NOT NULL DEFAULT false,
    "rule" TEXT,
    "reason" TEXT NOT NULL,
    "confidence" "ResearchConfidence" NOT NULL,
    "dedupeKey" TEXT NOT NULL,
    "status" "ResearchProposalStatus" NOT NULL DEFAULT 'PENDING',
    "deferUntil" TIMESTAMP(3),
    "createdByTaskId" TEXT,
    "createdById" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNotes" TEXT,
    "appliedBefore" JSONB,
    "appliedAfter" JSONB,
    "supersededById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ResearchProposal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ResearchProposalEvidence" (
    "proposalId" TEXT NOT NULL,
    "evidenceId" TEXT NOT NULL,
    "role" "ResearchEvidenceRole" NOT NULL DEFAULT 'SUPPORTS',

    CONSTRAINT "ResearchProposalEvidence_pkey" PRIMARY KEY ("proposalId","evidenceId")
);

-- CreateTable
CREATE TABLE "PinEvidenceLink" (
    "id" TEXT NOT NULL,
    "pinId" TEXT NOT NULL,
    "evidenceId" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "proposalId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PinEvidenceLink_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ResearchTask_dedupeKey_key" ON "ResearchTask"("dedupeKey");

-- CreateIndex
CREATE INDEX "ResearchTask_status_nextRunAt_priority_idx" ON "ResearchTask"("status", "nextRunAt", "priority");

-- CreateIndex
CREATE INDEX "ResearchRun_startedAt_idx" ON "ResearchRun"("startedAt");

-- CreateIndex
CREATE INDEX "ResearchEvidence_pinId_idx" ON "ResearchEvidence"("pinId");

-- CreateIndex
CREATE INDEX "ResearchEvidence_enteredById_idx" ON "ResearchEvidence"("enteredById");

-- CreateIndex
CREATE UNIQUE INDEX "ResearchProposal_dedupeKey_key" ON "ResearchProposal"("dedupeKey");

-- CreateIndex
CREATE INDEX "ResearchProposal_status_kind_createdAt_idx" ON "ResearchProposal"("status", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "ResearchProposal_pinId_field_status_idx" ON "ResearchProposal"("pinId", "field", "status");

-- CreateIndex
CREATE INDEX "ResearchProposal_createdByTaskId_idx" ON "ResearchProposal"("createdByTaskId");

-- CreateIndex
CREATE INDEX "ResearchProposal_createdById_idx" ON "ResearchProposal"("createdById");

-- CreateIndex
CREATE INDEX "ResearchProposal_reviewedById_idx" ON "ResearchProposal"("reviewedById");

-- CreateIndex
CREATE INDEX "ResearchProposalEvidence_evidenceId_idx" ON "ResearchProposalEvidence"("evidenceId");

-- CreateIndex
CREATE INDEX "PinEvidenceLink_evidenceId_idx" ON "PinEvidenceLink"("evidenceId");

-- CreateIndex
CREATE INDEX "PinEvidenceLink_proposalId_idx" ON "PinEvidenceLink"("proposalId");

-- CreateIndex
CREATE UNIQUE INDEX "PinEvidenceLink_pinId_evidenceId_field_key" ON "PinEvidenceLink"("pinId", "evidenceId", "field");

-- AddForeignKey
ALTER TABLE "ResearchEvidence" ADD CONSTRAINT "ResearchEvidence_pinId_fkey" FOREIGN KEY ("pinId") REFERENCES "Pin"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchEvidence" ADD CONSTRAINT "ResearchEvidence_enteredById_fkey" FOREIGN KEY ("enteredById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchProposal" ADD CONSTRAINT "ResearchProposal_pinId_fkey" FOREIGN KEY ("pinId") REFERENCES "Pin"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchProposal" ADD CONSTRAINT "ResearchProposal_createdByTaskId_fkey" FOREIGN KEY ("createdByTaskId") REFERENCES "ResearchTask"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchProposal" ADD CONSTRAINT "ResearchProposal_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchProposal" ADD CONSTRAINT "ResearchProposal_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchProposalEvidence" ADD CONSTRAINT "ResearchProposalEvidence_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "ResearchProposal"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ResearchProposalEvidence" ADD CONSTRAINT "ResearchProposalEvidence_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "ResearchEvidence"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PinEvidenceLink" ADD CONSTRAINT "PinEvidenceLink_pinId_fkey" FOREIGN KEY ("pinId") REFERENCES "Pin"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PinEvidenceLink" ADD CONSTRAINT "PinEvidenceLink_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "ResearchEvidence"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PinEvidenceLink" ADD CONSTRAINT "PinEvidenceLink_proposalId_fkey" FOREIGN KEY ("proposalId") REFERENCES "ResearchProposal"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Supabase exposes public tables through its Data API: block that, as
-- for every other table (the app connects as the owner, which bypasses RLS)
ALTER TABLE "ResearchTask" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ResearchRunner" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ResearchRun" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ResearchEvidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ResearchProposal" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ResearchProposalEvidence" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "PinEvidenceLink" ENABLE ROW LEVEL SECURITY;

COMMIT;
