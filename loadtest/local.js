export function localURL(fallback) {
  const url = __ENV.BASE_URL || fallback;
  if (!/^http:\/\/(127\.0\.0\.1|localhost):\d{1,5}$/.test(url)) throw Error('Use a loopback lab URL');
  return url;
}

export { samplePDF } from '../backend/test/pdf.js';
