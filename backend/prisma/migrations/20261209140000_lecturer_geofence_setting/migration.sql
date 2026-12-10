-- Lecturer-configurable attendance range (metres). Existing lecturers keep the 100m default.
ALTER TABLE "Lecturer" ADD COLUMN "geofenceRadiusMeters" INTEGER NOT NULL DEFAULT 100;
