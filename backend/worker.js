import './config/labOnly.js';
import { metrics, log } from './config/runtime.js';
import { createServer } from 'node:http';
import { Worker } from 'bullmq';
import { QUEUE_NAME, connection, getQueue } from './config/queue.js';
import { count } from './config/events.js';
import { pool } from './config/db.js';
import { redis } from './config/cache.js';
import { processJob, recover } from './services/jobs.js';
import { fail } from './services/operations.js';

const worker = new Worker(QUEUE_NAME, job => processJob(job), {
    connection, concurrency: Number(process.env.WORKER_CONCURRENCY || 5)
});
worker.on('failed', async job => {
    if (!job) return;
    const terminal = job.attemptsMade >= job.opts.attempts;
    count(terminal ? 'job_failed' : 'job_retry');
    log('attempt_failed', { operationId: job.id, attempt: job.attemptsMade, terminal });
    if (terminal) await fail(job.id).catch(() => {}); // recover() retries pending refunds
});
worker.on('error', () => count('worker_error'));

let inFlight;
const interval = setInterval(() => {
    inFlight ??= recover().catch(() => count('recovery_error')).finally(() => { inFlight = null; });
}, 3000);
let monitor;
if (metrics) {
    const { metricsHandler } = await import('./config/metrics.js');
    monitor = createServer((req, res) => {
        if (req.url !== '/metrics') return res.writeHead(404).end();
        metricsHandler(req, res).catch(() => res.writeHead(503).end());
    }).listen(3001);
}

let stopping = false;
async function shutdown() {
    if (stopping) return;
    stopping = true;
    clearInterval(interval);
    monitor?.close();
    await worker.close();
    await inFlight;
    await getQueue().close();
    redis?.disconnect();
    await pool.end();
}
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
