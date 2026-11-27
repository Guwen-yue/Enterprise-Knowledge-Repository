const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const assert = require('node:assert/strict');
const { parse } = require('dotenv');
const { Client: LangSmithClient } = require('langsmith');
const { Client: PgClient } = require('pg');

async function main() {
  const env = parse(readFileSync(resolve(__dirname, '../.env')));
  Object.assign(process.env, env);
  const credentials = readFileSync(resolve(__dirname, '../data/bootstrap-admin.txt'), 'utf8');
  const password = env.ADMIN_PASSWORD || /(?:password|密码)\s*[:：=]\s*(\S+)/i.exec(credentials)?.[1];
  const base = 'http://127.0.0.1:' + (env.PORT || 3100) + '/api';
  let token;
  async function api(path, body) {
    const response = await fetch(base + path, { method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(120000) });
    assert.ok(response.ok, path + ' HTTP ' + response.status);
    return response.headers.get('content-type')?.includes('text/event-stream') ? response.text() : response.json();
  }
  token = (await api('/auth/login', { username: 'admin', password })).accessToken;
  const conversation = process.argv[2] ? { id: process.argv[2] } : await api('/conversations', {});
  if (!process.argv[2]) {
    const stream = await api('/conversations/' + conversation.id + '/messages', {
      question: '质量问题换货运费由谁承担？', strategy: 'hybrid', queryExpansion: true,
    });
    assert.match(stream, /event: done/);
  }
  const saved = await api('/conversations/' + conversation.id);
  const answer = saved.messages.at(-1);
  assert.ok(answer.sources.length);
  const pg = new PgClient({ host: env.POSTGRES_HOST, port: Number(env.POSTGRES_PORT), user: env.POSTGRES_USER,
    password: env.POSTGRES_PASSWORD, database: env.POSTGRES_DB });
  await pg.connect();
  let annotation;
  try {
    for (let attempt = 0; attempt < 30; attempt++) {
      annotation = (await pg.query('SELECT status,score FROM kh_evaluation_answer_check WHERE message_id=$1', [answer.id])).rows[0];
      if (annotation) break;
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  } finally { await pg.end(); }
  assert.equal(annotation?.status, 'completed');
  const client = new LangSmithClient({ apiKey: env.LANGSMITH_API_KEY });
  const project = await client.readProject({ projectName: env.LANGSMITH_PROJECT });
  const selects = ['ID', 'NAME', 'RUN_TYPE', 'START_TIME', 'END_TIME', 'INPUTS', 'TRACE_ID', 'EXTRA', 'TOTAL_TOKENS'];
  let runs = [];
  for (let attempt = 0; attempt < 60; attempt++) {
    let root;
    for await (const run of client.runs.query({ project_ids: [project.id], selects,
      filter: 'eq(name, "conversation")', limit: 100 })) {
      if (JSON.stringify(run.inputs).includes(conversation.id)) { root = run; break; }
    }
    if (root) {
      runs = [];
      for await (const run of client.runs.query({ project_ids: [project.id], selects, trace_id: root.trace_id, limit: 100 })) runs.push(run);
      const modelRuns = runs.filter((run) => ['llm', 'retriever'].includes(run.run_type) && ['complete', 'embed', 'rerank', 'generate_answer'].includes(run.name));
      if (runs.some((run) => run.name === 'check_answer' && run.end_time) && modelRuns.length >= 3 &&
        runs.filter((run) => run.name === 'recall_one').length === 4 &&
        ['complete', 'embed', 'rerank', 'generate_answer'].every((name) => modelRuns.some((run) => run.name === name)) &&
        modelRuns.every((run) => (run.total_tokens || run.extra?.metadata?.usage_metadata?.total_tokens) > 0)) break;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  const branches = runs.filter((run) => run.name === 'recall_one');
  const models = runs.filter((run) => ['llm', 'retriever'].includes(run.run_type) && ['complete', 'embed', 'rerank', 'generate_answer'].includes(run.name));
  const nodes = new Set(runs.map((run) => run.name));
  assert.ok(nodes.size >= 6, 'Missing trace nodes for conversation ' + conversation.id + ', found ' + [...nodes].join(', '));
  assert.equal(branches.length, 4);
  assert.ok(models.length >= 3);
  assert.ok(!nodes.has('route') && !nodes.has('assess'));
  const overlap = branches.some((a, position) => branches.slice(position + 1).some((b) =>
    Date.parse(a.start_time) <= Date.parse(b.end_time) && Date.parse(b.start_time) <= Date.parse(a.end_time)));
  assert.ok(overlap, 'Recall branch timings must overlap');
  const tokens = models.map((run) => ({ name: run.name, tokens: run.total_tokens || run.extra?.metadata?.usage_metadata?.total_tokens }));
  assert.ok(tokens.every((run) => typeof run.tokens === 'number' && run.tokens > 0), 'Every model invocation should report token usage');
  console.log(JSON.stringify({ conversationId: conversation.id, messageId: answer.id, sources: answer.sources.length,
    annotation, traceNodes: nodes.size, recallBranches: branches.length, overlapping: overlap, modelCalls: models.length, tokens }));
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
