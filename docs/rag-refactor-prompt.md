# 企业知识库 RAG 修复提示词（第二轮）

整份贴给编码 AI。本轮修 10 组已知问题，按 G1 → G4 顺序执行，每组一个 commit。

**覆盖说明**：上一版（F1–F6：一张主图加运行期开关、联网三态、三档话术、结构化输出加固、ES 第二路加 IK、前端控件）已全部落地并验证。本文件替换其内容。以下已完成的不要重做：Send 并行召回、recall 与 grade 子图、rerank 与 grade 并行、web 第三路融合、checkpointer、LangSmith tracing、ES 的 local / es / both 三态、IK mapping。

## 项目与栈

- 仓库 `D:/all_code/demos/企业级知识库`
- 后端 NestJS 11 + TypeORM + PostgreSQL 16（pgvector）+ MongoDB 7，端口 3100
- 前端 React 19 + Vite 7，无 Router、无状态库、手写 CSS
- 编排 `@langchain/langgraph` 1.7，全仓仅此一处 LangChain 依赖，模型调用是原生 fetch
- 模型 DashScope 兼容端点（`qwen-plus` / `text-embedding-v3` / `qwen3-rerank`），联网用博查

## 涉及文件

| 文件 | 职责 |
|---|---|
| `backend/src/rag/rag.service.ts` | 图定义、召回与生成节点、索引入口 |
| `backend/src/rag/rag.types.ts` | RagState 相关类型、RetrievedSource、RAG_MESSAGES |
| `backend/src/rag/retrieval-ranking.ts` | 手写 BM25（SparseIndex）与 RRF（fuseCandidates） |
| `backend/src/rag/dto/search.dto.ts` | RetrievalSettingsDto / RetrievalOptionsDto |
| `backend/src/system/settings.service.ts` | WorkspaceSettings 与默认值 |
| `backend/src/knowledge/knowledge.service.ts` | 授权片段读取、分片写入、倒排刷新、ES 同步 |
| `frontend/src/Management.tsx` | 工作区设置表单 |
| `frontend/src/api.ts` | Settings 类型 |
| `backend/test/rag-refactor.cjs` | RAG 回归（node:test，跑编译产物） |
| `backend/test/integration.cjs` | 数据库与接口集成 |
| `backend/scripts/benchmark-rag.cjs` | 延迟基准，改造前后必须各跑一次 |
| `docs/rag-refactor-validation.md` | 验收记录，测试数量需要更新 |

## 已核实现状（不要重新调研，按此改）

1. `fuse`（`rag.service.ts:168-171`）在融合后硬编码 `.slice(0, 10)`；前端 `Management.tsx:459` 与 `Experiments.tsx:126` 的 `topK` 上限都是 12。`rerank` 用 `Math.max(10, topK)` 取候选（178、184 行），`gradeDocs` 只判前 10 条（248 行），`select_evidence` 按 `topK` 截断（202 行）。所以 `topK = 11 / 12` 时实际最多 10 条。
2. `fuseCandidates`（`retrieval-ranking.ts:87-103`）的去重键是 `[channel, id]`，同一条片段被多条改写 query 命中时只保留 rank 最小的一次，只计一票。`test/rag-refactor.cjs:70` 的用例正是在断言这个行为。
3. 语义召回阈值硬编码在 `rag.service.ts:150`：`hit.score > 0.18`。换 embedding 模型后没有任何地方能调。
4. `hasVectors` 用 `chunks.some(chunk => chunk.embeddingModel === 当前模型)`（`rag.service.ts:415`）。只要库里有一条老片段有向量，就认为整库可走向量通道，新文档会被静默漏掉。
5. 新文档不会自动向量化。`rag.index()`（`rag.service.ts:487-499`）全项目只有一个调用点：`POST /index/embeddings`（手动按钮）。`knowledge.service.ts` 的 `create`（211-246）与 `update`（248-280）只做三件事：写分片、`refreshSparseDocument`、`syncSearchDocument`（ES）。
6. `embedQueries` 的 catch 块是空的（`rag.service.ts:109-111`），失败后由 159 行统一补一句「无可用查询向量，已使用关键词检索」。模型故障、未配模型、索引没建三种原因共用一句话。
7. BM25 的标题权重靠重复文本实现（`retrieval-ranking.ts:41`）：`terms(title + ' ' + title + ' ' + content)`。`length` 也因此把标题算进去（44 行），标题长的片段文档长度虚高，被 BM25 的长度归一化反向惩罚。
8. `authorizedChunks`（`knowledge.service.ts:306-320`）在每次提问时把该用户可读的**全部片段正文**读进内存；`execute`（`rag.service.ts:401-418`）把它们整体放进 state 的 `sources`。验收文档记录过单请求快照 5.6MB。
9. `isSmallTalk`（`rag.service.ts:383-386`）只认完全匹配：「你好 / 您好 / 嗨 / hi / hello / 在吗 / 你是谁 / 你叫什么 / 介绍一下你自己 / 你能做什么 / 你能干什么 / 介绍一下你」。「你好啊」「在么」「谢谢」都不匹配，会走完整检索链，最后多半落在 `give_up`。
10. `attempts.regen`（`rag.service.ts:30` 定义、417 初始化）没有任何读写点，是死字段。
11. 实际测试数量：Jest 单元 5 项，`integration.cjs` 13 项 + `rag-refactor.cjs` 17 项 = 30 项。`docs/rag-refactor-validation.md:79` 仍写着「单元 3 项、集成 25 项」。
12. ES 双写失败只把 warning 塞进接口响应，之后 ES 就是脏的，没有 outbox、没有定时对账，只能靠管理页「同步外部索引」全量重建兜底。**这条本轮不修**，保留为已知取舍。

