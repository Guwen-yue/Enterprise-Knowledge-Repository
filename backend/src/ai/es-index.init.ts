import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiProviderService } from './ai-provider.service';

const text = { type: 'text', analyzer: 'ik_max_word', search_analyzer: 'ik_smart' };
const indexDefinition = {
  settings: { number_of_shards: 1, number_of_replicas: 0 },
  mappings: { properties: {
    title: text, content: text,
    documentId: { type: 'keyword' }, spaceId: { type: 'keyword' },
    teamId: { type: 'keyword' }, accessRoles: { type: 'keyword' },
    isPublic: { type: 'boolean' }, position: { type: 'integer' },
  } },
};

@Injectable()
export class EsIndexInit implements OnModuleInit {
  private readonly logger = new Logger(EsIndexInit.name);
  private readonly index = 'enterprise-knowledge-chunks-v1';
  private initializing?: Promise<void>;

  constructor(private readonly config: ConfigService, private readonly ai: AiProviderService) {}

  async onModuleInit() {
    if (this.ai.retrievalBackend === 'local') return;
    try { await this.ensureIndex(); }
    catch { this.logger.warn('Elasticsearch 索引初始化失败，后续请求将重新尝试'); }
  }

  ensureIndex() {
    this.initializing ??= this.createIfMissing().catch((error: unknown) => {
      this.initializing = undefined;
      throw error;
    });
    return this.initializing;
  }

  async fetch(path: string, init: RequestInit = {}, timeout = 3000) {
    const port = this.config.get('ELASTICSEARCH_PORT', '9200');
    const base = this.config.get<string>('ELASTICSEARCH_URL') || 'http://127.0.0.1:' + port;
    const deadline = AbortSignal.timeout(timeout);
    return fetch(base.replace(/\/$/, '') + '/' + this.index + path, {
      ...init, signal: init.signal ? AbortSignal.any([init.signal, deadline]) : deadline,
    });
  }

  private async createIfMissing() {
    const response = await this.fetch('', { method: 'HEAD' });
    if (response.ok) return;
    if (response.status !== 404) throw new Error('Elasticsearch HEAD HTTP ' + response.status);
    const created = await this.fetch('', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(indexDefinition),
    });
    if (created.ok) {
      await created.body?.cancel();
      return;
    }
    const error = await created.json() as { error?: { type?: string } };
    if (created.status !== 400 || error.error?.type !== 'resource_already_exists_exception') {
      throw new Error('Elasticsearch index creation HTTP ' + created.status);
    }
  }
}
