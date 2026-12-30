import { Worker } from 'bullmq';
import { QUEUE_NAME, connection } from '../config/queue.js';
import { processJob } from '../services/jobs.js';

// The parent terminates this disposable process after SQL commits, before ack.
new Worker(QUEUE_NAME, async job => {
    await processJob(job);
    process.send(job.id);
    await new Promise(() => {});
}, { connection, lockDuration: 1200, stalledInterval: 400 });