## 本轮不做

- 多实例部署、外置 checkpointer、分布式锁
- ES 双写补偿（outbox / 定时对账），只保留现有的全量重建兜底
- 更换 embedding 模型或做维度迁移
- function calling、意图分类、多轮会话记忆
- 权限模型改造
- 前端整体视觉改版

---

## G1 检索链路正确性

这一组全部是低风险改动，先做完再动别的。

### G1-1 topK 不再被 10 截断

`fuse` 是唯一的硬截断点，改这里，下游三处已经按 `topK` 走：

```ts
// rag.service.ts:168
private fuse(s: RagState, config: NodeConfig) {
  const limit = Math.max(10, s.settings.topK);
  const selected = fuseCandidates(s.candidates.filter((candidate) => !s.rejected.includes(candidate.source.id)))
    .slice(0, limit);
  return { selected, ...this.step(config, '融合排序', selected.length + ' 个按通道与查询投票的片段') };
}
```

`gradeDocs` 的判分批量必须同步放开，否则 11、12 条没有评分，却会在 `select_evidence` 里被当成「未被拒绝」放进证据：

```ts
// rag.service.ts:248
const sources = s.selected.slice(0, Math.max(10, s.settings.topK));
```

`rerank` 的 trace 文案写死了 10，改成实际条数：

```ts
// rag.service.ts:185
...this.step(config, '相关性重排', selected.length + ' 个待审查片段')
```

不要改 `rerank` 里的 `Math.max(10, s.settings.topK)`：`topK = 5` 时多保留 10 条是为了给判分留淘汰余量，这是有意的。也不要改 `select_evidence` 的 `slice(0, s.settings.topK)`。

验收：15 个片段、`topK: 12` 时，返回 12 条，且判分调用里 `sources.length === 12`。

### G1-2 多 query 共识计入 RRF

现在扩写只扩大了候选集，没有形成投票：同一条片段被原问题和 3 条改写同时命中，仍然只算一票。改法是让 RRF 按「查询 × 通道」计票，同时给改写降权，避免改写噪声压过原问题。

`RankedCandidate` 增加两个可选字段：

```ts
export interface RankedCandidate {
  source: RetrievedSource;
  channel: string;
  rank: number;
  query?: string;
  weight?: number;
}
```

`fuseCandidates` 的去重键与计分：

```ts
// 第一段：按「通道 + 查询 + 片段」去重，同一查询内仍只保留最好名次
const key = JSON.stringify([candidate.channel, candidate.query ?? '', candidate.source.id]);

// 第二段：累加时按权重计票
for (const { source, channel, rank, weight = 1 } of unique.values()) {
  const previous = scores.get(source.id);
  scores.set(source.id, {
    ...source,
    score: (previous?.score || 0) + weight / (60 + rank),
    channels: [...new Set([...(previous?.channels || []), channel])],
  });
}
```

`recallOne` 里给两路候选打上 query 与权重：

```ts
const weight = s.query === s.question ? 1 : 0.5; // 改写票权重，常量提到文件顶部
```

- dense 分支构造候选时加 `query: s.query, weight`
- 关键词分支在 push 前统一映射：`keywords.map((candidate) => ({ ...candidate, query: s.query, weight }))`
- 关键词兜底路径（`!dense` 时重新调用 `searchKeywords()`）同样要映射，不要漏

`mergeRanks` 与 `keywordRanking` 目前全仓没有调用点，属于死代码。本轮不要用它们做联网融合，也不要为了这轮去改它们；`fuseCandidates` 的可选字段默认权重 1，现有调用不受影响。

必须一起改测试：`test/rag-refactor.cjs:70` 现在的断言是「每条通道只算一次」。改成：

```js
it('accumulates one vote per query and deduplicates within the same query', () => {
  const s = source('1');
  const results = fuseCandidates([
    { source: s, channel: 'BM25', rank: 1, query: '原问题', weight: 1 },
    { source: s, channel: 'BM25', rank: 5, query: '改写一', weight: 0.5 },
    { source: s, channel: 'BM25', rank: 5, query: '改写一', weight: 0.5 },
    { source: s, channel: 'dense', rank: 2, query: '原问题', weight: 1 },
  ]);
  assert.equal(results.length, 1);
  assert.equal(results[0].score, 1 / 61 + 0.5 / 65 + 1 / 62);
});
```

改完必须用 `backend/scripts/benchmark-rag.cjs 20` 跑改造前后各一次，记录 P50 / P95 与前 5 条重合率。如果前 5 条明显变差，先把改写权重降到 0.3 再试，不要直接回退整个改动。

### G1-3 语义相似度阈值进设置

加入 `WorkspaceSettings`，默认值保持现在的 0.18：

