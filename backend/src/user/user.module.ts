import { Module } from '@nestjs/common';
import { UserService } from './user.service';
import { UserController } from './user.controller';
import { TypeOrmModule } from '@nestjs/typeorm';
import { UserEntity } from './entities/user.entity';
import { RoleEntity } from './entities/role.entity';
import { UserRoleEntity } from './entities/user-role.entity';
import { RolePermissionEntity } from './entities/role-permisson.entity';
import { UserPermissionEntity } from './entities/user-permission.entity';
import { PermissionEntity } from './entities/permission.entity';
import { PermissionService } from './permission.service';
import { TeamModule } from '../team/team.module';
import { MembersService } from './members.service';
import { AuthSessionEntity } from '../auth/entities/auth-session.entity';

@Module({
  imports: [
    TeamModule,
    TypeOrmModule.forFeature([UserEntity, RoleEntity, UserRoleEntity, RolePermissionEntity,
       UserPermissionEntity, PermissionEntity, AuthSessionEntity]),
  ],
  controllers: [UserController],
  // 当前模块中提供的的服务， 用于在其他模块中注入
  providers: [UserService, PermissionService, MembersService],
  // 导出UserService， 用于在其他模块中注入
  exports: [UserService, PermissionService, MembersService]
})
export class UserModule {}
