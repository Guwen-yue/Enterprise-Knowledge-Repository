import { Body, Controller, Delete, Get, Param, Patch, Post, Put } from '@nestjs/common';
import { RequirePermission } from '../auth/decorators/require-permission.decorator';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthUser } from '../auth/auth-user.interface';
import { MembersService } from './members.service';
import { CreateMemberDto, MemberPermissionsDto, UpdateMemberDto } from './dto/member.dto';

@Controller('user')
export class UserController {
  constructor(
    private readonly membersService: MembersService,
  ) {}

  @Get()
  @RequirePermission('system:user')
  list() {
    return this.membersService.list();
  }

  @Post()
  @RequirePermission('system:user')
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateMemberDto) {
    return this.membersService.create(user, dto);
  }

  @Patch(':id')
  @RequirePermission('system:user')
  update(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: UpdateMemberDto) {
    return this.membersService.update(user, id, dto);
  }

  @Put(':id/permissions')
  @RequirePermission('system:permission')
  updatePermissions(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: MemberPermissionsDto) {
    return this.membersService.updatePermissions(user, id, dto.permissions);
  }

  @Delete(':id')
  @RequirePermission('system:user')
  async deleteUser(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.membersService.remove(user, id);
  }

}