```ts
export interface WorkspaceSettings {
  // ...
  vectorMinScore: number;
}

export const DEFAULT_SETTINGS: WorkspaceSettings = {
  // ...
  vectorMinScore: 0.18,
};
```

DTO 加校验（`search.dto.ts` 的 `RetrievalSettingsDto`，`SettingsDto` 继承它，两边同时生效）：

```ts
@ValidateIf((_, value) => value !== undefined)
@Type(() => Number)
@IsNumber()
@Min(0)
@Max(1)
vectorMinScore?: number;
```

`recallOne` 改用设置值：

```ts
return hits.filter((hit) => hit.score > s.settings.vectorMinScore && allowed.has(hit.id))
```

在 `DEFAULT_SETTINGS` 上方加一行注释：**0.18 是在 `text-embedding-v3` 上实测的下限，换 embedding 模型必须重新标定，不同模型的余弦分布不可比。**

前端在 `Management.tsx` 的「返回片段数」旁边加一个数字输入：

- label「语义相似度下限」
- `min={0} max={1} step={0.01}`
- description「不同 embedding 模型的分数分布不同，换模型后需要重新调整」

`frontend/src/api.ts` 的 `Settings` 类型加 `vectorMinScore: number`。

验收：把阈值改成 0.5，mock 返回 0.4 的命中必须被过滤；恢复 0.18 后恢复召回。

### G1-4 BM25 标题权重与长度统计解耦

不要再用「标题拼两遍」冒充权重。标题词单独加权，文档长度只算正文：

```ts
const TITLE_WEIGHT = 2;

const titleWords = terms(source.title);
const bodyWords = terms(source.content);
const frequencies = new Map<string, number>();
for (const word of bodyWords) frequencies.set(word, (frequencies.get(word) || 0) + 1);
for (const word of titleWords) frequencies.set(word, (frequencies.get(word) || 0) + TITLE_WEIGHT);
this.rows.set(source.id, { source, length: bodyWords.length, frequencies });
```

这样改有三个直接结果，都是想要的：

- 只出现在标题里的词仍然能被检索到（postings 里有它）
- `length` 不再包含标题，`averageLength` 不被标题长度污染
- 标题命中的词频是正文的 2 倍，权重语义显式，不再依赖字符串技巧

评分公式（`search` 里那段）不动。

验收：给一条 `title: '报销标准'`、`content: '正文'` 的片段，`statistics().averageLength` 必须等于 `terms('正文').length`；搜索「报销」能命中该片段。

---

## G2 索引生命周期

### G2-1 新文档自动向量化

目标：文档创建 / 编辑成功后，向量在后台补齐，不再依赖人工点按钮。**不要从 `KnowledgeService` 调 `RagService`**，那会形成模块循环依赖。`KnowledgeModule` 已经 import 了 `AiModule`，直接把 `AiProviderService` 注入进 `KnowledgeService`。

构造函数追加：

```ts
private readonly ai: AiProviderService,
```

`Logger` 与 `AiProviderService` 都要补 import（`Logger` 在 `@nestjs/common`，`AiProviderService` 在 `../ai/ai-provider.service`）。

并加：

```ts
private readonly logger = new Logger(KnowledgeService.name);
private readonly embeddingJobs = new Map<string, Promise<number>>();

private embedDocument(documentId: string) {
  const running = this.embeddingJobs.get(documentId);
  if (running) return running;
  const job = this.runEmbedding(documentId)
    .finally(() => this.embeddingJobs.delete(documentId));
  this.embeddingJobs.set(documentId, job);
  return job;
}

private async runEmbedding(documentId: string) {
  if (!this.ai.enabled) return 0;
  const chunks = await this.chunkRepo.find({
    where: { documentId },
    select: ['id', 'content', 'embeddingModel'],
  });
  const pending = chunks.filter((chunk) => chunk.embeddingModel !== this.ai.embeddingModel);
  for (let offset = 0; offset < pending.length; offset += 10) {
    const batch = pending.slice(offset, offset + 10);
    const vectors = await this.ai.embed(batch.map((chunk) => chunk.content));
    for (let position = 0; position < batch.length; position++) {
      await this.setEmbedding(batch[position].id, this.ai.embeddingModel, vectors[position]);
    }
  }
  return pending.length;
}
```

触发时机：`create` 与 `update` 在 `syncSearchDocument` 之后调用。上传接口 `POST /documents/upload` 最终也走 `create`，所以只改这两处就能覆盖新建、上传、编辑三条路径。小文档同步等待，大文档后台跑，任何情况下都不能让上传失败：

```ts
private async indexEmbeddings(documentId: string, chunkCount: number) {
  if (!this.ai.enabled) return [] as string[];
  const job = this.embedDocument(documentId);
  if (chunkCount <= 20) {
    try {
      await job;
      return [];
    } catch (error) {
      this.logger.warn('向量索引失败 document=' + documentId + ': ' + (error as Error).message);
      return ['向量索引未完成，可稍后在管理页重建'];
    }
  }
  void job.catch((error) =>
    this.logger.warn('后台向量索引失败 document=' + documentId + ': ' + (error as Error).message));
  return [];
}
```

`create` / `update` 里把 `warnings` 合并（`parts` 是提前算好的分片数组）：

