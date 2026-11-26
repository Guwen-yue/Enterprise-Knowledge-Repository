# Nest 企业知识库后端

本目录基于原「企业知识库/backend」扩展。保留 AuthModule / UserModule / TeamModule、构造器注入、装饰器、DTO、TypeORM Repository、原 ROLE 角色编码与 BIGINT 字符串 ID。

新增 KnowledgeModule、RagModule、ConversationModule、EvaluationModule、SystemModule。文档正文继续采用 MongoDB，权限与元数据继续采用 PostgreSQL。

在项目根目录执行 npm install、npm run dev。完整环境配置、启动方式、数据与验证说明见根 README.md。

init-scripts/postgresql/init.sql 保留原表设计作为参考，不由当前 Compose 自动执行。当前开发数据库由 TypeORM 实体和 SeedService 初始化，避免导入原固定测试账号和旧权限种子。
