import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AiModule } from '../ai/ai.module';
import { MongooseModule } from '@nestjs/mongoose';
import { DocumentEntity } from './entities/document.entity';
import { DocumentChunkEntity } from './entities/document-chunk.entity';
import { KnowledgeSpaceEntity } from './entities/knowledge-space.entity';
import { RoleEntity } from '../user/entities/role.entity';
import { DocumentContent, DocumentContentSchema } from './schemas/document-content.schema';
import { KnowledgeService } from './knowledge.service';
import { DocumentContentService } from './document-content.service';
import { DocumentParserService } from './document-parser.service';
import { DocumentController } from './document.controller';
import { KnowledgeSpaceController } from './knowledge-space.controller';

@Module({
  imports: [
    AiModule,
    TypeOrmModule.forFeature([DocumentEntity, DocumentChunkEntity, KnowledgeSpaceEntity, RoleEntity]),
    MongooseModule.forFeature([{ name: DocumentContent.name, schema: DocumentContentSchema }]),
  ],
  controllers: [DocumentController, KnowledgeSpaceController],
  providers: [KnowledgeService, DocumentContentService, DocumentParserService],
  exports: [KnowledgeService, DocumentContentService],
})
export class KnowledgeModule {}
