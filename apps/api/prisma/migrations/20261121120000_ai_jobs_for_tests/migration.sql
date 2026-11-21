-- AlterTable
ALTER TABLE "ai_jobs" ADD COLUMN     "testId" TEXT,
ADD COLUMN     "testModuleId" TEXT;

-- CreateIndex
CREATE INDEX "ai_jobs_testId_idx" ON "ai_jobs"("testId");

