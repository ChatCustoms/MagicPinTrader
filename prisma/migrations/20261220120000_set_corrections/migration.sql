-- Community Set Catalog, step 9: suggested fixes to published sets
-- (SetCorrection) and each set's history (SetChange). Adds two tables
-- and two enums; changes no existing table or row.
-- Rollback: prisma/rollback/20261220120000_set_corrections.sql
BEGIN;

-- CreateEnum
CREATE TYPE "CorrectionStatus" AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED');

-- CreateEnum
CREATE TYPE "SetChangeKind" AS ENUM ('SUBMITTED', 'EDITED', 'APPROVED', 'REJECTED', 'NEEDS_REVISION', 'ARCHIVED', 'RESTORED', 'CORRECTION_ACCEPTED');

-- CreateTable
CREATE TABLE "SetCorrection" (
    "id" TEXT NOT NULL,
    "setId" TEXT NOT NULL,
    "createdById" TEXT,
    "status" "CorrectionStatus" NOT NULL DEFAULT 'PENDING',
    "message" TEXT NOT NULL,
    "base" JSONB NOT NULL,
    "proposed" JSONB NOT NULL,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reviewNotes" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SetCorrection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SetChange" (
    "id" TEXT NOT NULL,
    "setId" TEXT NOT NULL,
    "actorId" TEXT,
    "kind" "SetChangeKind" NOT NULL,
    "details" JSONB NOT NULL DEFAULT '[]',
    "correctionId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SetChange_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "SetCorrection_setId_status_idx" ON "SetCorrection"("setId", "status");

-- CreateIndex
CREATE INDEX "SetCorrection_status_createdAt_idx" ON "SetCorrection"("status", "createdAt");

-- CreateIndex
CREATE INDEX "SetCorrection_createdById_idx" ON "SetCorrection"("createdById");

-- CreateIndex
CREATE INDEX "SetCorrection_reviewedById_idx" ON "SetCorrection"("reviewedById");

-- CreateIndex
CREATE INDEX "SetChange_setId_createdAt_idx" ON "SetChange"("setId", "createdAt");

-- CreateIndex
CREATE INDEX "SetChange_actorId_idx" ON "SetChange"("actorId");

-- CreateIndex
CREATE INDEX "SetChange_correctionId_idx" ON "SetChange"("correctionId");

-- AddForeignKey
ALTER TABLE "SetCorrection" ADD CONSTRAINT "SetCorrection_setId_fkey" FOREIGN KEY ("setId") REFERENCES "Set"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SetCorrection" ADD CONSTRAINT "SetCorrection_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SetCorrection" ADD CONSTRAINT "SetCorrection_reviewedById_fkey" FOREIGN KEY ("reviewedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SetChange" ADD CONSTRAINT "SetChange_setId_fkey" FOREIGN KEY ("setId") REFERENCES "Set"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SetChange" ADD CONSTRAINT "SetChange_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "SetChange" ADD CONSTRAINT "SetChange_correctionId_fkey" FOREIGN KEY ("correctionId") REFERENCES "SetCorrection"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- One waiting suggestion per person per set (Prisma can't express a
-- partial unique index; it ignores this one)
CREATE UNIQUE INDEX "SetCorrection_one_pending_key" ON "SetCorrection"("setId", "createdById") WHERE "status" = 'PENDING';

-- Supabase exposes public tables through its Data API: block that, as
-- for every other table (the app connects as the owner, which bypasses RLS)
ALTER TABLE "SetCorrection" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "SetChange" ENABLE ROW LEVEL SECURITY;

COMMIT;
