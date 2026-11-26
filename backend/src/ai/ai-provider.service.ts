import { BadGatewayException, ConflictException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { ChatMessage, RetrievedSource } from '../rag/rag.types';

@Injectable()
export class AiProviderService {
  constructor(private readonly config: ConfigService) {}

  get enabled() { return Boolean(this.config.get<string>('OPENAI_API_KEY')); }
  get model() { return this.config.get<string>('MODEL_NAME', 'qwen-plus'); }
  get embeddingModel() { return this.config.get<string>('EMBEDDING_MODEL_NAME', 'text-embedding-v3'); }
  get rerankConfigured() { return this.enabled && Boolean(this.config.get('RERANK_URL')); }
  get webConfigured() { return Boolean(this.config.get('BOCHA_API_KEY')); }
  get langsmithConfigured() { return Boolean(this.config.get('LANGSMITH_API_KEY')); }
  get retrievalBackend() { return this.config.get<string>('RETRIEVAL_BACKEND', 'local'); }

  private get baseUrl() {
    return this.config.get<string>('OPENAI_BASE_URL', 'https://dashscope.aliyuncs.com/compatible-mode/v1').replace(/\/$/, '');
  }

  private headers() {
    return { Authorization: 'Bearer ' + this.config.get<string>('OPENAI_API_KEY') };
  }

  async request<T>(url: string, body: unknown, headers: Record<string, string> = {}, signal?: AbortSignal): Promise<T> {
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(90000)]) : AbortSignal.timeout(90000),
      });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new BadGatewayException('外部服务连接失败，请检查后端配置');
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new BadGatewayException('外部服务返回 HTTP ' + response.status);
    }
    try { return await response.json() as T; }
    catch { throw new BadGatewayException('外部服务未返回有效 JSON'); }
  }

  async complete(
    messages: ChatMessage[],
    options: { json?: boolean; maxTokens?: number; signal?: AbortSignal } = {},
  ): Promise<string> {
    if (!this.enabled) throw new ConflictException('尚未配置模型 API Key');
    const result = await this.request<{ choices: { message: { content: string } }[] }>(
      this.baseUrl + '/chat/completions', {
        model: this.model, messages, temperature: 0.1, max_tokens: options.maxTokens || 1800,
        ...(options.json ? { response_format: { type: 'json_object' } } : {}),
      }, this.headers(), options.signal,
    );
    const content = result.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new BadGatewayException('模型未返回有效回答');
    return content;
  }

  async completeJson<T>(messages: ChatMessage[], options: { maxTokens?: number; signal?: AbortSignal } = {}): Promise<T> {
    const text = await this.complete(messages, { ...options, json: true });
    try { return JSON.parse(text.trim().replace(/^\x60{3}(?:json)?\s*/, '').replace(/\s*\x60{3}$/, '')) as T; }
    catch { throw new BadGatewayException('模型未返回有效结构化数据'); }
  }

  async embed(texts: string[], signal?: AbortSignal) {
    if (!this.enabled) throw new ConflictException('语义检索需要配置嵌入模型');
    const result = await this.request<{ data: { index: number; embedding: number[] }[] }>(
      this.baseUrl + '/embeddings',
      { model: this.embeddingModel, input: texts, encoding_format: 'float' },
      this.headers(), signal,
    );
    const vectors = (result.data || []).sort((a, b) => a.index - b.index).map((entry) => entry.embedding);
    if (vectors.length !== texts.length || vectors.some((v) => !Array.isArray(v) || !v.length || v.some((n) => !Number.isFinite(n)))) {
      throw new BadGatewayException('嵌入模型返回无效向量');
    }
    return vectors;
  }

  async *stream(messages: ChatMessage[], signal: AbortSignal) {
    if (!this.enabled) throw new ConflictException('尚未配置回答模型');
    const response = await fetch(this.baseUrl + '/chat/completions', {
      method: 'POST',
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ model: this.model, messages, temperature: 0.15, stream: true, max_tokens: 2500 }),
      signal: AbortSignal.any([signal, AbortSignal.timeout(120000)]),
    });
    if (!response.ok || !response.body) throw new BadGatewayException('模型流式请求失败');
    const decoder = new TextDecoder();
    let buffer = '', completed = false;
    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let newline: number;
      while ((newline = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, newline).trim();
        buffer = buffer.slice(newline + 1);
        if (!line.startsWith('data:')) continue;
        const raw = line.slice(5).trim();
        if (raw === '[DONE]') return;
        let item: { choices?: { delta?: { content?: string }; finish_reason?: string | null }[] };
        try { item = JSON.parse(raw); } catch { continue; }
        if (item.choices?.[0]?.finish_reason) completed = true;
        const token = item.choices?.[0]?.delta?.content;
        if (typeof token === 'string' && token) yield token;
      }
    }
    if (!completed) throw new BadGatewayException('模型连接提前中断，本轮回答未保存');
  }

  async rerank(question: string, sources: RetrievedSource[], topK: number, signal?: AbortSignal) {
    const result = await this.request<{ output?: { results: { index: number; relevance_score: number }[] } }>(
      this.config.getOrThrow<string>('RERANK_URL'), {
        model: this.config.get<string>('RERANK_MODEL', 'qwen3-rerank'),
        input: { query: question, documents: sources.map((source) => source.content) },
        parameters: { return_documents: false, top_n: topK },
      }, this.headers(), signal,
    );
    if (!Array.isArray(result.output?.results)) throw new BadGatewayException('重排返回格式错误');
    return result.output.results.filter((entry) => Number.isInteger(entry.index) && sources[entry.index])
      .map((entry) => ({ ...sources[entry.index], score: entry.relevance_score }));
  }

  async webSearch(question: string, signal?: AbortSignal): Promise<RetrievedSource[]> {
    const result = await this.request<{ code?: number; data?: { webPages?: { value?: { name: string; url: string; summary?: string; snippet?: string }[] } } }>(
      'https://api.bochaai.com/v1/web-search', { query: question, count: 4, summary: true, freshness: 'noLimit' },
      { Authorization: 'Bearer ' + this.config.getOrThrow<string>('BOCHA_API_KEY') }, signal,
    );
    if (result.code !== undefined && result.code !== 200) throw new BadGatewayException('联网搜索服务返回错误');
    return (result.data?.webPages?.value || []).filter((item) => /^https?:\/\//.test(item.url)).map((item, index) => ({
      id: 'web-' + index, documentId: null, title: item.name,
      content: (item.summary || item.snippet || '').slice(0, 2200), url: item.url,
      source: 'web', score: 0, position: 0, channels: ['公开网络'],
    }));
  }
}
