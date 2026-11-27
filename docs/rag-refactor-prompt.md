# 企业知识库 RAG 修复提示词

整份贴给编码 AI。本轮只做 6 件事，按 F1 → F6 顺序执行，每批一个 commit。

**覆盖说明**：上一版（编排重构 P0/P1）已落地，本文件替换其内容。已完成的不要重做：Send 并行召回、recall 子图、grade_docs/refine、web 第三路融合、checkpointer、LangSmith tracing。

## 项目与栈

- 仓库 `D:/all_code/demos/企业级知识库`
- 后端 NestJS 11 + TypeORM + PostgreSQL 16（pgvector）+ MongoDB 7，端口 3100
- 前端 React 19 + Vite 7，无 Router、无状态库、手写 CSS
- 编排 `@langchain/langgraph` 1.7，全仓仅此一处 LangChain 依赖，模型调用是原生 fetch
- 模型 DashScope 兼容端点（`qwen-plus` / `text-embedding-v3` / `qwen3-rerank`），联网用博查

## 涉及文件

| 文件 | 职责 |
|---|---|
| `backend/src/rag/rag.service.ts` | 图定义与全部节点 |
| `backend/src/rag/rag.types.ts` | RagState / RetrievedSource |
| `backend/src/rag/retrieval-ranking.ts` | 手写 BM25 + RRF |
| `backend/src/rag/dto/search.dto.ts` | RetrievalOptionsDto |
| `backend/src/system/settings.service.ts` | WorkspaceSettings 与默认值 |
| `backend/src/ai/ai-provider.service.ts` | completeJson / webSearch / retrievalBackend |
| `backend/src/ai/external-index.service.ts` | ES 索引（现为兼容空实现） |
| `backend/src/evaluation/evaluation.service.ts` | 按 strategy 跑评估 |
| `frontend/src/Chat.tsx` | 对话页与输入区控件 |
| `frontend/src/ui.tsx` | `strategies` 常量（仅评估页仍在用） |
| `frontend/src/api.ts` | Settings 类型 |
| `backend/docker-compose.yml` | postgres / mongodb / 待补 elasticsearch |

## 已核实现状

不要重新调研，按此改：

1. `WorkspaceSettings.strategy` 是单值枚举 `hybrid | semantic | router | multihop | web`，默认 `hybrid`；`rag.service.ts` 构造函数里按五个值各编译一张图，存进 `Map`
2. 五张图的差异极小，全部是 hybrid 骨架的变体：`semantic` 只差 `recallOne` 里一个 if（`rag.service.ts:122-124`）；`router` 多 `route` + `answer_direct`（346-351）；`multihop` 多 `plan_next` 回边（352-356）；`web` 把 `recall → grade` 换成 `recall → assess`（357-362）
3. `isDirect()` 被 `strategy === 'router'` 卡住（367 行），默认 hybrid 下不生效，且正则要求完全匹配。默认配置下问「你好」会走完整检索、被判全无关、最后返回「知识库中没有相关信息」
4. `webEnabled` 是 boolean 全局开关，默认 false；`exhausted()`（206 行）在「改写一次仍全无关」后触发联网，即联网是失败兜底
5. `execute` 构造 settings 时只覆盖 `strategy/topK/rerank/queryExpansion` 四个字段（374-376），`webEnabled` 不从 `options` 读
6. `RetrievalOptionsDto` 无 `webEnabled` 字段，而 `app.module.ts:46` 是 `forbidNonWhitelisted: true`，多传即 400
7. `generateNode` 拼 context 只用 `title + content`（313 行），不读 `source.source`，模型无法区分内部片段与网络来源
8. `completeJson` 只做 `JSON.parse(剥围栏)`（86-90 行），无 schema 校验、无截断检测、无重试；调用方各自手动校验
9. `retrievalBackend` 硬编码 `'local' as const`（`ai-provider.service.ts:38`），ES/Milvus 分支已删；`external-index.service.ts` 只剩空实现
10. `.local/original-elasticsearch/` 有装好 IK 8.17.0 的 Dockerfile 与本地 zip，但 **`.local/` 在 `.gitignore` 第 2 行**，未被版本控制，且旧 compose 用 `image:` 而非 `build:`，该 Dockerfile 从未生效
11. `fuse` 里 `.slice(0, 10)` 与 `fuseCandidates` 的 `(channel, id)` 去重**本轮不动**
12. `SparseIndex` 是进程内单例，启动时串行全量重建（`knowledge.service.ts:67`）

