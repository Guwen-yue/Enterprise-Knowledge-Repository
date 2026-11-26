import { Body, Controller, Get, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermission } from '../auth/decorators/require-permission.decorator';
import type { AuthUser } from '../auth/auth-user.interface';
import { KnowledgeService } from './knowledge.service';
import { CreateSpaceDto } from './dto/document.dto';

@Controller('knowledge-bases')
export class KnowledgeSpaceController {
  constructor(private readonly knowledgeService: KnowledgeService) {}

  @Get()
  @RequirePermission('document:list')
  list(@CurrentUser() user: AuthUser) {
    return this.knowledgeService.spaces(user);
  }

  @Post()
  @RequirePermission('document:create')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateSpaceDto) {
    return this.knowledgeService.createSpace(user, dto);
  }
}
