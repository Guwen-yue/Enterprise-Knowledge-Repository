import { Body, Controller, Get, Post } from '@nestjs/common';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { RequirePermission } from '../auth/decorators/require-permission.decorator';
import type { AuthUser } from '../auth/auth-user.interface';
import { EvaluationService } from './evaluation.service';
import { CreateDatasetDto, StartEvaluationDto } from './dto/evaluation.dto';

@Controller()
@RequirePermission('evaluation:run')
export class EvaluationController {
  constructor(private readonly evaluationService: EvaluationService) {}
  @Get('datasets')
  datasets(@CurrentUser() user: AuthUser) { return this.evaluationService.listDatasets(user); }
  @Post('datasets')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateDatasetDto) { return this.evaluationService.createDataset(user, dto); }
  @Get('evaluations')
  runs(@CurrentUser() user: AuthUser) { return this.evaluationService.list(user); }
  @Post('evaluations')
  start(@CurrentUser() user: AuthUser, @Body() dto: StartEvaluationDto) { return this.evaluationService.start(user, dto); }
}