```ts
const parts = splitDocument(content);
// ...事务内用 parts 写分片
const warnings = [
  ...await this.syncSearchDocument(documentId),
  ...await this.indexEmbeddings(documentId, parts.length),
];
```

`splitDocument(content)` 现在在事务里调用，把它提到事务外存成 `parts`，事务内复用，`indexEmbeddings` 直接用 `parts.length`。`update` 同理。不要为了拿长度再算一遍分片。

`POST /index/embeddings` 保留，作为历史数据的全量回填入口，不要删。

验收（需要真实 Key，手动执行，不写成 e2e）：

1. 上传一篇新文档（不超过 20 个分片）：接口返回时，`SELECT count(*) FROM kh_rag_chunk WHERE document_id = ... AND embedding_model IS NOT NULL` 已经等于分片总数
2. 上传一篇超过 20 个分片的文档：接口先返回，随后 30 秒内向量补齐（后台任务）
3. 编辑该文档，旧分片删除、新分片同样有向量
4. 断开模型服务后上传，文档仍然创建成功，响应带「向量索引未完成」warning

### G2-2 覆盖率与降级提示分因

`hasVectors` 的布尔语义保留，但改成覆盖率判断，并且把提示拆成不同原因。**不要新增 state 字段**：覆盖率只在 `execute` 里用一次，算成局部变量即可，否则又是一个定义后没人读的死字段。

`execute` 里计算（`authorizedChunkIndex` 或当前的 `authorizedChunks` 都带 `embeddingModel`）：

```ts
const indexed = chunks.filter((chunk) => chunk.embeddingModel === this.ai.embeddingModel).length;
const coverage = chunks.length ? indexed / chunks.length : 0;
const hasVectors = indexed > 0;
```

初始 `hasVectors` 用这个局部变量，替换原来的 `chunks.some(...)`。

初始 warnings 按原因生成一次，不要放进 `recallOne`（否则 4 个分支各推一条）：

```ts
const indexWarnings: string[] = [];
if (settings.channels.vector) {
  if (!this.ai.enabled) indexWarnings.push('未配置嵌入模型，本次仅使用关键词检索');
  else if (chunks.length && !indexed) indexWarnings.push('知识库尚未建立向量索引，本次仅使用关键词检索');
  else if (indexed < chunks.length) {
    indexWarnings.push('向量索引覆盖 ' + Math.round(coverage * 100) + '%（' + indexed + '/' + chunks.length + ' 个片段），未覆盖片段仅支持关键词召回');
  }
}
```

这段结果直接放进初始 state 的 `warnings`（`initial.warnings = indexWarnings`），不要再在 `recallOne` 里重复推。

`embedQueries` 改为按原因返回，不再用 159 行那句统一文案：

```ts
private async embedQueries(s: RagState, config: NodeConfig) {
  const embeddings: Record<string, number[]> = {};
  if (!s.settings.channels.vector || !this.ai.enabled || !s.hasVectors) {
    return { embeddings, ...this.step(config, '批量嵌入', '0 个查询向量') };
  }
  try {
    const vectors = await this.ai.embed(s.queries, config.signal);
    s.queries.forEach((query, position) => { embeddings[query] = vectors[position]; });
  } catch (error) {
    if (config.signal?.aborted) throw error;
    return { embeddings, warnings: ['查询向量生成失败（模型服务异常），本次仅使用关键词检索'],
      ...this.step(config, '批量嵌入', '0 个查询向量') };
  }
  return { embeddings, ...this.step(config, '批量嵌入', Object.keys(embeddings).length + ' 个查询向量') };
}
```

`recallOne` 里的 `if (s.settings.channels.vector && !wantVector) warnings.push('无可用查询向量...')` 删除。如果确实出现「部分 query 有条目、部分没有」（理论上一次批量调用不会），补一句 `'部分查询未生成向量，已使用关键词检索'`，不要再用统一文案。

验收：把库里的 `embedding_model` 改成不匹配的值再提问，warning 必须是「知识库尚未建立向量索引」而不是「无可用查询向量」；只改一半片段时，warning 必须带百分比和分子分母。

---

## G3 清理与文档

### G3-1 删除 regen 死字段

- `rag.service.ts:30` 的 `attempts` 类型去掉 `regen`
- `rag.service.ts:417` 的初始化去掉 `regen: 0`
- 全仓 `grep -rn "regen" backend/src` 必须为空

异步 groundedness 自检本身不阻塞首字，也不可能回炉重生成，所以不要给它接线，直接删字段。

### G3-2 寒暄判定扩充，但不放宽边界

`isSmallTalk` 保持「整句只由问候语和标点组成」的锚定写法，只扩词表：

```ts
private isSmallTalk(question: string) {
  return /^(你好|您好|嗨|哈喽|hi|hello|在吗|在么|在不在|有人吗|你是谁|你叫什么|介绍一下你自己|你能做什么|你能干什么|介绍一下你|谢谢|多谢|感谢|辛苦了|再见|拜拜)[啊呀呢吧啦哦哈~～\s!！。.,，?？]*$/i
    .test(question.trim());
}
```

尾缀那一组 `[啊呀呢吧啦哦哈~～...]` 是为了让「你好啊」「谢谢啦」「在么呀」也能命中；它只允许语气词和标点，出现任何实词就不会匹配。不要为了覆盖更多说法把它换成 `.*`。

