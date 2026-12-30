import { localURL } from './local.js';
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE_URL = localURL('http://127.0.0.1:8080');
const VUS = Number(__ENV.VUS) || 10;

export const options = { maxRedirects: 0,
  stages: [
    { duration: '20s', target: VUS },
    { duration: '40s', target: VUS },
    { duration: '10s', target: 0 },
  ],
  thresholds: {
    checks: ['rate==1'],
    http_req_failed: ['rate<0.01'],     // less than 1% errors
    http_req_duration: ['p(95)<300'],   // 95% of requests under 300 ms
  },
};

export default function () {
  const res = http.get(`${BASE_URL}/`);

  check(res, {
    'status is 200': (r) => r.status === 200,
    'body is Server Live': (r) => r.body === 'Server Live',
  });

  sleep(1);
}
