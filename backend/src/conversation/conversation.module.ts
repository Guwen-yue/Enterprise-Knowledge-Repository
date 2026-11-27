import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { RagModule } from '../rag/rag.module';
import { UserModule } from '../user/user.module';
import { AiSessionEntity } from './entities/ai-session.entity';
import { AiMessageEntity } from './entities/ai-message.entity';
import { ConversationController } from './conversation.controller';
import { ConversationService } from './conversation.service';
import { AiModule } from '../ai/ai.module';
import { AnswerCheckEntity } from '../evaluation/entities/answer-check.entity';
import { AnswerCheckService } from '../evaluation/answer-check.service';

@Module({
  imports: [TypeOrmModule.forFeature([AiSessionEntity, AiMessageEntity, AnswerCheckEntity]), AiModule, KnowledgeModule, RagModule, UserModule],
  controllers: [ConversationController], providers: [ConversationService, AnswerCheckService], exports: [ConversationService, TypeOrmModule],
})
export class ConversationModule {}