不要改成 `includes` 或去掉 `^...$`。边界仍然是寒暄、致谢、自我介绍、能力询问；「你好，帮我查一下差旅报销」必须继续走检索，这条要加测试。

### G3-3 测试与文档数字

先跑，再写数字。不要凭当前文件数量直接改文档。

```bash
cd backend
npm run build
npm test
npm run test:e2e
```

跑完后更新 `docs/rag-refactor-validation.md:79`：把「单元 3 项、集成 25 项」改成实际数量，并在覆盖列表里补上本轮新增的用例名。

本轮至少新增这些用例（`test/rag-refactor.cjs`，沿用现有 node:test 风格）：

1. `topK = 12` 时返回 12 条，判分批量也是 12
2. 多 query 投票累加、同一 query 内仍去重（替换原来的 `uses the best rank once per channel`）
3. 标题词只加权一次，`averageLength` 不包含标题
4. `vectorMinScore` 从 settings 读取并生效
5. 「你好啊 / 在么 / 谢谢」直接返回，「你好，帮我查报销」进入检索

`test/rag-refactor.cjs` 的 `fixture` 里 `knowledge` 是手写 mock，凡是改到签名的地方（G4 的 `authorizedChunkIndex` / `chunkSources`）都要同步补上，不要只改生产代码。

---

## G4 语料装载瘦身（单独 commit，最后做）

这是本轮唯一的结构性改动，风险最高。**必须单独一个 commit，可独立回退**；如果 G1–G3 没有全部通过，不要开始这一组。

目标：`state.sources` 不再装全部片段正文，只装检索需要的元数据；正文在召回分支内按需取。验收文档记录过 `sources` 单项约 2.75MB、`candidates` 约 2.97MB，这次要削掉的是 `sources` 这一半；`candidates` 有天然上限（每个 query 每条通道 30 条），不在本次范围内。

### G4-1 新增轻量索引读取

`rag.types.ts`：

```ts
export interface ChunkRef {
  id: string;
  embeddingModel: string | null;
  documentUpdatedAt: string;
}
```

只保留检索与续跑判断真正需要的三列。`documentUpdatedAt` 不是装饰：`execute` 的 `scope` 指纹原来包含片段正文，用来判断「文档有没有被改过」；去掉正文后必须用文档更新时间顶上，否则断线续跑会复用旧证据。

`knowledge.service.ts` 新增，`authorizedChunks` 原样保留（`index()` 还要正文）：

```ts
async authorizedChunkIndex(user: AuthUser, kbId?: string): Promise<ChunkRef[]> {
  const documents = (await this.documentRepo.find({
    where: { deleted: false, status: 1, ...(kbId ? { spaceId: kbId } : {}) },
  })).filter((document) => this.canRead(user, document));
  if (!documents.length) return [];
  const byId = new Map(documents.map((document) => [document.id, document]));
  const rows = await this.chunkRepo.createQueryBuilder('chunk')
    .select(['chunk.id', 'chunk.documentId', 'chunk.embeddingModel'])
    .where('chunk.document_id IN (:...ids)', { ids: [...byId.keys()] })
    .getMany();
  return rows.map((chunk) => ({
    id: chunk.id,
    embeddingModel: chunk.embeddingModel,
    documentUpdatedAt: byId.get(chunk.documentId)!.updatedAt.toISOString(),
  }));
}
```

再新增按 id 取正文，给召回分支用：

```ts
async chunkSources(ids: string[]): Promise<RetrievedSource[]> {
  if (!ids.length) return [];
  const chunks = await this.chunkRepo.find({
    where: { id: In(ids) },
    select: ['id', 'documentId', 'position', 'content'],
  });
  if (!chunks.length) return [];
  const documents = await this.documentRepo.find({
    where: { id: In([...new Set(chunks.map((chunk) => chunk.documentId))]), deleted: false, status: 1 },
    select: ['id', 'title'],
  });
  const byId = new Map(documents.map((document) => [document.id, document]));
  return chunks.flatMap((chunk) => {
    const document = byId.get(chunk.documentId);
    return document ? [{
      id: chunk.id, documentId: chunk.documentId, title: document.title,
      content: chunk.content, position: chunk.position,
      score: 0, channels: [], source: 'knowledge' as const,
    }] : [];
  });
}
```

需要从 `typeorm` 补一个 `In` 导入。用两次 `find` 而不是 `getRawMany`，是为了拿到实体字段名和类型；`ids` 每次不超过 30 条，两次主键查询的代价可以忽略。`documentId` 在 `select` 之后仍然有值，不要漏掉这一列，否则第二次查询拿不到文档 id。

### G4-2 state 与召回改造

- `state.sources` 类型从 `RetrievedSource[]` 改成 `ChunkRef[]`
- `execute` 改用 `authorizedChunkIndex`
- `scope` 的算法不要动，它仍然序列化 `sources`；只是现在序列化的是 id、embeddingModel、documentUpdatedAt。**不要为了省字节把 documentUpdatedAt 从指纹里去掉**，否则文档编辑后旧 checkpoint 会被误判为同一轮
- `sparseStatistics`、`permissionStep` 仍然只用 id 与数量，不受影响

