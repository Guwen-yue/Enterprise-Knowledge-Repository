import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import type { AuthUser } from '../auth/auth-user.interface';
import { IdService } from '../common/id.service';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { RagService } from '../rag/rag.service';
import { UserService } from '../user/user.service';
import type { ChatMessage, RetrievedSource } from '../rag/rag.types';
import { SearchDto } from '../rag/dto/search.dto';
import { AiSessionEntity } from './entities/ai-session.entity';
import { AiMessageEntity } from './entities/ai-message.entity';
import { ConfigService } from '@nestjs/config';
import { traceable } from 'langsmith/traceable';
import { AnswerCheckService } from '../evaluation/answer-check.service';

@Injectable()
export class ConversationService {
  private readonly pending = new Set<string>();
  constructor(
    @InjectRepository(AiSessionEntity) private readonly sessions: Repository<AiSessionEntity>,
    @InjectRepository(AiMessageEntity) private readonly messages: Repository<AiMessageEntity>,
    private readonly ids: IdService,
    private readonly knowledge: KnowledgeService,
    private readonly rag: RagService,
    private readonly users: UserService,
    private readonly answerChecks: AnswerCheckService,
    config: ConfigService,
  ) {
    this.stream = traceable<ConversationService['stream']>(this.stream.bind(this), {
      name: 'conversation', run_type: 'chain', project_name: config.get('LANGSMITH_PROJECT', 'enterprise-knowledge'),
      tracingEnabled: config.get('LANGSMITH_TRACING') === 'true' && Boolean(config.get('LANGSMITH_API_KEY')),
    });
  }

  async list(user: AuthUser) {
    return (await this.sessions.find({ where: { userId: user.userId }, order: { updatedAt: 'DESC' } }))
      .map((row) => ({ id: row.id, title: row.title, updated_at: row.updatedAt }));
  }

  async create(user: AuthUser) {
    const row = await this.sessions.save({ id: this.ids.next(), userId: user.userId, title: '新对话' });
    return { id: row.id };
  }

  async owned(user: AuthUser, id: string) {
    const row = await this.sessions.findOneBy({ id, userId: user.userId });
    if (!row) throw new NotFoundException('对话不存在');
    return row;
  }

  async canReadSources(user: AuthUser, sources: RetrievedSource[]) {
    for (const id of new Set(sources.map((source) => source.documentId).filter((value): value is string => Boolean(value)))) {
      try { await this.knowledge.findAccessible(user, id); } catch { return false; }
    }
    return true;
  }

  async detail(user: AuthUser, id: string) {
    const session = await this.owned(user, id);
    const rows = await this.messages.find({ where: { sessionId: id }, order: { id: 'ASC' } });
    const visible: Array<AiMessageEntity & { restricted?: boolean }> = [];
    for (let index = 0; index < rows.length; index += 2) {
      const pair = rows.slice(index, index + 2);
      const allowed = (await Promise.all(pair.map((m) => this.canReadSources(user, m.sources || [])))).every(Boolean);
      visible.push(...pair.map((message) => allowed ? message : {
        ...message, content: '这轮对话引用的文档已不在你的访问范围内。', sources: [], trace: [], restricted: true,
      }));
    }
    return { id: session.id, title: session.title, messages: visible };
  }

  async remove(user: AuthUser, id: string) {
    await this.owned(user, id);
    if (this.pending.has(id)) throw new ConflictException('请先停止当前回答');
    await this.sessions.delete({ id, userId: user.userId });
    await this.rag.releaseConversation(user.userId, id);
    return { ok: true };
  }

  async stream(user: AuthUser, id: string, dto: SearchDto, emit: (event: string, data: unknown) => void, signal: AbortSignal) {
    await this.owned(user, id);
    if (this.pending.has(id)) throw new ConflictException('该对话正在回答，请稍后重试');
    this.pending.add(id);
    try {
      const detail = await this.detail(user, id);
      const history: ChatMessage[] = detail.messages.filter((m) => !m.restricted).slice(-12)
        .map((m) => ({ role: m.role, content: m.content.slice(0, 4000) }));
      const { question, ...options } = dto;
      const prepared = await this.rag.prepareAnswer(user, question, { ...options, conversationId: id }, history, (s) => emit('step', s), signal);
      const check = async () => {
        signal.throwIfAborted();
        const current = await this.users.buildAuthUser(user.userId);
        if (!current.permissions.includes('ai:chat') || !await this.canReadSources(current, prepared.sources)) {
          throw new ForbiddenException('权限已变更，本轮回答未保存');
        }
      };
      await check();
      emit('sources', { sources: prepared.sources, warnings: prepared.warnings });
      let answer = '';
      for await (const token of this.rag.generate(prepared, signal)) {
        await check(); answer += token; emit('token', { text: token });
      }
      await check();
      const userMessageId = this.ids.next(), answerId = this.ids.next();
      await this.sessions.manager.transaction(async (manager) => {
        const session = await manager.getRepository(AiSessionEntity).findOne({
          where: { id, userId: user.userId }, lock: { mode: 'pessimistic_write' },
        });
        if (!session) throw new NotFoundException('对话已删除');
        await manager.getRepository(AiMessageEntity).save([
          { id: userMessageId, sessionId: id, role: 'user', content: dto.question, sources: [], trace: [] },
          { id: answerId, sessionId: id, role: 'assistant', content: answer, sources: prepared.sources, trace: prepared.trace },
        ]);
        session.title = session.title === '新对话' ? dto.question.slice(0, 70) : session.title;
        await manager.getRepository(AiSessionEntity).save(session);
      });
      await this.rag.releaseConversation(user.userId, id);
      emit('done', { id: answerId });
      if (prepared.mode === 'model') this.answerChecks.schedule({ userId: user.userId, sessionId: id, messageId: answerId,
        question: dto.question, answer, sources: prepared.sources });
    } finally { this.pending.delete(id); }
  }
}
