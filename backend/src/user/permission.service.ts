import {
  Injectable
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { PermissionEntity } from './entities/permission.entity';
import  {RolePermissionEntity} from './entities/role-permisson.entity';
import { UserPermissionEntity } from './entities/user-permission.entity';
import { UserRoleEntity } from './entities/user-role.entity';
import { RoleEntity } from './entities/role.entity';
import {
  ADMIN_ROLES,
  ADMIN_OPERATION_PERMISSIONS
} from '../common/constants/permission';

@Injectable()
export class PermissionService {
  constructor(
    @InjectRepository(UserPermissionEntity)
    private readonly userPermRepo: Repository<UserPermissionEntity>,
    @InjectRepository(UserRoleEntity)
    private readonly userRoleRepo: Repository<UserRoleEntity>,
  ) {

  }

  async getUserPermissionCodes(userId: string) {
    // 直接获取用户权限 user-permission 和 permission 表关联查询
    const direct = await this.userPermRepo
      .createQueryBuilder('up')
      .innerJoin(PermissionEntity, 'p', 'p.id = up.permission_id')
      .where('up.user_id = :userId', { userId })
      .andWhere('p.status = 1')
      .andWhere('p.deleted = false')
      .select('p.permission_code', 'code')
      .getRawMany<{ code: string }>();

    // 基于角色权限 code
    const viaRole = await this.userRoleRepo
      .createQueryBuilder('ur')
      .innerJoin(RolePermissionEntity, 'rp', 'rp.role_id = ur.role_id')
      .innerJoin(RoleEntity, 'r', 'r.id = ur.role_id')
      .innerJoin(PermissionEntity, 'p', 'p.id = rp.permission_id')
      .where('ur.user_id = :userId', { userId })
      .andWhere('r.status = 1')
      .andWhere('p.status = 1')
      .andWhere('p.deleted = false')
      // 一个用户的多个角色， 不同角色会有一部分权限是重复   去重
      .select('DISTINCT p.permission_code', 'code')
      .getRawMany<{ code: string}>();

    const set = new Set<string>([
      ...direct.map(item => item.code),
      ...viaRole.map(item => item.code),
    ]);
    // 检查用户是管理员角色  特殊权限
    const roleCodes = await this.userRoleRepo
      .createQueryBuilder('ur')
      .innerJoin(RoleEntity, 'r', 'r.id = ur.role_id')
      .where('ur.user_id = :userId', { userId })
      .andWhere('r.status = 1')
      .select('r.role_code', 'roleCode')
      .getRawMany<{ roleCode: string }>();
    const isAdmin = roleCodes.some(
      // ADMIN_ROLES 类型不一定是 []string
      r => (ADMIN_ROLES as readonly string[]).includes(r.roleCode)
    )
    // console.log(isAdmin);
    if (isAdmin) {
      for (const code of ADMIN_OPERATION_PERMISSIONS) {
        set.add(code)
      }
    }

    return [...set];
  }
}
