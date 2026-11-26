import { Module } from '@nestjs/common';
import { AiProviderService } from './ai-provider.service';
import { ExternalIndexService } from './external-index.service';

@Module({
  providers: [AiProviderService, ExternalIndexService],
  exports: [AiProviderService, ExternalIndexService],
})
export class AiModule {}
