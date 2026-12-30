-- A healthy database returns no rows. Reads catalogs only.
WITH required_columns(rel, cols) AS (VALUES
    ('creations', 'id user_id prompt content type created_at title operation_id'),
    ('user_usage', 'user_id free_usage'),
    ('operations', 'id user_id request_key fingerprint kind charged queued pending_prompt state created_at checked_at')
), functions(signature) AS (VALUES
    ('reserve_operation(text,text,text,text,boolean,boolean,text,integer)'),
    ('save_operation(uuid,text,text,text)'), ('fail_operation(uuid)'), ('expire_sync(text)')
), indexes(name) AS (VALUES
    ('idx_creations_user_created'), ('operations_expiry'), ('operations_recovery')
), unique_keys(rel, cols) AS (VALUES
    ('user_usage','user_id'), ('creations','id'), ('creations','operation_id'),
    ('operations','id'), ('operations','user_id request_key')
), privileges(rel, actions) AS (VALUES
    ('creations','SELECT INSERT UPDATE DELETE'), ('user_usage','SELECT INSERT UPDATE'),
    ('operations','SELECT INSERT UPDATE DELETE')
)
SELECT rel || '.' || col AS issue
FROM required_columns, unnest(string_to_array(cols,' ')) AS col
WHERE NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid=to_regclass('public.' || rel)
    AND attname=col AND attnum>0 AND NOT attisdropped)
UNION ALL
SELECT 'creations.operation_id foreign key'
WHERE NOT EXISTS (
    SELECT FROM pg_constraint fk
    JOIN pg_attribute src ON src.attrelid=fk.conrelid AND src.attname='operation_id'
    JOIN pg_attribute dest ON dest.attrelid=fk.confrelid AND dest.attname='id'
    WHERE fk.contype='f' AND fk.convalidated AND fk.conrelid=to_regclass('public.creations')
        AND fk.confrelid=to_regclass('public.operations')
        AND fk.conkey=ARRAY[src.attnum] AND fk.confkey=ARRAY[dest.attnum]
)
UNION ALL
SELECT signature FROM functions
WHERE has_function_privilege(to_regprocedure('public.' || signature),'EXECUTE') IS NOT TRUE
UNION ALL
SELECT name FROM indexes
WHERE NOT EXISTS (SELECT FROM pg_index WHERE indexrelid=to_regclass('public.' || name) AND indisvalid)
UNION ALL
SELECT rel || ' unique ' || cols FROM unique_keys
WHERE NOT EXISTS (
    SELECT FROM pg_index i WHERE i.indrelid=to_regclass('public.' || rel)
    AND i.indisvalid AND i.indisunique AND i.indimmediate AND i.indpred IS NULL
    AND i.indexprs IS NULL AND i.indnkeyatts=cardinality(string_to_array(cols,' '))
    AND (SELECT string_agg(a.attname,' ' ORDER BY k.position)
         FROM unnest(i.indkey) WITH ORDINALITY k(num,position)
         JOIN pg_attribute a ON a.attrelid=i.indrelid AND a.attnum=k.num
         WHERE k.position<=i.indnkeyatts) = cols
)
UNION ALL
SELECT rel || ' ' || action FROM privileges, unnest(string_to_array(actions,' ')) AS action
WHERE has_table_privilege(to_regclass('public.' || rel), action) IS NOT TRUE
UNION ALL
SELECT 'creations.id sequence' WHERE CASE WHEN to_regclass('public.creations') IS NOT NULL THEN
    has_sequence_privilege(pg_get_serial_sequence('public.creations','id'),'USAGE') IS NOT TRUE ELSE false END
UNION ALL
SELECT 'public schema search path' WHERE current_schema() IS DISTINCT FROM 'public';
