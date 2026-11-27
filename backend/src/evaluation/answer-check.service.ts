import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { traceable } from 'langsmith/traceable';
import { AiProviderService } from '../ai/ai-provider.service';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { UserService } from '../user/user.service';
import { AiMessageEntity } from '../conversation/entities/ai-message.entity';
import type { RetrievedSource } from '../rag/rag.types';
import { AnswerCheckEntity } from './entities/answer-check.entity';
import { groundednessMessages } from './evaluation-judges';

interface AnswerCheckInput {
  userId: string;
  sessionId: string;
  messageId: string;
  question: string;
  answer: string;
  sources: RetrievedSource[];
}

@Injectable()
export class AnswerCheckService implements OnModuleDestroy {
  private readonly pending = new Map<string, Promise<void>>();
  private readonly logger = new Logger(AnswerCheckService.name);

  constructor(
    @InjectRepository(AnswerCheckEntity) private readonly checks: Repository<AnswerCheckEntity>,
    @InjectRepository(AiMessageEntity) private readonly messages: Repository<AiMessageEntity>,
    private readonly ai: AiProviderService,
    private readonly knowledge: KnowledgeService,
    private readonly users: UserService,
    config: ConfigService,
  ) {
    this.check = traceable<AnswerCheckService['check']>(this.check.bind(this), {
      name: 'check_answer', run_type: 'chain', project_name: config.get('LANGSMITH_PROJECT', 'enterprise-knowledge'),
      tracingEnabled: config.get('LANGSMITH_TRACING') === 'true' && this.ai.langsmithConfigured,
    });
  }

  schedule(input: AnswerCheckInput) {
    if (!this.ai.enabled || !input.sources.length || this.pending.has(input.messageId)) return;
    // Capture the active trace context while deferring the judge until after SSE completion.
    const job = this.check(input).then(() => undefined).catch(() => { this.logger.warn('异步回答自检未完成，messageId=' + input.messageId); })
      .finally(() => { this.pending.delete(input.messageId); });
    this.pending.set(input.messageId, job);
  }

  async onModuleDestroy() { await Promise.allSettled(this.pending.values()); }

  private async authorized(input: AnswerCheckInput) {
    const user = await this.users.buildAuthUser(input.userId);
    if (!user.permissions.includes('ai:chat')) throw new Error('Conversation access revoked');
    for (const id of new Set(input.sources.map((source) => source.documentId).filter((id): id is string => Boolean(id)))) {
      await this.knowledge.findAccessible(user, id);
    }
  }

  private async check(input: AnswerCheckInput) {
    await new Promise<void>((resolve) => setImmediate(resolve));
    if (!await this.messages.existsBy({ id: input.messageId, sessionId: input.sessionId })) return;
    if (await this.checks.existsBy({ messageId: input.messageId })) return;
    const started = performance.now();
    let status: AnswerCheckEntity['status'] = 'completed', score: number | null = null, reason = '';
    try {
      await this.authorized(input);
      const result = await this.ai.completeJson<{ score: number; reason: string }>(
        groundednessMessages(input.question, input.answer, input.sources), { maxTokens: 450 });
      if (typeof result.score !== 'number' || !Number.isFinite(result.score) || result.score < 0 || result.score > 1) {
        throw new Error('Invalid groundedness score');
      }
      await this.authorized(input);
      score = result.score; reason = String(result.reason || '').slice(0, 1000);
    } catch {
      status = 'failed'; reason = '异步事实依据检查未完成';
    }
    // A deleted conversation has no remaining answer to annotate.
    if (!await this.messages.existsBy({ id: input.messageId, sessionId: input.sessionId })) return;
    await this.checks.manager.transaction(async (manager) => {
      const message = await manager.getRepository(AiMessageEntity).findOne({ where: { id: input.messageId, sessionId: input.sessionId },
        lock: { mode: 'pessimistic_write' } });
      if (!message) return;
      await manager.getRepository(AnswerCheckEntity).save({ messageId: input.messageId, userId: input.userId, sessionId: input.sessionId,
        status, score, reason, model: this.ai.model });
      await manager.query('UPDATE kh_ai_message SET trace = trace || $2::jsonb WHERE id = $1', [
        input.messageId, JSON.stringify([{ name: '回答事实依据自检', detail: status === 'completed' ? 'groundedness=' + score + '，' + reason : reason,
          ms: Math.round(performance.now() - started) }]),
      ]);
    });
    return { status, score, reason };
  }
}
