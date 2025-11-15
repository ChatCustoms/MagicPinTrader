-- CreateEnum
CREATE TYPE "PinStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- AlterEnum
ALTER TYPE "UserRole" ADD VALUE 'MODERATOR';

-- AlterTable
ALTER TABLE "Pin" ADD COLUMN     "moderatedAt" TIMESTAMP(3),
ADD COLUMN     "moderatedById" TEXT,
ADD COLUMN     "moderationNotes" TEXT,
ADD COLUMN     "status" "PinStatus" NOT NULL DEFAULT 'PENDING';

-- CreateIndex
CREATE INDEX "Pin_status_idx" ON "Pin"("status");

-- CreateIndex
CREATE INDEX "Pin_moderatedById_idx" ON "Pin"("moderatedById");

-- AddForeignKey
ALTER TABLE "Pin" ADD CONSTRAINT "Pin_moderatedById_fkey" FOREIGN KEY ("moderatedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
