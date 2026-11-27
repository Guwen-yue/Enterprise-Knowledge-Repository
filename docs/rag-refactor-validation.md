# RAG 重构验收与 PR 描述

验收日期为 2026 年 11 月 27 日。按 P0、P1、P2 分批实现并提交，每批完成构建和测试后进入下一批。

## 实现范围

- 主图、召回子图与判分子图均在服务构造时编译一次。原五种策略收敛为一张主图加运行期开关（通道、扩写、多跳、联网），策略名仅作为旧配置的兼容映射。查询、候选、证据、改写次数和生成输入由 state 承载。
- 查询一次批量嵌入，每条查询通过 Send 建立一个并行召回分支，分支内 dense 与 sparse 并发。RRF 对同一通道、同一片段取最小 rank 后计分。
- MemorySaver 保存中断状态。恢复前重新计算授权文档与内容指纹，回答保存后释放 checkpoint。流式生成中断后可复用已经完成的检索证据。
- BM25 倒排索引在启动时恢复，在文档创建、更新、删除后维护，查询评分只遍历匹配词的 posting list。授权范围决定语料统计和匹配结果。
- 关键词检索后端保留三态：local 使用进程内倒排，es 使用带 IK 分词的 Elasticsearch，both 让两路同时进入 RRF 融合，由 RETRIEVAL_BACKEND 切换，默认 local。ES 不可用时自动降级为本地倒排并记录警告。Milvus 分支已移除，向量仍由 PostgreSQL 的 pgvector 承载。
- 同一批 top 10 候选的重排与批量相关性审查并发执行。模型使用临时编号返回映射，应用转换为原始片段 ID。partial 进入 refine 并保留原文，irrelevant 被剔除，全部无关时最多重查一次。
- 联网来源经过 grade_web 后，以固定先验 rank 作为第三路参加 RRF。质量不合格或证据耗尽时走 give_up，区分“未召回任何文档”与“有候选但无有效证据”两种文案。
- 回答先流式返回，再异步运行 groundedness 检查。复用 evaluation-judges 的提示，结果原子写入 kh_evaluation_answer_check 和消息 trace，删除对话时级联删除标注。
- LangSmith 记录 conversation、图节点、原生模型请求、流式生成和异步自检。模型响应中的 token 用量写入 tracing metadata。

## 性能

在本机既有 Docker PostgreSQL 与 MongoDB 上，使用 2214 个授权片段、1024 维 text-embedding-v3、qwen-plus 和 qwen3-rerank 测量。问题为“质量问题换货运费由谁承担？”。两次均启用 hybrid、queryExpansion、rerank，topK 为 5，每次均展开为 4 条查询。

每组先预热 1 次，再串行发出 20 次独立 HTTP 检索请求。统计从发出请求到完整读取 JSON 的耗时，覆盖查询规划、召回、融合和后续审查。基线在改动前采集，最终版本启用了 tracing 和新增的片段相关性审查。每次请求均使用独立的新建检索状态。

| 指标 | 重构前 | 最终版本 |
| --- | --- | --- |
| P50 | 8103 ms | 3430 ms |
| P95 | 8281 ms | 3642 ms |
| 有效采样 | 20 | 20 |

P95 下降约 56.0%。该结果覆盖本次单问题、本机串行采样范围。相关性审查后，本问题最终保留了 2 个引用来源。

复测命令如下。

```bash
node backend/scripts/benchmark-rag.cjs 20
```

## 向量索引

现有 embedding_vector 列支持多种维度，应用按维度创建部分表达式 HNSW 索引。当前库的索引为 idx_kh_chunk_vec_1024，使用 vector_cosine_ops，m 为 16，ef_construction 为 64。查询保留授权 ID 和 embedding_model 过滤，并使用相同维度表达式。

实际 EXPLAIN ANALYZE 的关键输出如下。

```text
Index Scan using idx_kh_chunk_vec_1024 on kh_rag_chunk
Execution Time: 1.983 ms
```

```bash
node backend/scripts/explain-vector.cjs
```

HNSW 针对 1 至 2000 维向量创建。更高维度沿用精确距离查询。当前 1024 维数据已通过实际执行计划核验。

## Tracing 与异步标注

真实对话记录了查询规划、召回、融合、重排、审查和生成等节点，包含 4 个时间重叠的 recall_one 分支和 6 次模型请求。每次请求均记录 token 用量，依次覆盖查询改写、嵌入、重排、片段审查、流式生成和答案自检。hybrid 专属路径通过节点名单断言核验。

该对话完成了 SSE 回答，异步 groundedness 标注成功落库，分数为 1。集成测试通过阻塞 Judge 的方式，验证 SSE done 先于自检完成。

```bash
node backend/scripts/probe-rag-trace.cjs
```

此命令使用本机凭据创建一轮真实模型对话并查询 LangSmith。可追加现有对话 ID，只核验该对话。凭据和采样原始文件位于 Git 忽略的本机配置与 backend/data 中。

本机已启用 LANGSMITH_TRACING=true。tracing 使用既有 LANGSMITH_API_KEY 和 LANGSMITH_PROJECT。当前开发数据库通过 DB_SYNCHRONIZE=true 创建异步评估表，关闭自动同步的环境需要预先同步 AnswerCheckEntity 对应表结构。

## 验证结果

以下命令全部通过。

```bash
npm run build
npm test
npm run test:e2e
git diff --check
```

单元测试共 3 项，数据库集成与 RAG 回归共 25 项。覆盖 ACL、模型和维度隔离、倒排替换与删除、四路并行、通道去重、临时编号映射、并发审查、多跳上限、一次重查、联网质量拒绝、无 Key 与断网降级、checkpoint 恢复、异步评分和对话删除级联。

本机已直接启动 knowledge_hub_postgres 和 knowledge_hub_mongodb，二者均健康。应用通过生产构建启动，访问地址为 http://127.0.0.1:3100，首页返回 HTTP 200。