## 本轮明确不做

以下三项已有结论，留待单独研究，**不要顺手改**：

- 状态装载全量语料（单快照 5.6MB，`sources` 2.75MB + `candidates` 2.97MB）
- `topK > 10` 被 `fuse` 的 `.slice(0, 10)` 截断
- `fuseCandidates` 按 `(channel, id)` 去重导致多 query 共识只计一次

---

## F1 撤掉五个策略，合并成一张图

### F1-1 一张图 + 三个正交开关

**不要按开关装配多张图。** 图在启动时编译一次，开关在请求时才能确定。所有开关走 state，用条件边控制路径：

```ts
// 构造函数：只编译一张
this.graph = this.buildGraph();

// 图内按 state 决定路径，不重建图
.addConditionalEdges('recall', (s) =>
  s.settings.deepSearch && s.attempts.hop === 0 ? 'plan_next' : 'grade')
.addConditionalEdges('plan_next', (s) => s.decision === 'recall' ? 'recall' : 'grade')
```

`WorkspaceSettings` 改为：

```ts
export interface WorkspaceSettings {
  topK: number;
  rerank: boolean;
  queryExpansion: boolean;
  channels: { vector: boolean; keyword: boolean }; // 至少一个为 true
  deepSearch: boolean;                             // 替代 multihop 策略
  webMode: 'off' | 'manual' | 'auto';              // 替代 webEnabled
  langsmithEnabled: boolean;
}
```

默认值：`topK: 5, rerank: true, queryExpansion: true, channels: { vector: true, keyword: true }, deepSearch: false, webMode: 'off', langsmithEnabled: false`。

删除 `strategy` 字段本身。`channels` 需要 `SettingsService.get()` 里做兼容：读到旧的 `strategy` 记录时映射成开关（`semantic` → `{vector:true,keyword:false}`，其余 → 全开），`webEnabled: true` → `webMode: 'auto'`，然后丢弃旧 key。

`recallOne` 按通道开关执行（替换 `rag.service.ts:122-124`）：

```ts
const wantVector = s.settings.channels.vector && Boolean(s.vector);
const wantKeyword = s.settings.channels.keyword;
// two-way: 两路都跑；single: 只跑启用那一路
// 关键：启用向量但向量为空时，必须回退关键字并 push warning，不能静默返回空
```

**至少开一个通道**：`channels` 两者都为 false 时在 `SettingsService.save()` 抛 `BadRequestException('至少启用一路召回通道')`。

### F1-2 图外 gate 判断寒暄

`route` 节点从图里彻底删除，`answer_direct` 节点一并删除。寒暄判定改为 `execute()` 里图外先跑：

```ts
private isSmallTalk(question: string) {
  return /^(你好|您好|嗨|hi|hello|在吗|你是谁|你叫什么|介绍一下你自己|你能做什么|你能干什么|介绍一下你)[\s!！。.,，?？]*$/i
    .test(question.trim());
}
```

命中直接返回，不进图。**边界只到寒暄和自我介绍**：问候、自我认知、能力询问。通用知识问题（「什么是 RAG」「写个快排」「今天天气」）一律不在此列，必须走检索。

删除 `route()` 方法与 `isDirect()` 方法，`execute` 里改用 `isSmallTalk`。

### F1-3 DTO 与前端

- `RetrievalOptionsDto`：删 `strategy`，加 `channels`（`@IsOptional() @ValidateNested()`）、`deepSearch`（`@IsBoolean()`）、`webMode`（`@IsIn(['off','manual','auto'])`）。`SettingsDto` 里删掉 `webEnabled`
- `RetrievalOptions extends Partial<WorkspaceSettings>` 自动带上新字段；`execute` 里补全覆盖：

```ts
const settings = { ...defaults, ...options, channels: { ...defaults.channels, ...options.channels } };
```

不要逐字段列，直接展开 `options`，否则又会漏掉新字段。

- `evaluation`：`evaluation-run.entity` 的 `strategy` 列保留（历史数据不动），但在 `evaluation.service.ts:108` 调用前映射：

```ts
const options = run.strategy === 'semantic' ? { channels: { vector: true, keyword: false } }
  : run.strategy === 'multihop' ? { deepSearch: true }
  : {};
const prepared = await this.rag.prepareAnswer(user, question, options);
```

`experimentPrefix` 继续用 `run.strategy`，便于历史对比。

