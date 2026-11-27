import { Module } from '@nestjs/common';
import { AiProviderService } from './ai-provider.service';
import { EsIndexInit } from './es-index.init';
import { ExternalIndexService } from './external-index.service';

@Module({
  providers: [AiProviderService, EsIndexInit, ExternalIndexService],
  exports: [AiProviderService, ExternalIndexService],
})
export class AiModule {}
