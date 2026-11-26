import { ConflictException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiProviderService } from './ai-provider.service';

interface IndexedChunk { id: string; title: string; content: string; embedding?: { vector: number[] } | null }

@Injectable()
export class ExternalIndexService {
  constructor(
    private readonly config: ConfigService,
    private readonly ai: AiProviderService,
  ) {}

  private get esUrl() { return this.config.get<string>('ELASTICSEARCH_URL', 'http://localhost:9200').replace(/\/$/, ''); }
  private get esIndex() { return this.config.get<string>('ELASTICSEARCH_INDEX', 'enterprise_knowledge_chunks'); }
  private get milvusUrl() { return this.config.get<string>('MILVUS_ADDRESS', 'http://localhost:19530').replace(/\/$/, ''); }
  private get collection() { return this.config.get<string>('MILVUS_COLLECTION', 'enterprise_knowledge_chunks'); }
  private get esHeaders(): Record<string, string> {
    const key = this.config.get<string>('ELASTICSEARCH_API_KEY');
    return key ? { Authorization: 'ApiKey ' + key } : {};
  }
  private get milvusHeaders(): Record<string, string> {
    const key = this.config.get<string>('MILVUS_TOKEN');
    return key ? { Authorization: 'Bearer ' + key } : {};
  }

  async search(question: string, vector: number[] | null, allowedIds: string[], signal?: AbortSignal) {
    const backend = this.ai.retrievalBackend;
    if (backend === 'local' || !allowedIds.length) return [];
    if (allowedIds.length > 10000) throw new ConflictException('请先选择知识空间以缩小授权片段范围');
    const hits: { id: string; channel: string }[] = [];
    if (['elasticsearch', 'both'].includes(backend)) {
      const result = await this.ai.request<{ hits?: { hits?: { _id: string }[] } }>(
        this.esUrl + '/' + encodeURIComponent(this.esIndex) + '/_search',
        { size: 30, query: { bool: { must: [{ multi_match: { query: question, fields: ['title^2', 'content'] } }], filter: [{ ids: { values: allowedIds } }] } } },
        this.esHeaders, signal,
      );
      hits.push(...(result.hits?.hits || []).map((item) => ({ id: item._id, channel: 'Elasticsearch' })));
    }
    if (['milvus', 'both'].includes(backend) && vector) {
      const result = await this.ai.request<{ code?: number; data?: { id: string }[] }>(
        this.milvusUrl + '/v2/vectordb/entities/search',
        { collectionName: this.collection, data: [vector], annsField: 'vector', limit: 30, filter: 'id in ' + JSON.stringify(allowedIds), outputFields: ['id'] },
        this.milvusHeaders, signal,
      );
      if (result.code && result.code !== 200) throw new ConflictException('Milvus 查询失败，请检查集合');
      hits.push(...(result.data || []).map((item) => ({ id: String(item.id), channel: 'Milvus' })));
    }
    return hits;
  }

  async publish(chunks: IndexedChunk[]) {
    if (!chunks.length || this.ai.retrievalBackend === 'local') return { published: 0 };
    if (['elasticsearch', 'both'].includes(this.ai.retrievalBackend)) {
      for (let offset = 0; offset < chunks.length; offset += 100) {
        const body = chunks.slice(offset, offset + 100).map((chunk) => (
          JSON.stringify({ index: { _index: this.esIndex, _id: chunk.id } }) + '\n' +
          JSON.stringify({ title: chunk.title, content: chunk.content })
        )).join('\n') + '\n';
        const response = await fetch(this.esUrl + '/_bulk?refresh=true', {
          method: 'POST', headers: { 'Content-Type': 'application/x-ndjson', ...this.esHeaders }, body,
          signal: AbortSignal.timeout(90000),
        });
        if (!response.ok || (await response.json() as { errors?: boolean }).errors) {
          throw new ConflictException('Elasticsearch 索引同步失败');
        }
      }
    }
    if (['milvus', 'both'].includes(this.ai.retrievalBackend)) {
      if (chunks.some((chunk) => !chunk.embedding?.vector)) throw new ConflictException('同步 Milvus 前请先建立语义索引');
      const has = await this.ai.request<{ data?: { has?: boolean } }>(
        this.milvusUrl + '/v2/vectordb/collections/has', { collectionName: this.collection }, this.milvusHeaders,
      );
      if (!has.data?.has) {
        await this.ai.request(this.milvusUrl + '/v2/vectordb/collections/create', {
          collectionName: this.collection,
          schema: { autoId: false, enableDynamicField: true, fields: [
            { fieldName: 'id', dataType: 'VarChar', isPrimary: true, elementTypeParams: { max_length: '64' } },
            { fieldName: 'vector', dataType: 'FloatVector', elementTypeParams: { dim: String(chunks[0].embedding!.vector.length) } },
          ] },
          indexParams: [{ fieldName: 'vector', indexName: 'vector_idx', metricType: 'COSINE', params: { index_type: 'AUTOINDEX' } }],
        }, this.milvusHeaders);
      }
      for (let offset = 0; offset < chunks.length; offset += 100) {
        const result = await this.ai.request<{ code?: number }>(this.milvusUrl + '/v2/vectordb/entities/upsert', {
          collectionName: this.collection,
          data: chunks.slice(offset, offset + 100).map((chunk) => ({ id: chunk.id, vector: chunk.embedding!.vector })),
        }, this.milvusHeaders);
        if (result.code && result.code !== 200) throw new ConflictException('Milvus 同步失败');
      }
    }
    return { published: chunks.length };
  }
}
