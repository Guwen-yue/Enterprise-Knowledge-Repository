import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from '../ai/ai.module';
import { KnowledgeModule } from '../knowledge/knowledge.module';
import { UserModule } from '../user/user.module';
import { AiSessionEntity } from '../conversation/entities/ai-session.entity';
import { UserEntity } from '../user/entities/user.entity';
import { SystemController } from './system.controller';
import { SeedService } from './seed.service';

@Module({
  imports: [TypeOrmModule.forFeature([AiSessionEntity, UserEntity]), AiModule, KnowledgeModule, UserModule],
  controllers: [SystemController], providers: [SeedService],
})
export class SystemModule {}
