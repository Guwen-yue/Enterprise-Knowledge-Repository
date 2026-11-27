import { BadGatewayException, ConflictException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { getCurrentRunTree, traceable } from 'langsmith/traceable';
import type { ChatMessage, RetrievedSource } from '../rag/rag.types';

export class ModelOutputTruncatedException extends BadGatewayException {
  constructor() { super('模型输出被截断，请提高 maxTokens'); }
}

function extractJson(text: string): string {
  const start = text.search(/[\[{]/);
  if (start < 0) throw new Error('模型未返回 JSON');
  const closing: string[] = [];
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === '\\') i++;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{' || char === '[') closing.push(char === '{' ? '}' : ']');
    else if (char === '}' || char === ']') {
      if (closing.pop() !== char) break;
      if (!closing.length) return text.slice(start, i + 1);
    }
  }
  throw new Error('模型返回的 JSON 不完整');
}

@Injectable()
export class AiProviderService {
  constructor(private readonly config: ConfigService) {
    const tracingEnabled = this.config.get<string>('LANGSMITH_TRACING') === 'true' && this.langsmithConfigured;
    const project_name = this.config.get<string>('LANGSMITH_PROJECT', 'enterprise-knowledge');
    this.complete = traceable<AiProviderService['complete']>(this.complete.bind(this), { name: 'complete', run_type: 'llm', tracingEnabled,
      project_name, metadata: { ls_provider: 'dashscope', ls_model_name: this.model } });
    this.embed = traceable<AiProviderService['embed']>(this.embed.bind(this), { name: 'embed', run_type: 'retriever', tracingEnabled,
      project_name, metadata: { ls_provider: 'dashscope', ls_model_name: this.embeddingModel } });
    this.rerank = traceable<AiProviderService['rerank']>(this.rerank.bind(this), { name: 'rerank', run_type: 'llm', tracingEnabled,
      project_name, metadata: { ls_provider: 'dashscope', ls_model_name: this.config.get('RERANK_MODEL', 'qwen3-rerank') } });
    this.stream = traceable<AiProviderService['stream']>(this.stream.bind(this), { name: 'generate_answer', run_type: 'llm', tracingEnabled,
      project_name, metadata: { ls_provider: 'dashscope', ls_model_name: this.model }, aggregator: (tokens: string[]) => ({ content: tokens.join('') }) });
  }

  private recordUsage(usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number; input_tokens?: number; output_tokens?: number }) {
    if (!usage) return;
    try {
      getCurrentRunTree().metadata.usage_metadata = {
        input_tokens: usage.prompt_tokens ?? usage.input_tokens ?? usage.total_tokens ?? 0,
        output_tokens: usage.completion_tokens ?? usage.output_tokens ?? 0,
        total_tokens: usage.total_tokens ?? ((usage.prompt_tokens ?? usage.input_tokens ?? 0) + (usage.completion_tokens ?? usage.output_tokens ?? 0)),
      };
    } catch { /* Tracing may be disabled for local operation. */ }
  }

  get enabled() { return Boolean(this.config.get<string>('OPENAI_API_KEY')); }
  get model() { return this.config.get<string>('MODEL_NAME', 'qwen-plus'); }
  get embeddingModel() { return this.config.get<string>('EMBEDDING_MODEL_NAME', 'text-embedding-v3'); }
  get rerankConfigured() { return this.enabled && Boolean(this.config.get('RERANK_URL')); }
  get webConfigured() { return Boolean(this.config.get('BOCHA_API_KEY')); }
  get langsmithConfigured() { return Boolean(this.config.get('LANGSMITH_API_KEY')); }
  get retrievalBackend() {
    const backend = this.config.get('RETRIEVAL_BACKEND', 'local');
    return backend === 'elasticsearch' || backend === 'both' ? backend : 'local';
  }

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
  ): Promise<{ content: string; truncated: boolean }> {
    if (!this.enabled) throw new ConflictException('尚未配置模型 API Key');
    const result = await this.request<{ choices: { message: { content: string }; finish_reason?: string | null }[]; usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number } }>(
      this.baseUrl + '/chat/completions', {
        model: this.model, messages, temperature: 0.1, max_tokens: options.maxTokens || 1800,
        ...(options.json ? { response_format: { type: 'json_object' } } : {}),
      }, this.headers(), options.signal,
    );
    this.recordUsage(result.usage);
    const choice = result.choices?.[0];
    const content = choice?.message?.content;
    if (choice?.finish_reason === 'length') return { content: content ?? '', truncated: true };
    if (typeof content !== 'string') throw new BadGatewayException('模型未返回有效回答');
    return { content, truncated: false };
  }

  async completeJson<T>(messages: ChatMessage[], options: { maxTokens?: number; signal?: AbortSignal; validate?: (value: unknown) => T } = {}): Promise<T> {
    const { validate, ...completionOptions } = options;
    const first = await this.complete(messages, { ...completionOptions, json: true });
    const parse = ({ content, truncated }: typeof first) => {
      if (truncated) throw new ModelOutputTruncatedException();
      try {
        const value: unknown = JSON.parse(extractJson(content));
        return { value: validate ? validate(value) : value as T };
      } catch { return undefined; }
    };
    const parsed = parse(first);
    if (parsed) return parsed.value;
    const repaired = await this.complete([
      ...messages,
      { role: 'assistant', content: first.content.slice(0, 2000) },
      { role: 'user', content: '上面的输出不是合法 JSON 或字段不符合要求。只输出 JSON，不要任何解释、不要代码块围栏。' },
    ], { ...completionOptions, json: true });
    const second = parse(repaired);
    if (!second) throw new BadGatewayException('模型未返回有效结构化数据');
    return second.value;
  }

  async embed(texts: string[], signal?: AbortSignal) {
    if (!this.enabled) throw new ConflictException('语义检索需要配置嵌入模型');
    const result = await this.request<{ data: { index: number; embedding: number[] }[]; usage?: { prompt_tokens: number; total_tokens: number } }>(
      this.baseUrl + '/embeddings',
      { model: this.embeddingModel, input: texts, encoding_format: 'float' },
      this.headers(), signal,
    );
    this.recordUsage(result.usage);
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
      body: JSON.stringify({ model: this.model, messages, temperature: 0.15, stream: true, stream_options: { include_usage: true }, max_tokens: 2500 }),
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
        let item: { choices?: { delta?: { content?: string }; finish_reason?: string | null }[]; usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number } };
        try { item = JSON.parse(raw); } catch { continue; }
        this.recordUsage(item.usage);
        if (item.choices?.[0]?.finish_reason) completed = true;
        const token = item.choices?.[0]?.delta?.content;
        if (typeof token === 'string' && token) yield token;
      }
    }
    if (!completed) throw new BadGatewayException('模型连接提前中断，本轮回答未保存');
  }

  async rerank(question: string, sources: RetrievedSource[], topK: number, signal?: AbortSignal) {
    const result = await this.request<{ output?: { results: { index: number; relevance_score: number }[] }; usage?: { total_tokens: number } }>(
      this.config.getOrThrow<string>('RERANK_URL'), {
        model: this.config.get<string>('RERANK_MODEL', 'qwen3-rerank'),
        input: { query: question, documents: sources.map((source) => source.content) },
        parameters: { return_documents: false, top_n: topK },
      }, this.headers(), signal,
    );
    this.recordUsage(result.usage);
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
