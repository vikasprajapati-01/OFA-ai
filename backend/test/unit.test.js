import './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';

const env = { NODE_ENV: 'test', LOAD_TEST: 'true', LOAD_TEST_SECRET: 'local',
    LOCAL_DATABASE_URL: 'postgres://postgres:test@127.0.0.1:5432/loadtest', REDIS_URL: 'redis://localhost:6379' };
Object.assign(process.env, env);
const { validate } = await import('../config/runtime.js');

test('production requires a trusted origin, matching Clerk modes and no lab diagnostics', () => {
    const production = {NODE_ENV:'production',VERCEL:'1',VERCEL_ENV:'production',
        FRONTEND_ORIGIN:'https://example.invalid',DATABASE_URL:'postgresql://test:test@example.invalid/db',
        CLERK_SECRET_KEY:'sk_live_dummy',CLERK_PUBLISHABLE_KEY:'pk_live_dummy',GEMINI_API_KEY:'dummy',
        CLIPDROP_API_KEY:'dummy',CLOUDINARY_CLOUD_NAME:'dummy',CLOUDINARY_API_KEY:'dummy',CLOUDINARY_API_SECRET:'dummy'};
    assert.deepEqual(validate(production),{lab:false,metrics:false,queue:false});
    const testKeys = {...production, CLERK_SECRET_KEY:'sk_test_dummy', CLERK_PUBLISHABLE_KEY:'pk_test_dummy'};
    assert.throws(() => validate({...testKeys, VERCEL:undefined, VERCEL_ENV:undefined}), /live Clerk/);
    assert.throws(() => validate({...testKeys, VERCEL:undefined, NODE_ENV:undefined}), /live Clerk/);
    assert.equal(validate({...testKeys, VERCEL_ENV:'preview'}).lab, false);
    for (const changes of [{FRONTEND_ORIGIN:'*'},{FRONTEND_ORIGIN:undefined},{FRONTEND_ORIGIN:'https://example.invalid/path'},
        {CLERK_SECRET_KEY:'sk_test_dummy'},{ENABLE_DB_HEALTH:'true'},{LOAD_TEST:'true'},{DATABASE_URL:'bad'},
        {QUEUE_ENABLED:'true'},{METRICS:'true'},{FAKE_AI_DELAY_MS:'5'},{PORT:'99999'}]) {
        assert.throws(()=>validate({...production,...changes}));
    }
});

test('diagnostics keep safe SQL context and omit arbitrary exception detail', async () => {
    const { diagnostic } = await import('../config/errors.js');
    const failure = Object.assign(Error('private-marker'),{code:'42883',detail:'private-marker',config:{token:'private-marker'}});
    const entry = diagnostic(failure,'reserve_operation');
    assert.equal(entry.reason,'Missing database function');
    assert.ok(entry.stack.length);
    assert.doesNotMatch(JSON.stringify(entry),/private-marker/);
});

test('isolated configuration rejects fallback, production mode, credentials and driver overrides', () => {
    assert.equal(validate(env).lab, true);
    for (const change of [{ LOAD_TEST: 'false' }, { LOAD_TEST: 'yes' }, { NODE_ENV: 'production' },
        { VERCEL: '1' }, { VERCEL_ENV: 'preview' }, { CLERK_SECRET_KEY: 'dummy' }, { LOAD_TEST_SECRET: '' }, { DATABASE_URL: 'dummy' },
        { LOCAL_DATABASE_URL: undefined }, { LOCAL_DATABASE_URL: env.LOCAL_DATABASE_URL + '?host=example.invalid' },
        { REDIS_URL: 'redis://example.invalid:6379' }, { REDIS_URL: '' }, { WORKER_CONCURRENCY: '0' }]) {
        assert.throws(() => validate({ ...env, ...change }));
    }
    assert.throws(() => validate({ QUEUE_ENABLED: 'true' }));
    assert.throws(() => validate({ METRICS: 'true' }));
});

test('mock auth needs both synthetic identity and secret', async () => {
    const { mockSession } = await import('../middleware/auth.js');
    const mock = (id, secret) => mockSession({ get: k => k.endsWith('user') ? id : secret });
    assert.equal(mock('loadtest_x', 'local'), 'loadtest_x');
    assert.equal(mock('user_x', 'local'), undefined);
    assert.equal(mock('loadtest_x', 'wrong'), undefined);
});

test('worker and benchmark require explicit lab configuration before importing application clients', async () => {
    const { spawnSync } = await import('node:child_process');
    for (const file of ['worker.js','test/benchmark.js']) {
        const result = spawnSync(process.execPath, [file], {
            env: { NODE_ENV:'production', LOAD_TEST:'false' }, encoding:'utf8', timeout:5000
        });
        assert.match(result.stderr, /Isolated lab entry point/);
    }
});