- `frontend/src/ui.tsx` 的 `strategies` 常量**保留**（评估页 `Experiments.tsx` 仍在用），但 `Chat.tsx` 不再 import 它

## F2 联网三态

`webMode` 三值语义：

| 值 | 行为 |
|---|---|
| `off` | 永不联网，证据耗尽直接 `give_up` |
| `manual` | 只在本次请求显式要求时联网 |
| `auto` | 证据耗尽时自动联网（等价于现在的 `webEnabled: true`） |

### F2-1 请求级开关

`RetrievalOptionsDto` 加可选 `webSearch?: boolean`（本次请求是否允许联网）。`execute` 把它写进 state：

```ts
webRequested: Annotation<boolean>({ default: () => false })
```

`exhausted()` 改为：

```ts
private exhausted(s: RagState) {
  const allowed = s.settings.webMode === 'auto' || (s.settings.webMode === 'manual' && s.webRequested);
  return allowed && this.ai.webConfigured && s.attempts.web === 0 ? 'web_search' : 'give_up';
}
```

`assess()` 节点随 `web` 策略一起删除，`grade_web` / `fuse_web` / `rerank_web` 保留。

### F2-2 来源标注（必须做，否则联网等于污染溯源）

`generateNode` 拼 context 时带来源类型：

```ts
const label = source.source === 'web' ? '网络' : '内部';
const context = selected.map((source, position) =>
  `[${position + 1}|${label}] ${source.title}${source.url ? ' — ' + source.url : ''}\n${source.content}`
).join('\n\n---\n\n');
```

system prompt 追加一句：

> 方括号内的「内部」表示公司受控文档，「网络」表示公开网页。引用网络来源时，句末额外标注（网络来源，请核实）。

回答正文的开头前缀由 `execute` 判断：`selected.some(s => s.source === 'web')` 为真时，返回给前端的 `warnings` 里加一条 `本次回答包含公开网络来源`，前端已有 warning 展示，不新增组件。

### F2-3 设置页

`Management.tsx` 的「联网补充」`Toggle` 换成三选一分段控件，值为 `webMode`。文案：

- `off` — 只使用知识库内文档
- `manual` — 每次提问由用户决定是否联网
- `auto` — 知识库证据不足时自动联网

## F3 直答边界与兜底话术

### F3-1 三档话术

抽成常量放在 `rag.types.ts` 或新建 `rag.rag-messages.ts`：

```ts
export const RAG_MESSAGES = {
  noEvidence: '知识库中没有找到与该问题相关的内容。可以换个说法，或确认相关文档是否已上传。',
  noDocuments: '当前知识库暂无相关文档。',
  outOfScope: '我只回答公司知识相关的问题。',
} as const;
```

- `give_up`：`sources.length === 0` 且有候选被拒 → `noEvidence`；连候选都没有 → `noDocuments`
- `generateNode` 在 `selected.length === 0` 时同样用常量，不要重复硬编码字符串
- `outOfScope` 只在图外 gate 判定为「明显非知识问题」时用，**本轮不实现意图分类的 outOfScope 分支**，常量留着备用

### F3-2 寒暄直答的提示词

`isSmallTalk` 命中后，`prepareAnswer` 里替换成：

```ts
result.messages = [
  { role: 'system', content: '你是知序企业知识助手。用一句话回应，然后说明你可以查询公司内部文档并附引用回答。不臆测企业事实。' },
  { role: 'user', content: question },
];
```

不要用「只回答通用问题」这种说法，它会让模型自己扩展边界。

## F4 结构化输出加固

`ai-provider.service.ts:86-90` 的 `completeJson` 三处问题：脆弱的围栏正则、无截断检测、失败无重试。

### F4-1 提取改稳健

```ts
function extractJson(text: string): string {
  const cleaned = text.replace(/^\uFEFF/, '').trim();
  const start = cleaned.search(/[{[]/);
  if (start < 0) throw new BadGatewayException('模型未返回 JSON');
  const end = Math.max(cleaned.lastIndexOf('}'), cleaned.lastIndexOf(']'));
  if (end <= start) throw new BadGatewayException('模型返回的 JSON 不完整');
  return cleaned.slice(start, end + 1);
}
```

不要再用「剥开头结尾三反引号」的正则，模型常在 JSON 后附解释文字。

### F4-2 检测截断并区分错误类型

`complete()` 当前只返回 `content`，丢掉 `finish_reason`。改成返回 `{ content, truncated }`，`completeJson` 里：

```ts
if (truncated) throw new BadGatewayException('模型输出被截断，请提高 maxTokens');
```