动手前先验证一件事：`KnowledgeService.update` 里的 `repository.update` 会不会刷新 `updated_at`。TypeORM 的 `@UpdateDateColumn` 正常会刷新，但这里用了 `manager.getRepository(...).update(...)`，跑一条 SQL 看一眼实际值最稳。如果不刷新，就在 update 的字段里显式加 `updatedAt: new Date()`，否则 `scope` 检测不到内容变化。

`recallOne` 的改造要点：

```ts
const allowed = new Set(s.sources.map((source) => source.id));
const ids = [...allowed];
const hydrate = async (hitIds: string[]) =>
  new Map((await this.knowledge.chunkSources(hitIds.filter((id) => allowed.has(id))))
    .map((source) => [source.id, source]));
```

- 关键词本地通道不变：`SparseIndex.search` 内部本来就存着完整 source，返回的就是带正文的对象
- 语义通道：`searchEmbeddings` 只返回 id 与分数，先过滤阈值，再 `await hydrate(...)`，用返回的 Map 拼回正文；拼不回来的 id 直接丢弃
- ES 通道：`external.searchKeywords` 也只返回 id 与分数，同样 `hydrate` 后再拼；`both` 模式下本地与 ES 各自独立
- 权限二次校验保持现状：ids 来自已授权集合，`chunkSources` 里再过滤 `deleted / status`；撤权导致的脏读由保存对话时的 `canReadSources` 兜底，不要在这一层重复实现 ACL

`execute` 的 `initial.sources` 改为 `chunks`（`ChunkRef[]`），`hasVectors` 仍然从 `embeddingModel` 算（覆盖率只用于初始警告，不进 state）。

### G4-3 验收

1. `backend/scripts/benchmark-rag.cjs 20` 改造前后各跑一次，P50 / P95 不得回退超过 5%
2. 固定 20 个问题，改造前后前 5 条片段的 id 集合一致（顺序允许因为分数并列而微调，集合必须一致）
3. 单请求 state 快照目标小于 1MB；在 benchmark 里临时打印一次 `JSON.stringify(initial).length` 即可，不要把这个日志留在生产代码里
4. `test/rag-refactor.cjs` 的 fixture：`authorizedChunkIndex` 返回不含 `content` 的 refs，`chunkSources` 返回带正文的对象；如果代码里还有任何一处直接读 `s.sources[i].content`，这个测试必须失败

如果第 2 条无法保证（前 5 条发生实质变化），先停下来定位差异，不要用「反正分数差不多」放过。这一组改的是数据通路，不是排序算法，结果应当完全一致。

---

## 实施顺序

1. **G1** — 四项都独立、低风险，一个 commit。先跑 `npm test` 与 `test/rag-refactor.cjs`
2. **G2** — 索引生命周期，一个 commit。需要真实 Key 手动验证；`npm run test:e2e` 必须全绿
3. **G3** — 清理与文档，一个 commit。文档数字必须是跑完之后的结果
4. **G4** — 单独 commit，可回退。前三组没有全绿不要开始

每组结束都执行：

```bash
cd backend
npm run build
npm test
npm run test:e2e
git diff --check
```

`rag-refactor.cjs` 是跑 `dist` 的，改完必须先 build 再跑，不要直接跑源码。

## 验收

1. `npm run build`、`npm test`、`npm run test:e2e` 全部通过，测试数量与 `docs/rag-refactor-validation.md` 一致
2. `topK: 12` 时返回 12 条，判分也是 12 条
3. 同一条片段被原问题与 3 条改写命中时分数高于只被 1 条命中的片段；同一 query 内重复命中仍只计一票
4. `vectorMinScore` 改动立即生效，换模型不需要改代码
5. 标题命中的词有 2 倍权重，且 `averageLength` 只统计正文
6. 新上传文档在数秒内具备向量；模型不可用时上传成功并带警告
7. 向量覆盖不足时 warning 带百分比与分子分母；未建索引与调用失败是两条不同文案
8. `grep -rn "regen" backend/src` 为空
9. 「你好啊 / 在么 / 谢谢」不产生检索 trace；「你好，帮我查报销」正常检索
10. G4 后 state 快照小于 1MB，固定问题的前 5 条片段集合与改造前一致

## 明确不做（重申）

- 不动 `retrieval-ranking.ts` 的 BM25 评分公式（只改标题词频与长度来源）
- 不动 `select_evidence` 的 `slice(0, topK)` 语义
- 不动 ES 的 local / es / both 三态与降级路径
- 不加 ES outbox、不加定时对账
- 不换 embedding 模型、不改 `kh_rag_chunk` 双列设计
- 不引入 LangChain 的 ChatModel / Embeddings / VectorStore
- 不改多实例假设与 checkpointer 实现

---

## G5 六个环节的低优先级问题（不属于本轮必修）

以下是逐段核对「向量检索 / 关键词检索 / 编排 / 联网 / 权限 / 上传」时发现的剩余问题。共同点是**功能可用、不影响主线**，但都会让使用者产生错误判断或让排查变难。G1–G4 已覆盖的 `topK`、相似度阈值、BM25 标题权重、新文档自动向量化、覆盖率提示不在此重复。

建议处理顺序：G5-1 → G5-2 → G5-3 → 其余。前三条是用户直接看得见的错误信息，改动都在十行以内。

