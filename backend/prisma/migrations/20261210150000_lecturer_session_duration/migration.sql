-- Lecturer-configurable class session length (minutes). Existing lecturers keep the 120-minute default.
ALTER TABLE "Lecturer" ADD COLUMN "sessionDurationMinutes" INTEGER NOT NULL DEFAULT 120;