这条最重要：现在被截断的 JSON 会被当成「模型不可用」，导致 `gradeDocs` 静默降级到 `mode: 'extract'`，把不相关片段当原文输出。

### F4-3 一次修复重试

```ts
async completeJson<T>(messages, options & { validate?: (value: unknown) => T } = {}): Promise<T> {
  const first = await this.complete(messages, { ...options, json: true });
  const parsed = this.tryParse(first);           // 失败返回 null，不抛
  if (parsed !== null) {
    if (!options.validate) return parsed as T;
    try { return options.validate(parsed); } catch { /* 落到重试 */ }
  }
  const repaired = await this.complete([
    ...messages,
    { role: 'assistant', content: first.content.slice(0, 2000) },
    { role: 'user', content: '上面的输出不是合法 JSON 或字段不符合要求。只输出 JSON，不要任何解释、不要代码块围栏。' },
  ], { ...options, json: true });
  const second = this.tryParse(repaired);
  const value = second !== null && options.validate ? options.validate(second) : second;
  if (value === null) throw new BadGatewayException('模型未返回有效结构化数据');
  return value as T;
}
```

只重试一次，重试也失败才抛。

### F4-4 调用点补运行时校验

每个 `completeJson` 调用都传 `validate`，不要用 `as T` 直接吃。以 `planQuery` 为例：

```ts
const result = await this.ai.completeJson<{ queries: string[] }>(msgs, {
  maxTokens: 550, signal: config.signal,
  validate: (value) => {
    const queries = (value as { queries?: unknown })?.queries;
    if (!Array.isArray(queries) || !queries.every((q) => typeof q === 'string')) {
      throw new Error('queries 必须是字符串数组');
    }
    return { queries: queries as string[] };
  },
});
```

需要补校验的调用点：`planQuery`、`route`（本删除）、`prepareAnswer` 的追问补全、`planNext`、`gradeDocs`（键值必须是三选一）、`gradeWeb`（键值必须是 relevant/irrelevant）、`rewriteQuery`。

`gradeDocs` 现有的事后检查（`sources.some(source => !['relevant','partial','irrelevant'].includes(...))` 后 throw）可以并入 `validate`，逻辑不变。

## F5 ES 作为可切换的第二路

### F5-1 前置：把镜像配方移出版本控制盲区

`.local/` 在 `.gitignore` 第 2 行，clone 后不存在。新建 `backend/docker/elasticsearch/`，放 `Dockerfile`：

```dockerfile
FROM elasticsearch:8.17.0
# 优先用 IK 官方国内镜像源，容器内直连 GitHub 会 Connection refused
RUN bin/elasticsearch-plugin install --batch \
    https://get.infini.cloud/elasticsearch/analysis-ik/8.17.0
```

如果构建时该地址不可用，回退到本地 zip 方案：把 `elasticsearch-analysis-ik-8.17.0.zip` 放进同目录（4.6MB，接受进 git），改成 `COPY ... /tmp/ik.zip` + `install --batch file:///tmp/ik.zip`。二选一，不要两套并存。

### F5-2 compose

```yaml
  elasticsearch:
    profiles: ["search"]
    build: ./docker/elasticsearch          # 必须是 build，不是 image
    environment:
      discovery.type: single-node
      xpack.security.enabled: "false"
      ES_JAVA_OPTS: "-Xmx512m -Xms512m"
    ports:
      - "127.0.0.1:${ELASTICSEARCH_PORT:-9200}:9200"
    volumes:
      - enterprise-elasticsearch:/usr/share/elasticsearch/data
```

`profiles: ["search"]` 保留：默认 `docker compose up -d postgres mongodb` 不受影响，只有显式 `--profile search` 才起 ES。

### F5-3 mapping 必须显式创建（这是旧版失败的根本原因）

旧实现只做 `_bulk` 从不建索引，中文落到 standard analyzer 按单字切，`title^2` 和 `best_fields` 全部失效。抄 agentic-rag 的 `seed-data.mjs:136-146` 并扩展企业字段：

```json
{
  "settings": { "number_of_shards": 1, "number_of_replicas": 0 },
  "mappings": {
    "properties": {
      "title":       { "type": "text", "analyzer": "ik_max_word", "search_analyzer": "ik_smart" },
      "content":     { "type": "text", "analyzer": "ik_max_word", "search_analyzer": "ik_smart" },
      "documentId":  { "type": "keyword" },
      "spaceId":     { "type": "keyword" },
      "teamId":      { "type": "keyword" },
      "accessRoles": { "type": "keyword" },
      "isPublic":    { "type": "boolean" },
      "position":    { "type": "integer" }
    }
  }
}
```

