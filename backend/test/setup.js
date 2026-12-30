import { randomUUID } from 'node:crypto';
import { after } from 'node:test';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';

if (process.env.NODE_ENV === 'production' || process.env.VERCEL) throw Error('Tests require a local environment');
Object.assign(process.env, {
    LOAD_TEST: 'true', NODE_ENV: 'test', LOAD_TEST_SECRET: 'test-only',
    // The forked worker inherits this queue without a previous worker's stall-check lock.
    TEST_QUEUE_ID: randomUUID(),
    QUEUE_ENABLED: 'true', METRICS: 'true', RATE_LIMIT_PER_MIN: '10000',
    FAKE_AI_DELAY_MS: '20', FAKE_AI_FAIL_RATE: '0', FAKE_UPLOAD_DELAY_MS: '1',
    FAKE_IMAGE_DELAY_MS: '1'
});

export const user = () => 'loadtest_' + randomUUID();
export const waitFor = async fn => {
    for (let i = 0; i < 200; i++) {
        if (await fn()) return;
        await sleep(50);
    }
    throw Error('Condition timed out');
};

export async function start() {
    const { default: app } = await import('../app.js');
    const { default: sql, pool } = await import('../config/db.js');
    const { redis } = await import('../config/cache.js');
    const { getQueue } = await import('../config/queue.js');
    const server = app.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const queue = getQueue();
    after(async () => {
        server.close();
        redis?.disconnect();
        await queue.close();
        await pool.end();
    });
    await waitFor(() => redis?.status === 'ready');
    const call = async (id, url, data, key = randomUUID(), method = data ? 'POST' : 'GET', plan = 'free') => {
        const form = data instanceof FormData;
        const response = await fetch(`http://127.0.0.1:${server.address().port}/api/${url}`, {
            method, headers: { 'x-load-test-user': id, 'x-load-test-secret': 'test-only', 'x-load-test-plan': plan,
                'Idempotency-Key': key, ...(!form && { 'Content-Type': 'application/json' }) },
            body: form || data == null ? data : JSON.stringify(data)
        });
        return { status: response.status, ...await response.json() };
    };
    const used = async id => (await call(id, 'user/usage')).used;
    const history = async id => call(id, 'user/get-user-creations');
    const submit = (id, key, prompt = 'synthetic') => call(id, 'ai/generate-article', { prompt }, key);
    return { call, used, history, submit, pool, sql, queue, redis, server };
}
