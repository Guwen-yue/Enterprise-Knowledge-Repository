import { BadRequestException, ForbiddenException, Injectable, NotFoundException, OnApplicationBootstrap } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ExternalIndexService, type SearchIndexDocument } from '../ai/external-index.service';
import type { AuthUser } from '../auth/auth-user.interface';
import { RoleCode } from '../common/constants/roles';
import { IdService } from '../common/id.service';
import { AuditService } from '../system/audit.service';
import { RoleEntity } from '../user/entities/role.entity';
import { DocumentEntity } from './entities/document.entity';
import { DocumentChunkEntity } from './entities/document-chunk.entity';
import { KnowledgeSpaceEntity } from './entities/knowledge-space.entity';
import { CreateDocumentDto, CreateSpaceDto, UpdateDocumentDto } from './dto/document.dto';
import { DocumentContentService } from './document-content.service';
import { SparseIndex, type SparseStatistics } from '../rag/retrieval-ranking';
import type { RetrievedSource } from '../rag/rag.types';

export function splitDocument(content: string, size = 750, overlap = 120) {
  const text = content.replace(/\r\n/g, '\n').trim();
  const chunks: string[] = [];
  for (let start = 0; start < text.length;) {
    let end = Math.min(start + size, text.length);
    if (end < text.length) {
      const boundary = text.lastIndexOf('\n', end);
      if (boundary > start + size / 2) end = boundary;
    }
    chunks.push(text.slice(start, end));
    if (end === text.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks;
}

@Injectable()
export class KnowledgeService implements OnApplicationBootstrap {
  private readonly vectorIndexes = new Map<number, Promise<void>>();
  private readonly sparse = new SparseIndex();
  private readonly sparseVersions = new Map<string, number>();
  constructor(
    @InjectRepository(DocumentEntity)
    private readonly documentRepo: Repository<DocumentEntity>,
    @InjectRepository(DocumentChunkEntity)
    private readonly chunkRepo: Repository<DocumentChunkEntity>,
    @InjectRepository(KnowledgeSpaceEntity)
    private readonly spaceRepo: Repository<KnowledgeSpaceEntity>,
    @InjectRepository(RoleEntity)
    private readonly roleRepo: Repository<RoleEntity>,
    private readonly contents: DocumentContentService,
    private readonly ids: IdService,
    private readonly audit: AuditService,
    private readonly external: ExternalIndexService,
  ) {}

  async onApplicationBootstrap() {
    await this.chunkRepo.query(`
      UPDATE kh_rag_chunk
      SET embedding_vector = (embedding->>'vector')::vector, embedding_model = embedding->>'model'
      WHERE embedding_vector IS NULL AND embedding->>'model' IS NOT NULL
        AND CASE WHEN jsonb_typeof(embedding->'vector') = 'array'
                 THEN jsonb_array_length(embedding->'vector') BETWEEN 1 AND 16000
                   AND NOT jsonb_path_exists(embedding, '$.vector[*] ? (@.type() != "number")')
                 ELSE false END
    `);
    const dimensions = await this.chunkRepo.query<{ dimensions: number }[]>(
      'SELECT DISTINCT vector_dims(embedding_vector) AS dimensions FROM kh_rag_chunk WHERE embedding_vector IS NOT NULL',
    );
    for (const { dimensions: size } of dimensions) await this.ensureVectorIndex(size);
    const documents = await this.documentRepo.find({ where: { deleted: false, status: 1 } });
    for (const document of documents) await this.refreshSparseDocument(document.id);
  }

  private async refreshSparseDocument(documentId: string) {
    const version = (this.sparseVersions.get(documentId) || 0) + 1;
    this.sparseVersions.set(documentId, version);
    const document = await this.documentRepo.findOneBy({ id: documentId, deleted: false, status: 1 });
    const chunks = document ? await this.chunkRepo.find({ where: { documentId } }) : [];
    if (this.sparseVersions.get(documentId) !== version) return;
    const sources: RetrievedSource[] = chunks.map((chunk) => ({
      id: chunk.id, documentId, title: document!.title, content: chunk.content, position: chunk.position,
      score: 0, channels: [], source: 'knowledge',
    }));
    this.sparse.replaceDocument(documentId, sources);
  }

  private async syncSearchDocument(id: string) {
    return this.external.syncDocument(id, async () => {
      const document = await this.documentRepo.findOneBy({ id, deleted: false, status: 1 });
      if (!document) return null;
      const chunks = await this.chunkRepo.findBy({ documentId: id });
      return { ...document, chunks };
    });
  }

  async publishSearchIndex(user: AuthUser) {
    return this.external.publish(async () => {
      const active = await this.documentRepo.findBy({ deleted: false, status: 1 });
      const documents = new Map<string, SearchIndexDocument>(active.filter((doc) => this.canRead(user, doc))
        .map((doc) => [doc.id, { ...doc, chunks: [] }]));
      const ids = [...documents.keys()];
      for (let offset = 0; offset < ids.length; offset += 1000) {
        const chunks = await this.chunkRepo.createQueryBuilder('chunk')
          .select(['chunk.id', 'chunk.documentId', 'chunk.content', 'chunk.position'])
          .where('chunk.document_id IN (:...ids)', { ids: ids.slice(offset, offset + 1000) }).getMany();
        for (const chunk of chunks) documents.get(chunk.documentId)!.chunks.push(chunk);
      }
      return [...documents.values()];
    });
  }

  sparseStatistics(ids: string[]) { return this.sparse.statistics(new Set(ids)); }

  searchKeywords(question: string, ids: string[], statistics: SparseStatistics) {
    return this.sparse.search(question, new Set(ids), statistics).slice(0, 30);
  }

  private async ensureVectorIndex(dimensions: number) {
    // The legacy vector column has no typmod and can contain multiple dimensions.
    // A partial expression index preserves that schema and excludes incompatible vectors.
    if (!Number.isInteger(dimensions) || dimensions < 1 || dimensions > 2000) return;
    let pending = this.vectorIndexes.get(dimensions);
    if (!pending) {
      pending = this.chunkRepo.query(
        'CREATE INDEX IF NOT EXISTS idx_kh_chunk_vec_' + dimensions +
        ' ON kh_rag_chunk USING hnsw ((embedding_vector::vector(' + dimensions +
        ')) vector_cosine_ops) WITH (m = 16, ef_construction = 64) WHERE vector_dims(embedding_vector) = ' + dimensions,
      ).then(() => undefined).catch((error) => { this.vectorIndexes.delete(dimensions); throw error; });
      this.vectorIndexes.set(dimensions, pending);
    }
    await pending;
  }

  canRead(user: AuthUser, document: DocumentEntity) {
    if (user.roles?.includes(RoleCode.ADMIN)) return true;
    if (!user.permissions.includes('document:list')) return false;
    const allowedRole = document.isPublic || document.accessRoles.some((role) => user.roles?.includes(role));
    const allowedTeam = !document.teamId || user.teamIds.includes(document.teamId);
    return allowedRole && allowedTeam;
  }

  async findAccessible(user: AuthUser, id: string) {
    const document = await this.documentRepo.findOne({ where: { id, deleted: false } });
    if (!document || !this.canRead(user, document)) {
      throw new NotFoundException('文档不存在或没有访问权限');
    }
    return document;
  }

  async validateRoles(roles: string[]) {
    const known = await this.roleRepo.find({ where: { status: 1 } });
    if (!Array.isArray(roles) || !roles.length || roles.some((role) => !known.some((r) => r.roleCode === role))) {
      throw new BadRequestException('请选择有效的可访问角色');
    }
    return [...new Set(roles)];
  }

  async spaces(user: AuthUser) {
    const [spaces, documents] = await Promise.all([
      this.spaceRepo.find({ order: { createdAt: 'ASC' } }),
      this.documentRepo.find({ where: { deleted: false } }),
    ]);
    return spaces.map((space) => ({
      ...space,
      documentCount: documents.filter((doc) => doc.spaceId === space.id && this.canRead(user, doc)).length,
    }));
  }

  async createSpace(user: AuthUser, dto: CreateSpaceDto) {
    const name = dto.name.trim();
    if (!name) throw new BadRequestException('空间名称不能为空');
    const space = await this.spaceRepo.save({
      id: this.ids.next(),
      name,
      description: dto.description?.trim() || '',
      color: '#397d65',
    });
    await this.audit.record(user.userId, 'knowledge.space.create', space.id);
    return { id: space.id };
  }

  async list(user: AuthUser, kbId?: string) {
    const documents = (await this.documentRepo.find({
      where: { deleted: false, ...(kbId ? { spaceId: kbId } : {}) },
      order: { createdAt: 'DESC' },
    })).filter((doc) => this.canRead(user, doc));
    const counts = await this.chunkRepo.createQueryBuilder('chunk')
      .select('chunk.document_id', 'documentId')
      .addSelect('COUNT(*)::int', 'chunkCount')
      .addSelect('COUNT(chunk.embeddingVector)::int', 'indexedCount')
      .groupBy('chunk.document_id').getRawMany();
    return documents.map((doc) => ({
      ...this.toDocument(doc),
      chunkCount: counts.find((count) => count.documentId === doc.id)?.chunkCount || 0,
      indexedCount: counts.find((count) => count.documentId === doc.id)?.indexedCount || 0,
    }));
  }

  toDocument(doc: DocumentEntity) {
    return {
      id: doc.id, kbId: doc.spaceId, title: doc.title, roles: doc.accessRoles,
      ownerId: doc.authorId, teamId: doc.teamId, fileType: doc.fileType,
      byteSize: doc.byteSize, createdAt: doc.createdAt, status: doc.status,
    };
  }

  async detail(user: AuthUser, id: string) {
    const document = await this.findAccessible(user, id);
    const record = await this.contents.get(document.id);
    return { ...this.toDocument(document), content: record.content };
  }

  async create(user: AuthUser, dto: CreateDocumentDto, fileType = 'md') {
    const title = dto.title.trim(), content = dto.content.trim();
    if (!title || !content) throw new BadRequestException('标题与正文不能为空');
    if (!await this.spaceRepo.existsBy({ id: dto.kbId })) throw new BadRequestException('知识空间不存在');
    const roles = await this.validateRoles(dto.roles);
    const admin = user.roles?.includes(RoleCode.ADMIN);
    if (!admin && !roles.some((role) => user.roles?.includes(role))) {
      throw new BadRequestException('文档访问范围必须包含你拥有的角色');
    }
    if (dto.teamId && !admin && !user.teamIds.includes(dto.teamId)) {
      throw new ForbiddenException('没有该团队的访问权限');
    }
    const documentId = this.ids.next();
    const contentId = await this.contents.create(documentId, content);
    try {
      await this.documentRepo.manager.transaction(async (manager) => {
        await manager.getRepository(DocumentEntity).save({
          id: documentId, title, contentId, authorId: user.userId, createBy: user.userId,
          spaceId: dto.kbId, teamId: dto.teamId || null, accessRoles: roles, fileType,
          byteSize: Buffer.byteLength(content), wordCount: content.length,
          status: 1, isPublic: false, publishTime: new Date(),
        });
        const chunks = splitDocument(content).map((text, position) => ({
          id: this.ids.next(), documentId, position, content: text, embedding: null,
        }));
        await manager.getRepository(DocumentChunkEntity).save(chunks, { chunk: 100 });
      });
    } catch (error) {
      await this.contents.discard(documentId);
      throw error;
    }
    await this.refreshSparseDocument(documentId);
    const warnings = await this.syncSearchDocument(documentId);
    await this.audit.record(user.userId, 'document.create', documentId);
    return { id: documentId, ...(warnings.length ? { warnings } : {}) };
  }

  async update(user: AuthUser, id: string, dto: UpdateDocumentDto) {
    await this.findAccessible(user, id);
    const title = dto.title.trim(), content = dto.content.trim();
    if (!title || !content) throw new BadRequestException('标题与正文不能为空');
    let replaced: { previous: string; version: number } | undefined;
    try {
      await this.documentRepo.manager.transaction(async (manager) => {
        const document = await manager.getRepository(DocumentEntity).findOne({
          where: { id, deleted: false }, lock: { mode: 'pessimistic_write' },
        });
        if (!document || !this.canRead(user, document)) throw new NotFoundException('文档不存在');
        const previous = await this.contents.get(id);
        const changed = await this.contents.replace(id, content, previous.version);
        replaced = { previous: previous.content, version: changed.version };
        await manager.getRepository(DocumentEntity).update(id, {
          title, byteSize: Buffer.byteLength(content), wordCount: content.length, updateBy: user.userId,
        });
        await manager.getRepository(DocumentChunkEntity).delete({ documentId: id });
        await manager.getRepository(DocumentChunkEntity).save(
          splitDocument(content).map((text, position) => ({
            id: this.ids.next(), documentId: id, position, content: text, embedding: null,
          })), { chunk: 100 },
        );
      });
    } catch (error) {
      if (replaced) await this.contents.compensate(id, replaced.previous, replaced.version);
      throw error;
    }
    await this.refreshSparseDocument(id);
    const warnings = await this.syncSearchDocument(id);
    await this.audit.record(user.userId, 'document.update', id);
    return { id, ...(warnings.length ? { warnings } : {}) };
  }

  async updateAccess(user: AuthUser, id: string, roles: string[]) {
    await this.findAccessible(user, id);
    const valid = await this.validateRoles(roles);
    await this.documentRepo.update(id, { accessRoles: valid, updateBy: user.userId });
    const warnings = await this.syncSearchDocument(id);
    await this.audit.record(user.userId, 'document.access', id);
    return { ok: true, ...(warnings.length ? { warnings } : {}) };
  }

  async remove(user: AuthUser, id: string) {
    await this.findAccessible(user, id);
    await this.documentRepo.manager.transaction(async (manager) => {
      await manager.getRepository(DocumentEntity).update(id, { deleted: true, updateBy: user.userId });
      await manager.getRepository(DocumentChunkEntity).delete({ documentId: id });
    });
    await this.refreshSparseDocument(id);
    try { await this.contents.softDelete(id); } catch {
      await this.audit.record(user.userId, 'document.content_cleanup_pending', id);
    }
    const warnings = await this.syncSearchDocument(id);
    await this.audit.record(user.userId, 'document.delete', id);
    return { ok: true, ...(warnings.length ? { warnings } : {}) };
  }

  async authorizedChunks(user: AuthUser, kbId?: string, includeVectors = false) {
    const documents = (await this.documentRepo.find({
      where: { deleted: false, status: 1, ...(kbId ? { spaceId: kbId } : {}) },
    })).filter((document) => this.canRead(user, document));
    if (!documents.length) return [];
    const byId = new Map(documents.map((document) => [document.id, document]));
    const query = this.chunkRepo.createQueryBuilder('chunk')
      .select(['chunk.id', 'chunk.documentId', 'chunk.position', 'chunk.content', 'chunk.embeddingModel'])
      .where('chunk.document_id IN (:...ids)', { ids: [...byId.keys()] });
    if (includeVectors) query.addSelect('chunk.embeddingVector');
    const rows = await query.getMany();
    return rows.map((chunk) => ({
      ...chunk, title: byId.get(chunk.documentId)!.title,
    }));
  }

  async searchEmbeddings(ids: string[], model: string, vector: number[]) {
    if (!ids.length) return [];
    const dimensions = vector.length;
    if (!dimensions || vector.some((value) => !Number.isFinite(value))) return [];
    const expression = 'embedding_vector::vector(' + dimensions + ')';
    return this.chunkRepo.query<{ id: string; score: number }[]>(`
      SELECT id::text, 1 - (${expression} <=> $3::vector) AS score
      FROM kh_rag_chunk
      WHERE id = ANY($1::bigint[]) AND embedding_model = $2
        AND vector_dims(embedding_vector) = ${dimensions}
      ORDER BY ${expression} <=> $3::vector ASC NULLS LAST
      LIMIT 30
    `, [ids, model, JSON.stringify(vector)]);
  }

  async setEmbedding(id: string, model: string, vector: number[]) {
    await this.ensureVectorIndex(vector.length);
    await this.chunkRepo.update(id, { embeddingModel: model, embeddingVector: vector });
  }
}
