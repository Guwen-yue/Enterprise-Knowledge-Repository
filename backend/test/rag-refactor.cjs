const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { RagService } = require('../dist/rag/rag.service');
const { SparseIndex, fuseCandidates } = require('../dist/rag/retrieval-ranking');
const { RAG_MESSAGES } = require('../dist/rag/rag.types');
const { ModelOutputTruncatedException } = require('../dist/ai/ai-provider.service');
const { DEFAULT_SETTINGS } = require('../dist/system/settings.service');

const user = { userId: '1', roles: ['ROLE_ADMIN'], permissions: [], teamIds: [] };
const source = (id, content = '质量问题换货运费由公司承担。') => ({ id, documentId: id, title: '运费政策', content,
  position: 0, score: 0, channels: [], source: 'knowledge', embeddingModel: 'test' });

function fixture(options = {}) {
  const chunks = options.chunks || [source('1'), source('2')];
  const sparse = new SparseIndex();
  for (const chunk of chunks) sparse.replaceDocument(chunk.documentId, [chunk]);
  const stats = { embedCalls: [], active: 0, peak: 0, graded: [], web: 0, rewrites: 0 };
  const knowledge = {
    authorizedChunks: async () => chunks,
    sparseStatistics: (ids) => sparse.statistics(new Set(ids)),
    searchKeywords: (question, ids, statistics) => sparse.search(question, new Set(ids), statistics),
    searchEmbeddings: async (ids) => {
      stats.active++; stats.peak = Math.max(stats.peak, stats.active);
      await new Promise((resolve) => setTimeout(resolve, 20));
      stats.active--;
      return ids.map((id) => ({ id, score: 0.9 }));
    },
  };
  const ai = {
    enabled: options.enabled !== false, embeddingModel: 'test', rerankConfigured: false,
    webConfigured: options.webEnabled || false, retrievalBackend: 'local',
    embed: async (queries) => { stats.embedCalls.push(queries); return queries.map(() => [1, 0]); },
    completeJson: async (messages) => {
      const prompt = messages[0].content;
      if (options.onModel) return options.onModel(messages, stats);
      if (prompt.includes('检索改写')) return { queries: ['改写一', '改写二', '改写三'] };
      if (prompt.includes('改写一次查询')) { stats.rewrites++; return { query: '新的政策问题' }; }
      if (prompt.includes('一次审查全部片段')) {
        const input = JSON.parse(messages[1].content);
        stats.graded.push(input.sources);
        return Object.fromEntries(input.sources.map((s) => [s.id, options.grade || 'relevant']));
      }
      if (prompt.includes('检查公开搜索来源')) {
        return { 'web-1': options.badWeb ? 'irrelevant' : 'relevant' };
      }
      return { enough: true, direct: false };
    },
    webSearch: async () => { stats.web++; return [{ ...source('web-1', '公开退换货政策的实质内容'), documentId: null, source: 'web', url: 'https://example.org/policy' }]; },
    stream: async function* () { if (options.offline) throw new Error('offline'); yield '有依据的回答 [1]'; },
  };
  const settings = { get: async () => ({ ...DEFAULT_SETTINGS, webMode: options.webEnabled ? 'auto' : 'off' }) };
  const rag = new RagService(knowledge, settings, ai, { publish: async () => ({ published: 0 }) }, { record: async () => {} });
  return { rag, stats, ai, knowledge };
}

