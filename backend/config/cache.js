import Redis from 'ioredis';
import { randomUUID } from 'node:crypto';
import { count } from './events.js';

export const redis = process.env.REDIS_URL && process.env.CACHE_ENABLED !== 'false'
    ? new Redis(process.env.REDIS_URL, { maxRetriesPerRequest: 1, enableOfflineQueue: false,
        commandTimeout: 300, connectTimeout: 1000 }) : null;
const ttl = Number(process.env.CACHE_TTL_SECONDS || 30);
const error = () => count('cache_error');
redis?.on('error', error);

// Only cache the default page. A generation token prevents a slow database
// read from refilling a page that was invalidated while the query ran.
const keys = user => ['ofa:list:' + user, 'ofa:version:' + user];
export async function readList(user) {
    if (redis) {
        try {
            const [body, version] = await redis.mget(...keys(user));
            count(body ? 'cache_hit' : 'cache_miss');
            return { body, version: version || '' };
        } catch { error(); }
    }
    return {};
}

export async function storeList(user, version, body) {
    if (!redis || version === undefined) return;
    try {
        await redis.eval(`if (redis.call('get', KEYS[2]) or '') == ARGV[1] then
            return redis.call('set', KEYS[1], ARGV[2], 'EX', ARGV[3]) end`,
            2, ...keys(user), version, body, ttl);
    } catch { error(); }
}

export async function invalidateCreations(user) {
    if (!redis) return;
    const [key, version] = keys(user);
    try {
        await redis.multi().del(key).set(version, randomUUID(), 'EX', ttl + 60).exec();
    } catch { error(); }
}
