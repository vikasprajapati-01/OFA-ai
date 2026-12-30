import { metrics } from './runtime.js';

let events, timings;
if (metrics) {
    const { Counter, Histogram } = await import('prom-client');
    events = new Counter({ name: 'ofa_events_total', help: 'Application events', labelNames: ['event'] });
    timings = new Histogram({ name: 'ofa_job_seconds', help: 'Job duration per attempt', labelNames: ['phase'],
        buckets: [.01,.05,.1,.25,.5,1,2,5,10,30,60,120] });
}
export const count = event => events?.inc({ event });
export const observe = (phase, seconds) => timings?.observe({ phase }, Math.max(0, seconds));
