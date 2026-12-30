import sql, { FREE_LIMIT } from '../config/db.js';
import { readList, storeList, invalidateCreations } from '../config/cache.js';
import { reject, usage, validText } from '../services/operations.js';

export async function getUsage(req, res) {
    req.stage = 'read_usage';
    const used = req.plan === 'free' ? await usage(req.userId) : null;
    res.json({ success: true, plan: req.plan, used, limit: FREE_LIMIT });
}

export async function history(user, limit, offset) {
    const [row] = await sql`SELECT
        (SELECT count(*)::int FROM creations WHERE user_id=${user}) AS total,
        COALESCE((SELECT json_agg(page) FROM (
            SELECT id, title, prompt, type, created_at,
                CASE WHEN type='image' THEN content END AS content
            FROM creations WHERE user_id=${user}
            ORDER BY created_at DESC, id DESC LIMIT ${limit} OFFSET ${offset}
        ) page), '[]'::json) AS creations`;
    return row;
}

export async function getUserCreations(req, res) {
    req.stage = 'list_creations';
    const { limit = '50', offset = '0' } = req.query;
    if (typeof limit !== 'string' || !/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > 100 ||
        typeof offset !== 'string' || !/^\d{1,10}$/.test(offset) || Number(offset) > 2147483647)
        throw reject(400, 'Use a limit of 1 to 100 and a non-negative integer offset.');
    const { userId } = req;
    const { body, version } = Number(limit) === 50 && Number(offset) === 0 ? await readList(userId) : {};
    if (body) return res.type('json').send(body);
    const data = JSON.stringify({ success: true, ...await history(userId, limit, offset) });
    await storeList(userId, version, data);
    res.type('json').send(data);
}

function creationId(req) {
    const { id } = req.params;
    if (!/^[1-9]\d{0,9}$/.test(id) || Number(id) > 2147483647) throw reject(400, 'Invalid creation ID.');
    return Number(id);
}

export async function getCreationById(req, res) {
    const [row] = await sql`SELECT content FROM creations WHERE id=${creationId(req)} AND user_id=${req.userId}`;
    if (!row) throw reject(404, 'Creation not found.');
    res.json({ success: true, ...row });
}

export async function changeCreation(req, res) {
    req.stage = req.method === 'PATCH' ? 'rename_creation' : 'delete_creation';
    const id = creationId(req);
    const title = req.body?.title;
    if (req.method === 'PATCH' && !validText(title, 120))
        throw reject(400, 'Enter a title of up to 120 characters.');
    const rows = req.method === 'DELETE'
        ? await sql`DELETE FROM creations WHERE user_id=${req.userId} AND id=${id} RETURNING id`
        : await sql`UPDATE creations SET title=${title.trim()} WHERE user_id=${req.userId} AND id=${id} RETURNING id`;
    if (!rows.length) throw reject(404, 'Creation not found.');
    await invalidateCreations(req.userId);
    res.json({ success: true });
}