### G5-1 三处「索引状态」口径不一致

同一个事实（这篇文档有没有向量）在三个地方用三种算法，结论互相矛盾：

| 位置 | 算法 | 实际结果 |
|---|---|---|
| 管理页概览 `system.controller.ts:33` | `chunks.filter((c) => c.embedding)` | **恒为 0**。`embedding` 是旧 JSONB 列，`setEmbedding` 只写 `embedding_vector` / `embedding_model`，从不写它；`authorizedChunks` 的 select 里也没有这一列 |
| 文档列表 `knowledge.service.ts:188` | `COUNT(chunk.embeddingVector)` | 有向量就计数，**不区分模型**。换过 embedding 模型后，旧向量仍在，列表显示「已索引」，实际检索时被 `embedding_model = 当前模型` 过滤掉 |
| 召回入口 `rag.service.ts:415` | `chunks.some((c) => c.embeddingModel === 当前模型)` | 只要有一条匹配就认为「有向量」，部分覆盖也当全覆盖 |

改法：统一成一个判断函数，例如 `isIndexed(chunk, model) => chunk.embeddingModel === model`。

- 管理页：`chunks.filter((c) => isIndexed(c, this.ai.embeddingModel)).length`
- 文档列表：`COUNT(*) FILTER (WHERE embedding_model = :model)`，`model` 由后端注入，不要让前端传
- 召回入口保持 `some`（它只是「要不要尝试向量通道」的开关），但把覆盖率交给 G2-2 的 warning

验收：给 3 篇文档建完索引后，管理页与文档列表显示的数字一致；修改 `.env` 里的 embedding 模型名重启后，两处都归零。

### G5-2 上传接口的 warnings 前端全部丢弃

`knowledge.service.ts:243` 在 ES 同步失败时返回 `{ id, warnings }`，但 `Documents.tsx:104` 是 `await api(...)`，没有接返回值；紧接着的提示固定为「文档已入库，可以开始检索」。

后果：ES 写失败、向量未建这两类问题，用户在界面上完全看不到，只会觉得「搜不到但不知道原因」。

改法：接住返回值，`warnings.length` 非空时用 `notify` 逐条展示（或拼成一句），成功文案改成「文档已入库，关键词检索已可用；语义索引待建立」——这句同时把 G2-1 的预期说清楚。

验收：断开 ES 后上传，界面出现「Elasticsearch 同步失败」而不是「可以开始检索」。

### G5-3 没有 `document:list` 权限时，提示「当前知识库暂无相关文档」

`canRead`（`knowledge.service.ts:134`）要求 `document:list`，但 `/search` 只要求 `search` 权限（`rag.controller.ts:13`）。所以一个只有 `search` 没有 `document:list` 的角色，`authorizedChunks` 返回空数组，最终走 `emptyAnswer` 的 `noDocuments` 分支（`rag.service.ts:332`），提示「当前知识库暂无相关文档」。

这是把权限问题说成了数据问题，排查时会往「文档没上传」方向跑。

改法：`execute` 里在 `authorizedChunks` 返回空时区分两种情况——用户没有任何可读文档 vs 用户连 `document:list` 都没有。后者用独立文案（例如「当前账号没有文档读取权限，请联系管理员」）。不要复用 `RAG_MESSAGES`，新增一个常量。

验收：用一个只有 `search` 权限的账号提问，返回权限文案而不是「暂无文档」。

### G5-4 只开向量通道时，仍会静默走 BM25 兜底

`rag.service.ts:160`：

```ts
const keywords = s.settings.channels.keyword ? lexical : !dense ? await searchKeywords() : [];
```

`channels.keyword = false` 且向量为空（没建索引 / embed 失败）时，依然会执行 `searchKeywords()`。设计意图是「至少给点结果」，但与用户在设置里关掉关键词的选择相反，而且这条兜底不产生 warning——用户以为看到的是语义结果。

改法二选一，不要保持现状：

- 尊重开关：`keyword = false` 时直接返回空，由 `grade` 走 `give_up` 或 `rewrite`；
- 保留兜底但明示：兜底时 push「关键词通道已关闭，因向量不可用临时启用」。

建议选后者，可用性优先，但必须让用户知道。

验收：关闭关键词、清空所有向量后提问，要么明确报「仅关键词可用」，要么返回空并说明原因。

### G5-5 联网只用原问题；auto 模式对内部专属问题也会触发

两处都在 `rag.service.ts`：

1. `webSearch`（322 行）用 `s.question` 发起搜索，不使用 `plan_query` 产出的改写/子问题。原问题如果是「这个怎么报」，网页搜索几乎无效。多跳补查得到的 `query` 也不会传给联网。
2. `exhausted`（237 行）只判断 `webMode`、`webConfigured`、`attempts.web`，不判断问题是否「内部专属」。「我们公司的差旅标准是多少」在库里没命中时会去搜公开网络，搜完被 `grade_web` 判无关，白花一次搜索加一次判分。

改法：第一条用 `s.queryHistory.at(-1)`（最近一次改写/补查的问题）作为联网 query，没有则回退 `s.question`；第二条先做一次轻量判断（问题里含「公司 / 我们 / 内部 / 部门 / 员工」等限定词时，`auto` 模式不联网，仍走 `give_up`），不要让模型再判一次。