describe('RAG refactor regression', () => {
  it('batches four embeddings and runs four Send branches concurrently without route/assess', async () => {
    const { rag, stats } = fixture();
    const result = await rag.retrieve(user, '质量问题运费');
    assert.equal(stats.embedCalls.length, 1);
    assert.equal(stats.embedCalls[0].length, 4);
    assert.equal(stats.peak, 4);
    assert.equal(result.queries.length, 4);
    assert.equal(result.trace.filter((step) => step.name === '单查询召回').length, 4);
    assert.ok(!result.trace.some((step) => ['意图路由', '证据充分性判断'].includes(step.name)));
    assert.equal(new Set(result.sources.map((s) => s.id)).size, result.sources.length);
    assert.equal(stats.graded.length, 1);
  });

  it('uses the best rank once per channel across repeated queries', () => {
    const s = source('1');
    const results = fuseCandidates([{ source: s, channel: 'BM25', rank: 3 }, { source: s, channel: 'BM25', rank: 1 },
      { source: s, channel: 'BM25', rank: 1 }, { source: s, channel: 'dense', rank: 2 }]);
    assert.equal(results.length, 1);
    assert.equal(results[0].score, 1 / 61 + 1 / 62);
  });

  it('maintains postings on replacement and deletion and filters unauthorized statistics', () => {
    const index = new SparseIndex();
    index.replaceDocument('a', [source('a', '旧词 报销')]);
    index.replaceDocument('b', [source('b', '机密 机密 机密')]);
    const allowed = new Set(['a']);
    assert.equal(index.statistics(allowed).count, 1);
    assert.deepEqual(index.search('机密', allowed, index.statistics(allowed)), []);
    assert.equal(index.search('旧词', allowed, index.statistics(allowed)).length, 1);
    index.replaceDocument('a', [source('a2', '新词 报销')]);
    assert.deepEqual(index.search('旧词', allowed, index.statistics(allowed)), []);
    const updated = new Set(['a2']);
    assert.equal(index.search('新词', updated, index.statistics(updated)).length, 1);
    index.replaceDocument('a', []);
    assert.deepEqual(index.search('新词', updated, index.statistics(updated)), []);
  });

  it('grades top ten in one call and refines partial documents', async () => {
    const { rag, stats } = fixture({ chunks: Array.from({ length: 15 }, (_, i) => source(String(i))), grade: 'partial' });
    const result = await rag.retrieve(user, '质量问题运费', { topK: 5 });
    assert.equal(stats.graded.length, 1);
    assert.equal(stats.graded[0].length, 10);
    assert.equal(result.sources.length, 5);
    assert.ok(result.trace.some((step) => step.name === '证据精炼'));
  });

  it('maps prompt-local grading IDs back to the original authorized chunk IDs', async () => {
    const { rag } = fixture({ chunks: [source('101'), source('202')], onModel: async () => ({ '1': 'relevant', '2': 'irrelevant' }) });
    const result = await rag.retrieve(user, '运费', { queryExpansion: false });
    assert.deepEqual(result.sources.map((source) => source.id), ['101']);
  });

  it('runs reranking and batched grading concurrently over the same candidate set', async () => {
    let ranking = false, grading = false, release, rankingStarted, gradingStarted;
    const gate = new Promise((resolve) => { release = resolve; });
    const { rag, ai } = fixture({ onModel: async (messages) => {
      grading = true;
      gradingStarted = performance.now();
      if (ranking) release();
      await gate;
      return Object.fromEntries(JSON.parse(messages[1].content).sources.map((source) => [source.id, 'relevant']));
    } });
    ai.rerankConfigured = true;
    ai.rerank = async (_question, sources) => {
      ranking = true;
      rankingStarted = performance.now();
      if (grading) release();
      await gate;
      return sources;
    };
    const timeout = setTimeout(release, 500);
    try {
      const result = await rag.retrieve(user, '运费', { queryExpansion: false });
      assert.ok(ranking && grading);
      assert.ok(Math.abs(rankingStarted - gradingStarted) < 200);
      assert.ok(result.sources.length);
    } finally { clearTimeout(timeout); }
  });

  it('bounds evidence-dependent multihop retries with attempts and retains initial evidence', async () => {
    let plans = 0;
    const { rag, stats } = fixture({ onModel: async (messages) => {
      const prompt = messages[0].content;
      if (prompt.includes('将问题拆')) return { queries: ['问题一', '问题二', '问题三'] };
      if (prompt.includes('一次审查全部片段')) return Object.fromEntries(JSON.parse(messages[1].content).sources.map((source) => [source.id, 'relevant']));
      if (prompt.includes('检查证据是否覆盖')) { plans++; return { enough: false, query: '证据补全实体后的问题' }; }
      throw new Error('Unexpected model invocation');
    } });
    const result = await rag.retrieve(user, '多跳问题', { deepSearch: true });
    assert.equal(plans, 1);
    assert.deepEqual(stats.embedCalls.map((batch) => batch.length), [4, 1]);
    assert.ok(result.queries.includes('证据补全实体后的问题'));
    assert.ok(result.sources.length);
  });

  it('handles greetings with history before retrieval and sends knowledge questions to the graph', async () => {
    const { rag, knowledge } = fixture({ grade: 'irrelevant' });
    const load = knowledge.authorizedChunks;
    knowledge.authorizedChunks = async () => { throw new Error('Unexpected retrieval'); };
    const greeting = await rag.prepareAnswer(user, '你好！', {}, [{ role: 'user', content: '第一轮' }]);
    assert.equal(greeting.direct, true);
    assert.deepEqual(greeting.trace, []);
    assert.match(greeting.messages[0].content, /查询公司内部文档并附引用/);
    knowledge.authorizedChunks = load;
    const knowledgeQuestion = await rag.prepareAnswer(user, '什么是 RAG');
    assert.equal(knowledgeQuestion.direct, false);
    assert.equal(knowledgeQuestion.answer, RAG_MESSAGES.noEvidence);
    assert.ok(knowledgeQuestion.trace.length);
    assert.equal((await fixture({ chunks: [] }).rag.prepareAnswer(user, '什么是 RAG')).answer, RAG_MESSAGES.noDocuments);
  });

  it('surfaces truncated document grades without extracting ungraded evidence', async () => {
    const { rag } = fixture({ onModel: async () => { throw new ModelOutputTruncatedException(); } });
    await assert.rejects(rag.prepareAnswer(user, '质量问题运费', { queryExpansion: false }), /模型输出被截断/);
  });

  it('rewrites irrelevant evidence at most once and exits normally when exhausted', async () => {
    const { rag, stats } = fixture({ grade: 'irrelevant' });
    const prepared = await rag.prepareAnswer(user, '质量问题运费');
    assert.equal(stats.rewrites, 1);
    assert.equal(prepared.answer, RAG_MESSAGES.noEvidence);
    assert.deepEqual(prepared.sources, []);
  });

  it('fuses quality-graded web evidence as a third channel after exhaustion', async () => {
    const { rag, stats } = fixture({ grade: 'irrelevant', webEnabled: true });
    const prepared = await rag.prepareAnswer(user, '质量问题运费');
    assert.equal(stats.web, 1);
    assert.deepEqual(prepared.sources.map((s) => s.id), ['web-1']);
    assert.ok(prepared.sources[0].score > 0);
    assert.ok(prepared.sources[0].channels.includes('公开网络'));
    assert.ok(prepared.messages[0].content.includes('[1|网络]'));
    assert.ok(prepared.messages[0].content.includes('https://example.org/policy'));
    assert.match(prepared.messages[0].content, /网络来源，请核实/);
    assert.ok(prepared.warnings.includes('本次回答包含公开网络来源'));
  });

  it('honors off and manual web modes and separates checkpoints by request permission', async () => {
    const { rag, stats } = fixture({ grade: 'irrelevant', webEnabled: true });
    const question = '质量问题运费';
    const options = { conversationId: 'web-permission', webMode: 'manual' };
    const denied = await rag.prepareAnswer(user, question, options);
    assert.equal(denied.answer, RAG_MESSAGES.noEvidence);
    assert.equal(stats.web, 0);
    const allowed = await rag.prepareAnswer(user, question, { ...options, webSearch: true });
    assert.equal(allowed.sources[0].source, 'web');
    assert.equal(stats.web, 1);
    const off = await rag.prepareAnswer(user, question, { ...options, webMode: 'off', webSearch: true });
    assert.equal(off.answer, RAG_MESSAGES.noEvidence);
    assert.equal(stats.web, 1);
  });

  it('rejects low-quality web sources through give_up', async () => {
    const { rag } = fixture({ grade: 'irrelevant', webEnabled: true, badWeb: true });
    const prepared = await rag.prepareAnswer(user, '质量问题运费');
    assert.equal(prepared.answer, RAG_MESSAGES.noEvidence);
    assert.deepEqual(prepared.sources, []);
  });

  it('degrades missing keys and complete network failure to BM25 extracts', async () => {
    const local = fixture({ enabled: false });
    assert.match((await local.rag.prepareAnswer(user, '质量问题运费')).answer, /本地摘录模式/);
    const offline = fixture({ offline: true, onModel: async () => { throw new Error('offline'); } });
    offline.ai.embed = async () => { throw new Error('offline'); };
    const prepared = await offline.rag.prepareAnswer(user, '质量问题运费');
    assert.match(prepared.answer, /本地摘录模式/);
    assert.ok(prepared.sources.some((s) => s.channels.includes('BM25')));
    const streamFallback = fixture({ offline: true });
    const modelPrepared = await streamFallback.rag.prepareAnswer(user, '质量问题运费');
    assert.ok(modelPrepared.messages[0].content.includes('[1|内部]'));
    let answer = '';
    for await (const token of streamFallback.rag.generate(modelPrepared, new AbortController().signal)) answer += token;
    assert.match(answer, /本地摘录模式/);
  });

  it('isolates consecutive and concurrent requests with one compiled graph', async () => {
    const { rag } = fixture();
    const results = await Promise.all(['问题甲', '问题乙'].map((question) => rag.retrieve(user, question, { queryExpansion: false })));
    assert.deepEqual(results.map((result) => result.queries), [['问题甲'], ['问题乙']]);
    const first = await rag.retrieve(user, '第一轮', { conversationId: 'conversation', queryExpansion: false });
    const second = await rag.retrieve(user, '第二轮', { conversationId: 'conversation', queryExpansion: false });
    assert.deepEqual(first.queries, ['第一轮']);
    assert.deepEqual(second.queries, ['第二轮']);
  });

  it('resumes interrupted retrieval from its checkpoint and retains evidence', async () => {
    const { rag, stats } = fixture();
    const abort = new AbortController();
    await assert.rejects(rag.retrieve(user, '质量问题运费', { conversationId: 'resume' }, (step) => {
      if (step.name === '相关性重排') abort.abort();
    }, abort.signal));
    const result = await rag.retrieve(user, '质量问题运费', { conversationId: 'resume' });
    assert.ok(result.sources.length);
    assert.equal(stats.embedCalls.length, 1);
  });

  it('reuses completed evidence after a streaming disconnect until the turn is saved', async () => {
    const { rag, stats } = fixture();
    const options = { conversationId: 'stream-retry' };
    const first = await rag.prepareAnswer(user, '质量问题运费', options);
    const second = await rag.prepareAnswer(user, '质量问题运费', options);
    assert.deepEqual(second.sources, first.sources);
    assert.equal(stats.embedCalls.length, 1);
    await rag.releaseConversation(user.userId, options.conversationId);
    await rag.prepareAnswer(user, '质量问题运费', options);
    assert.equal(stats.embedCalls.length, 2);
  });
});
