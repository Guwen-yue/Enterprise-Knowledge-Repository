# 企业知识库 RAG 重构提示词

整份贴给编码 AI。按 P0 → P1 → P2 顺序执行，每批一个 commit，跑完测试再进下一批。

## 项目与栈

- 仓库 `D:/all_code/demos/企业级知识库`
- 后端 NestJS 11 + TypeORM + PostgreSQL 16（pgvector 镜像）+ MongoDB 7，端口 3100
- 前端 React 19 + Vite 7
- 编排 `@langchain/langgraph` 1.7，全仓仅此一处 LangChain 依赖，模型调用是原生 fetch
- 模型 DashScope 兼容端点（`qwen-plus` / `text-embedding-v3` / `qwen3-rerank`），联网用博查

## 涉及文件

| 文件 | 职责 |
|---|---|
| `backend/src/rag/rag.service.ts` | 图定义与 7 个节点 |
| `backend/src/rag/retrieval-ranking.ts` | 手写 BM25 + RRF |
| `backend/src/knowledge/knowledge.service.ts` | searchEmbeddings / splitDocument |
| `backend/src/ai/ai-provider.service.ts` | embed / rerank / completeJson / webSearch |
| `backend/src/ai/external-index.service.ts` | ES / Milvus 可选索引 |
| `backend/src/system/settings.service.ts` | 检索参数默认值 |

## 已核实现状

不要重新调研，直接按此改：

1. 状态 `{ direct, index, shouldSearchWeb, continueRetrieval }` 四个字段全是控制位，没有一个承载数据；`queries` / `lists` / `selected` 全在闭包里
2. `retrieve` 返回 `index + 1` 驱动下一轮，`plan` 判断 `index >= queries.length` 退出——这是把 for 循环画成了节点
3. `compile()` 写在 `retrieve()` 方法内部，每次对话重建一张图
4. `retrieve` 一个节点串行做四件事：BM25 → embed → pgvector → 外部索引
5. 4 条 query 在外层 for 里串行，每条各调一次 embed
6. `searchEmbeddings` 是 `ORDER BY embedding_vector <=> $3 LIMIT 30`，库里没有任何 hnsw/ivfflat 索引
7. `keywordRanking(query, sources)` 每次对全部授权片段重新分词打分
8. `RETRIEVAL_BACKEND` 默认 `local`；ES 启用时只做 `_bulk` 写入，从不创建 mapping，中文落到 standard analyzer
9. web 结果在重排之后 `selected.push(...found)`，score = 0，不参与 RRF
10. LangSmith 只接了 Datasets & Experiments，没有 tracing

---

## P0-0 编排重构（最高优先级）

原 P0 里的「拆 retrieve」「图只编译一次」都并入本条，不要重复实现。

分批落地，每批单独提交、单独跑通：

1. `0.1 + 0.2` —— 必须同批，状态和 Send 拆开做编译不过
2. `0.3 + 0.4` —— 有 `buildGraph` 才谈得上按策略缓存编译结果
3. `0.5` —— 纯调整，行为不变
4. `0.6` —— 与 P1 一起补节点，不要单独改拓扑

### 0.1 状态从控制标志改为数据

```ts
const state = Annotation.Root({
  question: Annotation<string>,
  queries: Annotation<string[]>({ reducer: (_a, b) => b, default: () => [] }),
  candidates: Annotation<RetrievedSource[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
  selected: Annotation<RetrievedSource[]>({ reducer: (_a, b) => b, default: () => [] }),
  attempts: Annotation<{ rewrite: number; web: number; regen: number }>,
  answer: Annotation<string>,
});
```

删除 `index` / `direct` / `shouldSearchWeb` / `continueRetrieval`，同时删除闭包里的 `lists`、`selected`、`queries`、`vector`、`semanticAvailable`。节点只能读写 state。

### 0.2 用 Send 做动态并行，替换 for 回边

一条 query 一个分支：

```ts
.addConditionalEdges('plan_query', (s) =>
  s.queries.map((q) => new Send('recall_one', { query: q })))
.addEdge('recall_one', 'fuse')
```

- `recall_one` 内部只处理一条 query（dense + sparse 并发），结果用 `candidates` 的 concat reducer 汇聚
- 不需要 index 游标，也不需要回边
- embed 改成 `ai.embed(queries)` 一次批量，不要每条 query 调一次
- 只有 multihop 的「边查边补」保留回边，用 `attempts.hop` 计数，不用位置判断
- 现在 `plan` 里 `index < 2` 就不调 LLM（前两轮无条件继续），这个策略要显式注释，别藏在条件里

### 0.3 按策略编译不同的图

一张图覆盖 5 种策略，导致 hybrid 下 `route`、`assess` 纯空转。改成工厂函数 `buildGraph(strategy)` 只装配该策略需要的节点。

**`route` 从图里彻底拿掉**：闲聊判定是纯函数（规则 + 至多一次 100 token 的 LLM 调用），图外先跑，命中直接返回，不进图。这样 router 策略的图与 hybrid 完全相同，差别只在图外这一步——图里不再有任何「可能空转」的节点。

