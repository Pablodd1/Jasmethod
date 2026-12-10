ALTER TABLE "Workout" ADD COLUMN "nolioReceipt" TEXT;
ALTER TABLE "Workout" ADD COLUMN "nolioRemoteId" TEXT;
CREATE UNIQUE INDEX "Workout_nolioRemoteId_key" ON "Workout"("nolioRemoteId");
ALTER TABLE "Connector" ADD COLUMN "nolioPublishing" TEXT;