验收：用「我们公司报销标准」提问且库内无证据，`auto` 模式不产生 `web_search` 轨迹；用「差旅报销国家标准」提问则正常联网。

### G5-6 重查会排除首轮判无关的片段，可能误杀

`fuse`（`rag.service.ts:169`）先过滤 `s.rejected` 再融合。首轮「全部片段判无关」才触发 `rewrite_query`，此时 `rejected` 里是首轮全部候选的 id；第二轮换了问法，同一个片段可能变相关，但因为 id 在 `rejected` 里，**进不了候选**。

当前表现不明显（重查只给一次机会，且改写通常仍在同一语义邻域），但这会让「改写救回一条结果」的概率低于设计预期。

改法：`rejected` 只用于「本轮内去重」，不要跨轮继承；在 `rewrite_query` 返回时清空 `rejected`（保留 `attempts.rewrite` 计数）。判分子图内部本来就用 `rejected: []` 重新开始，主图也应该一致。

验收：构造一个首轮全无关、改写后能命中的问题，第二轮 `selected` 非空。

### G5-7 recall 子图 resume 时，候选切片可能错位

`recall` 节点（`rag.service.ts:354-360`）：

```ts
const result = await this.recallSubgraph.invoke(resume ? null : { ...s, ... }, config);
return { candidates: result.candidates.slice(s.candidates.length), ... };
```

`resume` 为真时（子图有未完成快照且 scope 相同），`invoke(null)` 返回的是子图**全部**累积候选；而 `s.candidates.length` 是主图当前候选数。两者在「子图已经跑完 fuse、主图尚未合并」的中间态下不相等，`slice` 会多切或少切，表现为候选重复或丢失。

正常路径很难触发（需要断线重连或子图中途抛错），所以列在这里而不是 G1。

改法：不要用长度差集。给子图输出单独字段（例如 `recallCandidates`），或在子图入口记录 `candidates` 的基线长度并随快照保存，返回时按基线切。最稳的是让子图只产出「本轮新增候选」，不要把主图候选传进去。

验收：人为在 `rerank` 节点抛错后重连，候选总数与不中断时一致（可用 trace 里的融合数量对比）。

### G5-8 `canReadSources` 的 N+1 查询

`conversation.service.ts:52` 对 `sources` 里每个 `documentId` 逐个 `findAccessible`，每个都查一次 `kh_document`。`detail`（63 行）按每两条消息调一次，一轮对话 12 条消息就是 6 次调用，每次再 N 个文档 → 打开长对话时几十次查询。

改法：抽一个 `filterReadableDocumentIds(user, ids)`，一次 `find({ where: { id: In(ids), deleted: false } })` 后在内存里跑 `canRead`，返回不可读集合。`canReadSources` 与 `detail` 都改用它。

验收：打开 50 轮对话，SQL 日志里 `kh_document` 查询次数不随消息数线性增长。

### G5-9 上传是同步长链路，且没有幂等键

`document.controller.ts:44` 在请求内完成：解析（PDF 最多 200 页）→ 建文档 → 切分 → 写 chunk → 刷新倒排 → 同步 ES。50 万字符的文档在这一条请求里可能跑几十秒；如果网关 60 秒超时，前端收到失败，但数据库里文档和 chunk 已经写完，用户重试就会产生第二份。

改法：短期先加幂等——前端生成 `requestId`，后端用 `(authorId, sha256(content), kbId)` 做唯一约束或先查重；中期把「刷新倒排 + 同步 ES + 建向量」移到后台任务，接口只返回文档 id 和「索引中」状态。

验收：同一文件连续提交两次，第二次返回已有文档 id，不新增 `kh_document` 行。

### G5-10 上传没有内容去重，且只按扩展名判断类型

- 同一份文件换个文件名再传，会产生两份文档、两套 chunk，检索时互相竞争，RRF 还会把「两个几乎相同的片段」都排到前面。
- `document-parser.service.ts:8` 只看 `path.extname`，不校验 MIME 或文件魔数；把 `.exe` 改名成 `.pdf` 会走到 pdfjs 解析并报错，不会造成执行，但错误信息是「PDF 解析失败」而不是「文件类型不符」。
- `.doc`（旧 Word）不在支持列表，用户传了会得到「支持 TXT、Markdown、CSV、PDF 和 DOCX」，容易被理解成「Word 不支持」。

改法：`create` 前按 `(spaceId, sha256(content))` 查重，命中则返回 409 或已有 id；解析前用 `file-type` 之类读魔数，与扩展名不一致直接拒；文案补一句「旧版 .doc 请另存为 .docx」。

验收：重复上传同一文件返回明确提示；`.doc` 的提示里出现「另存为 .docx」。

### G5-11 `mergeRanks` 是死代码

`retrieval-ranking.ts:105` 的 `mergeRanks` 全仓无调用点（`grep -rn "mergeRanks" backend/src backend/test` 只有定义）。它和 `fuseCandidates` 的逻辑几乎重复，留着会让下一个改融合公式的人不知道该改哪一个。

改法：删除，或加 `@deprecated` 注释并写明「保留给外部调用方」。建议直接删，项目内没有外部调用方。

验收：`grep -rn "mergeRanks" backend` 为空。

