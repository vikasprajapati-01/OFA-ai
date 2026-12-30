import { lab, log } from './runtime.js';
import { neon } from '@neondatabase/serverless';

let sql;
export let pool;
export let poolStats;
export const FREE_LIMIT = 10;

function placeholders(strings) {
    return strings.reduce((text, part, i) => text + '$' + i + part);
}

if (lab) {
    const { default: pg } = await import('pg');
    const max = Number(process.env.PG_POOL_MAX || 15);
    pool = new pg.Pool({ connectionString: process.env.LOCAL_DATABASE_URL, max,
        connectionTimeoutMillis: 3000, statement_timeout: 10000, idleTimeoutMillis: 10000 });
    pool.on('error', () => log('pg_idle_error'));
    poolStats = () => ({ total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount, max });
    sql = async (strings, ...values) => {
        const text = placeholders(strings);
        return (await pool.query(text, values)).rows;
    };
} else {
    const query = neon(process.env.DATABASE_URL);
    sql = (strings, ...values) => query.query(
        placeholders(strings),
        values, { fetchOptions: { signal: AbortSignal.timeout(10000) } });
}
export default sql;
