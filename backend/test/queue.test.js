import { start, user, waitFor } from './setup.js';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import test from 'node:test';
import assert from 'node:assert/strict';
import { Worker } from 'bullmq';
const { sql, call, queue, used, history } = await start();
const { processJob, recover } = await import('../services/jobs.js');
const { QUEUE_NAME, connection } = await import('../config/queue.js');
const { fail } = await import('../services/operations.js');
const submit = id => call(id, 'queue/generate-article', { prompt: 'synthetic' }, 'retry');
const expire = id => sql`UPDATE operations SET checked_at=now()-interval '1 minute' WHERE id=${id}`;

test('lost response, killed worker after commit, stalled redelivery and job expiry', { timeout: 20000 }, async t => {
    const id = user();
    await history(id);
    const { jobId } = await submit(id);
    assert.ok(jobId);
    assert.equal((await submit(id)).jobId, jobId);
    const path = 'queue/jobs/' + jobId;
    assert.equal((await call(user(), path)).status, 404);
    const child = fork(new URL('./interrupt.js', import.meta.url));
    t.after(() => child.kill());
    const [saved] = await once(child, 'message', { signal: AbortSignal.timeout(8000) });
    assert.equal(saved, jobId);
    child.kill('SIGKILL');
    await once(child, 'exit');
    let deliveries = 0;
    const replacement = new Worker(QUEUE_NAME, job => {
        if (job.id === jobId) deliveries++;
        return processJob(job, () => { throw Error('must not call provider'); });
    }, { connection, stalledInterval: 400 });
    t.after(() => replacement.close());
    await waitFor(async () => await queue.getJobState(jobId) === 'completed');
    assert.equal(deliveries, 1);
    await queue.remove(jobId);
    assert.equal((await call(id, path)).state, 'completed');
    assert.equal((await history(id)).total, 1);
    assert.equal(await used(id), 1);
});

test('missing Redis entry is dispatched again and a failed insert rolls back completion', async () => {
    const id = user();
    const { jobId } = await submit(id);
    await queue.remove(jobId);
    await expire(jobId);
    await recover();
    assert.equal(await queue.getJobState(jobId), 'waiting');
    const job = await queue.getJob(jobId);
    await assert.rejects(processJob(job, async () => null), { code: '23502' });
    assert.equal((await history(id)).total, 0);
    await processJob(job);
    await queue.remove(jobId);
    assert.equal((await history(id)).total, 1);
    assert.equal(await used(id), 1);
});

test('queue insertion error still leaves a durable operation for reconciliation', async t => {
    const id = user();
    const add = t.mock.method(queue, 'add', async () => { throw Error('Simulated Redis outage'); });
    const { jobId, status } = await submit(id);
    add.mock.restore();
    assert.equal(status, 202);
    assert.equal((await call(id, 'queue/jobs/' + jobId)).state, 'pending');
    await expire(jobId);
    await recover();
    const job = await queue.getJob(jobId);
    await processJob(job);
    await queue.remove(jobId);
    assert.equal((await history(id)).total, 1);
    assert.equal(await used(id), 1);
});

test('three attempts, missed terminal notification and repeated reconciliation refund only once', async t => {
    const id = user();
    const { jobId } = await submit(id);
    const worker = new Worker(QUEUE_NAME, job => processJob(job, async () => { throw Error('simulation'); }), { connection });
    t.after(() => worker.close());
    await waitFor(async () => await queue.getJobState(jobId) === 'failed');
    assert.equal((await queue.getJob(jobId)).attemptsMade, 3);
    assert.equal(await used(id), 1);
    await expire(jobId);
    await recover();
    await recover();
    assert.equal(await fail(jobId), false);
    assert.equal(await used(id), 0);
    assert.equal((await call(id, 'queue/jobs/' + jobId)).state, 'failed');
});
