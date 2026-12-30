import { localURL, samplePDF } from './local.js';
import http from 'k6/http';
import { check } from 'k6';

const BASE_URL = localURL('http://localhost:8080');
const SECRET = __ENV.SECRET;
const RATE = Number(__ENV.RATE) || 20;
const URL = `${BASE_URL}/api/ai/review-resume`;

const pdf = samplePDF();
const over5mb = new Uint8Array(6 * 1024 * 1024).buffer;
const over10mb = new Uint8Array(11 * 1024 * 1024).buffer;

const hdr = (plan, user) => ({ 'x-load-test-secret': SECRET, 'x-load-test-user': user, 'x-load-test-plan': plan });

export const options = { maxRedirects: 0,
  scenarios: {
    cases: { executor: 'shared-iterations', vus: 1, iterations: 1, exec: 'cases' },
    load: { executor: 'constant-arrival-rate', exec: 'load', rate: RATE, timeUnit: '1s', duration: '20s',
            startTime: '15s', preAllocatedVUs: Math.min(50, RATE+2), maxVUs: 100 },
  },
  thresholds: {
    checks: ['rate==1'],
    'http_req_duration{scenario:load}': ['p(95)<1800'],
    'http_req_failed{scenario:load}': ['rate<0.01'],
  },
};

export function cases() {
  const prem = hdr('premium', 'loadtest_prem_resume');

  let r = http.post(URL, { resume: http.file(pdf, 'resume.pdf', 'application/pdf') }, { headers: prem });
  check(r, { 'valid pdf -> 200': (x) => x.status === 200, 'valid pdf -> success': (x) => x.json('success') === true });

  r = http.post(URL, { resume: http.file('plain text', 'resume.txt', 'text/plain') }, { headers: prem });
  check(r, { 'text file -> 400': (x) => x.status === 400 });

  r = http.post(URL, {}, { headers: prem });
  check(r, { 'no file -> 400': (x) => x.status === 400 });

  r = http.post(URL, { resume: http.file(pdf, 'resume.pdf', 'application/pdf') }, { headers: hdr('free', 'loadtest_free_resume') });
  check(r, { 'free user -> 403': (x) => x.status === 403 });

  r = http.post(URL, { resume: http.file(over5mb, 'big.pdf', 'application/pdf') }, { headers: prem });
  check(r, { '6 MB pdf -> 413': (x) => x.status === 413 });


  r = http.post(URL, { resume: http.file('this is not a pdf', 'bad.pdf', 'application/pdf') }, { headers: prem });
  check(r, { 'corrupt PDF -> 400': x => x.status === 400 });
  r = http.post(URL, { resume: http.file(over10mb, 'huge.pdf', 'application/pdf') }, { headers: prem });
  check(r, { '11 MB -> 413': x => x.status === 413 });
}

export function load() {
  const r = http.post(URL, { resume: http.file(pdf, 'resume.pdf', 'application/pdf') }, { headers: hdr('premium', `loadtest_prem_r${__VU % 20}`) });
  check(r, { 'load upload 200': (x) => x.status === 200 });
}
