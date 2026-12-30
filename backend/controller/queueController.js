import { getQueue, bounded, dispatch } from '../config/queue.js';
import { lookup, reserve, validPrompt, reject } from '../services/operations.js';

const enqueueText = kind => async (req, res) => {
    const prompt = req.body?.prompt;
    if (!validPrompt(prompt)) throw reject(400, 'Enter a prompt of 1 to 4000 characters.');
    const { id, outcome } = await reserve(req, kind, prompt, true);
    // The durable pending record is the acceptance boundary. If Redis is
    // unavailable, the worker can dispatch the same ID from PostgreSQL later.
    if (outcome === 'new') await dispatch(id);
    return res.status(202).json({ success: true, jobId: id });
};

export const enqueueArticle = enqueueText('article');
export const enqueueBlogTitle = enqueueText('blog-title');

export async function getJobStatus(req, res) {
    const { id } = req.params;
    if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) throw reject(404, 'Job not found.');
    const row = await lookup(id, req.userId);
    if (!row?.queued) throw reject(404, 'Job not found.');
    req.operationId = id;
    if (row.state === 'completed' && !row.content) throw reject(410, 'Result deleted.');
    if (row.state !== 'pending') return res.json({ success: true, state: row.state, data: row.content });
    let state = 'pending';
    try {
        const current = await bounded(getQueue().getJobState(id));
        if (['active','waiting','delayed','paused'].includes(current)) state = current;
    } catch { /* PostgreSQL still has the pending job. */ }
    res.json({ success: true, state });
}
