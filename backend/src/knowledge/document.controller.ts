import { BadRequestException, Body, Controller, Delete, Get, Param, Patch, Post, Query, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermission } from '../auth/decorators/require-permission.decorator';
import type { AuthUser } from '../auth/auth-user.interface';
import { KnowledgeService } from './knowledge.service';
import { CreateDocumentDto, DocumentAccessDto, UpdateDocumentDto } from './dto/document.dto';
import { DocumentParserService } from './document-parser.service';

@Controller('documents')
export class DocumentController {
  constructor(
    private readonly knowledgeService: KnowledgeService,
    private readonly parser: DocumentParserService,
  ) {}

  @Get()
  @RequirePermission('document:list')
  list(@CurrentUser() user: AuthUser, @Query('kbId') kbId?: string) {
    return this.knowledgeService.list(user, kbId);
  }

  @Get(':id')
  @RequirePermission('document:list')
  detail(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.knowledgeService.detail(user, id);
  }

  @Post()
  @RequirePermission('document:create')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateDocumentDto) {
    return this.knowledgeService.create(user, dto);
  }

  @Post('upload')
  @RequirePermission('document:create')
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 12 * 1024 * 1024, files: 1 } }))
  async upload(
    @CurrentUser() user: AuthUser,
    @UploadedFile() file: Express.Multer.File,
    @Body() body: { title?: string; kbId?: string; roles?: string; teamId?: string },
  ) {
    if (!file || !body.kbId) throw new BadRequestException('请选择文件及知识空间');
    let roles: string[];
    try { roles = JSON.parse(body.roles || '[]'); } catch { throw new BadRequestException('访问角色格式错误'); }
    const parsed = await this.parser.parse(file);
    return this.knowledgeService.create(user, {
      title: (body.title || file.originalname).slice(0, 160),
      content: parsed.content, kbId: body.kbId, roles, teamId: body.teamId,
    }, parsed.fileType);
  }

  @Patch(':id')
  @RequirePermission('document:edit')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateDocumentDto) {
    return this.knowledgeService.update(user, id, dto);
  }

  @Patch(':id/access')
  @RequirePermission('system:permission')
  access(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: DocumentAccessDto) {
    return this.knowledgeService.updateAccess(user, id, dto.roles);
  }

  @Delete(':id')
  @RequirePermission('document:delete')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.knowledgeService.remove(user, id);
  }
}