写入用 `ik_max_word`（细粒度、最大化召回），查询用 `ik_smart`（粗粒度、降噪）。这是中文检索的标准配法，不要改。

新增 `backend/src/ai/es-index.init.ts`，`OnModuleInit` 里 `indices.exists` → 不存在则 `create` with 上述 mapping。**不要**每次启动 delete + create（agentic 那版是全量重建，不适合企业库）。

### F5-4 ACL 从 ids 换成 terms（这是能用的关键）

旧实现的 `filter: [{ ids: { values: allowedIds } }]` 在 >10000 时抛 409，这是 ES 被删的直接原因。改成字段过滤，`canRead`（`knowledge.service.ts:105-111`）可以完整表达：

```ts
private aclFilter(user: AuthUser) {
  if (user.roles?.includes(RoleCode.ADMIN)) return [];
  return [{
    bool: {
      filter: [
        { bool: { should: [
            { term: { isPublic: true } },
            { terms: { accessRoles: user.roles } },
          ], minimum_should_match: 1 } },
        { bool: { should: [
            { bool: { must_not: { exists: { field: 'teamId' } } } },
            { terms: { teamId: user.teamIds } },
          ], minimum_should_match: 1 } },
      ],
    },
  }];
}
```

`teamId` 为空表示全公司可见，对应 `canRead` 里的 `!document.teamId`。

查询体：

```ts
{
  size: 30,
  query: { bool: {
    must: [{ multi_match: {
      query, fields: ['title^2', 'content'],
      type: 'best_fields', analyzer: 'ik_smart',
    }}],
    filter: this.aclFilter(user),
  }},
}
```

注意 `multi_match` 的 `fields` 只能是 mapping 里存在的字段。agentic-rag 那版写了 `['note_title^2', 'note_body', 'title', 'content']`，后两个字段不存在，ES 会静默忽略 —— 不要抄这个错误。

### F5-5 增量同步

`publish` 现在每次全量 upsert + `refresh=true`。改为：

- 按 `documentId` 删除旧片段再写新的：`_delete_by_query` 或先 `search` 拿 chunkId 再 `_bulk` delete
- 只在最后一次 `_bulk` 带 `refresh=wait_for`，中间批次不带
- 文档编辑、删除、审核通过时各触发一次（`knowledge.service.ts` 里调用 `refreshSparseDocument` 的三处，各补一个 ES 同步）

同步失败不能阻塞主流程，记 `warnings` 即可。

### F5-6 开关与已知取舍

`ai-provider.service.ts:38` 改为读配置：

```ts
get retrievalBackend() { return this.config.get('RETRIEVAL_BACKEND', 'local') as 'local' | 'elasticsearch' | 'both'; }
```

`recallOne` 在 `channels.keyword` 为真时：`local` 走 `SparseIndex`，`elasticsearch` / `both` 走 ES（`both` 则两路都跑，各自作为独立 channel 进 RRF）。`SparseIndex` **保留不动**，它是 `local` 模式的实现，也是 ES 不可用时的降级路径。

**必须在代码注释里写明的两个取舍**：

1. ES 的 BM25 统计是全索引的，`filter` 只影响返回结果不影响 IDF，理论上可通过分数反推无权语料的词频。现有 `SparseIndex.statistics(allowed)` 只统计授权集，这点比 ES 严谨。企业场景接受该泄漏，不做 `script_score` 自算 IDF。
2. `both` 模式下同一片段可能出现两次（不同 channel），`fuseCandidates` 按 `(channel, id)` 去重会各算一次 RRF，这是预期行为，不是 bug

### F5-7 显式失败

ES 配置了但连不通时，不要让整个检索 500。`searchKeywords` 包 try/catch，失败降级到 `SparseIndex` 并 push `warnings: ['Elasticsearch 不可用，已降级为本地倒排']`。

## F6 前端控件与样式

`Chat.tsx` 的输入区改造：

