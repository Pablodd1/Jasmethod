BEGIN;
CREATE TABLE "NolioObservation" (
  "key" TEXT NOT NULL PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "ownerHash" TEXT NOT NULL,
  "day" TEXT NOT NULL,
  "sessionId" TEXT,
  "observedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "expiresAt" TIMESTAMP(3) NOT NULL,
  "encrypted" TEXT NOT NULL
);
CREATE INDEX "NolioObservation_userId_ownerHash_day_idx" ON "NolioObservation"("userId","ownerHash","day");
CREATE INDEX "NolioObservation_expiresAt_idx" ON "NolioObservation"("expiresAt");
ALTER TABLE "NolioObservation" ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE "NolioObservation" FROM PUBLIC;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN
    EXECUTE 'REVOKE ALL ON TABLE "NolioObservation" FROM anon';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN
    EXECUTE 'REVOKE ALL ON TABLE "NolioObservation" FROM authenticated';
  END IF;
END $$;
COMMIT;
