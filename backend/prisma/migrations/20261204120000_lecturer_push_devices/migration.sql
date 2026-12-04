CREATE TABLE "LecturerPushDevice" (
    "id" TEXT NOT NULL,
    "lecturerId" TEXT NOT NULL,
    "token" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LecturerPushDevice_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "LecturerPushDevice_token_key" ON "LecturerPushDevice"("token");
CREATE INDEX "LecturerPushDevice_lecturerId_idx" ON "LecturerPushDevice"("lecturerId");

ALTER TABLE "LecturerPushDevice"
  ADD CONSTRAINT "LecturerPushDevice_lecturerId_fkey"
  FOREIGN KEY ("lecturerId") REFERENCES "Lecturer"("id")
  ON DELETE CASCADE ON UPDATE CASCADE;