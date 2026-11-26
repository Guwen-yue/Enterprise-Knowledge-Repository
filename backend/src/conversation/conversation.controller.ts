import { Body, Controller, Delete, Get, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermission } from '../auth/decorators/require-permission.decorator';
import type { AuthUser } from '../auth/auth-user.interface';
import { SearchDto } from '../rag/dto/search.dto';
import { ConversationService } from './conversation.service';

@Controller('conversations')
@RequirePermission('ai:chat')
export class ConversationController {
  constructor(private readonly conversationService: ConversationService) {}
  @Get()
  list(@CurrentUser() user: AuthUser) { return this.conversationService.list(user); }
  @Post()
  create(@CurrentUser() user: AuthUser) { return this.conversationService.create(user); }
  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id') id: string) { return this.conversationService.detail(user, id); }
  @Delete(':id')
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string) { return this.conversationService.remove(user, id); }

  @Post(':id/messages')
  async message(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: SearchDto,
    @Req() _request: Request, @Res() response: Response) {
    await this.conversationService.owned(user, id);
    const controller = new AbortController();
    const cancel = () => { if (!response.writableEnded) controller.abort(); };
    response.on('close', cancel);
    response.set({ 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
    response.flushHeaders();
    const emit = (event: string, data: unknown) => {
      if (!controller.signal.aborted) response.write('event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n');
    };
    try { await this.conversationService.stream(user, id, dto, emit, controller.signal); }
    catch (error) {
      if (!controller.signal.aborted) emit('error', { message: error.getStatus ? error.message : '回答失败，请检查模型配置后重试' });
    } finally { response.off('close', cancel); response.end(); }
  }
}
