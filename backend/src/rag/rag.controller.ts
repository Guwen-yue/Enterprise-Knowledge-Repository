import { Body, Controller, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermission } from '../auth/decorators/require-permission.decorator';
import type { AuthUser } from '../auth/auth-user.interface';
import { RagService } from './rag.service';
import { RetrievalOptionsDto, SearchDto } from './dto/search.dto';

@Controller()
export class RagController {
  constructor(private readonly ragService: RagService) {}

  @Post('search')
  @RequirePermission('search')
  search(@CurrentUser() user: AuthUser, @Body() dto: SearchDto) {
    const { question, ...options } = dto;
    return this.ragService.retrieve(user, question, options);
  }

  @Post('index/embeddings')
  @RequirePermission('system:settings')
  index(@CurrentUser() user: AuthUser, @Body() dto: RetrievalOptionsDto) {
    return this.ragService.index(user, dto.kbId);
  }

  @Post('index/publish')
  @RequirePermission('system:settings')
  publish(@CurrentUser() user: AuthUser) { return this.ragService.publish(user); }
}
