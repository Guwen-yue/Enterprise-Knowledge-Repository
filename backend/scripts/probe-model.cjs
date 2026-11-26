const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const assert = require('node:assert/strict');
const { parse } = require('dotenv');
const { ConfigService } = require('@nestjs/config');
const { AiProviderService } = require('../dist/ai/ai-provider.service');
const env = parse(readFileSync(resolve(__dirname, '../.env')));
const ai = new AiProviderService(new ConfigService(env));
const base = 'http://127.0.0.1:' + (env.PORT || 3100) + '/api';

async function main() {
  const credentials = readFileSync(resolve(__dirname, '../data/bootstrap-admin.txt'), 'utf8');
  const password = env.ADMIN_PASSWORD || /(?:password|密码)\s*[:：=]\s*(\S+)/i.exec(credentials)?.[1];
  let token;
  async function api(path, body) {
    const response = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(120000) });
    assert.ok(response.ok, path + ' HTTP ' + response.status);
    if (response.headers.get('content-type')?.includes('text/event-stream')) return response.text();
    return response.json();
  }
  const login = await api('/auth/login', { username: 'admin', password }); token = login.accessToken;
  const bootstrap = await api('/bootstrap');
  assert.ok(bootstrap.user.roles.includes('ROLE_ADMIN'));
  const [vector] = await ai.embed(['质量问题换货运费由谁承担？']);
  assert.ok(vector.length > 100);
  const chat = await api('/conversations', {});
  const text = await api('/conversations/' + chat.id + '/messages',
    { question: '质量问题换货运费由谁承担？', strategy: 'hybrid', queryExpansion: false });
  assert.match(text, /event: done/);
  const saved = await api('/conversations/' + chat.id);
  const answer = saved.messages.at(-1);
  assert.ok(answer.sources.length); assert.match(answer.content, /承担|公司|商家/);
  const dataset = (await api('/datasets')).find((d) => d.examples.length === 1);
  assert.ok(dataset, 'A single-sample validation dataset is required');
  const evaluation = await api('/evaluations', { datasetId: dataset.id, mode: 'llm', strategy: 'hybrid' });
  let run;
  for (let index = 0; index < 75; index++) {
    run = (await api('/evaluations')).find((r) => r.id === evaluation.id);
    if (run.status !== 'running') break;
    await new Promise((done) => setTimeout(done, 2000));
  }
  assert.equal(run.status, 'completed', run.error);
  assert.equal(run.results.length, 1);
  for (const metric of ['groundedness', 'helpfulness', 'relevance']) assert.equal(typeof run.summary[metric], 'number');
  console.log(JSON.stringify({ model: ai.model, embeddingDimensions: vector.length, sources: answer.sources.length,
    answer: answer.content, evaluation: { id: run.id, status: run.status, scores: run.summary },
    webEnabled: bootstrap.settings.webEnabled, langsmithEnabled: bootstrap.settings.langsmithEnabled }));
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
