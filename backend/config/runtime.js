import dotenv from 'dotenv';
import { fileURLToPath } from 'node:url';

// Lab entry points supply the complete environment. Never merge a developer's .env.
if (process.env.LOAD_TEST !== 'true' && !process.env.NODE_TEST_CONTEXT &&
    process.env.NODE_ENV !== 'test' && !process.env.VERCEL && !process.env.VERCEL_ENV && process.env.NODE_ENV !== 'production') {
    dotenv.config({ quiet: true, path: fileURLToPath(new URL('../.env', import.meta.url)) });
    if (process.env.LOAD_TEST === 'true') throw Error('Lab mode cannot be enabled from .env');
}

export function validate(env) {
    const lab = env.LOAD_TEST === 'true';
    for (const name of ['LOAD_TEST', 'QUEUE_ENABLED', 'METRICS', 'ENABLE_DB_HEALTH', 'CACHE_ENABLED']) {
        if (env[name] !== undefined && !['true', 'false'].includes(env[name])) throw Error('Invalid ' + name);
    }
    if (lab) {
        if (env.NODE_ENV !== 'test' || env.VERCEL || env.VERCEL_ENV || env.DATABASE_URL ||
            env.CLERK_SECRET_KEY || env.GEMINI_API_KEY || env.CLOUDINARY_URL || env.CLIPDROP_API_KEY ||
            env.CLOUDINARY_API_SECRET || env.CLOUDINARY_API_KEY || env.CLOUDINARY_CLOUD_NAME || env.CLERK_PUBLISHABLE_KEY) {
            throw Error('Lab requires NODE_ENV=test, no Vercel and no provider credentials');
        }
        if (!env.LOAD_TEST_SECRET?.trim()) throw Error('Missing LOAD_TEST_SECRET');
        // Restrict the raw syntax too. Driver URL options can override the host.
        if (!/^postgres(?:ql)?:\/\/[\w-]+:[\w-]+@(?:127\.0\.0\.1|localhost|postgres):\d{1,5}\/loadtest$/.test(env.LOCAL_DATABASE_URL))
            throw Error('Expected a local LOCAL_DATABASE_URL for loadtest');
        if (!/^redis:\/\/(?:127\.0\.0\.1|localhost|redis):\d{1,5}$/.test(env.REDIS_URL))
            throw Error('Expected a dedicated local REDIS_URL');
        for (const key of ['FAKE_AI_DELAY_MS','FAKE_UPLOAD_DELAY_MS','FAKE_IMAGE_DELAY_MS']) {
            if (env[key] !== undefined && !/^\d{1,5}$/.test(env[key])) throw Error('Invalid ' + key);
        }
        const rate = Number(env.FAKE_AI_FAIL_RATE ?? 0);
        if (!(rate >= 0 && rate <= 1)) throw Error('Invalid FAKE_AI_FAIL_RATE');
    } else {
        if (env.NODE_ENV === 'test' || env.NODE_TEST_CONTEXT || env.LOCAL_DATABASE_URL || env.LOAD_TEST_SECRET ||
            env.METRICS === 'true' || env.QUEUE_ENABLED === 'true' ||
            Object.keys(env).some(k => k.startsWith('FAKE_'))) throw Error('Lab configuration requires explicit test mode');
        for (const key of ['DATABASE_URL','CLERK_SECRET_KEY','CLERK_PUBLISHABLE_KEY','GEMINI_API_KEY',
            'CLIPDROP_API_KEY','CLOUDINARY_CLOUD_NAME','CLOUDINARY_API_KEY','CLOUDINARY_API_SECRET']) {
            if (!env[key]?.trim()) throw Error('Missing ' + key);
        }
        let database;
        try { database = new URL(env.DATABASE_URL); } catch { throw Error('Invalid DATABASE_URL'); }
        if (!/^postgres(ql)?:$/.test(database.protocol) || !database.hostname || !database.password ||
            !database.username || database.pathname.length < 2) throw Error('Invalid DATABASE_URL');
        const mode = env.CLERK_PUBLISHABLE_KEY.match(/^pk_(test|live)_/)?.[1];
        if (!mode || !env.CLERK_SECRET_KEY.startsWith('sk_' + mode + '_')) throw Error('Check Clerk key modes');
        const production = env.VERCEL_ENV === 'production' ||
            (env.NODE_ENV === 'production' && !(env.VERCEL && env.VERCEL_ENV === 'preview'));
        if (production && mode !== 'live') throw Error('Production needs live Clerk keys');
        if (production || env.VERCEL || env.VERCEL_ENV) {
            if (!env.FRONTEND_ORIGIN?.startsWith('https://')) throw Error('Set HTTPS FRONTEND_ORIGIN');
            if (env.ENABLE_DB_HEALTH === 'true') throw Error('Disable ENABLE_DB_HEALTH');
        }
        if (env.FRONTEND_ORIGIN) {
            let origin;
            try { origin = new URL(env.FRONTEND_ORIGIN); } catch { throw Error('Invalid FRONTEND_ORIGIN'); }
            if (!/^https?:$/.test(origin.protocol) || origin.origin !== env.FRONTEND_ORIGIN)
                throw Error('Set FRONTEND_ORIGIN to the exact origin without a trailing slash');
        }
    }
    if (env.PORT !== undefined && (!/^\d{1,5}$/.test(env.PORT) || Number(env.PORT)>65535))
        throw Error('Invalid PORT');
    for (const key of ['PG_POOL_MAX','WORKER_CONCURRENCY','RATE_LIMIT_PER_MIN','CACHE_TTL_SECONDS']) {
        if (env[key] !== undefined && !/^[1-9]\d{0,5}$/.test(env[key])) throw Error('Invalid ' + key);
    }
    return { lab, queue: lab && env.QUEUE_ENABLED === 'true', metrics: lab && env.METRICS === 'true' };
}

export const { lab, queue, metrics } = validate(process.env);
export const log = (event, fields = {}) => console.log(JSON.stringify({ event, ...fields }));
