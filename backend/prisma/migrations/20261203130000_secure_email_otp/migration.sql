-- Invalidate legacy codes and remove their plaintext values.
ALTER TABLE "EmailOtp" ADD COLUMN "codeHash" TEXT;
ALTER TABLE "EmailOtp" ADD COLUMN "attempts" INTEGER NOT NULL DEFAULT 0;
UPDATE "EmailOtp" SET "used" = TRUE, "codeHash" = '';
ALTER TABLE "EmailOtp" ALTER COLUMN "codeHash" SET NOT NULL;
ALTER TABLE "EmailOtp" DROP COLUMN "code";
CREATE INDEX "EmailOtp_email_purpose_createdAt_idx" ON "EmailOtp"("email", "purpose", "createdAt");