import { Injectable, Logger } from '@nestjs/common';
import type { AuthUser } from '../auth/auth-user.interface';
import { RoleCode } from '../common/constants/roles';
import { AiProviderService } from './ai-provider.service';
import { EsIndexInit } from './es-index.init';

export interface SearchIndexDocument {
  id: string;
  title: string;
  spaceId: string;
  teamId?: string | null;
  accessRoles: string[];
  isPublic: boolean;
  chunks: { id: string; content: string; position: number }[];
}

@Injectable()
export class ExternalIndexService {
  private readonly logger = new Logger(ExternalIndexService.name);
  private pending = Promise.resolve();
  private needsRefresh = false;

  constructor(private readonly ai: AiProviderService, private readonly index: EsIndexInit) {}

  get enabled() { return this.ai.retrievalBackend !== 'local'; }

  async searchKeywords(user: AuthUser, kbId: string | undefined, query: string, signal?: AbortSignal) {
    const admin = user.roles?.includes(RoleCode.ADMIN);
    if (!admin && !user.permissions.includes('document:list')) return [];
    const filters: unknown[] = kbId ? [{ term: { spaceId: kbId } }] : [];
    if (!admin) {
      filters.push(
        { bool: { should: [
          { term: { isPublic: true } },
          ...(user.roles?.length ? [{ terms: { accessRoles: user.roles } }] : []),
        ], minimum_should_match: 1 } },
        { bool: { should: [
          { bool: { must_not: { exists: { field: 'teamId' } } } },
          ...(user.teamIds.length ? [{ terms: { teamId: user.teamIds } }] : []),
        ], minimum_should_match: 1 } },
      );
    }
    await this.index.ensureIndex();
    // ES BM25 calculates IDF over the whole index even with ACL filters, so scores can reveal corpus-level term frequencies.
    // SparseIndex calculates statistics only over authorized chunks. ES mode accepts this difference.
    const result = await this.post<{ hits: { hits: { _id: string; _score: number }[] } }>('/_search', {
      size: 30, _source: false, query: { bool: {
        must: [{ multi_match: { query, fields: ['title^2', 'content'], type: 'best_fields', analyzer: 'ik_smart' } }],
        filter: filters,
      } },
    }, signal);
    return result.hits.hits.map((hit) => ({ id: hit._id, score: hit._score }));
  }

  async syncDocument(id: string, load: () => Promise<SearchIndexDocument | null>) {
    if (!this.enabled) return [];
    const result = await this.synchronize(async () => {
      const document = await load();
      return this.replaceDocuments([id], document ? [document] : []);
    });
    return result.warnings;
  }

  async publish(load: () => Promise<SearchIndexDocument[]>) {
    if (!this.enabled) return { published: 0, backend: 'local', warnings: [] };
    const result = await this.synchronize(async () => {
      const documents = await load();
      return this.replaceDocuments(documents.map(({ id }) => id), documents);
    });
    return { backend: this.ai.retrievalBackend, ...result };
  }

  private async synchronize(run: () => Promise<number>) {
    // Reload after entering the queue so an older write cannot overwrite a more recent document or ACL.
    const job = this.pending.then(run);
    this.pending = job.then(() => undefined, () => undefined);
    try { return { published: await job, warnings: [] as string[] }; }
    catch (error) {
      this.logger.warn('Elasticsearch 索引同步失败', error instanceof Error ? error.message : '未知异常');
      return { published: 0, warnings: ['Elasticsearch 索引同步失败'] };
    }
  }

  private async replaceDocuments(ids: string[], documents: SearchIndexDocument[]) {
    if (!ids.length) return 0;
    await this.index.ensureIndex();
    if (this.needsRefresh) await this.post('/_refresh', {});
    this.needsRefresh = true;
    const lines = documents.flatMap(({ id, title, spaceId, teamId, accessRoles, isPublic, chunks }) => chunks.map((chunk) => [
      JSON.stringify({ index: { _id: chunk.id } }),
      JSON.stringify({ documentId: id, title, spaceId, teamId: teamId || null, accessRoles, isPublic, content: chunk.content, position: chunk.position }),
    ]));
    const batchSize = 100;
    for (let offset = 0; offset < ids.length; offset += 1000) {
      const result = await this.post<{ failures: unknown[]; timed_out: boolean }>('/_delete_by_query' + (lines.length ? '' : '?refresh=true'), {
        query: { terms: { documentId: ids.slice(offset, offset + 1000) } },
      }, undefined, 10000);
      if (result.timed_out || result.failures.length) throw new Error('Elasticsearch 删除旧片段失败');
    }
    for (let offset = 0; offset < lines.length; offset += batchSize) {
      const last = offset + batchSize >= lines.length;
      const body = lines.slice(offset, offset + batchSize).flat().join('\n') + '\n';
      const result = await this.post<{ errors: boolean }>('/_bulk' + (last ? '?refresh=wait_for' : ''), body, undefined, 10000);
      if (result.errors) throw new Error('Elasticsearch 批量写入失败');
    }
    this.needsRefresh = false;
    return lines.length;
  }

  private async post<T>(path: string, body: object | string, signal?: AbortSignal, timeout?: number): Promise<T> {
    const ndjson = typeof body === 'string';
    const response = await this.index.fetch(path, {
      method: 'POST', headers: { 'Content-Type': ndjson ? 'application/x-ndjson' : 'application/json' },
      body: ndjson ? body : JSON.stringify(body), signal,
    }, timeout);
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error('Elasticsearch ' + path + ' HTTP ' + response.status);
    }
    return await response.json() as T;
  }
}
