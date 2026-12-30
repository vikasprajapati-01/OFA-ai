import { start, user } from './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
const { pool, call, used, history, submit, redis, server } = await start();

test('readiness coalesces concurrent probes and keeps schema details private', async t => {
    const query = t.mock.method(pool, 'query', async () => ({ rows: [{ issue: 'creations.title' }] }));
    const probe = () => fetch('http://127.0.0.1:' + server.address().port + '/ready');
    for (const response of await Promise.all([probe(), probe(), probe()])) {
        assert.equal(response.status, 503);
        assert.equal(response.headers.get('cache-control'), 'no-store');
        assert.deepEqual(await response.json(), { ok: false });
    }
    assert.equal(query.mock.callCount(), 1);
    query.mock.restore();
    const { checkDatabase } = await import('../config/readiness.js');
    assert.equal(await checkDatabase(), true);
});

test('invalid pagination and unrepresentable text fail before storage or charging', async () => {
    const id = user();
    for (const params of ['limit=0', 'limit=101', 'offset=-1', 'limit=1&limit=2', 'offset=1x']) {
        assert.equal((await call(id, 'user/get-user-creations?' + params)).status, 400);
    }
    for (const text of ['a\0b', 'x\ud800']) {
        assert.equal((await submit(id, 'x', text)).status, 400);
        assert.equal((await call(id, 'queue/generate-article', { prompt: text })).status, 400);
        assert.equal((await call(id, 'user/creations/1', { title: text }, 'x', 'PATCH')).status, 400);
    }
    assert.equal(await used(id), 0);
});

test('invalid JSON and unsupported encodings return safe client errors', async () => {
    for (const [type, status] of [['application/json', 400], ['application/json; charset=ascii', 415]]) {
        const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/ai/generate-article', {
            method: 'POST', headers: { 'Content-Type': type }, body: '{"private-marker":'
        });
        assert.equal(response.status, status);
        assert.doesNotMatch(await response.text(), /private-marker/);
    }
});

test('missing schema returns safe 503s with correlated diagnostics', async t => {
    const logs = [];
    t.mock.method(console,'log', line => logs.push(line));
    const query = pool.query.bind(pool);
    t.mock.method(pool,'query', (sql, params)=>{
        if (sql.includes('reserve_operation') || sql.includes('expire_sync'))
            throw Object.assign(Error('private-marker'),{code:'42883'});
        if (sql.includes('json_agg')) throw Object.assign(Error('column "title" does not exist'),{code:'42703'});
        return query(sql,params);
    });
    const id = user();
    for (const path of ['user/usage','user/get-user-creations','ai/generate-article','ai/generate-blog-title','ai/generate-image']) {
        const result = await call(id,path,path.startsWith('ai/') ? {prompt:'private-marker'} : undefined);
        assert.equal(result.status,503);
        assert.ok(result.requestId);
        assert.doesNotMatch(JSON.stringify(result),/private-marker|title|42883|42703|stack/);
        const entry = logs.map(line=>JSON.parse(line)).find(log=>log.event==='request_error' && log.requestId===result.requestId);
        assert.ok(entry.operation && entry.stack.length);
        assert.equal(entry.code,path.endsWith('creations') ? '42703' : '42883');
    }
    assert.doesNotMatch(logs.join(''),/private-marker/);
});

test('owner-only history, invalidation, pagination, rename and delete', async () => {
    const a = user(), b = user();
    assert.equal((await history(a)).total, 0);
    await submit(a, 'first');
    const { creations } = await history(a);
    assert.equal(creations[0].content, null);
    assert.equal((await history(b)).total, 0);
    const id = creations[0].id;
    const path = 'user/creations/' + id;
    assert.equal((await call(b, 'user/get-creation/' + id)).status, 404);
    assert.equal((await call(b, path, { title: 'x' }, 'x', 'PATCH')).status, 404);
    assert.equal((await call(b, path, null, 'x', 'DELETE')).status, 404);
    await call(a, path, { title: 'Draft' }, 'x', 'PATCH');
    assert.equal((await history(a)).creations[0].title, 'Draft');
    const empty = await call(a, 'user/get-user-creations?offset=2');
    assert.equal(empty.total, 1);
    assert.equal(empty.creations.length, 0);
    await call(a, path, null, 'x', 'DELETE');
    assert.equal((await history(a)).total, 0);
    assert.equal((await submit(a, 'first')).status, 410);
    assert.equal(await used(a), 1);
});

test('failed generation refunds, keeps warm cache and never double refunds', async () => {
    const id = user();
    await history(id);
    process.env.FAKE_AI_FAIL_RATE = '1';
    try { assert.equal((await submit(id, 'bad')).status, 502); }
    finally { process.env.FAKE_AI_FAIL_RATE = '0'; }
    assert.ok(await redis.get('ofa:list:' + id));
    assert.equal((await submit(id, 'bad')).status, 410);
    assert.equal(await used(id), 0);
});

test('removes temporary files before responding to valid and invalid uploads', async () => {
    const before = await readdir(tmpdir());
    for (const [type, name, route] of [['image/png','image','remove-image-bg'],['application/pdf','resume','review-resume']]) {
        const form = new FormData();
        form.append(name, new Blob(['invalid'], { type }), 'synthetic');
        assert.equal((await call(user(), 'ai/' + route, form, 'x', 'POST', 'premium')).status, 400);
    }
    const valid = new FormData();
    valid.append('image', new Blob([Buffer.from('89504e470d0a1a0a','hex')], { type:'image/png' }), 'synthetic.png');
    assert.equal((await call(user(), 'ai/remove-image-bg', valid, 'x', 'POST', 'premium')).status, 200);
    assert.deepEqual((await readdir(tmpdir())).filter(x => !before.includes(x)), []);
});

test('a late cache fill cannot restore an invalidated page', async () => {
    const { readList, storeList } = await import('../config/cache.js');
    const id = user();
    const { version } = await readList(id);
    await submit(id);
    await storeList(id, version, '{"total":0}');
    assert.equal((await history(id)).total, 1);
});

test('provider completes but saving the result fails, rolling back the charge', async t => {
    const id = user();
    const query = pool.query.bind(pool);
    const mock = t.mock.method(pool, 'query', (sql, params) => {
        if (sql.includes('save_operation')) return query(sql, [params[0], params[1], null, params[3]]);
        return query(sql, params);
    });
    const result = await submit(id, 'save-failure');
    assert.equal(result.status, 502);
    assert.equal(result.operationFailed, true);
    mock.mock.restore();
    assert.equal((await history(id)).total, 0);
    assert.equal(await used(id), 0);
});

test('metrics exclude private values and Redis loss falls back to the database', async () => {
    const id = user();
    redis.disconnect();
    assert.equal((await submit(id, 'x', 'private-marker')).status, 200);
    assert.equal((await history(id)).total, 1);
    assert.equal((await submit(id, 'bad-prompt', '')).status, 400);
    const metrics = await (await fetch('http://127.0.0.1:' + server.address().port + '/metrics')).text();
    assert.ok(metrics.includes('http_request_duration_seconds_count'));
    assert.ok(metrics.includes('route="/api/ai/generate-article",status_code="400"'));
    assert.ok(!metrics.includes(id) && !metrics.includes('private-marker'));
});