| 策略 | 装配 | 与公共主干（0.6）的差异 |
|---|---|---|
| semantic | 主干 | 只跑 dense 通道 |
| hybrid | 主干 | dense + sparse |
| router | 主干 | 图外先分类，命中闲聊直接返回 |
| multihop | 主干 + `plan_next` | 增加 hop 回边，`attempts.hop ≤ 8` |
| web | 主干 + `plan_next` + `grade_web` | 增加 `assess` 强制联网判定 |

公共段抽成子图 `recallSubgraph`（`plan_query` + `recall_one` + `fuse`）与 `gradeSubgraph`（`grade_docs` + `refine`），被多条路径复用。

完成标志：hybrid 的 trace 里只有 `plan_query / recall_one ×N / fuse / rerank / generate`，没有 `route` / `assess` / `plan`。

### 0.4 图只编译一次 + checkpointer

`buildGraph(strategy)` 在构造函数里对 5 种策略各编译一次，存 `Map<strategy, CompiledGraph>`；请求进来按 `settings.strategy` 取，不要每次对话重建。节点不再捕获请求级变量，改从 `RunnableConfig` 取 `signal`。

```ts
compile({ checkpointer: new MemorySaver() })
invoke(state, { configurable: { thread_id: conversationId }, signal })
```

收益：流式断开可恢复、多跳中间证据不丢、后续可加 `interrupt()` 做人工确认。单实例用 `MemorySaver`，多实例再换 `PostgresSaver`。

### 0.5 fuse 不要重写（现状已正确）

`retrieval-ranking.ts` 的 `fuseCandidates` 已经按 `(channel, id)` 去重取最小 rank，再累加 `1/(60+rank)`，`channels` 做并集——这就是标准 RRF，**不要改公式、不要重写这个函数**。

真正要动的只有两处：

1. `mergeRanks(lists)` 一次请求里被调用 3 次（`retrieveQuery` 的多跳证据补全、`planNextStep`、`selectEvidence`），每次都重新融合全部候选。改成 `fuse` 节点算一次写进 state，后两处读 state。
2. `keywordRanking` 里 `terms(source.title + ' ' + source.title + ' ' + source.content)` 用重复 title 做加权，这会抬高 `avgdl`、稀释 `b` 的作用。P1-1 换倒排表时改成显式 title 权重（title 命中分数 ×2），不要靠拼字符串。

### 0.6 目标拓扑（0.2 / 0.3 的展开，按此装配）

```mermaid
flowchart TD
  S([START]) --> G{graphGate<br/>图外纯函数}
  G -->|闲聊| AD[answer_direct] --> E([END])
  G -->|知识库| PQ[plan_query<br/>改写 + 批量 embed]
  PQ -->|Send × N| RO[recall_one<br/>dense ‖ sparse]
  RO --> FU[fuse<br/>去重 + RRF]
  FU --> RR[rerank<br/>失败保留融合序]
  RR --> PN{plan_next<br/>多跳: 证据够吗}
  PN -->|不够| RO
  PN -->|够| GD{grade_docs<br/>一次判 top10}
  GD -->|全 relevant| GEN[generate]
  GD -->|有 partial| RF[refine 丢 irrelevant] --> GEN
  GD -->|全 irrelevant| RW[rewrite_query] -->|attempts.rewrite ≤ 1| RO
  RW -->|仍无关| WS[web_search]
  WS --> GW{grade_web}
  GW -->|够| FU
  GW -->|不够| GU[give_up] --> E
  GEN --> CA{check_answer<br/>异步}
  CA -->|通过| E
  CA -->|不忠实| RG[regenerate] -->|≤ 2 次| GEN
  CA -->|缺事实| WS
```

三个必须写死的细节，否则装配出来会打转：

1. **`GW → FU` 是 web 结果的唯一入口**，不是 `WS → GEN`。web 必须作为第三路 channel 进 RRF，才有排名；否则又会退化成「重排后追加、score=0」。为避免第二次经过 `GD`，`attempts.web ≥ 1` 时 `grade_docs` 直接放行不判。
2. **`PN` 只在 multihop 装配**；`GD → RW` 的回边只在 `attempts.rewrite < 1` 时成立，第二次全无关直接转 `WS`，不要回到 `RW`。
3. **Send 的 payload 只放该分支的 `query` 与预计算向量**，且节点内不要回写这两个 key，否则并发分支写同一 channel 会冲突。向量在 `plan_query` 里一次 `ai.embed(queries)` 批量算好。

改动落点：

| 现有 | 目标 |
|---|---|
| 闭包 `lists` / `selected` / `queries` / `vector` / `semanticAvailable` | 全部搬进 state，闭包只留 `settings`、`sources`、`allowed` 这类只读上下文 |
| `index` + `retrieve` 返回 `index + 1` | 删除；改 `Send`，一条 query 一支 |
| `plan`（`index >= queries.length` 退出） | 删除；仅 multihop 保留 `plan_next` |
| `select`（RRF + 重排 + 截断） | 拆 `fuse` + `rerank` |
| `route` 节点 | 图外 `classify()`，命中直接返回 |
| `assess` 节点 | 仅 web 策略保留 |
| `web` 节点（`selected.push`） | `web_search` → `grade_web` → `fuse` 第三路 |
| `expand` 节点 | `plan_query`，增加批量 embed |

