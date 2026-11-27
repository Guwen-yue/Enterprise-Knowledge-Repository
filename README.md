# 知序 · 企业级知识库

以原「企业知识库」的 **NestJS 后端**为主体，沿用认证、六表 RBAC、团队模块、TypeORM 实体和 PostgreSQL / MongoDB 分工。tlbb-rag、agentic-rag、LangSmith 评估作为辅助模块接入同一权限体系。前端独立放在 frontend，使用 React + TypeScript + Vite，中文浅色工作台、墨绿强调色。

## 目录

    backend/src/auth/          原 Nest 登录、JWT、角色/权限守卫
    backend/src/user/          原六表 RBAC、成员管理
    backend/src/team/          原团队实体与查询服务
    backend/src/knowledge/     文档元数据、Mongo 正文、知识空间与授权片段
    backend/src/ai/            模型、嵌入、重排和外部索引适配
    backend/src/rag/           LangGraph 检索策略与证据约束
    backend/src/conversation/  原 kh_ai_session / kh_ai_message、SSE 对话
    backend/src/evaluation/    数据集、持久化评估进度、独立 Judge、可选 LangSmith 实验
    backend/src/system/        初始化、设置、审计
    frontend/src/             登录、对话、文档、检索、评估、权限与设置界面

## 本机启动

要求 Node.js 22.20+、PostgreSQL、MongoDB。本机目录为 D:\all_code\demos\企业级知识库，配置已连接原 Docker 服务中的独立数据库 enterprise_knowledge_repository；原 knowledge_hub 数据库保持原样。

    npm install
    npm run dev

打开 http://127.0.0.1:5173。API 为 http://127.0.0.1:3100/api。Windows 可双击「启动开发环境.cmd」；运行前需启动 Docker Desktop 和所配置的数据库服务。

管理员为 admin，初始密码见 backend/data/bootstrap-admin.txt。该文件、backend/.env、数据库、旧版本机备份均不会提交 Git。

## 从干净副本启动

1. 将 backend/.env.example 复制为 backend/.env，设置数据库密码、Mongo URI、随机 JWT_SECRET。Mongo URI 中的用户名和密码需要 URL 编码。
2. 启动数据库：在 backend 目录执行 docker compose up -d postgres mongodb。已有数据库时可直接修改连接配置，使用独立空数据库。
3. 回到项目根目录执行 npm install、npm run dev。开发模式 DB_SYNCHRONIZE=true 创建实体对应的表，首次初始化角色、权限、管理员和一个空知识空间。
4. 根据需要填写后端模型配置。没有模型 Key 时保留文档管理、BM25 和明确标注的本地摘录模式。

Compose 使用独立项目名和命名卷，避免与原项目容器或卷混用；相同宿主机端口已被占用时不要重复启动，修改端口或复用已有服务中的独立数据库。

生产构建预览：

    npm run build
    npm start

打开 http://127.0.0.1:3100。Nest 使用自身静态资源能力提供 frontend/dist，源码仍保持前后端分离，所有浏览器请求通过 /api。

## 数据与权限

- PostgreSQL 保存原 kh_user / kh_role 等六表、团队、kh_document 元数据、分段索引、向量、会话和评估。
- MongoDB 的 document_content 保存正文；其 ObjectId 对应 kh_document.content_id，documentId 对应原 BIGINT 字符串 ID。
- 保留 ROLE_ADMIN / ROLE_REVIEWER / ROLE_USER、document:list 等权限码及登录返回 userInfo。
- 检索前按角色和团队过滤片段，外部索引命中须再次匹配本地授权 ID。撤销文档权限后，相关历史对话的整轮内容和引用隐藏。
- 文档更新同步替换正文、重建片段并清除旧向量；PostgreSQL 与 MongoDB 写入通过版本检查与失败补偿协调。

本机已迁入先前导入的 70 篇文档、2214 个片段、5 个历史对话和 3 个评估数据集。数据库与原文资料不会上传公开仓库，干净克隆不会自带这些本机数据。

## 使用

1. 上传 TXT、MD、CSV、DOCX 或有文本层的 PDF；可直接创建文档，选择知识空间及访问角色。
2. 在设置页建立语义索引；这会将当前授权片段发送给配置的嵌入服务，并将向量写入 `kh_rag_chunk.embedding_vector`（pgvector）。编辑文档后需重新建立向量。
3. 对话页提供流式回答、句内引用、原文和检索轨迹。检索实验室支持混合、语义、路由、多步和联网策略。
4. 评估页导入问答集，执行本地词项诊断或事实依据、帮助性、检索相关性三个独立 LLM Judge。
5. 成员管理使用原角色编码和实际权限矩阵；管理员可修改个人追加权限和文档访问范围。

联网由管理员开关控制，启用后联网问题会发送给搜索服务。配置 LANGSMITH_TRACING=true、LANGSMITH_API_KEY 和 LANGSMITH_PROJECT 后，tracing 记录图节点、模型请求和 token 用量。评估页的 LangSmith 开关控制数据集实验上传，实验会记录问题、回答、参考答案、引用内容和分数。

检索后端固定为 local，使用随文档写入维护的 BM25 内存倒排与 pgvector HNSW 余弦查询，再用按通道去重的 RRF 融合。联网来源经质量审查后作为第三路参与融合。模型不可用时降级为关键词检索与原文摘录。

## 验证与边界

    npm test
    npm run test:e2e
    npm run build

集成测试从 backend/.env 读取数据库连接，在有建库权限的本机 PostgreSQL 和 MongoDB 上创建唯一临时数据库，结束后只清理该临时库。模型被替换为本地摘录模式，不产生模型费用。真实模型验证需运行中的 API、本机凭据及单样例数据集：

    npm run probe:model -w backend

本地诊断是词项覆盖率，不能代表事实正确率。当前版本面向单机整合验证，评估队列和对话互斥位于单进程内；多实例部署需共享任务队列、分布式锁与节点 ID。生产部署应关闭 DB_SYNCHRONIZE，审查数据库迁移，并配置 TLS、应用数据库账号、备份和容量监控。关闭 `DB_SYNCHRONIZE` 的数据库升级时，先启用 `vector` 扩展，并对 `kh_rag_chunk` 添加 `embedding_vector vector`、`embedding_model text` 两列，以及对 `kh_evaluation_run` 添加 `langsmith_url text` 列。应用启动时会迁移旧 JSONB 向量。尚未完成公网部署或并发压测。

实现映射见 docs/integration.md，原整合验收结果见 docs/validation.md。RAG 重构的性能、执行计划、tracing 和回归测试记录见 docs/rag-refactor-validation.md。
