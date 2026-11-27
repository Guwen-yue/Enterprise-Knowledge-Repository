const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const { parse } = require('dotenv');
const assert = require('node:assert/strict');

// Run against the API before and after each batch, with identical options.
async function main() {
  const env = parse(readFileSync(resolve(__dirname, '../.env')));
  const credentials = readFileSync(resolve(__dirname, '../data/bootstrap-admin.txt'), 'utf8');
  const password = env.ADMIN_PASSWORD || /(?:password|密码)\s*[:：=]\s*(\S+)/i.exec(credentials)?.[1];
  const base = 'http://127.0.0.1:' + (env.PORT || 3100) + '/api';
  let token;
  async function api(path, body) {
    const response = await fetch(base + path, {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: JSON.stringify(body), signal: AbortSignal.timeout(180000),
    });
    assert.ok(response.ok, path + ' HTTP ' + response.status);
    return response.json();
  }
  token = (await api('/auth/login', { username: 'admin', password })).accessToken;
  const timings = [];
  const samples = Number(process.argv[2] || 20);
  for (let sample = 0; sample <= samples; sample++) {
    const start = performance.now();
    const result = await api('/search', {
      question: '质量问题换货运费由谁承担？', strategy: 'hybrid', queryExpansion: true, rerank: true, topK: 5,
    });
    const elapsed = performance.now() - start;
    if (sample) timings.push(elapsed);
    console.error(JSON.stringify({ sample, ms: Math.round(elapsed), queries: result.queries?.length, sources: result.sources?.length }));
  }
  timings.sort((a, b) => a - b);
  console.log(JSON.stringify({ samples, p50Ms: Math.round(timings[Math.ceil(samples * 0.5) - 1]),
    p95Ms: Math.round(timings[Math.ceil(samples * 0.95) - 1]), timingsMs: timings.map(Math.round) }));
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
