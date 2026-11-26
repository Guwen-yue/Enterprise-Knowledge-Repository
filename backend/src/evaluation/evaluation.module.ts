import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from '../ai/ai.module';
import { UserModule } from '../user/user.module';
import { RagModule } from '../rag/rag.module';
import { ConversationModule } from '../conversation/conversation.module';
import { DatasetEntity } from './entities/dataset.entity';
import { EvaluationRunEntity } from './entities/evaluation-run.entity';
import { EvaluationController } from './evaluation.controller';
import { EvaluationService } from './evaluation.service';

@Module({
  imports: [TypeOrmModule.forFeature([DatasetEntity, EvaluationRunEntity]), AiModule, UserModule, RagModule, ConversationModule],
  controllers: [EvaluationController], providers: [EvaluationService],
})
export class EvaluationModule {}
