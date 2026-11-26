/* One-time local migration only. SQLite is never used by Nest runtime services. */
const { DatabaseSync } = require('node:sqlite');
const { resolve } = require('node:path');
const { NestFactory } = require('@nestjs/core');
const { DataSource } = require('typeorm');
const { AppModule } = require('../dist/app.module');
const { IdService } = require('../dist/common/id.service');
const { DocumentContentService } = require('../dist/knowledge/document-content.service');
const { UserEntity } = require('../dist/user/entities/user.entity');
const { RoleEntity } = require('../dist/user/entities/role.entity');
const { UserRoleEntity } = require('../dist/user/entities/user-role.entity');
const { UserPermissionEntity } = require('../dist/user/entities/user-permission.entity');
const { PermissionEntity } = require('../dist/user/entities/permission.entity');
const { KnowledgeSpaceEntity } = require('../dist/knowledge/entities/knowledge-space.entity');
const { DocumentEntity } = require('../dist/knowledge/entities/document.entity');
const { DocumentChunkEntity } = require('../dist/knowledge/entities/document-chunk.entity');
const { AiSessionEntity } = require('../dist/conversation/entities/ai-session.entity');
const { AiMessageEntity } = require('../dist/conversation/entities/ai-message.entity');
const { DatasetEntity } = require('../dist/evaluation/entities/dataset.entity');
const { EvaluationRunEntity } = require('../dist/evaluation/entities/evaluation-run.entity');
const { SettingEntity } = require('../dist/system/entities/setting.entity');
const { AuditEntity } = require('../dist/system/entities/audit.entity');

