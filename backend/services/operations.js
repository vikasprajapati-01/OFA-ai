import { createHash, randomUUID } from 'node:crypto';
import { clerkClient } from '@clerk/express';
import sql, { FREE_LIMIT } from '../config/db.js';
import { lab, log } from '../config/runtime.js';
import { invalidateCreations } from '../config/cache.js';
import { count } from '../config/events.js';
import { diagnostic } from '../config/errors.js';

export const reject = (status, message, cause) => Object.assign(new Error(message, { cause }), { status, safe: true });
// PostgreSQL text cannot store NUL or unpaired UTF-16 surrogates.
export const validText = (value, limit) => typeof value === 'string' && value.length <= limit &&
    !!value.trim() && !value.includes('\0') && value.isWellFormed();
export const validPrompt = prompt => validText(prompt, 4000);

async function initialize(user) {
    let seed = 0;
    if (!lab) {
        const profile = await Promise.race([
            clerkClient.users.getUser(user),
            new Promise((_, fail) => setTimeout(() => fail(reject(503, 'Could not verify usage. Try again.')), 8000).unref())
        ]).catch(error => { throw reject(503, 'Could not verify usage. Try again.', error); });
        const value = profile.publicMetadata?.free_usage;
        if (Number.isSafeInteger(value) && value > 0) seed = Math.min(value, FREE_LIMIT);
    }
    await sql`INSERT INTO user_usage(user_id,free_usage) VALUES (${user},${seed}) ON CONFLICT DO NOTHING`;
}

export async function usage(user) {
    await sql`SELECT expire_sync(${user})`;
    const read = async () => (await sql`SELECT free_usage FROM user_usage WHERE user_id=${user}`)[0];
    let row = await read();
    if (!row) {
        await initialize(user);
        row = await read();
    }
    return row.free_usage;
}

export async function reserve(req, kind, prompt, queued = false, file = '') {
    const key = req.get('Idempotency-Key') ?? randomUUID();
    if (!/^[\w-]{1,100}$/.test(key)) throw reject(400, 'Invalid request key.');
    const signature = createHash('sha256').update(JSON.stringify([kind, prompt, file])).digest('hex');
    const take = async () => (await sql`SELECT * FROM reserve_operation(${req.userId},${key},${signature},
        ${kind},${req.plan === 'free'},${queued},${queued ? prompt : null},${FREE_LIMIT})`)[0];
    let receipt;
    req.stage = 'reserve_operation';
    try {
        receipt = await take();
        if (receipt.outcome === 'initialize') {
            req.stage = 'initialize_usage';
            await initialize(req.userId);
            req.stage = 'reserve_operation';
            receipt = await take();
        }
    } catch (err) {
        count('reservation_error');
        throw err;
    }
    const { op_id: id, outcome } = receipt;
    if (outcome === 'limit') throw reject(403, 'All 10 free generations have been used.');
    if (outcome === 'conflict') throw reject(409, 'This key belongs to a different request.');
    if (!id) throw reject(503, 'Could not reserve usage.');
    req.operationId = id;
    return { id, outcome };
}

export async function lookup(id, user) {
    const [row] = await sql`SELECT o.state,o.queued,c.content FROM operations o LEFT JOIN creations c
        ON c.operation_id=o.id AND c.user_id=o.user_id WHERE o.id=${id} AND o.user_id=${user}`;
    return row;
}

export async function save(id, user, prompt, content, type) {
    const [{ saved }] = await sql`SELECT save_operation(${id},${prompt},${content},${type}) AS saved`;
    if (saved) await invalidateCreations(user);
    return saved;
}

export async function fail(id) {
    try {
        const [{ changed }] = await sql`SELECT fail_operation(${id}) AS changed`;
        if (changed) count('terminal_failure');
        return changed;
    } catch (error) {
        count('refund_error');
        log('refund_pending', { operationId: id, ...diagnostic(error, 'fail_operation') });
        throw error;
    }
}

export async function generate(req, kind, prompt, provider, file) {
    const { id, outcome } = await reserve(req, kind, prompt, false, file);
    const result = data => ({ success: true, operationId: id, data });
    if (outcome === 'pending') throw reject(409, 'Already processing. Retry to check this request.');
    if (outcome === 'failed') throw reject(410, 'Generation failed. Try again with a new request.');
    if (outcome === 'completed') {
        req.stage = 'lookup_operation';
        const previous = await lookup(id, req.userId);
        if (!previous?.content) throw reject(410, 'This creation was deleted.');
        return result(previous.content);
    }
    let content;
    try {
        req.stage = kind;
        content = await provider();
        if (!content || typeof content !== 'string') throw Error('Empty provider response');
        req.stage = 'save_operation';
        if (!await save(id, req.userId, prompt, content, kind.startsWith('remove-') ? 'image' : kind))
            throw Error('Operation could not complete');
    } catch (error) {
        // A lost connection can conceal a commit. A conditional refund can
        // never undo a committed result. Keep the key for uncertain outcomes.
        if (!await fail(id)) {
            const previous = await lookup(id, req.userId);
            if (previous?.content) return result(previous.content);
            throw reject(503, 'Check your history before retrying.');
        }
        // Only this branch knows the failed receipt was committed. A proxy
        // can also return 502 after losing a successful upstream response.
        req.operationFailed = true;
        if (error.safe) throw error;
        if (req.stage === 'save_operation')
            throw reject(502, 'Could not save the result. Your reservation was released.', error);
        const status = error.response?.status ?? error.status ?? error.http_code;
        if (status === 429) throw reject(429, 'Provider quota or rate limit reached.', error);
        if ([401,403].includes(status)) throw reject(503, 'Provider access is unavailable. Contact support.', error);
        if (status === 402) throw reject(503, 'Provider credits are unavailable. Contact support.', error);
        if (status === 404) throw reject(503, 'The configured provider endpoint or model is unavailable.', error);
        if (['AbortError','TimeoutError','APIConnectionTimeoutError'].includes(error.name) ||
            ['ETIMEDOUT','ECONNABORTED','ERR_CANCELED'].includes(error.code) || status === 499)
            throw reject(504, 'The provider timed out. No result was saved.', error);
        throw reject(502, 'Generation failed. You can try again.', error);
    }
    return result(content);
}
