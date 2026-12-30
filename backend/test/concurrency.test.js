import { start, user } from './setup.js';
import test from 'node:test';
import assert from 'node:assert/strict';
const { sql, pool, used, history, submit } = await start();
const { fail, reserve, save } = await import('../services/operations.js');
const many = (n, fn) => Promise.all(Array.from({ length: n }, (_, i) => fn(i)));
const take = async userId => (await reserve({ userId, plan: 'free', get: () => undefined }, 'article', 'x')).id;

test('32 simultaneous HTTP requests use independent connections but only ten slots', async () => {
    const id = user();
    const results = await many(32, () => submit(id));
    assert.ok(pool.totalCount > 1);
    assert.equal(results.filter(r => r.status === 200).length, 10);
    assert.equal(results.filter(r => r.status === 403).length, 22);
    assert.equal(await used(id), 10);
    assert.equal((await history(id)).total, 10);
});

test('duplicate submissions replay a successful response and reject a changed prompt', async () => {
    const id = user();
    const attempts = await many(12, () => submit(id, 'same'));
    assert.ok(attempts.every(r => [200,409].includes(r.status)));
    assert.equal((await submit(id, 'same')).status, 200);
    assert.equal((await submit(id, 'same', 'changed')).status, 409);
    assert.equal(await used(id), 1);
    assert.equal((await history(id)).total, 1);
});

test('repeated completion and simultaneous refunds never release another slot', async () => {
    const id = user();
    const success = await take(id);
    const failure = await take(id);
    const commits = await many(6, () => save(success, id, 'x', 'ok', 'article'));
    assert.equal(commits.filter(Boolean).length, 1);
    const [refunds] = await Promise.all([many(10, () => fail(failure)), many(5, () => take(id))]);
    assert.equal(refunds.filter(Boolean).length, 1);
    assert.equal(await fail(success), false);
    assert.equal(await used(id), 6);
    assert.equal((await history(id)).total, 1);
});

test('interrupted synchronous request is reclaimed and fenced from late writes', async () => {
    const id = user();
    const op = await take(id);
    await sql`UPDATE operations SET created_at=now()-interval '6 minutes' WHERE id=${op}`;
    assert.equal(await used(id), 0);
    assert.equal(await save(op, id, 'x', 'late', 'article'), false);
    assert.equal(await fail(op), false);
    assert.equal(await used(id), 0);
});

test('a failed refund rolls back and retry restores just its own reservation', async t => {
    const id = user();
    await take(id);
    const op = await take(id);
    const query = t.mock.method(pool, 'query');
    query.mock.mockImplementationOnce(async () => { throw Error('Simulated outage'); });
    await assert.rejects(fail(op), /Simulated outage/);
    query.mock.restore();
    assert.equal(await used(id), 2);
    assert.equal(await fail(op), true);
    assert.equal(await fail(op), false);
    assert.equal(await used(id), 1);
});

test('existing usage is preserved and premium operations never alter it', async () => {
    const id = user();
    await sql`INSERT INTO user_usage VALUES (${id},9)`;
    await take(id);
    const { id: premium } = await reserve({ userId:id, plan:'premium', get:()=>undefined }, 'article', 'premium');
    await fail(premium);
    assert.equal(await used(id), 10);
    assert.equal((await submit(id)).status, 403);
});
