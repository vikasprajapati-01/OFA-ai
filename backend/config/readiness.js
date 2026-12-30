import { readFileSync } from 'node:fs';
import sql from './db.js';
import { log } from './runtime.js';
import { diagnostic } from './errors.js';

const verification = readFileSync(new URL('../migrations/verify.sql', import.meta.url), 'utf8');

export async function checkDatabase() {
    try {
        const issues = await sql([verification]);
        if (!issues.length) return true;
        log('database_incompatible', {
            migration: 'backend/migrations/001_operations.sql',
            issues: issues.map(row => row.issue)
        });
    } catch (error) {
        log('database_unavailable', diagnostic(error, 'verify_schema'));
    }
    return false;
}

// Coalesce health probes without putting a catalog query on the request path.
let pending;
export function ready() {
    if (!pending) {
        pending = checkDatabase().finally(() => setTimeout(() => { pending = null; }, 10000).unref());
    }
    return pending;
}
