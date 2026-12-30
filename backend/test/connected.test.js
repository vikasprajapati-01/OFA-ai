import './setup.js';
import '../config/runtime.js';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';

test('synchronous API with local Clerk tokens, PostgreSQL and simulated external services', () => {
    // The lab validator above restricts the database to a disposable local loadtest instance.
    execFileSync(process.execPath, ['test/synchronous.js'], {
        env: { SystemRoot:process.env.SystemRoot, TEST_DATABASE:process.env.LOCAL_DATABASE_URL },
        timeout: 35000, stdio: 'inherit'
    });
});
