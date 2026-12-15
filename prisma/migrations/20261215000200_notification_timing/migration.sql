-- Preserve existing schedules. Each athlete must choose new timing explicitly.
ALTER TABLE "ManualWorkoutEmailPreference" ADD COLUMN "eveningPreview" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "CommunicationPreference" ADD COLUMN "feedbackAfterTraining" BOOLEAN NOT NULL DEFAULT false;
