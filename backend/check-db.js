import { checkDatabase } from './config/readiness.js';
import { log } from './config/runtime.js';

if (await checkDatabase()) log('database_ready');
else process.exitCode = 1;