1. **删除策略下拉**（411-425 行的 `.select-pill`，含 `strategies.map`）。`import { strategies }` 一并删掉
2. **保留知识库选择器**（394-409 行那个 `.select-pill`）
3. **新增两个控件**，放在 `composer-options` 里、知识库选择器右侧：
   - 联网开关：图标按钮（`Globe2` 或 `Sparkles`），仅当 `bootstrap.capabilities.web` 与 `settings.webMode !== 'off'` 时可用。点击后本次请求 `webSearch: true`，按钮进入激活态（实心底色 `#2e6043` + 白字）。点击后发一次请求即复位
   - 深度检索开关：`Toggle` 或小号 pill，绑定 `deepSearch`，写入 settings
4. 请求体：`{ question, kbId, webSearch, deepSearch }`，`strategy` 字段删除
5. `frontend/src/api.ts` 的 `Settings` 类型同步改：删 `strategy`，加 `channels`、`deepSearch`、`webMode`

### 样式 bug（用户反馈：下拉框没有样式）

现状：`.select-pill` 在 `styles.css:7` 有定义（`border:1px solid #e9ecdf` + `background:#fbfcf7`），但 `readability.css:3` 把 `.select-pill,.select-pill select` 的颜色统一成 `#72835f`、padding 改成 `6px 8px`，两处叠加后边框色 `#e9ecdf` 与背景 `#fbfcf7` 在白底上几乎不可见，观感等于无样式。

修法（只修保留下来的知识库选择器 + 新增控件，不要修即将删除的策略下拉）：

- `.select-pill` 边框改 `#d9e1d0`（与 `.composer` 同色），背景改 `#fff`，加 `transition: border-color .2s`
- 补 `.select-pill:hover { border-color:#b4c9aa }` 与 `.select-pill:focus-within { border-color:#9eb395; box-shadow:0 0 0 3px #9eb39522 }`
- 明确 `.select-pill > svg { width:13px; height:13px; flex-shrink:0; color:#8b9a7c }`。现在主样式没定死 svg 尺寸，lucide 默认 24px 会撑破胶囊
- 新增控件复用同一组值，不要引入新 CSS 变量

验收方式：`npm run dev` 后在 1440 / 1250 / 760 三个断点各截一张图，确认控件不溢出、不换行、边框可见。

---

## 实施顺序

1. **F4** — 独立文件，零依赖，先做（结构化输出加固是后面所有 LLM 节点的地基）
2. **F1** — 改动最大，单独一个 commit
3. **F3** — 依赖 F1 的 `isSmallTalk`
4. **F2** — 依赖 F1 的 settings 结构
5. **F6** — 依赖 F1/F2 的字段命名
6. **F5** — 最后做，只影响 `local` / `es` 切换，与前五项无耦合

每步跑 `npm run build`，F1 之后必须跑 `backend/test/rag-refactor.cjs` 并按新结构更新断言。

## 验收

1. `npm run build` 与 `npm run test` 通过
2. `rag.service.ts` 里只有一个 `buildGraph()` 调用，构造函数不再有 `strategies.map`
3. `grep strategy backend/src/rag frontend/src/Chat.tsx` 无结果（`evaluation` 与 `ui.tsx` 的 `strategies` 常量除外）
4. 默认配置下问「你好」直接返回一句话，不产生检索 trace
5. 默认配置下问「什么是 RAG」走检索，无结果时返回 `noEvidence` 文案，不返回「知识库中没有相关信息」
6. `webMode: 'off'` 时 `exhausted()` 永远返回 `give_up`；`'manual'` 下不带 `webSearch` 的同一次请求不联网
7. 联网回答的 context 里出现 `[1|内部]` / `[3|网络]` 前缀，正文引用网络来源时带标注
8. `deepSearch: false` 时 trace 无 `plan_next`；为 `true` 且证据不足时有一次回边，`attempts.hop` 停在 1
9. `maxTokens` 调至 50 触发截断时，抛的是「输出被截断」而不是「模型不可用」，且不降级到 extract
10. `RETRIEVAL_BACKEND=elasticsearch` 且 ES 未启动时，检索仍走本地倒排，返回 200 并带 warning
11. 建好索引后 `curl "localhost:9200/_mapping"` 能看到 `ik_max_word` / `ik_smart`
12. `RETRIEVAL_BACKEND=both` 时同一问题在 trace 里出现三个 channel：`语义 · pgvector` / `BM25` / `Elasticsearch`

## 明确不做（重申）

- 不动 `fuse` 的 `.slice(0, 10)`
- 不动 `fuseCandidates` 的去重键
- 不瘦身 state
- 不引入 LangChain 的 ChatModel / Embeddings / VectorStore
- 不改 `kh_rag_chunk` 双列设计
- 不加 function calling 分支
- 不改多实例假设