async function main() {
  const sourcePath = process.argv[2];
  if (!sourcePath) throw new Error('Usage: npm run migrate:legacy -w backend -- /absolute/path/knowledge.sqlite');
  const source = new DatabaseSync(resolve(sourcePath), { readOnly: true });
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  const db = app.get(DataSource), ids = app.get(IdService), contents = app.get(DocumentContentService);
  const marker = 'migration.legacy-sqlite.v1', createdContent = [];
  const roles = { admin: 'ROLE_ADMIN', editor: 'ROLE_REVIEWER', viewer: 'ROLE_USER' };
  const permissionMap = { 'chat:use': ['ai:chat'], 'documents:read': ['document:list'],
    'documents:write': ['document:create', 'document:edit', 'document:delete'], 'retrieval:use': ['search'],
    'evaluation:run': ['evaluation:run'], 'members:manage': ['system:user', 'system:permission'], 'settings:write': ['system:settings'] };
  const maps = { users: {}, spaces: {}, documents: {}, chunks: {}, sessions: {}, datasets: {} };
  const rows = (table) => source.prepare('SELECT * FROM ' + table + ' ORDER BY rowid').all();
  const parse = (text, fallback = []) => { try { return JSON.parse(text); } catch { return fallback; } };
  const remapSources = (sources) => sources.map((s) => ({ ...s, id: maps.chunks[s.id] || s.id,
    documentId: s.documentId ? maps.documents[s.documentId] || null : null }))
    .filter((s) => s.source === 'web' || s.documentId);
  try {
    if (await db.getRepository(SettingEntity).existsBy({ key: marker })) {
      console.log('Legacy migration already completed; no changes.'); return;
    }
    await db.transaction(async (manager) => {
      const roleRows = await manager.getRepository(RoleEntity).find();
      const permissionRows = await manager.getRepository(PermissionEntity).find();
      for (const row of rows('users')) {
        const repo = manager.getRepository(UserEntity);
        const existing = await repo.findOneBy({ username: row.username, deleted: false });
        const id = existing?.id || ids.next(); maps.users[row.id] = id;
        await repo.save({ id, username: row.username, password: row.password_hash, realName: row.name,
          department: row.department, status: row.active, emailVerified: 1, createdAt: new Date(row.created_at) });
        await manager.getRepository(UserRoleEntity).delete({ userId: id });
        for (const role of source.prepare('SELECT role_id FROM user_roles WHERE user_id=?').all(row.id)) {
          const target = roleRows.find((r) => r.roleCode === roles[role.role_id]);
          if (target) await manager.getRepository(UserRoleEntity).save({ id: ids.next(), userId: id, roleId: target.id });
        }
        for (const grant of source.prepare('SELECT permission_code FROM user_permissions WHERE user_id=?').all(row.id)) {
          for (const code of permissionMap[grant.permission_code] || []) {
            const p = permissionRows.find((p) => p.permissionCode === code);
            if (p) await manager.getRepository(UserPermissionEntity).save({ id: ids.next(), userId: id, permissionId: p.id });
          }
        }
      }
      const ownerId = maps.users.admin || Object.values(maps.users)[0];
      for (const row of rows('knowledge_bases')) {
        const id = ids.next(); maps.spaces[row.id] = id;
        await manager.getRepository(KnowledgeSpaceEntity).save({ id, name: row.name, description: row.description,
          color: row.color, createdAt: new Date(row.created_at) });
      }
      for (const row of rows('documents')) {
        const id = ids.next(); maps.documents[row.id] = id;
        const contentId = await contents.create(id, row.content); createdContent.push(id);
        await manager.getRepository(DocumentEntity).save({
          id, title: row.title, contentId, spaceId: maps.spaces[row.kb_id], authorId: maps.users[row.owner_id] || ownerId,
          accessRoles: parse(row.access_roles).map((r) => roles[r]).filter(Boolean), fileType: row.file_type,
          byteSize: row.byte_size, wordCount: row.content.length, status: 1, isPublic: false,
          createdAt: new Date(row.created_at), publishTime: new Date(row.created_at),
        });
      }
      const chunks = rows('chunks').map((row) => {
        const id = ids.next(); maps.chunks[row.id] = id;
        return { id, documentId: maps.documents[row.document_id], content: row.content, position: row.position,
          embedding: parse(row.embedding, null) };
      });
      await manager.getRepository(DocumentChunkEntity).save(chunks, { chunk: 100 });
      for (const row of rows('conversations')) {
        const id = ids.next(); maps.sessions[row.id] = id;
        await manager.getRepository(AiSessionEntity).save({ id, userId: maps.users[row.user_id] || ownerId,
          title: row.title.slice(0, 80), createdAt: new Date(row.created_at), updatedAt: new Date(row.updated_at) });
      }
      for (const row of rows('messages')) await manager.getRepository(AiMessageEntity).save({
        id: ids.next(), sessionId: maps.sessions[row.conversation_id], role: row.role, content: row.content,
        sources: remapSources(parse(row.sources)), trace: parse(row.trace), createdAt: new Date(row.created_at),
      });
      for (const row of rows('datasets')) {
        const id = ids.next(); maps.datasets[row.id] = id;
        const examples = source.prepare('SELECT * FROM examples WHERE dataset_id=? ORDER BY rowid').all(row.id)
          .map((e) => ({ id: ids.next(), question: e.question, answer: e.answer }));
        await manager.getRepository(DatasetEntity).save({ id, userId: ownerId, name: row.name,
          description: row.description, examples, createdAt: new Date(row.created_at) });
      }
      for (const row of rows('eval_runs')) await manager.getRepository(EvaluationRunEntity).save({
        id: ids.next(), datasetId: maps.datasets[row.dataset_id], userId: maps.users[row.user_id] || ownerId,
        status: row.status === 'running' ? 'failed' : row.status, mode: row.mode, strategy: row.strategy,
        results: parse(row.results).map((r) => ({ ...r, sources: remapSources(r.sources || []) })),
        summary: parse(row.summary, {}), error: row.error, createdAt: new Date(row.created_at),
        finishedAt: row.finished_at ? new Date(row.finished_at) : null,
      });
      for (const row of rows('settings')) {
        if (['strategy', 'topK', 'rerank', 'queryExpansion'].includes(row.key))
          await manager.getRepository(SettingEntity).save({ key: row.key, value: parse(row.value, null) });
      }
      await manager.getRepository(SettingEntity).save([
        { key: 'webEnabled', value: false }, { key: 'langsmithEnabled', value: false }, { key: marker, value: maps },
      ]);
      await manager.getRepository(AuditEntity).save({ id: ids.next(), userId: ownerId,
        action: 'migration.legacy.completed', detail: chunks.length + ' chunks, ' + createdContent.length + ' documents' });
    });
    console.log(JSON.stringify({ migrated: Object.fromEntries(Object.entries(maps).map(([key, value]) => [key, Object.keys(value).length])) }));
  } catch (error) {
    for (const id of createdContent) await contents.discard(id);
    throw error;
  } finally { source.close(); await app.close(); }
}
main().catch((error) => { console.error(error.message); process.exitCode = 1; });
