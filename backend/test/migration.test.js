import './setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import '../config/runtime.js';

test('upgrade the previous schema twice, preserving history, counts and operation receipts', async () => {
    const database = 'upgrade_' + randomUUID().replaceAll('-', '');
    const connectionString = process.env.LOCAL_DATABASE_URL;
    const admin = new pg.Client({ connectionString });
    const db = new pg.Client({ connectionString: connectionString.replace(/loadtest$/,database) });
    const script = name => readFile(new URL('../migrations/' + name + '.sql', import.meta.url), 'utf8');
    const migration = await script('001_operations');
    const check = await script('verify');
    await admin.connect();
    try {
        await admin.query('CREATE DATABASE ' + database);
        await db.connect();
        await db.query(`
            CREATE TABLE creations (id serial PRIMARY KEY, user_id text NOT NULL, prompt text NOT NULL,
                content text NOT NULL, type text NOT NULL, created_at timestamptz DEFAULT now(),
                updated_at timestamptz DEFAULT now());
            CREATE TABLE user_usage(user_id text PRIMARY KEY, free_usage integer NOT NULL DEFAULT 0);
            CREATE INDEX idx_creations_user_created ON creations (user_id, created_at DESC);
            INSERT INTO creations(user_id,prompt,content,type) VALUES ('owner','topic','saved','article');
            INSERT INTO user_usage VALUES ('owner',9);`);
        assert.ok((await db.query(check)).rows.some(row => row.issue === 'creations.title'));
        await assert.rejects(db.query('SELECT title FROM creations'), {code:'42703'});
        const reserve = "SELECT * FROM reserve_operation('owner','key','hash','article',true,false,null,10)";
        await assert.rejects(db.query(reserve), {code:'42883'});
        await db.query(migration);
        assert.deepEqual((await db.query(check)).rows, []);
        assert.equal((await db.query('SELECT free_usage FROM user_usage')).rows[0].free_usage,9);
        const op = (await db.query(reserve)).rows[0];
        assert.equal(op.outcome,'new');
        await db.query("SELECT save_operation($1,'new','draft','article')",[op.op_id]);
        await db.query(migration);
        assert.deepEqual((await db.query(check)).rows, []);
        assert.equal((await db.query(reserve)).rows[0].outcome,'completed');
        assert.equal((await db.query('SELECT free_usage FROM user_usage')).rows[0].free_usage,10);
        assert.deepEqual((await db.query('SELECT id,content FROM creations ORDER BY id')).rows,
            [{id:1,content:'saved'},{id:2,content:'draft'}]);
        await db.query('ALTER TABLE creations DROP CONSTRAINT creations_operation_id_fkey');
        assert.deepEqual((await db.query(check)).rows, [{issue:'creations.operation_id foreign key'}]);
    } finally {
        await db.end();
        await admin.query('DROP DATABASE IF EXISTS ' + database);
        await admin.end();
    }
});
