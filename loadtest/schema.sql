-- Lab-only guard. The application migration runs first in Compose and CI.
DO $$
BEGIN
    IF current_database() <> 'loadtest' OR to_regclass('public.operations') IS NULL THEN
        RAISE EXCEPTION 'Expected a migrated loadtest database';
    END IF;
END $$;
