import { lab, metrics, queue, log } from './config/runtime.js';
import { randomUUID } from 'node:crypto';
import { auth, mockSession } from './middleware/auth.js';
import express from 'express';
import cors from 'cors';
import compression from 'compression';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { clerkMiddleware } from '@clerk/express';
import { proxyClerk } from './middleware/clerkProxy.js';
import sql from './config/db.js';
import { databaseUnavailable, diagnostic } from './config/errors.js';
import { ready } from './config/readiness.js';

import cloudinaryConfig from './config/cloudinary.js';
import aiRouter from './routes/aiRoutes.js';
import userRouter from './routes/userRoutes.js';

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', lab || process.env.VERCEL ? 1 : false);
if (!lab) await cloudinaryConfig();
const origins = process.env.FRONTEND_ORIGIN ? [process.env.FRONTEND_ORIGIN] :
    ['http://localhost:5173', 'http://127.0.0.1:5173'];
// Forward Clerk requests before body parsers consume the stream.
if (!lab && process.env.VERCEL_ENV === 'production') {
    app.use('/__clerk', proxyClerk);
}
app.use(cors({ origin: origins, exposedHeaders: ['Retry-After','X-Request-Id'] }));
app.use((req, res, next) => {
    req.id = randomUUID();
    res.set('X-Request-Id', req.id);
    res.on('finish', () => {
        if (req.operationId || res.statusCode >= 400) log('request', {
            requestId: req.id, operationId: req.operationId, status: res.statusCode, route: req.route?.path
        });
    });
    next();
});
if (metrics) {
    const { metricsMiddleware, metricsHandler } = await import('./config/metrics.js');
    app.use(metricsMiddleware);
    app.get('/metrics', metricsHandler);
}
app.use(compression());
app.get('/', (req, res) => res.send('Server Live'));
app.get('/ready', async (req, res) => {
    const ok = await ready();
    res.set('Cache-Control', 'no-store').status(ok ? 200 : 503).json({ ok });
});
if (!lab) app.use('/api', clerkMiddleware({ authorizedParties: origins }));

// Per-user limit (falls back to IP when not signed in)
const apiLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: Number(process.env.RATE_LIMIT_PER_MIN) || 60,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    keyGenerator: req => (lab ? mockSession(req) : req.auth?.()?.userId) || ipKeyGenerator(req.ip),
    message: { success: false, message: 'Too many requests. Please slow down.' },
});

app.use('/api', apiLimiter, express.json({ limit: '100kb' }));

// Optional diagnostic: two database round trips plus the Vercel region. Off unless ENABLE_DB_HEALTH=true.
if (process.env.ENABLE_DB_HEALTH === 'true') {
    app.get('/api/health/db', auth, async (req, res) => {
        try {
            let t = Date.now();
            await sql`SELECT 1`;
            const firstMs = Date.now() - t;
            t = Date.now();
            await sql`SELECT 1`;
            res.json({ ok: true, region: process.env.VERCEL_REGION || 'unknown', firstMs, dbMs: Date.now() - t });
        } catch (error) {
            log('health_error', { requestId: req.id, ...diagnostic(error, 'database_health') });
            res.status(503).json({ ok: false });
        }
    });
}
app.use('/api/ai', aiRouter);
if (queue) {
    const { default: queueRouter } = await import('./routes/queueRoutes.js');
    app.use('/api/queue', queueRouter);
}
app.use('/api/user', userRouter);
app.use((req, res) => res.status(404).json({success:false, message:'Route not found.'}));

app.use((err, req, res, next) => {
    if (res.headersSent) return res.destroy();
    const upload = err.name === 'MulterError' || (req.is('multipart/form-data') &&
        /^(?:Multipart: Boundary not found|Unexpected end of form|Malformed part header)$/.test(err.message));
    const status = databaseUnavailable(err) ? 503 : err.code === 'LIMIT_FILE_SIZE' ? 413 : upload ? 400 :
        err.safe || (err.expose && [400, 413, 415].includes(err.status)) ? err.status :
        err instanceof URIError && err.status === 400 ? 400 : 500;
    const message = err.safe ? err.message : status === 413 ? 'Upload or request too large.' :
        status === 415 ? 'Unsupported request encoding.' : status === 400 ? 'Invalid request.' :
        status === 503 ? 'Workspace storage is unavailable. Please try later.' :
        'Could not confirm the result. Retry this request or check history.';
    if (status >= 500 || err.cause) log('request_error', {
        requestId: req.id, operationId: req.operationId, route: req.route?.path,
        ...diagnostic(err.safe && err.cause ? err.cause : err, req.stage || req.route?.path || 'middleware')
    });
    if (status === 429) res.set('Retry-After', '30');
    res.status(status).json({ success: false, message, requestId: req.id, operationFailed: req.operationFailed });
});

export default app;
