import { Body, Controller, Get, Put } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermission } from '../auth/decorators/require-permission.decorator';
import type { AuthUser } from '../auth/auth-user.interface';
import { AiProviderService } from '../ai/ai-provider.service';
import { AiSessionEntity } from '../conversation/entities/ai-session.entity';
import { KnowledgeService } from '../knowledge/knowledge.service';
import { MembersService } from '../user/members.service';
import { UserEntity } from '../user/entities/user.entity';
import { SettingsService } from './settings.service';
import { AuditService } from './audit.service';
import { SettingsDto } from './dto/settings.dto';

@Controller()
export class SystemController {
  constructor(
    private readonly knowledge: KnowledgeService, private readonly members: MembersService,
    private readonly settings: SettingsService, private readonly ai: AiProviderService, private readonly audit: AuditService,
    @InjectRepository(AiSessionEntity) private readonly sessions: Repository<AiSessionEntity>,
    @InjectRepository(UserEntity) private readonly users: Repository<UserEntity>,
  ) {}

  @Get('bootstrap')
  async bootstrap(@CurrentUser() user: AuthUser) {
    const [documents, chunks, knowledgeBases, roles, permissions, settings, conversations] = await Promise.all([
      this.knowledge.list(user), this.knowledge.authorizedChunks(user), this.knowledge.spaces(user),
      this.members.roles(), this.members.permissionCodes(), this.settings.get(), this.sessions.countBy({ userId: user.userId }),
    ]);
    return { user, knowledgeBases, roles, permissions, settings,
      stats: { documents: documents.length, chunks: chunks.length, indexed: chunks.filter((c) => c.embedding).length, conversations },
      capabilities: { model: this.ai.enabled, modelName: this.ai.model, rerank: this.ai.rerankConfigured,
        web: this.ai.webConfigured, langsmith: this.ai.langsmithConfigured, retrievalBackend: this.ai.retrievalBackend } };
  }

  @Put('settings')
  @RequirePermission('system:settings')
  async save(@CurrentUser() user: AuthUser, @Body() dto: SettingsDto) {
    const { kbId, ...settings } = dto;
    const result = await this.settings.save(settings);
    await this.audit.record(user.userId, 'system.settings', JSON.stringify(settings));
    return result;
  }

  @Get('audit')
  @RequirePermission('system:settings')
  async logs() {
    const [logs, users] = await Promise.all([this.audit.list(), this.users.find()]);
    return logs.map((log) => ({ ...log, created_at: log.createdAt,
      user_name: users.find((u) => u.id === log.userId)?.realName || '系统' }));
  }
}
