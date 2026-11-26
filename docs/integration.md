# 主体与辅助模块的边界

主体是原企业知识库 Nest 工程，不再采用此前临时的独立 Express / SQLite 服务。原始目录未修改，早期生成版移入本机 .local/previous-express-backend，仅供数据迁移和回退，不进入 Git。

| 来源 | 接入位置 | 保留或吸收的能力 |
| --- | --- | --- |
| 企业知识库 | auth / user / team / knowledge | 原模块结构、三层全局守卫、自定义装饰器、六表 RBAC、团队、原角色和权限码、PostgreSQL 元数据和 Mongo 正文 |
| tlbb-rag | conversation / rag | 有据回答、相关性检查、追问补全、最近6轮完整历史、SSE、持久化对话及撤权检查 |
| agentic-rag | rag / ai | LangGraph 环节编排、查询改写、BM25 + pgvector、RRF、重排、智能路由、多步检索、可选联网和外部索引 |
| LangSmith 评估 | evaluation | 标准问答数据集、三种独立 LLM Judge、本地诊断、持久化进度、可选 LangSmith 数据集实验 |

没有执行原 CLI 演示入口；辅助能力改为 Nest 可注入服务并服从主体的权限边界。数据库访问通过 TypeORM Repository / Mongoose Model；SQLite 只出现在显式的一次性旧数据迁移脚本。

## 原协议

- POST /api/auth/login：accessToken、refreshToken、tokenType、expiresIn、userInfo。
- userInfo 保留 userId、username、realName、email、avatar、roles、permissions、teamIds。
- 角色为 ROLE_ADMIN / ROLE_REVIEWER / ROLE_USER；权限沿用 document:*、search、system:*，追加 ai:chat、evaluation:run。
- 管理接口沿用 /api/user；前端在展示层将 userId / realName 映射为 UI 字段。
- 原 kh_document 字段保留，新增 space_id / access_roles / file_type / byte_size；正文 ObjectId 与 content_id 映射保留。
- 会话仍使用 kh_ai_session / kh_ai_message，新增检索轨迹 JSONB。

## 主要接口

| 功能 | API |
| --- | --- |
| 登录与会话 | POST auth/login、auth/refresh、auth/logout；GET auth/me；PUT auth/password |
| 成员 | GET/POST user；PATCH/DELETE user/:id；PUT user/:id/permissions |
| 文档 | GET/POST documents；POST documents/upload；GET/PATCH/DELETE documents/:id；PATCH documents/:id/access |
| 空间 | GET/POST knowledge-bases |
| 检索 | POST search、index/embeddings、index/publish |
| 对话 | GET/POST conversations；GET/DELETE conversations/:id；POST conversations/:id/messages |
| 评估 | GET/POST datasets、evaluations |
| 工作空间 | GET bootstrap、audit；PUT settings |

所有路径带 /api 前缀。SSE 事件为 step、sources、token、done 或 error；只有完整一轮成功才保存两条消息，取消或错误不保存半轮。

## 数据迁移

backend/scripts/migrate-legacy.cjs 只读旧库，在 PostgreSQL 事务内映射旧 ID 到原风格 BIGINT，并在 Mongo 创建正文；失败补偿删除本次正文，成功写入迁移标记以防重复导入。保留文档、原分段和向量、对话引用、数据集及评估记录，旧角色映射到原 Nest 角色。

运行前构建后端并停止 API：

    npm run build -w backend
    npm run migrate:legacy -w backend -- "旧 knowledge.sqlite 的绝对路径"

此脚本仅面向此前本机生成版的数据恢复。它会复用相同用户名并恢复旧密码哈希，需在独立目标数据库执行，不能把它当作任意业务数据库的合并工具。

## 扩展限制

pgvector 在数据库内对同模型、同维度的已授权向量计算余弦距离。外部检索须回到本地授权片段映射；正文/元数据跨库用补偿协调，未宣称是分布式 ACID 事务。单进程评估任务启动前写库，逐样例保存，服务重启会将中断任务标为失败；后续多实例应接入共享队列与锁。
