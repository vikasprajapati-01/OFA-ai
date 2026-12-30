import sql from '../config/db.js';
import { getQueue, bounded, dispatch } from '../config/queue.js';
import { fail, save } from './operations.js';
import { getAiText } from './aiText.js';
import { count, observe } from '../config/events.js';
import { log } from '../config/runtime.js';

export async function processJob(job, provider = getAiText) {
    const started = Date.now();
    try {
        const [op] = await sql`SELECT user_id,kind,pending_prompt,created_at FROM operations
            WHERE id=${job.id} AND queued AND state='pending'`;
        if (!op) return; // Already committed, failed or removed.
        if (!job.attemptsMade) observe('wait', (started - op.created_at.getTime()) / 1000);
        const content = await provider(op.pending_prompt);
        if (await save(job.id, op.user_id, op.pending_prompt, content, op.kind)) {
            count('job_completed');
            log('job_completed', { operationId: job.id });
        }
    } finally {
        observe('processing', (Date.now() - started) / 1000);
    }
}

export async function recover() {
    // Lease a bounded batch and rotate through the backlog, including jobs
    // that have exhausted retries while the database was unavailable.
    const pending = await sql`UPDATE operations SET checked_at=now()
        WHERE id IN (SELECT id FROM operations WHERE queued AND state='pending'
            AND checked_at < now()-interval '5 seconds'
            ORDER BY checked_at LIMIT 100 FOR UPDATE SKIP LOCKED)
        RETURNING id`;
    for (const { id } of pending) {
        const state = await bounded(getQueue().getJobState(id));
        if (state === 'unknown' && await dispatch(id)) count('job_redispatched');
        if (state === 'failed' && await fail(id)) count('refund_recovered');
    }
}