---

## P0-1 建向量索引

```sql
CREATE INDEX IF NOT EXISTS idx_kh_chunk_vec ON kh_rag_chunk
USING hnsw (embedding_vector vector_cosine_ops) WITH (m = 16, ef_construction = 64);
```

用 `EXPLAIN` 确认 `searchEmbeddings` 走到该索引。

两条前置：`WHERE` 里的 `vector_dims(embedding_vector) = vector_dims($3::vector)` 是逐行函数调用，把维度校验挪到写入时（`setEmbedding` 已校验），查询里删掉。另外当 `id = ANY(...)` 覆盖大半张表时，规划器选 seq scan 是正常的——**不要为了通过验收去 `SET enable_seqscan = off`**，索引的收益从片段过万才体现。

## P0-2 打开 LangSmith tracing

环境变量 `LANGSMITH_TRACING=true` / `LANGSMITH_API_KEY` / `LANGSMITH_PROJECT`。

用 `traceable` 包住 `embed`、`rerank`、`complete`，`run_type` 分别用 `retriever` / `llm` / `llm`。要求：一次对话能看到每个节点的输入输出、耗时、每次模型调用的 token 数。

完成标志：一次对话的 trace ≥ 6 个节点、≥ 3 次模型调用。

## P1-1 BM25 换内存倒排

写入/更新片段时维护 `term → chunkIds`（`Intl.Segmenter('zh-CN')` 分词），查询只扫 posting list，不再全量扫描。

`k1=1.2` / `b=0.75` / Lucene IDF 公式保持不变，只换取数方式。

## P1-2 ES 二选一

要么 compose 里装 IK 插件 + 启动时创建显式 mapping（`ik_max_word`，`title^2`），要么把 `RETRIEVAL_BACKEND` 固定为 `local` 并删除 ES 分支。

不允许保留「配了但没配好」的中间状态。

## P1-3 补 grade_docs + refine

一次把 top 10 片段塞进一个 prompt，返回 `{"片段id": "relevant|partial|irrelevant"}` 映射，**不要逐篇调用**。

分流：

- 全 relevant → `generate`
- 有 partial → `refine`（丢弃 irrelevant）→ `generate`
- 全 irrelevant → `rewrite_query`（≤ 1 次）→ 回召回
- 重查仍无关 → `web_search`

## P1-4 web 改成第三路召回

`web_search` 结果不再重排后追加：先过 `grade_web`，够格才进 `fuse` 作为第三路 channel（带固定先验 rank），不判直接用会把 SEO 垃圾塞进 prompt。不够格走 `give_up`。

## P2-1 补 check_answer（先异步）

复用 `evaluation/evaluation-judges.ts` 的 groundedness prompt。

**先做成异步标注**：答案先流式返回，自检结果只写 trace 和评估表，不阻塞首字。攒够数据再决定是否前置拦截。

## P2-2 补 give_up

穷尽后输出「知识库中没有相关信息」，不要编。这是正常出口，不是失败。

---

## 明确不做

- **不要加通用 `tool_call` / function calling 分支。** 输入域收敛、三分路由准确率低于二分、工具调用需要 schema/权限/审计一整套。若要支持「哪些文档 / 谁上传 / 最近更新」，用正则规则 + 直接 SQL 查 `kh_document`，不要过 LLM 路由
- 不要引入 LangChain 的 ChatModel / Embeddings / VectorStore，现有原生 fetch 是有意为之
- 不要动 ACL：`searchEmbeddings(ids, model, vector)` 的授权 ID 过滤必须保留
- 不要改 `kh_rag_chunk` 双列设计（`embedding` JSONB 兼容旧数据 + `embedding_vector` vector）
- 不要改成多实例架构，单进程假设（评估队列、对话互斥、雪花 ID）不在本次范围

## 验收

1. `npm run build` 与 `npm run test` 通过
2. 图里不再出现 `index` 游标，也没有 `index + x` 形式的返回值
3. 4 条 query 的召回在 trace 里是 4 个并行分支，不是 1 个节点跑 4 次
4. hybrid 策略的 trace 里没有 `route` / `assess` / `plan` 节点
5. web 结果以 `channel: 'web'` 出现在 `fuse` 的输入里，不是追加在 `selected` 末尾
6. 同一 `thread_id` 二次 `invoke` 能读到上一轮状态（checkpointer 生效）
7. 检索 P95 延迟较改前下降 ≥ 40%（改前先测基线，写进 PR 描述）
8. 断网或模型 Key 缺失时降级到 BM25 + 摘录模式，不返回 500
9. `EXPLAIN` 在片段数 ≥ 1 万时走索引；当前规模若仍是 seq scan，在 PR 里写明原因即可，不要强改规划器

## 顺序提醒

先测基线 → 再开 trace → 再动结构。顺序反了，后面所有「有没有变快」的判断都是凭感觉。
