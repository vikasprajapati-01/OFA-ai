import app from './app.js';
import { ready } from './config/readiness.js';
import { lab, log } from './config/runtime.js';
import { redis } from './config/cache.js';
import { pool } from './config/db.js';

export default app;

if (!process.env.VERCEL) {
    const port = Number(process.env.PORT || 3000);
    const server = app.listen(port, () => {
        log('listening', { port: server.address().port });
        ready().then(ok => log('startup_readiness', { ok }));
    });
    server.keepAliveTimeout = 65000;
    server.headersTimeout = 66000;
    server.requestTimeout = 120000;

    let stopping = false;
    function shutdown() {
        if (stopping) return;
        stopping = true;
        log('shutdown_started');
        server.close(async () => {
            redis?.disconnect();
            await pool?.end();
            log('shutdown_complete');
            process.exit(0);
        });
        server.closeIdleConnections();
        setInterval(() => server.closeIdleConnections(), 500).unref();
        // Leave time for active provider calls and their database settlement.
        setTimeout(() => process.exit(1), lab ? 8000 : 170000).unref();
    }
    process.once('SIGTERM', shutdown);
    process.once('SIGINT', shutdown);
}
