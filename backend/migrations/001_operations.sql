-- Run as the schema owner on the direct connection during a quiet window.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '2min';
SET LOCAL search_path = public, pg_temp;
CREATE TABLE IF NOT EXISTS creations (
    id serial PRIMARY KEY,
    user_id text NOT NULL,
    prompt text NOT NULL,
    content text NOT NULL,
    type text NOT NULL,
    created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS user_usage (
    user_id text PRIMARY KEY,
    free_usage integer NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_creations_user_created ON creations (user_id, created_at DESC);

-- Existing creations keep NULL operation IDs. A deleted result leaves its receipt.
CREATE TABLE IF NOT EXISTS operations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id text NOT NULL,
    request_key text NOT NULL,
    fingerprint text NOT NULL,
    kind text NOT NULL,
    charged boolean NOT NULL,
    queued boolean NOT NULL,
    pending_prompt text,
    state text NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'completed', 'failed')),
    created_at timestamptz NOT NULL DEFAULT now(),
    checked_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (user_id, request_key)
);
ALTER TABLE creations ADD COLUMN IF NOT EXISTS operation_id uuid UNIQUE REFERENCES operations(id);
ALTER TABLE creations ADD COLUMN IF NOT EXISTS title text;
CREATE INDEX IF NOT EXISTS operations_recovery ON operations (checked_at) WHERE queued AND state='pending';
CREATE INDEX IF NOT EXISTS operations_expiry ON operations (user_id, created_at) WHERE NOT queued AND state='pending';

-- The state transition and its side effect share a transaction. Only one caller
-- can change pending to a terminal state, even after a lost commit response.
CREATE OR REPLACE FUNCTION fail_operation(op uuid) RETURNS boolean LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE receipt operations%ROWTYPE;
BEGIN
    UPDATE operations SET state='failed', pending_prompt=NULL
      WHERE id=op AND state='pending' RETURNING * INTO receipt;
    IF NOT FOUND THEN RETURN false; END IF;
    IF receipt.charged THEN
        UPDATE user_usage SET free_usage=free_usage-1
          WHERE user_id=receipt.user_id AND free_usage>0;
        IF NOT FOUND THEN RAISE EXCEPTION 'Missing reservation'; END IF;
    END IF;
    RETURN true;
END $$;

CREATE OR REPLACE FUNCTION expire_sync(owner_id text) RETURNS integer LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE op uuid;
DECLARE released integer := 0;
BEGIN
    FOR op IN SELECT id FROM operations WHERE user_id=owner_id AND NOT queued
        AND state='pending' AND created_at < now()-interval '5 minutes'
        ORDER BY id FOR UPDATE SKIP LOCKED
    LOOP
        IF fail_operation(op) THEN released := released+1; END IF;
    END LOOP;
    RETURN released;
END $$;

CREATE OR REPLACE FUNCTION reserve_operation(owner_id text, client_key text, signature text,
    tool text, meter boolean, background boolean, job_prompt text, quota int)
RETURNS TABLE (op_id uuid, outcome text) LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE receipt operations%ROWTYPE;
BEGIN
    PERFORM expire_sync(owner_id);
    INSERT INTO operations(user_id,request_key,fingerprint,kind,charged,queued,pending_prompt)
        VALUES(owner_id,client_key,signature,tool,meter,background,job_prompt)
        ON CONFLICT (user_id,request_key) DO NOTHING RETURNING * INTO receipt;
    IF NOT FOUND THEN
        SELECT * INTO STRICT receipt FROM operations WHERE user_id=owner_id AND request_key=client_key;
        RETURN QUERY SELECT receipt.id, CASE WHEN receipt.fingerprint=signature AND receipt.queued=background
            AND receipt.kind=tool THEN receipt.state ELSE 'conflict' END;
        RETURN;
    END IF;
    IF meter THEN
        UPDATE user_usage SET free_usage=free_usage+1
            WHERE user_id=owner_id AND free_usage<quota;
        IF NOT FOUND THEN
            DELETE FROM operations WHERE id=receipt.id;
            RETURN QUERY SELECT NULL::uuid, CASE WHEN EXISTS(SELECT FROM user_usage WHERE user_id=owner_id AND free_usage>=quota)
                THEN 'limit' ELSE 'initialize' END;
            RETURN;
        END IF;
    END IF;
    RETURN QUERY SELECT receipt.id, 'new'::text;
END $$;

CREATE OR REPLACE FUNCTION save_operation(op uuid, description text, result text, result_type text)
RETURNS boolean LANGUAGE plpgsql SET search_path = public, pg_temp AS $$
DECLARE owner_id text;
BEGIN
    UPDATE operations SET state='completed', pending_prompt=NULL
        WHERE id=op AND state='pending' RETURNING user_id INTO owner_id;
    IF NOT FOUND THEN RETURN false; END IF;
    INSERT INTO creations(user_id, operation_id, prompt, content, type)
        VALUES (owner_id, op, description, result, result_type);
    RETURN true;
END $$;
COMMIT;
