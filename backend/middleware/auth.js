import { getAuth } from '@clerk/express';
import { lab } from '../config/runtime.js';

export function mockSession(req) {
    const id = req.get('x-load-test-user');
    if (lab && req.get('x-load-test-secret') === process.env.LOAD_TEST_SECRET &&
        /^loadtest_[a-zA-Z0-9_-]{1,96}$/.test(id)) return id;
}

export function auth(req, res, next) {
    const session = lab ? null : getAuth(req);
    const userId = lab ? mockSession(req) : session.userId;
    if (!userId) return res.status(401).json({ success: false, message: 'Please sign in again.' });
    req.userId = userId;
    req.plan = (lab ? req.get('x-load-test-plan') === 'premium' : session.has({ plan: 'user:premium' })) ? 'premium' : 'free';
    res.set('Cache-Control', 'private, no-store');
    next();
}

export function requirePremium(req, res, next) {
    if (req.plan !== 'premium') return res.status(403).json({ success: false, message: 'This tool requires Premium.' });
    next();
}
