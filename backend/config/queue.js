import { Queue } from 'bullmq';
import { queue, log } from './runtime.js';
import { count } from './events.js';

if (!queue) throw Error('Queue requires an isolated lab');
export const QUEUE_NAME = process.env.TEST_QUEUE_ID ? 'ofa-test-' + process.env.TEST_QUEUE_ID : 'ofa-text-v2';
const url = new URL(process.env.REDIS_URL);
export const connection = { host: url.hostname, port: Number(url.port), maxRetriesPerRequest: null };
export const JOB_OPTIONS = {
    attempts: 3,
    backoff: { type: 'exponential', delay: 1000 },
    removeOnComplete: { age: 3600, count: 1000 },
    removeOnFail: { age: 86400, count: 1000 }
};

let producer;
export function getQueue() {
    if (!producer) {
        producer = new Queue(QUEUE_NAME, { connection: { ...connection, maxRetriesPerRequest: 1,
            connectTimeout: 1000, commandTimeout: 1500 }, defaultJobOptions: JOB_OPTIONS });
        producer.on('error', () => count('queue_error'));
    }
    return producer;
}

export async function bounded(action) {
    let timer;
    try {
        return await Promise.race([action, new Promise((_, reject) => {
            timer = setTimeout(() => reject(Error('Queue timeout')), 1800);
        })]);
    } finally {
        clearTimeout(timer);
    }
}

export async function dispatch(id) {
    try {
        await bounded(getQueue().add('text', {}, { jobId: id }));
        return true;
    } catch {
        count('dispatch_deferred');
        log('dispatch_deferred', { operationId: id });
        return false;
    }
}
