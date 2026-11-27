const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { Test } = require('@nestjs/testing');
const request = require('supertest');
const { Client } = require('pg');
const mongoose = require('mongoose');
const { resolve } = require('node:path');
const { readFileSync, existsSync } = require('node:fs');
const { parse } = require('dotenv');
const { DataSource } = require('typeorm');
const { ConfigService } = require('@nestjs/config');
const { EsIndexInit } = require('../dist/ai/es-index.init');
const { ExternalIndexService } = require('../dist/ai/external-index.service');
const { AiProviderService } = require('../dist/ai/ai-provider.service');
const { KnowledgeService } = require('../dist/knowledge/knowledge.service');
const { DocumentContentService } = require('../dist/knowledge/document-content.service');

// Exercise the compiled Nest application in Node's real runtime. This avoids Jest VM
// realm differences in BSON and verifies exactly the modules shipped by the build.
describe('Enterprise Nest integration — isolated PostgreSQL and MongoDB', () => {
  let app, dbAdmin, databaseName, mongoUri, createdDatabase = false;
  let adminToken, viewerToken, viewerId, spaceId, privateDocId, sharedDocId, conversationId;
  const adminPassword = 'Test-Admin-Only-2026!';
  const api = () => request(app.getHttpServer());
  const auth = (token) => 'Bearer ' + token;
  const body = (extra = {}) => ({ title: '权限隔离测试资料',
    content: '琥珀计划报销截止时间为返程后十个工作日。', kbId: spaceId,
    roles: ['ROLE_ADMIN', 'ROLE_USER', 'ROLE_REVIEWER'], ...extra });

  before(async () => {
    const envFile = resolve(__dirname, '../.env');
    if (existsSync(envFile)) Object.assign(process.env, parse(readFileSync(envFile)));
    databaseName = 'ekr_test_' + Date.now();
    assert.match(databaseName, /^ekr_test_\d+$/);
    dbAdmin = new Client({ host: process.env.POSTGRES_HOST, port: Number(process.env.POSTGRES_PORT),
      user: process.env.POSTGRES_USER, password: process.env.POSTGRES_PASSWORD, database: 'postgres' });
    await dbAdmin.connect();
    await dbAdmin.query('CREATE DATABASE "' + databaseName + '"'); createdDatabase = true;
    const uri = new URL(process.env.MONGODB_URI); uri.pathname = '/' + databaseName; mongoUri = uri.toString();
    Object.assign(process.env, { POSTGRES_DB: databaseName, MONGODB_URI: mongoUri,
      ADMIN_PASSWORD: adminPassword, DB_SYNCHRONIZE: 'true', DB_LOGGING: 'false', SEED_ENABLED: 'true' });
    const { AppModule } = require('../dist/app.module');
    const fixture = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AiProviderService).useValue({ enabled: false, model: 'test-local-extract', embeddingModel: 'test-v1',
        rerankConfigured: false, webConfigured: false, langsmithConfigured: false, retrievalBackend: 'local' }).compile();
    app = fixture.createNestApplication(); app.setGlobalPrefix('api'); await app.init();
  });

  after(async () => {
    await app?.close();
    if (createdDatabase && /^ekr_test_\d+$/.test(databaseName)) {
      if (mongoUri) {
        const mongo = await mongoose.createConnection(mongoUri).asPromise();
        await mongo.dropDatabase(); await mongo.close();
      }
      await dbAdmin.query('DROP DATABASE "' + databaseName + '" WITH (FORCE)');
    }
    await dbAdmin?.end();
  });

  it('preserves userInfo, BIGINT identifiers, original roles and real permission matrix', async () => {
    const login = await api().post('/api/auth/login').send({ username: 'admin', password: adminPassword }).expect(201);
    adminToken = login.body.accessToken;
    assert.equal(login.body.user, undefined);
    assert.deepEqual(login.body.userInfo.roles, ['ROLE_ADMIN']);
    assert.match(login.body.userInfo.userId, /^\d+$/);
    assert.ok(login.body.userInfo.permissions.includes('system:permission'));
    const bootstrap = await api().get('/api/bootstrap').set('Authorization', auth(adminToken)).expect(200);
    spaceId = bootstrap.body.knowledgeBases[0].id;
    assert.ok(!bootstrap.body.roles.find((r) => r.id === 'ROLE_USER').permissions.includes('system:user'));
    await app.get(DataSource).query('INSERT INTO kh_workspace_setting(key,value) VALUES($1,$2)',
      ['migration.internal.test', JSON.stringify({ privateMapping: 'must-not-leak' })]);
    const reloaded = await api().get('/api/bootstrap').set('Authorization', auth(adminToken)).expect(200);
    assert.equal(reloaded.body.settings['migration.internal.test'], undefined);
    await api().put('/api/settings').set('Authorization', auth(adminToken)).send(reloaded.body.settings).expect(200);
    await api().put('/api/settings').set('Authorization', auth(adminToken))
      .send({ channels: { vector: false, keyword: false } }).expect(400);
    await api().get('/api/documents').expect(401);
  });

  it('accepts public refresh, rotates refresh tokens, rejects wrong token type and logs out', async () => {
    const login = await api().post('/api/auth/login').send({ username: 'admin', password: adminPassword }).expect(201);
    await api().post('/api/auth/refresh').send({ refreshToken: login.body.accessToken }).expect(401);
    const next = await api().post('/api/auth/refresh').send({ refreshToken: login.body.refreshToken }).expect(201);
    assert.notEqual(next.body.refreshToken, login.body.refreshToken);
    await api().post('/api/auth/refresh').send({ refreshToken: login.body.refreshToken }).expect(401);
    await api().post('/api/auth/logout').set('Authorization', auth(next.body.accessToken)).expect(201);
    await api().get('/api/auth/me').set('Authorization', auth(next.body.accessToken)).expect(401);
  });

  it('stores original document metadata in PostgreSQL and正文 in MongoDB', async () => {
    sharedDocId = (await api().post('/api/documents').set('Authorization', auth(adminToken)).send(body()).expect(201)).body.id;
    privateDocId = (await api().post('/api/documents').set('Authorization', auth(adminToken))
      .send(body({ title: '管理员机密', content: '紫晶机密预算为九百万元。', roles: ['ROLE_ADMIN'] })).expect(201)).body.id;
    const [row] = await app.get(DataSource).query('SELECT content_id, author_id FROM kh_document WHERE id=$1', [sharedDocId]);
    assert.match(row.content_id, /^[a-f0-9]{24}$/);
    assert.ok((await app.get(DocumentContentService).get(sharedDocId)).content.includes('琥珀计划'));
    await api().post('/api/documents').set('Authorization', auth(adminToken)).send(body({ roles: ['viewer'] })).expect(400);
  });

  it('enforces native permissions and filters inaccessible chunks before retrieval', async () => {
    viewerId = (await api().post('/api/user').set('Authorization', auth(adminToken)).send({
      username: 'viewer-test', name: '普通成员', password: 'Viewer-Password-2026!', roles: ['ROLE_USER'],
    }).expect(201)).body.userId;
    viewerToken = (await api().post('/api/auth/login')
      .send({ username: 'viewer-test', password: 'Viewer-Password-2026!' }).expect(201)).body.accessToken;
    await api().post('/api/documents').set('Authorization', auth(viewerToken)).send(body()).expect(403);
    await api().get('/api/user').set('Authorization', auth(viewerToken)).expect(403);
    await api().get('/api/documents/' + privateDocId).set('Authorization', auth(viewerToken)).expect(404);
    const list = await api().get('/api/documents').set('Authorization', auth(viewerToken)).expect(200);
    assert.ok(!list.body.some((d) => d.id === privateDocId));
    const search = await api().post('/api/search').set('Authorization', auth(viewerToken))
      .send({ question: '紫晶机密预算', queryExpansion: false }).expect(201);
    assert.ok(search.body.sources.every((s) => s.documentId !== privateDocId));
    const shared = await api().post('/api/search').set('Authorization', auth(viewerToken))
      .send({ question: '琥珀计划报销', queryExpansion: false }).expect(201);
    assert.equal(shared.body.sources[0].documentId, sharedDocId);
    await api().post('/api/search').set('Authorization', auth(viewerToken)).send({ question: 'x', topK: 13 }).expect(400);
    await api().post('/api/search').set('Authorization', auth(viewerToken)).send({ question: 'x', webEnabled: true }).expect(400);
    const greeting = await api().post('/api/search').set('Authorization', auth(viewerToken))
      .send({ question: '你好？', webSearch: true, deepSearch: true }).expect(201);
    assert.equal(greeting.body.direct, true);
    assert.deepEqual(greeting.body.trace, []);
  });

  it('uses pgvector for authorized chunks and ignores mismatched models and dimensions', async () => {
    const db = app.get(DataSource);
    const knowledge = app.get(KnowledgeService);
    const ai = app.get(AiProviderService);
    const rows = await db.query('SELECT id::text, document_id::text FROM kh_rag_chunk');
    const sharedId = rows.find((row) => row.document_id === sharedDocId).id;
    const privateId = rows.find((row) => row.document_id === privateDocId).id;
    await knowledge.setEmbedding(sharedId, 'test-v1', [1, 1]);
    await knowledge.setEmbedding(privateId, 'test-v1', [1, 0]);
    assert.deepEqual(await knowledge.searchEmbeddings([sharedId], 'different-model', [1, 0]), []);
    assert.deepEqual(await knowledge.searchEmbeddings([sharedId], 'test-v1', [1, 0, 0]), []);
    Object.assign(ai, { enabled: true, embed: async () => [[1, 0]] });
    try {
      const res = await api().post('/api/search').set('Authorization', auth(viewerToken))
        .send({ question: '与文档无相同词项', channels: { vector: true, keyword: false }, queryExpansion: false }).expect(201);
      assert.deepEqual(res.body.sources.map((source) => source.id), [sharedId]);
      assert.ok(res.body.sources[0].channels.some((channel) => channel.includes('pgvector')));
    } finally {
      ai.enabled = false;
    }
  });

  it('returns authorized local keyword results with a warning when Elasticsearch is down', async () => {
    const ai = app.get(AiProviderService);
    const config = app.get(ConfigService);
    const oldUrl = config.get('ELASTICSEARCH_URL');
    config.set('ELASTICSEARCH_URL', 'http://127.0.0.1:1');
    ai.retrievalBackend = 'elasticsearch';
    try {
      const result = await api().post('/api/search').set('Authorization', auth(viewerToken))
        .send({ question: '琥珀计划报销', queryExpansion: false, channels: { vector: false, keyword: true } }).expect(201);
      assert.equal(result.body.sources[0].documentId, sharedDocId);
      assert.ok(result.body.sources[0].channels.includes('BM25'));
      assert.ok(result.body.warnings.includes('Elasticsearch 不可用，已降级为本地倒排'));
    } finally {
      ai.retrievalBackend = 'local';
      config.set('ELASTICSEARCH_URL', oldUrl || '');
    }
  });

  it('uses live IK mapping, syncs changes and fuses three authorized retrieval channels', {
    skip: !process.env.RAG_TEST_ELASTICSEARCH_URL,
  }, async () => {
    const ai = app.get(AiProviderService);
    const config = app.get(ConfigService);
    const index = app.get(EsIndexInit);
    const external = app.get(ExternalIndexService);
    const knowledge = app.get(KnowledgeService);
    const oldUrl = config.get('ELASTICSEARCH_URL');
    config.set('ELASTICSEARCH_URL', process.env.RAG_TEST_ELASTICSEARCH_URL);
    ai.retrievalBackend = 'both';
    const ids = [];
    try {
      await index.onModuleInit();
      const response = await index.fetch('/_mapping');
      assert.equal(response.ok, true);
      const [{ mappings }] = Object.values(await response.json());
      assert.equal(mappings.properties.content.analyzer, 'ik_max_word');
      assert.equal(mappings.properties.content.search_analyzer, 'ik_smart');
      const question = '蓝鲸项目验收条件';
      for (const teamId of [undefined, '91']) {
        const created = await api().post('/api/documents').set('Authorization', auth(adminToken))
          .send(body({ title: question, content: question + '包含质量检查报告。', teamId })).expect(201);
        assert.equal(created.body.warnings, undefined);
        ids.push(created.body.id);
      }
      const [shared, teamOnly] = ids;
      const viewer = { roles: ['ROLE_USER'], permissions: ['document:list'], teamIds: [] };
      const chunks = await app.get(DataSource).query('SELECT id::text, document_id::text FROM kh_rag_chunk WHERE document_id = ANY($1::bigint[])', [ids]);
      const chunkId = chunks.find((row) => row.document_id === shared).id;
      const restrictedChunkId = chunks.find((row) => row.document_id === teamOnly).id;
      assert.deepEqual((await external.searchKeywords(viewer, spaceId, question)).map(({ id }) => id), [chunkId]);
      assert.ok((await external.searchKeywords({ ...viewer, teamIds: ['91'] }, spaceId, question)).some(({ id }) => id === restrictedChunkId));
      assert.deepEqual(await external.searchKeywords(viewer, 'other-space', question), []);
      await knowledge.setEmbedding(chunkId, ai.embeddingModel, [1, 0]);
      Object.assign(ai, { enabled: true, embed: async () => [[1, 0]], completeJson: async (messages) =>
        Object.fromEntries(JSON.parse(messages[1].content).sources.map(({ id }) => [id, 'relevant'])) });
      const hit = await api().post('/api/search').set('Authorization', auth(viewerToken))
        .send({ question, queryExpansion: false }).expect(201);
      assert.deepEqual(new Set(hit.body.sources[0].channels), new Set(['语义 · pgvector', 'BM25', 'Elasticsearch']));
      assert.match(hit.body.trace.find(({ name }) => name === '单查询召回').detail, /pgvector.*BM25.*Elasticsearch/);
      await api().patch('/api/documents/' + shared).set('Authorization', auth(adminToken))
        .send({ title: '新词山雀', content: '新词山雀是园区常见鸟类。' }).expect(200);
      assert.deepEqual(await external.searchKeywords(viewer, spaceId, question), []);
      assert.equal((await external.searchKeywords(viewer, spaceId, '新词山雀')).length, 1);
      await api().patch('/api/documents/' + shared + '/access').set('Authorization', auth(adminToken))
        .send({ roles: ['ROLE_ADMIN'] }).expect(200);
      assert.deepEqual(await external.searchKeywords(viewer, spaceId, '新词山雀'), []);
    } finally {
      for (const id of ids) await api().delete('/api/documents/' + id).set('Authorization', auth(adminToken)).expect(200);
      ai.enabled = false;
      ai.retrievalBackend = 'local';
      config.set('ELASTICSEARCH_URL', oldUrl || '');
    }
  });

  it('persists a complete SSE round, owner scopes sessions and hides revoked source pairs', async () => {
    conversationId = (await api().post('/api/conversations').set('Authorization', auth(viewerToken)).expect(201)).body.id;
    const stream = await api().post('/api/conversations/' + conversationId + '/messages').set('Authorization', auth(viewerToken))
      .send({ question: '琥珀计划报销截止时间', queryExpansion: false }).expect(201);
    assert.match(stream.text, /event: done/); assert.match(stream.text, /event: token/);
    const detail = await api().get('/api/conversations/' + conversationId).set('Authorization', auth(viewerToken)).expect(200);
    assert.equal(detail.body.messages.length, 2);
    assert.equal(detail.body.messages[1].sources[0].documentId, sharedDocId);
    await api().get('/api/conversations/' + conversationId).set('Authorization', auth(adminToken)).expect(404);
    await api().patch('/api/documents/' + sharedDocId + '/access').set('Authorization', auth(adminToken))
      .send({ roles: ['ROLE_ADMIN'] }).expect(200);
    const restricted = await api().get('/api/conversations/' + conversationId).set('Authorization', auth(viewerToken)).expect(200);
    assert.ok(restricted.body.messages.every((m) => m.restricted && !m.sources.length));
  });

  it('updates Mongo正文 and clears old vectors; parses uploads and rejects unsupported files', async () => {
    const db = app.get(DataSource);
    await db.query('UPDATE kh_rag_chunk SET embedding_vector=$1::vector, embedding_model=$2 WHERE document_id=$3',
      ['[1,0]', 'test-v1', sharedDocId]);
    await api().patch('/api/documents/' + sharedDocId).set('Authorization', auth(adminToken))
      .send({ title: '已更新', content: '更新后报销期限为五个工作日。' }).expect(200);
    const [counts] = await db.query('SELECT COUNT(embedding_vector)::int AS indexed FROM kh_rag_chunk WHERE document_id=$1', [sharedDocId]);
    assert.equal(counts.indexed, 0);
    assert.ok((await app.get(DocumentContentService).get(sharedDocId)).content.includes('五个工作日'));
    await api().post('/api/documents/upload').set('Authorization', auth(adminToken))
      .field('kbId', spaceId).field('roles', '["ROLE_ADMIN"]')
      .attach('file', Buffer.from('上传测试正文'), 'test.md').expect(201);
    await api().post('/api/documents/upload').set('Authorization', auth(adminToken))
      .field('kbId', spaceId).field('roles', '["ROLE_ADMIN"]')
      .attach('file', Buffer.from('text'), 'test.exe').expect(400);
  });

  it('persists evaluation progress and labels lexical diagnostics honestly', async () => {
    await api().post('/api/evaluations').set('Authorization', auth(viewerToken)).send({}).expect(403);
    const dataset = await api().post('/api/datasets').set('Authorization', auth(adminToken))
      .send({ name: '隔离评估数据', examples: [{ question: '报销期限', answer: '五个工作日' }] }).expect(201);
    const started = await api().post('/api/evaluations').set('Authorization', auth(adminToken))
      .send({ datasetId: dataset.body.id, mode: 'local', strategy: 'hybrid' }).expect(201);
    let completed;
    for (let i = 0; i < 30; i++) {
      completed = (await api().get('/api/evaluations').set('Authorization', auth(adminToken)).expect(200))
        .body.find((r) => r.id === started.body.id);
      if (completed.status !== 'running') break;
      await new Promise((done) => setTimeout(done, 100));
    }
    assert.equal(completed.status, 'completed'); assert.equal(completed.results.length, 1);
    assert.match(completed.results[0].scores.groundedness.reason, /不代表事实正确率/);
  });

  it('prevents delegated member managers from granting permissions or stronger roles', async () => {
    await api().patch('/api/user/' + viewerId).set('Authorization', auth(adminToken))
      .send({ roles: ['ROLE_USER'], active: true, permissions: ['system:user'] }).expect(200);
    const managerToken = (await api().post('/api/auth/login')
      .send({ username: 'viewer-test', password: 'Viewer-Password-2026!' }).expect(201)).body.accessToken;
    await api().post('/api/user').set('Authorization', auth(managerToken)).send({
      username: 'escalation-test', name: '禁止提权', password: 'No-Escalation-2026!', roles: ['ROLE_REVIEWER'],
    }).expect(403);
    await api().patch('/api/user/' + viewerId).set('Authorization', auth(managerToken))
      .send({ roles: ['ROLE_USER'], active: true, permissions: ['system:permission'] }).expect(403);
  });

  it('protects self deletion/admin removal and revokes sessions when a user is disabled', async () => {
    const me = await api().get('/api/auth/me').set('Authorization', auth(adminToken)).expect(200);
    await api().delete('/api/user/' + me.body.userId).set('Authorization', auth(adminToken)).expect(400);
    await api().patch('/api/user/' + me.body.userId).set('Authorization', auth(adminToken))
      .send({ roles: ['ROLE_USER'], active: true }).expect(400);
    await api().patch('/api/user/' + viewerId).set('Authorization', auth(adminToken))
      .send({ roles: ['ROLE_USER'], active: false }).expect(200);
    await api().get('/api/auth/me').set('Authorization', auth(viewerToken)).expect(401);
  });

  it('returns SSE completion before the asynchronous groundedness judge and persists the annotation', async () => {
    const ai = app.get(AiProviderService);
    let releaseJudge;
    const judgeGate = new Promise((resolve) => { releaseJudge = resolve; });
    Object.assign(ai, {
      enabled: true,
      completeJson: async (messages) => {
        if (messages[0].content.includes('一次审查全部片段')) {
          return Object.fromEntries(JSON.parse(messages[1].content).sources.map((source) => [source.id, 'relevant']));
        }
        if (messages[0].content.includes('独立RAG评估器')) {
          await judgeGate;
          return { score: 0.9, reason: '事实受到资料支持' };
        }
        return { queries: [] };
      },
      stream: async function* () { yield '报销期限为五个工作日。[1]'; },
    });
    try {
      const session = await api().post('/api/conversations').set('Authorization', auth(adminToken)).expect(201);
      const stream = await api().post('/api/conversations/' + session.body.id + '/messages').set('Authorization', auth(adminToken))
        .send({ question: '报销期限', queryExpansion: false }).expect(201);
      assert.match(stream.text, /event: done/);
      const detail = await api().get('/api/conversations/' + session.body.id).set('Authorization', auth(adminToken)).expect(200);
      const messageId = detail.body.messages.at(-1).id;
      const db = app.get(DataSource);
      assert.equal((await db.query('SELECT * FROM kh_evaluation_answer_check WHERE message_id=$1', [messageId])).length, 0);
      releaseJudge();
      let rows;
      for (let attempt = 0; attempt < 30; attempt++) {
        rows = await db.query('SELECT score,status FROM kh_evaluation_answer_check WHERE message_id=$1', [messageId]);
        if (rows.length) break;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      assert.equal(rows[0]?.status, 'completed');
      assert.equal(rows[0]?.score, 0.9);
      const [message] = await db.query('SELECT trace FROM kh_ai_message WHERE id=$1', [messageId]);
      assert.ok(message.trace.some((step) => step.name === '回答事实依据自检'));
      await api().delete('/api/conversations/' + session.body.id).set('Authorization', auth(adminToken)).expect(200);
      assert.equal((await db.query('SELECT * FROM kh_evaluation_answer_check WHERE message_id=$1', [messageId])).length, 0);
    } finally { releaseJudge(); ai.enabled = false; }
  });
});
