-- Supabase exposes the public schema through its REST API. Turning on row level security
-- with no policies means that API (anon/authenticated roles) can read or change nothing.
-- The app connects as the table owner, which is not affected by row level security.
DO $$
DECLARE
  table_name text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'Lecturer', 'Class', 'Student', 'AttendanceSession', 'AttendanceRecord',
    'LocationPing', 'SessionArchive', 'EmailOtp', 'LecturerPushDevice', '_prisma_migrations'
  ]
  LOOP
    IF to_regclass(format('public.%I', table_name)) IS NOT NULL THEN
      EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
    END IF;
  END LOOP;
END $$;
