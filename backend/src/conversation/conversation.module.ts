import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { RagModule } from '../rag/rag.module';
import { UserModule } from '../user/user.module';
import { AiSessionEntity } from './entities/ai-session.entity';
import { AiMessageEntity } from './entities/ai-message.entity';
import { ConversationController } from './conversation.controller';
import { ConversationService } from './conversation.service';

@Module({
  imports: [TypeOrmModule.forFeature([AiSessionEntity, AiMessageEntity]), KnowledgeModule, RagModule, UserModule],
  controllers: [ConversationController], providers: [ConversationService], exports: [ConversationService, TypeOrmModule],
})
export class ConversationModule {}
