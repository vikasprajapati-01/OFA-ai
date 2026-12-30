import { localURL } from './local.js';
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Trend, Counter } from 'k6/metrics';

const BASE_URL = localURL('http://localhost:8080');
const SECRET = __ENV.SECRET;
const MODE = __ENV.MODE || 'queue';
const JOBS = Number(__ENV.JOBS) || 600;
const RATE = Number(__ENV.RATE) || 100;
const POLL_MS = Number(__ENV.POLL_MS) || 2000;   // like a frontend polling every 2 s
const GIVE_UP_MS = 170000;

const acceptMs = new Trend('accept_ms', true);   // time until the server answered the POST
const doneMs = new Trend('done_ms', true);       // time until the user actually has the text
const notDone = new Counter('jobs_not_completed');

export const options = { maxRedirects: 0,
  thresholds: { checks: ['rate==1'], jobs_not_completed: ['count==0'], dropped_iterations: ['count==0'] },
  systemTags: ['status', 'method', 'name', 'scenario', 'expected_response'],
  scenarios: {
    burst: {
      executor: 'constant-arrival-rate',
      rate: RATE,
      timeUnit: '1s',
      duration: `${Math.ceil(JOBS / RATE)}s`,
      preAllocatedVUs: Math.min(JOBS, 700),
      maxVUs: 2000,
      gracefulStop: '200s',   // let polling finish after the burst ends
    },
  },
};

const headers = (user) => ({
  'Content-Type': 'application/json',
  'x-load-test-user': user,
  'x-load-test-secret': SECRET,
  'x-load-test-plan': 'premium',
});

export default function () {
  notDone.add(0);
  const user = `loadtest_prem_q${__VU % 50}`;
  const body = JSON.stringify({ prompt: `Write an article about topic ${__VU}-${__ITER}` });
  const start = Date.now();

  if (MODE === 'sync') {
    const res = http.post(`${BASE_URL}/api/ai/generate-article`, body, { headers: headers(user), tags: { endpoint: 'sync' } });
    const ok = check(res, { 'synchronous result': (r) => r.status === 200 && !!r.json('data') });
    acceptMs.add(res.timings.duration);
    if (ok) doneMs.add(res.timings.duration); else notDone.add(1);
    return;
  }

  const res = http.post(`${BASE_URL}/api/queue/generate-article`, body, { headers: headers(user), tags: { endpoint: 'enqueue' } });
  acceptMs.add(res.timings.duration);
  if (!check(res, { 'accepted 202': (r) => r.status === 202 && !!r.json('jobId') })) { notDone.add(1); return; }

  const id = res.json('jobId');
  while (Date.now() - start < GIVE_UP_MS) {
    sleep(POLL_MS / 1000);
    const s = http.get(http.url`${BASE_URL}/api/queue/jobs/${id}`, { headers: headers(user), tags: { endpoint: 'poll', name: 'GET /api/queue/jobs/:id' } });
    if (s.status !== 200 || s.json('state') === 'failed') break;
    if (s.json('state') === 'completed') {
      if (!check(s, { 'completed with text': r => !!r.json('data') })) notDone.add(1);
      else doneMs.add(Date.now() - start);
      return;
    }
  }
  notDone.add(1);
}
